// The network of one machine: takes its Ethernet frames, and carries what is allowed on through ordinary sockets of this Mac.
// It decides nothing itself. Before anything leaves it asks the app (Gate), and without an answer nothing opens. See docs/development/network.md.
// It knows only a datagram socket with one frame per message, so the machine behind it may run on any engine.
// What the guest sends is checked before it is used. Its checksums are not: the frames only cross this Mac's memory.
import Foundation

/// The app's answers: one JSON object per line in both directions.
final class Gate {
    let fd: Int32
    /// `known`: a connection to an address that was allowed before, or that a name led to.
    enum Kind: Int { case name, udp, tcp, known }
    private var last = 0
    private var waiting: [Int: (kind: Kind, then: ([String: Any]) -> Void)] = [:]
    private var budgets = [Budget](repeating: Budget(), count: 4)
    private var rest = Data()
    init(_ fd: Int32) { self.fd = fd; _ = fcntl(fd, F_SETFL, O_NONBLOCK) }

    /// False if it cannot be asked now: too much is waiting, or the machine asks too fast. Whoever wanted to know lets the packet go, and the guest tries again.
    /// Each kind is counted apart: a program that tries ever new addresses holds up neither names nor what is known to be allowed.
    func ask(_ kind: Kind, _ question: [String: Any], _ then: @escaping ([String: Any]) -> Void) -> Bool {
        guard budgets[kind.rawValue].waiting < (kind == .name ? 512 : 1536), budgets[kind.rawValue].take() else { return false }
        last += 1
        guard tell(question.merging(["id": last]) { $1 }) else { return false }
        waiting[last] = (kind, then)
        budgets[kind.rawValue].waiting += 1
        return true
    }
    @discardableResult func tell(_ what: [String: Any]) -> Bool {
        guard var line = try? JSONSerialization.data(withJSONObject: what) else { return false }
        line.append(10)
        while !line.isEmpty {                            // the app reads at once, unless it is stuck
            let n = line.withUnsafeBytes { write(fd, $0.baseAddress!, $0.count) }
            if n > 0 { line = Data(line.dropFirst(n)); continue }
            var room = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
            guard n < 0, errno == EAGAIN || errno == EINTR, poll(&room, 1, -1) >= 0 || errno == EINTR else { return false }
        }
        return true
    }
    /// False once the app is gone.
    func read() -> Bool {
        var part = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = Darwin.read(fd, &part, part.count)
            if n == 0 || (n < 0 && errno != EAGAIN && errno != EINTR) { return false }
            if n < 0 { break }
            rest.append(contentsOf: part[..<n])
        }
        while let end = rest.firstIndex(of: 10) {
            let answer = (try? JSONSerialization.jsonObject(with: rest[..<end])) as? [String: Any]
            rest = rest[rest.index(after: end)...]
            guard let answer, let id = answer["id"] as? Int, let asked = waiting.removeValue(forKey: id) else { continue }
            budgets[asked.kind.rawValue].waiting -= 1
            asked.then(answer)
        }
        rest = Data(rest)
        return true
    }
}

/// A burst of 2000 questions and 1000 a second after that. A flood in the machine then keeps neither the app nor its pictures waiting.
private struct Budget {
    private var left = 2000.0, at = now()
    var waiting = 0
    mutating func take() -> Bool {
        let time = now()
        left = min(2000, left + (time - at) * 1000); at = time
        guard left >= 1 else { return false }
        left -= 1
        return true
    }
}

/// Bytes on their way, the oldest first.
private struct Ring {
    static let most = 1 << 18
    private var store = [UInt8]()
    private var head = 0
    private(set) var count = 0
    var room: Int { Ring.most - count }

    /// The parts of the store from a place on, at most two.
    private func parts(_ from: Int, _ n: Int) -> [Range<Int>] {
        guard n > 0 else { return [] }
        let a = (head + from) & (store.count - 1), first = min(n, store.count - a)
        return first == n ? [a..<a + n] : [a..<a + first, 0..<n - first]
    }
    private mutating func grow(to size: Int) {
        guard size > store.count else { return }
        var bigger = [UInt8](repeating: 0, count: max(1 << 14, store.count))
        while bigger.count < size { bigger += [UInt8](repeating: 0, count: bigger.count) }
        bigger.withUnsafeMutableBytes { copy(0, count, to: $0) }
        store = bigger
        head = 0
    }
    /// The caller has checked that there is room.
    mutating func append(_ data: UnsafeRawBufferPointer) {
        precondition(data.count <= room)
        grow(to: count + data.count)
        var done = 0
        for p in parts(count, data.count) {
            store.withUnsafeMutableBytes { $0.baseAddress!.advanced(by: p.lowerBound).copyMemory(from: data.baseAddress! + done, byteCount: p.count) }
            done += p.count
        }
        count += data.count
    }
    func copy(_ from: Int, _ n: Int, to: UnsafeMutableRawBufferPointer) {
        precondition(from >= 0 && from + n <= count && n <= to.count)
        var done = 0
        for p in parts(from, n) {
            store.withUnsafeBytes { to.baseAddress!.advanced(by: done).copyMemory(from: $0.baseAddress! + p.lowerBound, byteCount: p.count) }
            done += p.count
        }
    }
    mutating func drop(_ n: Int) {
        precondition(n <= count)
        count -= n
        head = count == 0 ? 0 : (head + n) & (store.count - 1)
    }
    private mutating func vectors(_ ranges: [Range<Int>], _ call: (UnsafePointer<iovec>, Int32) -> Int) -> Int {
        store.withUnsafeMutableBytes { p in
            let v = ranges.map { iovec(iov_base: p.baseAddress! + $0.lowerBound, iov_len: $0.count) }
            return call(v, Int32(v.count))
        }
    }
    /// As read(2). There has to be room.
    mutating func fill(from fd: Int32) -> Int {
        grow(to: min(Ring.most, max(count + 1, count * 2, 1 << 16)))
        let n = vectors(parts(count, store.count - count)) { readv(fd, $0, $1) }
        if n > 0 { count += n }
        return n
    }
    /// As write(2).
    mutating func drain(to fd: Int32) -> Int {
        let n = vectors(parts(0, count)) { writev(fd, $0, $1) }
        if n > 0 { drop(n) }
        return n
    }
}

private struct Flow: Hashable { let from: UInt32, fromPort: UInt16, to: UInt32, toPort: UInt16 }

/// One TCP connection of the guest, ended here, and the socket that goes on from here.
private final class Tcp {
    enum State { case asking, connecting, open }
    let flow: Flow
    var state = State.asking, fd: Int32 = -1, used = 0.0, dirty = false, reading = false, writing = false
    // From the guest.
    var expected: UInt32, out = Ring(), guestDone = false, shut = false, ackDue = false, told = 0
    // To the guest. `into` begins with the byte `unacked`; `next` is sent next, `top` is the furthest that was sent.
    var unacked = UInt32.random(in: 0...UInt32.max), next: UInt32, top: UInt32
    var into = Ring(), known = false, hostDone = false, finAcked = false
    var window = 0, scale = 0, scales = false, mss = 536
    var sent = 0.0, tries = 0, same = 0, recover: UInt32
    init(_ flow: Flow, _ seq: UInt32) { self.flow = flow; expected = seq &+ 1; next = unacked; top = unacked; recover = unacked }
    /// Both sides have agreed to it and neither has said that it is done.
    var established: Bool { state == .open && known && !guestDone && !hostDone }
    var restless: Bool { next != unacked || (known && into.count > 0) || (hostDone && !finAcked) }
}
private final class Udp {
    enum State { case asking, open, names }
    let flow: Flow, quote: [UInt8]                       // the beginning of its first packet, for messages about it
    var state = State.asking, fd: Int32 = -1, used = 0.0, waiting: [[UInt8]] = []
    init(_ flow: Flow, _ quote: [UInt8]) { self.flow = flow; self.quote = quote }
    var patience: Double { state == .open ? 180 : 10 }
}

/// A datagram of the guest that came in pieces.
private final class Pieces {
    let born = now()
    var data = [UInt8](), have: [Range<Int>] = [], size: Int?
}

private func now() -> Double { Double(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) / 1e9 }
private extension Array where Element == UInt8 {
    func u16(_ i: Int) -> UInt16 { UInt16(self[i]) << 8 | UInt16(self[i + 1]) }
    func u32(_ i: Int) -> UInt32 { UInt32(u16(i)) << 16 | UInt32(u16(i + 2)) }
    mutating func put(_ i: Int, _ v: UInt16) { self[i] = UInt8(v >> 8); self[i + 1] = UInt8(v & 255) }
    mutating func put(_ i: Int, _ v: UInt32) { put(i, UInt16(v >> 16)); put(i + 2, UInt16(v & 0xffff)) }
    mutating func add(_ v: UInt16) { append(UInt8(v >> 8)); append(UInt8(v & 255)) }
    mutating func add(_ v: UInt32) { add(UInt16(v >> 16)); add(UInt16(v & 0xffff)) }
}
private func address(_ text: String) -> UInt32? { var a = in_addr(); return inet_pton(AF_INET, text, &a) == 1 ? UInt32(bigEndian: a.s_addr) : nil }
private func text(_ a: UInt32) -> String { "\(a >> 24).\(a >> 16 & 255).\(a >> 8 & 255).\(a & 255)" }

final class Stack {
    /// `tcp`, `udp`: how many at once. The rest in seconds: how long a connection may stay half closed without a byte, how long one that is not or no longer established is left alone when room is needed, how long a refusal is remembered, how long the pieces of a datagram are kept.
    struct Limits { var tcp = 1024, udp = 512, halfClosed = 600.0, young = 10.0, refusal = 3.0, pieces = 5.0 }
    /// 192.0.2.0/24 is set aside for examples, so it hides no network of a company. The guest is .2, everything else is us.
    private let here: UInt32 = 0xC000_0201, guest: UInt32 = 0xC000_0202
    private let mine: [UInt8] = [0x02, 0x48, 0x44, 0, 0, 1]
    private var theirs = [UInt8](repeating: 255, count: 6)
    private let link: Int32, gate: Gate, mtu: Int, limits: Limits, queue = kqueue()
    private var tcps: [Flow: Tcp] = [:], udps: [Flow: Udp] = [:], sockets: [Int32: AnyObject] = [:]
    private var refusals: [Flow: Double] = [:], pieces: [Flow: Pieces] = [:], allowed = Set<UInt32>(), told = false
    private var dirty: [Tcp] = [], stalled: [Tcp] = [], restless = false, full = false
    private var frame = [UInt8](repeating: 0, count: 65536 + 64), packet = [UInt8](repeating: 0, count: 65536 + 64), id = UInt16(1)

    /// `link`: a connected datagram socket, one Ethernet frame per message. `gate`: a stream to the app.
    init(link: Int32, gate: Int32, mtu: Int, limits: Limits = Limits()) {
        self.link = link; self.gate = Gate(gate); self.mtu = mtu; self.limits = limits
        _ = fcntl(link, F_SETFL, O_NONBLOCK)
        var files = rlimit(); getrlimit(RLIMIT_NOFILE, &files)
        files.rlim_cur = min(4096, files.rlim_max); setrlimit(RLIMIT_NOFILE, &files)
    }
    func start() {
        let t = Thread { self.run() }
        t.qualityOfService = .userInteractive
        t.start()
    }

    private func watch(_ fd: Int32, _ filter: Int32, _ on: Bool) {
        var e = Darwin.kevent(ident: UInt(fd), filter: Int16(filter), flags: UInt16(on ? EV_ADD : EV_DELETE), fflags: 0, data: 0, udata: nil)
        kevent(queue, &e, 1, nil, 0, nil)
    }
    /// Ends when the machine or the app is gone.
    func run() {
        watch(link, EVFILT_READ, true); watch(gate.fd, EVFILT_READ, true)
        var events = [Darwin.kevent](repeating: Darwin.kevent(), count: 64), ticked = now(), on = true
        while on { autoreleasepool { on = turn(&events, &ticked) } }      // Foundation leaves something behind with every question
    }
    private func turn(_ events: inout [Darwin.kevent], _ ticked: inout Double) -> Bool {
        let ms = !stalled.isEmpty ? 1 : restless ? 50 : 1000
        var wait = timespec(tv_sec: ms / 1000, tv_nsec: ms % 1000 * 1_000_000)
        let n = kevent(queue, nil, 0, &events, Int32(events.count), &wait)
        for e in events.prefix(Int(max(0, n))) {
            let fd = Int32(e.ident)
            if fd == link { guard receive() else { return false } }
            else if fd == gate.fd { guard gate.read() else { return false } }
            else if let t = sockets[fd] as? Tcp { e.filter == EVFILT_WRITE ? writable(t) : readable(t) }
            else if let u = sockets[fd] as? Udp { readable(u) }
        }
        let again = stalled; stalled = []; full = false
        again.forEach(touch)
        let some = dirty; dirty = []
        for t in some { t.dirty = false; if tcps[t.flow] === t { flush(t) } }
        if now() - ticked > 0.05 { ticked = now(); tick() }
        return true
    }
    private func touch(_ t: Tcp) { if !t.dirty { t.dirty = true; dirty.append(t) } }

    // MARK: Frames in

    /// Some frames at a time, so that the other direction is not kept waiting.
    private func receive() -> Bool {
        for _ in 0..<256 {
            let n = recv(link, &frame, 65536, 0)
            if n < 0 { return errno == EAGAIN || errno == EINTR || errno == ENOBUFS }
            guard n >= 34, frame[6] & 1 == 0 else { continue }
            for i in 0..<6 { theirs[i] = frame[6 + i] }
            switch frame.u16(12) {
            case 0x0806: if n >= 42 { arp() }
            case 0x0800: ip(n)
            default: break                               // no IPv6 yet
            }
        }
        return true
    }
    /// Every address is behind us, so a guest with fixed addresses of its own works too. It gets no answer when it asks whether its own is free.
    private func arp() {
        let sender = frame.u32(28), target = frame.u32(38)
        guard frame.u16(20) == 1, sender != 0, sender != target else { return }
        var a = theirs + mine
        a.add(UInt16(0x0806)); a.add(UInt16(1)); a.add(UInt16(0x0800)); a += [6, 4]; a.add(UInt16(2))
        a += mine; a.add(target); a += theirs; a.add(sender)
        send(a)
    }
    private func ip(_ n: Int) {
        let head = Int(frame[14] & 15) * 4, length = Int(frame.u16(16)), piece = frame.u16(20) & 0x3fff
        guard frame[14] >> 4 == 4, head >= 20, length >= head + (piece & 0x1fff == 0 ? 8 : 1), 14 + length <= n else { return }
        let from = frame.u32(26), to = frame.u32(30), at = 14 + head
        var end = 14 + length
        if piece != 0 {                                  // only datagrams come in pieces: TCP cuts its data itself
            guard frame[23] == 17, to >> 28 < 14, to >> 24 != 0, from != 0, let size = gather(from, to, piece, at, end) else { return }
            end = 34 + size
            return whole(from, to, 34, end)
        }
        if frame[23] == 17 && frame.u16(at + 2) == 67 { return dhcp(at + 8, end) }
        guard to >> 28 < 14, to >> 24 != 0, from != 0 else { return }      // nobody hears broadcasts and multicasts
        switch frame[23] {
        case 6: if length >= head + 20 { tcp(from, to, at, end) }
        case 17: whole(from, to, at, end)
        case 1:
            guard frame[at] == 8 else { return }
            if to == here { ping(from, at, end) } else { unreachable(from, to, code: 13, Array(frame[14..<at + 8])) }
        default: unreachable(from, to, code: 13, Array(frame[14..<at + 8]))
        }
    }

    private func whole(_ from: UInt32, _ to: UInt32, _ at: Int, _ end: Int) {
        guard end - at >= 8 else { return }
        let size = Int(frame.u16(at + 4))
        if size >= 8, at + size <= end { udp(from, to, at, at + size) }
    }
    /// Keeps a piece of a datagram. Once all are there, the whole lies in `frame` from byte 34 on, and its size comes back.
    /// At most 16 datagrams wait. One whose pieces overlap or do not fit together is thrown away.
    private func gather(_ from: UInt32, _ to: UInt32, _ piece: UInt16, _ at: Int, _ end: Int) -> Int? {
        let key = Flow(from: from, fromPort: frame.u16(18), to: to, toPort: 0), more = piece & 0x2000 != 0
        let start = Int(piece & 0x1fff) * 8, part = start..<start + end - at
        guard part.upperBound <= 65515, !more || part.count % 8 == 0 else { pieces[key] = nil; return nil }
        if pieces[key] == nil, pieces.count >= 16, let oldest = pieces.min(by: { $0.value.born < $1.value.born }) { pieces[oldest.key] = nil }
        let p = pieces[key] ?? Pieces()
        pieces[key] = p
        let last = more ? p.size : part.upperBound
        guard p.have.count < 128, !p.have.contains(where: { $0.overlaps(part) }), more || p.size == nil,
              last == nil || part.upperBound <= last! && p.have.allSatisfy({ $0.upperBound <= last! }) else { pieces[key] = nil; return nil }
        if p.data.count < part.upperBound { p.data += [UInt8](repeating: 0, count: part.upperBound - p.data.count) }
        p.data.replaceSubrange(part, with: frame[at..<end])
        p.have.append(part); p.size = last
        guard let size = p.size, p.have.reduce(0, { $0 + $1.count }) == size else { return nil }
        pieces[key] = nil
        frame.replaceSubrange(34..<34 + size, with: p.data)
        frame[14] = 0x45                                 // the header as if it had come in one, for messages about it
        return size
    }

    /// Refused a moment ago: the app is not asked again.
    private func refused(_ to: UInt32, _ port: UInt16, udp: Bool) -> Bool { (refusals[Flow(from: 0, fromPort: udp ? 1 : 0, to: to, toPort: port)] ?? 0) > now() }
    private func remember(_ to: UInt32, _ port: UInt16, udp: Bool) {
        if refusals.count >= 4096 { refusals = [:] }
        refusals[Flow(from: 0, fromPort: udp ? 1 : 0, to: to, toPort: port)] = now() + limits.refusal
    }

    private func allow(_ to: UInt32) {
        if allowed.count >= 4096 { allowed = [] }
        allowed.insert(to)
    }

    // MARK: Frames out

    /// False if the guest does not keep up.
    @discardableResult private func send(_ data: [UInt8], _ n: Int? = nil) -> Bool {
        let n = n ?? data.count
        precondition(n <= data.count)
        if Darwin.send(link, data, n, 0) == n { return true }
        full = true
        return false
    }
    private func sum(_ from: Int, _ to: Int, _ start: UInt64 = 0) -> UInt64 {
        precondition(from >= 0 && from <= to && to <= packet.count)
        return packet.withUnsafeBytes { p in
            var s = start, i = from
            while i + 4 <= to { s &+= UInt64(p.loadUnaligned(fromByteOffset: i, as: UInt32.self)); i += 4 }
            if i + 2 <= to { s &+= UInt64(p.loadUnaligned(fromByteOffset: i, as: UInt16.self)); i += 2 }
            if i < to { s &+= UInt64(p[i]) }
            return s
        }
    }
    private func close(_ at: Int, _ sum: UInt64) {
        var s = sum
        while s >> 16 != 0 { s = (s & 0xffff) + s >> 16 }
        let c = ~UInt16(s)
        packet[at] = UInt8(c & 255); packet[at + 1] = UInt8(c >> 8)
    }
    /// Puts the headers around what lies in `packet` from byte 34 on. `check`: where its checksum goes.
    private func wrap(_ kind: UInt8, _ from: UInt32, _ to: UInt32, _ size: Int, check: Int, part: UInt16 = 0x4000) {
        for i in 0..<6 { packet[i] = theirs[i]; packet[6 + i] = mine[i] }
        packet.put(12, UInt16(0x0800)); packet.put(14, UInt16(0x4500)); packet.put(16, UInt16(20 + size)); packet.put(18, id); packet.put(20, part)
        packet[22] = 64; packet[23] = kind; packet.put(24, UInt16(0)); packet.put(26, from); packet.put(30, to)
        id &+= 1
        close(24, sum(14, 34))
        guard check >= 0 else { return }
        packet.put(34 + check, UInt16(0))
        close(34 + check, sum(34, 34 + size, kind == 1 ? 0 : sum(26, 34) + UInt64(UInt16(kind).bigEndian) + UInt64(UInt16(size).bigEndian)))
    }
    private func ping(_ from: UInt32, _ at: Int, _ end: Int) {
        packet.replaceSubrange(34..<34 + end - at, with: frame[at..<end]); packet[34] = 0
        wrap(1, here, from, end - at, check: 2)
        send(packet, 34 + end - at)
    }
    /// `code` 13: forbidden, 3: nobody listens there.
    private func unreachable(_ from: UInt32, _ to: UInt32, code: UInt8, _ quote: [UInt8]) {
        packet.replaceSubrange(34..<42 + quote.count, with: [3, code, 0, 0, 0, 0, 0, 0] + quote)
        wrap(1, to, from, 8 + quote.count, check: 2)
        send(packet, 42 + quote.count)
    }

    // MARK: Addresses for the guest

    private func dhcp(_ at: Int, _ end: Int) {
        guard end - at >= 241, frame[at] == 1, frame[at + 1] == 1, frame[at + 2] == 6, frame.u32(at + 236) == 0x6382_5363 else { return }
        var i = at + 240, kind: UInt8 = 0, wanted = frame.u32(at + 12)
        while i + 1 < end, frame[i] != 255 {
            if frame[i] == 0 { i += 1; continue }
            let n = Int(frame[i + 1])
            guard i + 2 + n <= end else { return }
            if frame[i] == 53, n == 1 { kind = frame[i + 2] }
            if frame[i] == 50, n == 4 { wanted = frame.u32(i + 2) }
            i += 2 + n
        }
        guard [1, 3, 8].contains(kind) else { return }
        if kind == 1 { restarted() }
        let no = kind == 3 && wanted != guest
        var b = [UInt8](repeating: 0, count: 240)
        b[0] = 2; b[1] = 1; b[2] = 6
        for k in 4..<8 { b[k] = frame[at + k] }
        b[10] = frame[at + 10]
        if !no && kind != 8 { b.put(16, guest) }
        b.put(20, here)
        for k in 28..<44 { b[k] = frame[at + k] }
        b.put(236, UInt32(0x6382_5363))
        b += [53, 1, no ? 6 : kind == 1 ? 2 : 5, 54, 4]; b.add(here)
        if !no {
            b += [51, 4]; b.add(UInt32(86400)); b += [1, 4, 255, 255, 255, 0, 3, 4]; b.add(here); b += [6, 4]; b.add(here)
            b += [26, 2]; b.add(UInt16(mtu))
        }
        b.append(255)
        let known = theirs
        theirs = [UInt8](repeating: 255, count: 6)
        datagram(here, 67, 0xffff_ffff, 68, b)
        theirs = known
    }

    /// A guest without any address has just started: nothing it had open before is of use to anybody.
    private func restarted() {
        tcps.values.forEach(drop); udps.values.forEach(drop)
        pieces = [:]; told = false
    }

    // MARK: UDP

    /// To the guest, in several parts if it is longer than a frame.
    private func datagram(_ from: UInt32, _ fromPort: UInt16, _ to: UInt32, _ toPort: UInt16, _ data: [UInt8]) {
        guard data.count <= 65507 else { return }
        packet.put(34, fromPort); packet.put(36, toPort); packet.put(38, UInt16(8 + data.count)); packet.put(40, UInt16(0))
        packet.replaceSubrange(42..<42 + data.count, with: data)
        let size = 8 + data.count
        wrap(17, from, to, size, check: 6)
        if packet.u16(40) == 0 { packet.put(40, UInt16(0xffff)) }
        if size <= mtu - 20 { send(packet, 34 + size); return }
        let whole = Array(packet[34..<34 + size]), step = (mtu - 20) / 8 * 8, same = id
        for at in stride(from: 0, to: size, by: step) {
            let n = min(step, size - at)
            packet.replaceSubrange(34..<34 + n, with: whole[at..<at + n])
            id = same
            wrap(17, from, to, n, check: -1, part: UInt16(at / 8) | (at + n < size ? 0x2000 : 0))
            send(packet, 34 + n)
        }
    }
    private func udp(_ from: UInt32, _ to: UInt32, _ at: Int, _ end: Int) {
        let flow = Flow(from: from, fromPort: frame.u16(at), to: to, toPort: frame.u16(at + 2)), data = Array(frame[at + 8..<end])
        if to == here, flow.toPort == 53 { return name(flow, data) }       // that is us, whatever the person chose
        if let u = udps[flow] {
            u.used = now()
            switch u.state {
            case .asking: if u.waiting.count < 8 { u.waiting.append(data) }
            default: pass(u, data)
            }
            return
        }
        let u = Udp(flow, Array(frame[14..<at + 8]))
        if refused(to, flow.toPort, udp: true) { return unreachable(from, to, code: 13, u.quote) }
        let asked = gate.ask(allowed.contains(to) ? .known : .udp, ["ip": text(to), "port": Int(flow.toPort), "udp": true]) { [self] answer in
            guard udps[flow] === u else { return }
            if answer["dns"] as? Bool == true { u.state = .names }
            else if let to = (answer["to"] as? String).flatMap(address), let fd = open(SOCK_DGRAM, to, flow.toPort) {
                allow(flow.to); room(open: true)
                u.fd = fd; u.state = .open; sockets[fd] = u; watch(fd, EVFILT_READ, true)
            } else {
                if answer["to"] == nil { remember(to, flow.toPort, udp: true) }
                unreachable(from, to, code: 13, u.quote)
                return drop(u)
            }
            let first = u.waiting; u.waiting = []
            for data in first where udps[flow] === u { pass(u, data) }
        }
        guard asked else { return }
        room(open: false)
        u.used = now(); u.waiting = [data]; udps[flow] = u
    }
    /// Open ones and those that still wait are counted apart, so that what is about to be refused never throws out one in use.
    private func room(open: Bool) {
        let some = udps.values.filter { ($0.state == .open) == open }
        if some.count >= limits.udp, let oldest = some.min(by: { $0.used < $1.used }) { drop(oldest) }
    }
    private func pass(_ u: Udp, _ data: [UInt8]) {
        switch u.state {
        case .open: if Darwin.send(u.fd, data, data.count, 0) < 0 && errno == ECONNREFUSED { nobody(u) }
        case .names: name(u.flow, data)
        case .asking: break
        }
    }
    private func nobody(_ u: Udp) { unreachable(u.flow.from, u.flow.to, code: 3, u.quote) }
    private func readable(_ u: Udp) {
        var data = [UInt8](repeating: 0, count: 65536)
        for _ in 0..<32 {
            let n = recv(u.fd, &data, data.count, 0)
            if n < 0 { if errno == ECONNREFUSED { nobody(u) }; return }
            u.used = now()
            datagram(u.flow.to, u.flow.toPort, u.flow.from, u.flow.fromPort, Array(data[..<n]))
        }
    }
    private func drop(_ u: Udp) {
        if u.fd >= 0 { sockets[u.fd] = nil; Darwin.close(u.fd) }
        udps[u.flow] = nil
    }
    private func open(_ kind: Int32, _ to: UInt32, _ port: UInt16) -> Int32? {
        let fd = socket(AF_INET, kind, 0)
        guard fd >= 0 else { return nil }
        _ = fcntl(fd, F_SETFL, O_NONBLOCK); _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
        var yes: Int32 = 1
        if kind == SOCK_STREAM {
            setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &yes, 4)      // the guest has gathered its bytes already
            // An idle connection, such as one to a database, says every minute that it is there: routers and VPNs forget it otherwise. One that is gone is given up after eleven, so a VPN or Wi-Fi may be away for some minutes.
            var idle: Int32 = 60, between: Int32 = 30, tries: Int32 = 20
            setsockopt(fd, SOL_SOCKET, SO_KEEPALIVE, &yes, 4); setsockopt(fd, IPPROTO_TCP, TCP_KEEPALIVE, &idle, 4)
            setsockopt(fd, IPPROTO_TCP, TCP_KEEPINTVL, &between, 4); setsockopt(fd, IPPROTO_TCP, TCP_KEEPCNT, &tries, 4)
        } else { var most: Int32 = 65535; setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &most, 4) }
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET); a.sin_port = port.bigEndian; a.sin_addr.s_addr = to.bigEndian
        let r = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        if r == 0 || errno == EINPROGRESS { return fd }
        Darwin.close(fd)
        return nil
    }

    // MARK: Names

    /// One question about one name. Only IPv4 addresses are given; for other kinds of records the answer is that there are none.
    private func name(_ flow: Flow, _ q: [UInt8]) {
        guard q.count >= 17, q[2] & 0xf8 == 0, q.u16(4) == 1 else { return }
        var at = 12, labels: [String] = []
        while at < q.count, q[at] != 0 {
            let n = Int(q[at])
            guard n < 64, at + 1 + n < q.count, q[at + 1..<at + 1 + n].allSatisfy({ $0 > 32 && $0 < 127 && $0 != 46 }) else { return }
            labels.append(String(decoding: q[at + 1..<at + 1 + n], as: UTF8.self)); at += 1 + n
        }
        guard at + 5 <= q.count, at < 12 + 255 else { return }
        let kind = q.u16(at + 1), question = q[12..<at + 5]
        func reply(_ code: UInt8, _ ips: [UInt32]) {
            var a = [q[0], q[1], 0x80 | q[2] & 1, 0x80 | code]
            a.add(UInt16(1)); a.add(UInt16(ips.count)); a.add(UInt32(0)); a += question
            for ip in ips { a.add(UInt16(0xc00c)); a.add(UInt16(1)); a.add(UInt16(1)); a.add(UInt32(60)); a.add(UInt16(4)); a.add(ip) }
            datagram(flow.to, flow.toPort, flow.from, flow.fromPort, a)
        }
        if labels.isEmpty { return reply(0, []) }
        _ = gate.ask(.name, ["name": labels.joined(separator: ".")]) { [self] answer in
            guard let ips = answer["ips"] as? [String] else { return reply(answer["ips"] is NSNull ? 3 : 2, []) }     // no such name, also when it is refused; or nobody could say just now
            if !ips.isEmpty { refusals = [:]; ips.compactMap(address).forEach(allow) }       // they are open now
            reply(0, kind == 1 ? Array(ips.compactMap(address).prefix(14)) : [])           // 14 fit into the smallest answer
        }
    }

    // MARK: TCP

    private enum Flag { static let fin: UInt8 = 1, syn: UInt8 = 2, rst: UInt8 = 4, psh: UInt8 = 8, ack: UInt8 = 16 }

    private func segment(_ f: Flow, _ flags: UInt8, seq: UInt32, ack: UInt32, window: Int, options: [UInt8] = [], data: (Ring, Int, Int)? = nil) -> Bool {
        let head = 20 + options.count, n = data?.2 ?? 0
        packet.put(34, f.toPort); packet.put(36, f.fromPort); packet.put(38, seq); packet.put(42, ack)
        packet[46] = UInt8(head / 4) << 4; packet[47] = flags; packet.put(48, UInt16(min(window, 65535))); packet.put(50, UInt32(0))
        for (i, o) in options.enumerated() { packet[54 + i] = o }
        if let (ring, from, n) = data {
            packet.withUnsafeMutableBytes { ring.copy(from, n, to: UnsafeMutableRawBufferPointer(rebasing: $0[(34 + head)...])) }
        }
        wrap(6, f.to, f.from, head + n, check: 16)
        return send(packet, 34 + head + n)
    }
    private func reset(_ f: Flow, seq: UInt32, ack: UInt32) { _ = segment(f, Flag.rst | Flag.ack, seq: seq, ack: ack, window: 0) }

    /// Sends from `next` on. Everything carries what we have received so far.
    private func put(_ t: Tcp, _ flags: UInt8, _ n: Int = 0) -> Bool {
        let from = Int(t.next &- t.unacked), window = t.out.room >> (t.scales ? 3 : 0)
        guard segment(t.flow, flags | Flag.ack, seq: t.next, ack: t.expected, window: window, data: n > 0 ? (t.into, from, n) : nil) else { return false }
        t.told = min(window, 65535) << (t.scales ? 3 : 0); t.ackDue = false
        if n > 0 || flags & Flag.fin != 0 {
            t.next &+= UInt32(n) + (flags & Flag.fin != 0 ? 1 : 0); t.sent = now(); restless = true
            if Int32(bitPattern: t.next &- t.top) > 0 { t.top = t.next }
        }
        return true
    }
    private func hello(_ t: Tcp) {
        var options: [UInt8] = [2, 4]; options.add(UInt16(mtu - 40))
        if t.scales { options += [1, 3, 3, 3] }
        _ = segment(t.flow, Flag.syn | Flag.ack, seq: t.unacked, ack: t.expected, window: min(t.out.room, 65535), options: options)
        t.told = 65535; t.next = t.unacked &+ 1; t.top = t.next; t.recover = t.next; t.sent = now(); restless = true
    }

    private func tcp(_ from: UInt32, _ to: UInt32, _ at: Int, _ end: Int) {
        let flow = Flow(from: from, fromPort: frame.u16(at), to: to, toPort: frame.u16(at + 2))
        let seq = frame.u32(at + 4), ack = frame.u32(at + 8), head = Int(frame[at + 12] >> 4) * 4, flags = frame[at + 13]
        guard head >= 20, at + head <= end else { return }
        let first = flags & (Flag.syn | Flag.ack | Flag.rst) == Flag.syn
        if let t = tcps[flow] {
            if !first { return known(t, seq, ack, flags, Int(frame.u16(at + 14)), at + head, end) }
            if t.expected == seq &+ 1, !t.known { if t.state == .open { hello(t) }; return }
            drop(t)                                      // the guest started again
        }
        if !first {
            if flags & Flag.rst == 0 { reset(flow, seq: flags & Flag.ack != 0 ? ack : 0, ack: seq &+ UInt32(end - at - head)) }
            return
        }
        if refused(to, flow.toPort, udp: false) { return reset(flow, seq: 0, ack: seq &+ 1) }
        guard room() else {
            if !told { told = true; gate.tell(["full": true]) }
            return
        }
        let t = Tcp(flow, seq)
        t.used = now(); t.window = Int(frame.u16(at + 14)); t.mss = min(536, mtu - 40)
        var i = at + 20
        while i < at + head, frame[i] != 0 {
            if frame[i] == 1 { i += 1; continue }
            guard i + 1 < at + head, frame[i + 1] >= 2, i + Int(frame[i + 1]) <= at + head else { break }
            if frame[i] == 2, frame[i + 1] == 4 { t.mss = max(64, min(Int(frame.u16(i + 2)), mtu - 40)) }
            if frame[i] == 3, frame[i + 1] == 3 { t.scales = true; t.scale = min(14, Int(frame[i + 2])) }
            i += Int(frame[i + 1])
        }
        let asked = gate.ask(allowed.contains(to) ? .known : .tcp, ["ip": text(to), "port": Int(flow.toPort)]) { [self] answer in
            guard tcps[flow] === t else { return }
            if answer["to"] == nil { remember(to, flow.toPort, udp: false) }
            guard let to = (answer["to"] as? String).flatMap(address), let fd = open(SOCK_STREAM, to, flow.toPort) else { return fail(t) }
            allow(flow.to)
            t.fd = fd; t.state = .connecting; t.writing = true; sockets[fd] = t
            watch(fd, EVFILT_WRITE, true)
        }
        if asked { tcps[flow] = t }
    }
    /// Makes room for a connection if there is none. One that was never established goes first, then one that is half closed. One in use stays, however long it is idle: rather the new one waits.
    private func room() -> Bool {
        guard tcps.count >= limits.tcp else { return true }
        let time = now(), order = { (t: Tcp) in (t.state == .open && t.known ? 1.0 : 0.0, t.used) }
        guard let t = tcps.values.filter({ !$0.established && time - $0.used > limits.young }).min(by: { order($0) < order($1) }) else { return false }
        fail(t)
        return true
    }
    /// Tells the guest that there is no such connection, or no longer.
    private func fail(_ t: Tcp) { reset(t.flow, seq: t.state == .open ? t.next : 0, ack: t.expected); drop(t) }
    private func drop(_ t: Tcp) {
        if t.fd >= 0 { sockets[t.fd] = nil; Darwin.close(t.fd) }
        t.fd = -1; tcps[t.flow] = nil
    }

    /// The guest goes on with a connection.
    private func known(_ t: Tcp, _ seq: UInt32, _ ack: UInt32, _ flags: UInt8, _ window: Int, _ at: Int, _ end: Int) {
        if flags & Flag.rst != 0 { if seq &- t.expected <= UInt32(Ring.most) { drop(t) }; return }
        guard t.state == .open, flags & Flag.ack != 0, flags & Flag.syn == 0 else { return }
        let size = window << t.scale, new = ack &- t.unacked
        if new > 0, new <= t.top &- t.unacked {
            var n = Int(new)
            if !t.known { t.known = true; n -= 1 }
            let data = min(n, t.into.count)
            t.into.drop(data)
            if n > data { t.finAcked = true }
            t.unacked = ack; t.tries = 0; t.same = 0; t.sent = now(); t.used = t.sent
            if Int32(bitPattern: t.next &- ack) < 0 { t.next = ack }
        } else if new == 0, at == end, flags & Flag.fin == 0, size == t.window, t.next != t.unacked, t.known {
            t.same += 1
            if t.same == 3, Int32(bitPattern: t.unacked &- t.recover) >= 0 { t.recover = t.top; t.next = t.unacked }     // something was lost: again from there
        }
        if t.window == 0, size > 0 { t.next = t.unacked; t.tries = 0 }        // room again: the try before did not count
        t.window = size
        let old = Int(Int32(bitPattern: t.expected &- seq)), fin = flags & Flag.fin != 0
        if at < end || fin || old != 0 { t.ackDue = true }
        if old >= 0, old <= end - at, !t.guestDone, at < end || fin {
            let data = at + old..<end, n = min(data.count, t.out.room)
            if n > 0 { frame.withUnsafeBytes { t.out.append(UnsafeRawBufferPointer(rebasing: $0[data.lowerBound..<data.lowerBound + n])) } }
            t.expected &+= UInt32(n)
            if n > 0 || fin { t.used = now() }
            if fin, n == data.count { t.expected &+= 1; t.guestDone = true }
        }
        touch(t)
    }

    /// Moves on what can move, in both directions.
    private func flush(_ t: Tcp) {
        guard t.state == .open else { return }
        while t.out.count > 0 {
            if t.out.drain(to: t.fd) > 0 { continue }
            if errno == EINTR { continue }
            guard errno == EAGAIN else { return fail(t) }
            break
        }
        if t.writing != (t.out.count > 0) { t.writing.toggle(); watch(t.fd, EVFILT_WRITE, t.writing) }
        if t.guestDone, t.out.count == 0, !t.shut { t.shut = true; shutdown(t.fd, SHUT_WR) }
        if !t.guestDone, min(t.out.room, t.scales ? Ring.most : 65535) - t.told >= (t.scales ? Ring.most / 4 : 16384) { t.ackDue = true }     // room again
        output(t)
        if t.ackDue { _ = put(t, 0) }
        if t.shut, t.finAcked { return drop(t) }
        let more = !t.hostDone && t.into.room > 0 && t.known
        if t.reading != more { t.reading = more; watch(t.fd, EVFILT_READ, more) }
    }
    private func output(_ t: Tcp) {
        guard t.known, !t.finAcked else { return }
        while true {
            let flight = Int(t.next &- t.unacked), left = t.into.count - flight, n = min(left, t.mss, t.window - flight)
            if left == 0, t.hostDone { if !put(t, Flag.fin) { stalled.append(t) }; return }
            if n <= 0 || (n < t.mss && n < left && flight > 0) { return }
            if full || !put(t, n == left ? Flag.psh : 0, n) { stalled.append(t); return }
        }
    }
    private func writable(_ t: Tcp) {
        if t.state == .connecting {
            var e: Int32 = 0, size = socklen_t(4)
            getsockopt(t.fd, SOL_SOCKET, SO_ERROR, &e, &size)
            guard e == 0 else { return fail(t) }
            var peer = sockaddr(), length = socklen_t(MemoryLayout<sockaddr>.size)
            guard getpeername(t.fd, &peer, &length) == 0 else { return }       // this event was for an earlier socket with this number
            t.state = .open; t.writing = false; watch(t.fd, EVFILT_WRITE, false)
            return hello(t)
        }
        touch(t)
    }
    private func readable(_ t: Tcp) {
        guard t.state == .open else { return }
        while t.into.room > 0 {
            let n = t.into.fill(from: t.fd)
            if n > 0 { t.used = now(); continue }
            if n == 0 { t.hostDone = true; t.used = now() } else if errno == EINTR { continue } else if errno != EAGAIN { return fail(t) }
            break
        }
        touch(t)
    }

    /// Repeats what got no answer, and forgets what is over.
    private func tick() {
        let time = now()
        restless = false
        for t in tcps.values where t.state == .open {
            if t.guestDone || t.hostDone, t.into.count == 0, t.out.count == 0, time - t.used > limits.halfClosed { fail(t); continue }
            guard t.restless else { continue }
            restless = true
            guard time - t.sent > min(5, 0.2 * Double(1 << min(t.tries, 5))) else { continue }
            t.tries += 1; t.sent = time
            if t.tries > 15, t.window > 0 || !t.known { fail(t); continue }
            t.next = t.unacked; t.recover = t.top
            if !t.known { hello(t) }
            else if t.window == 0, t.into.count > 0 { _ = put(t, Flag.psh, 1) }            // is there room again?
            else { touch(t) }
        }
        for u in udps.values where time - u.used > u.patience { drop(u) }
        for (key, p) in pieces where time - p.born > limits.pieces { pieces[key] = nil }
    }
}
