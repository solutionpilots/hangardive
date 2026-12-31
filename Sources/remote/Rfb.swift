// The protocol of VNC (RFC 6143), as much of it as this app needs. What comes in was written by another computer: every size is checked before it is used.
import CommonCrypto
import Foundation
import zlib

/// Packed pixels, blue in the lowest byte.
struct Canvas {
    private(set) var width = 0, height = 0
    private(set) var pixels: [UInt32] = []
    private(set) var changed = false
    static let most = 16384, area = 24_000_000      // a 6K display has 20 million

    static func fits(_ w: Int, _ h: Int) throws { guard w > 0, h > 0, w <= most, h <= most, w * h <= area else { throw Fail("server", "The screen of this computer has a size that HangarDive cannot use: \(w) by \(h).") } }
    mutating func resize(_ w: Int, _ h: Int) throws {
        try Self.fits(w, h)
        if w == width && h == height { return }
        width = w; height = h; pixels = [UInt32](repeating: 0, count: w * h); changed = true
    }
    func check(_ x: Int, _ y: Int, _ w: Int, _ h: Int) throws {
        guard x + w <= width, y + h <= height else { throw Fail("server", "The computer sent a part of the picture that lies outside its screen.") }
    }
    mutating func seen() { changed = false }
    /// One row of a rectangle that was checked. Many servers send again what has not changed.
    mutating func row(_ x: Int, _ y: Int, _ from: UnsafePointer<UInt32>, _ count: Int) {
        let at = y * width + x
        pixels.withUnsafeMutableBufferPointer { p in
            let to = p.baseAddress! + at
            if memcmp(to, from, count * 4) != 0 { memcpy(to, from, count * 4); changed = true }
        }
    }
    mutating func copy(_ sx: Int, _ sy: Int, _ x: Int, _ y: Int, _ w: Int, _ h: Int) {
        guard w > 0, h > 0 else { return }
        let width = width
        pixels.withUnsafeMutableBufferPointer { p in
            for i in 0..<h { let r = sy < y ? h - 1 - i : i; memmove(p.baseAddress! + (y + r) * width + x, p.baseAddress! + (sy + r) * width + sx, w * 4) }
        }
        changed = true
    }
}

/// Which pixels have come since the whole screen was asked for. Pixel by pixel, as a computer may send one half twice and the other never.
struct Cover {
    private var there: [UInt8] = [], width = 0
    private(set) var left = 0                                // so many are missing
    mutating func begin(_ w: Int, _ h: Int) { there = [UInt8](repeating: 0, count: w * h); width = w; left = w * h }
    mutating func end() { there = []; left = 0 }
    mutating func add(_ x: Int, _ y: Int, _ w: Int, _ h: Int) {
        guard left > 0, w > 0 else { return }
        there.withUnsafeMutableBufferPointer { p in for r in y..<(y + h) { let row = p.baseAddress! + r * width + x; for i in 0..<w where row[i] == 0 { row[i] = 1; left -= 1 } } }
    }
    /// A part of the screen was copied: the copy is as new as where it came from.
    mutating func copy(_ sx: Int, _ sy: Int, _ x: Int, _ y: Int, _ w: Int, _ h: Int) {
        guard left > 0, w > 0 else { return }
        there.withUnsafeMutableBufferPointer { p in
            for i in 0..<h {
                let r = sy < y ? h - 1 - i : i, to = p.baseAddress! + (y + r) * width + x
                for i in 0..<w where to[i] == 0 { left -= 1 }
                memmove(to, p.baseAddress! + (sy + r) * width + sx, w)
                for i in 0..<w where to[i] == 0 { left += 1 }
            }
        }
    }
}

private let unreadable = Fail("server", "The computer sent a picture that cannot be read.")
/// The packed bytes of a rectangle, unpacked only as far as they are asked for, so that a small message cannot fill the memory. One zlib stream for the whole connection, as ZRLE wants it.
final class Unpacker {
    private var z = z_stream()
    private let line: Line
    private var packed: [UInt8] = [], used = 0, left = 0, full = false
    private var out = [UInt8](repeating: 0, count: 1 << 16), at = 0, end = 0
    private(set) var made = 0                                // so many bytes came out of this rectangle
    init(_ line: Line) throws { self.line = line; guard inflateInit_(&z, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw Fail("server", "The picture cannot be unpacked.") } }
    deinit { inflateEnd(&z) }

    func begin(_ count: Int) { left = count; packed = []; used = 0; at = 0; end = 0; made = 0; full = false }
    /// False: there is nothing left of this rectangle.
    private func fill() throws -> Bool {
        while true {
            if used == packed.count && !full {
                guard left > 0 else { return false }
                packed = try line.read(min(left, 1 << 16)); left -= packed.count; used = 0
            }
            let before = used
            let (n, state): (Int, Int32) = packed.withUnsafeMutableBufferPointer { p in out.withUnsafeMutableBufferPointer { o in
                z.next_in = p.baseAddress.map { $0 + used }; z.avail_in = UInt32(p.count - used)
                z.next_out = o.baseAddress; z.avail_out = UInt32(o.count)
                let state = inflate(&z, Z_SYNC_FLUSH)
                used = p.count - Int(z.avail_in)
                return (o.count - Int(z.avail_out), state)
            } }
            z.next_in = nil; z.avail_in = 0
            guard state == Z_OK || state == Z_BUF_ERROR, n > 0 || full || used > before else { throw unreadable }
            full = n == out.count
            if n > 0 { at = 0; end = n; made += n; return true }
        }
    }
    func one() throws -> Int {
        if at == end { guard try fill() else { throw unreadable } }
        at += 1
        return Int(out[at - 1])
    }
    func pixel() throws -> UInt32 {
        if end - at < 3 { let b = try one(), g = try one(), r = try one(); return UInt32(b | g << 8 | r << 16) }
        at += 3
        return UInt32(out[at - 3]) | UInt32(out[at - 2]) << 8 | UInt32(out[at - 1]) << 16
    }
    func run() throws -> Int { var n = 1; while true { let b = try one(); n += b; if b != 255 { return n }; guard n <= 4096 else { throw unreadable } } }
    /// What is left still belongs to the stream, though nothing is drawn from it.
    func finish() throws { var over = end - at; while try fill() { over += end; guard over <= 1 << 16 else { throw unreadable } }; at = end }
}

enum Zrle {
    static func most(_ w: Int, _ h: Int) -> Int { w * h * 4 + ((w + 63) / 64) * ((h + 63) / 64) * 400 }
    static func draw(_ b: Unpacker, _ x: Int, _ y: Int, _ w: Int, _ h: Int, _ canvas: inout Canvas) throws {
        let bad = unreadable
        var tile = [UInt32](repeating: 0, count: 64 * 64)
        for ty in stride(from: 0, to: h, by: 64) {
            for tx in stride(from: 0, to: w, by: 64) {
                let tw = min(64, w - tx), th = min(64, h - ty), count = tw * th, kind = try b.one()
                switch kind {
                case 0: for i in 0..<count { tile[i] = try b.pixel() }
                case 1: let c = try b.pixel(); for i in 0..<count { tile[i] = c }
                case 2...16:
                    var colours: [UInt32] = []; for _ in 0..<kind { colours.append(try b.pixel()) }
                    let bits = kind == 2 ? 1 : kind <= 4 ? 2 : 4
                    for r in 0..<th {
                        var left = 0, byte = 0
                        for c in 0..<tw {
                            if left == 0 { byte = try b.one(); left = 8 }
                            left -= bits
                            let i = byte >> left & (1 << bits - 1)
                            guard i < kind else { throw bad }
                            tile[r * tw + c] = colours[i]
                        }
                    }
                case 128:
                    var i = 0
                    while i < count { let c = try b.pixel(), n = try b.run(); guard i + n <= count else { throw bad }; for k in i..<(i + n) { tile[k] = c }; i += n }
                case 130...255:
                    var colours: [UInt32] = []; for _ in 0..<(kind - 128) { colours.append(try b.pixel()) }
                    var i = 0
                    while i < count {
                        let c = try b.one(), n = c & 128 != 0 ? try b.run() : 1
                        guard c & 127 < colours.count, i + n <= count else { throw bad }
                        for k in i..<(i + n) { tile[k] = colours[c & 127] }
                        i += n
                    }
                default: throw bad
                }
                tile.withUnsafeBufferPointer { t in for r in 0..<th { canvas.row(x + tx, y + ty + r, t.baseAddress! + r * tw, tw) } }
            }
        }
        try b.finish()
    }
}

enum Secret {
    static let kinds: [Int: String] = [1: "no password at all", 2: "VNC password", 5: "RA2", 6: "RA2ne", 13: "RealVNC RSA-AES", 16: "Tight", 17: "UltraVNC", 18: "TLS", 19: "VeNCrypt", 20: "SASL", 22: "xvp", 30: "a Mac account", 33: "a Mac account", 35: "a Mac account", 36: "a Mac account", 113: "MS-Logon", 129: "RSA-AES-256"]
    static func name(_ kind: Int) -> String { kinds[kind].map { "\($0) (\(kind))" } ?? "number \(kind)" }
    /// The 16 bytes of the computer, encrypted with the password. VNC turns the bits of each byte of the key round and uses 8 characters at most.
    static func answer(_ challenge: [UInt8], _ password: String) -> [UInt8] {
        var key = Array(password.utf8.prefix(8)); key += [UInt8](repeating: 0, count: 8 - key.count)
        for i in 0..<8 {                                     // in small parts: an older compiler gives up on one expression for it
            var turned: UInt8 = 0, rest: UInt8 = key[i]
            for _ in 0..<8 { turned = (turned << 1) | (rest & 1); rest >>= 1 }
            key[i] = turned
        }
        var out = [UInt8](repeating: 0, count: 16), n = 0
        CCCrypt(CCOperation(kCCEncrypt), CCAlgorithm(kCCAlgorithmDES), CCOptions(kCCOptionECBMode), key, 8, nil, challenge, 16, &out, 16, &n)
        return out
    }
}

/// The client side of one connection.
final class Rfb {
    let line: Line
    private(set) var canvas = Canvas()
    private let unpacker: Unpacker
    /// Told at once when the size of the screen changes, before anything else is read.
    var resized: (Int, Int) -> Void = { _, _ in }
    /// True: a message has begun to come, and nothing of it was read yet. False: it was none with a picture, and it is over. After a picture whoever called `update` knows that.
    var receiving: (Bool) -> Void = { _ in }
    /// When the last picture that has come was asked for: it shows the screen as it was after that. One request gets one answer at most, so the first answer that comes belongs to the first request, or to a later one.
    private(set) var asked = ContinuousClock.now
    private var requests: [ContinuousClock.Instant] = []     // those without an answer, under `wishes`
    private var cover = Cover(), wish = 0, serving = 0
    private let wishes = NSLock()
    /// Every wish up to this number has got its whole new screen.
    private(set) var granted = 0
    private var work = 0, room = 0                           // what one update has cost so far, and the largest screen in it
    /// The screen is new or has another size, and it is not all there yet.
    private(set) var owed = false
    private var coming = false                               // the first part of it is there
    private var resizedNow = false                           // in this update, perhaps there and back again
    private var others = (count: 0, bytes: 0)                // messages without a picture, since the last one with it
    init(_ line: Line) throws { self.line = line; unpacker = try Unpacker(line) }

    /// Words of the other computer, for the person: short and without control characters.
    private func reason() -> String {
        guard let n = try? line.u32(), n > 0, n <= 65536, let b = try? line.read(n) else { return "" }
        let t = String(decoding: b, as: UTF8.self).unicodeScalars.filter { $0.value >= 32 && !(127...159).contains($0.value) && $0.properties.generalCategory != .format }
        return String(String.UnicodeScalarView(t)).trimmingCharacters(in: .whitespaces).prefix(160).description
    }
    private func says(_ r: String) -> String { r.isEmpty ? "" : " It says: “\(r)”" }

    func greet(_ password: String) throws {
        line.within(20, "What answers there does not go on as a VNC server does.")
        let hello = String(decoding: try line.read(12), as: UTF8.self)
        guard let m = hello.wholeMatch(of: #/RFB (\d{3})\.(\d{3})\n/#), let major = Int(m.1), let minor = Int(m.2), major >= 3 else { throw Fail("server", "What answers there is not a VNC server.") }
        let v = major > 3 || minor >= 8 ? 8 : minor == 7 ? 7 : 3
        try line.write(Array("RFB 003.00\(v)\n".utf8))
        var kinds: [Int]
        if v == 3 { let k = try line.u32(); kinds = k == 0 ? [] : [k] }
        else { kinds = try line.read(try line.u8()).map(Int.init) }
        if kinds.isEmpty { throw Fail("refused", "The computer refused the connection.\(says(reason()))") }
        guard kinds.contains(2) else {
            throw Fail("security", kinds == [1] ? "This computer lets everybody in without a password. HangarDive does not connect to it. Set a VNC password there."
                : "This computer does not offer the classic VNC password, the only way HangarDive can sign in. It offers: \(kinds.prefix(12).map(Secret.name).joined(separator: ", ")).")
        }
        if v > 3 { try line.write([2]) }
        try line.write(Secret.answer(try line.read(16), password))
        if try line.u32() != 0 {
            let r = v == 8 ? reason() : ""
            throw Fail("password", r.range(of: "too many", options: .caseInsensitive) != nil ? "The computer refused, because there were too many tries. Wait a little.\(says(r))" : "The password is wrong. A VNC password often counts only up to its 8th character.")
        }
        try line.write([1])                                 // others may be connected, too
        let w = try line.u16(), h = try line.u16()
        try line.skip(16)
        let name = try line.u32()
        guard name <= 1 << 20 else { throw Fail("server", "What answers there does not go on as a VNC server does.") }
        try line.skip(name)
        try canvas.resize(w, h)
        // 32 bits, 8 for each colour, blue first in memory. Then: ZRLE, CopyRect, Raw, and a new size of the screen. No clipboard, no sound, no drawn pointer.
        try line.write([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0])
        let ways = [16, 1, 0, -223]
        try line.write([2, 0] + big16(ways.count) + ways.flatMap { big32($0 & 0xffff_ffff) })
        try demand()
    }
    private func ask(all: Bool, _ w: Int, _ h: Int) throws { wishes.lock(); requests.append(.now); wishes.unlock(); try line.write([3, all ? 0 : 1, 0, 0, 0, 0] + big16(w) + big16(h)) }
    private func demand() throws { owed = true; coming = false; cover.begin(canvas.width, canvas.height); line.within(20, "The computer does not send its screen."); try ask(all: true, canvas.width, canvas.height) }
    /// From another thread: the whole screen once more. Counts only what comes in updates that begin after this. The number goes into `granted` once all of it is there.
    func again(_ w: Int, _ h: Int) throws -> Int { wishes.lock(); wish += 1; let mine = wish; wishes.unlock(); try ask(all: true, w, h); return mine }

    /// Reads up to the end of the next update. True: something looks different. It may take long until a message begins, but not until it ends.
    func update() throws -> Bool {
        while true {
            if !owed { line.within(nil) }
            let since = ContinuousClock.now
            _ = try line.read(1, MSG_PEEK); receiving(true)
            let kind = try line.u8()
            if !owed { line.within(30, "The computer stopped in the middle of a picture.") }
            if kind == 0 {
                others = (0, 0); work = 0; room = canvas.width * canvas.height
                wishes.lock()
                let wanted = wish
                // Many servers answer several requests with one picture. After a second without anything only the last of those from before can still be open.
                if since.duration(to: .now) > .seconds(1) { while requests.count > 1, requests[1] <= since { requests.removeFirst() } }
                if !requests.isEmpty { asked = requests.removeFirst() }
                wishes.unlock()
                if wanted != serving { serving = wanted; cover.begin(canvas.width, canvas.height) }
                _ = try line.u8()
                let n = try line.u16(); resizedNow = false
                // Time for the whole screen, once. An answer without anything in it, or many small ones, win no more.
                if owed && !coming && n > 0 { coming = true; line.within(30, "The computer stopped in the middle of a picture.") }
                for _ in 0..<n { try rectangle() }
                if resizedNow { try demand() } else { try ask(all: false, canvas.width, canvas.height) }
                if cover.left == 0 { owed = false; granted = serving; cover.end() }
                let changed = canvas.changed
                canvas.seen()
                return changed
            }
            var size = 0
            switch kind {
            case 1: _ = try line.read(3); size = try line.u16() * 6
            case 2: break
            case 3: _ = try line.read(3); size = try line.u32()      // its clipboard: read and forgotten
            default: throw Fail("server", "The computer sent something that HangarDive does not know.")
            }
            others.count += 1; others.bytes += size
            guard others.bytes <= 64 << 20, others.count <= 100_000 else { throw Fail("server", "The computer sent something that HangarDive does not know.") }
            try line.skip(size); receiving(false)
        }
    }

    /// One update may draw the screen a few times over, and not thousands of times.
    private func costs(_ n: Int) throws { work += n; guard work <= 8 * max(room, 1 << 20) else { throw Fail("server", "The computer sent far too much for one picture.") } }
    private func rectangle() throws {
        let x = try line.u16(), y = try line.u16(), w = try line.u16(), h = try line.u16(), kind = Int32(truncatingIfNeeded: try line.u32())
        if kind == -223 {
            if w == canvas.width && h == canvas.height { return }
            try Canvas.fits(w, h)
            room = max(room, w * h)
            try costs(w * h)
            resized(w, h)                                    // first: from now on nothing may go out for the old one
            try canvas.resize(w, h)
            resizedNow = true; cover.end()
            return
        }
        try canvas.check(x, y, w, h)
        try costs(w * h + 64)
        switch kind {
        case 0:
            guard w > 0 else { return }
            for r in 0..<h {
                let b = try line.read(w * 4)
                let p = [UInt32](unsafeUninitializedCapacity: w) { to, n in b.withUnsafeBytes { from in for i in 0..<w { to[i] = from.loadUnaligned(fromByteOffset: i * 4, as: UInt32.self) & 0xff_ffff } }; n = w }
                p.withUnsafeBufferPointer { canvas.row(x, y + r, $0.baseAddress!, w) }
            }
            cover.add(x, y, w, h)
        case 1:
            let sx = try line.u16(), sy = try line.u16()
            try canvas.check(sx, sy, w, h)
            canvas.copy(sx, sy, x, y, w, h); cover.copy(sx, sy, x, y, w, h)
        case 16:
            let n = try line.u32()
            guard n <= Zrle.most(w, h) + 65536 else { throw unreadable }
            try costs(n / 4)
            unpacker.begin(n)
            try Zrle.draw(unpacker, x, y, w, h, &canvas)
            try costs(unpacker.made / 4); cover.add(x, y, w, h)
        default: throw Fail("server", "The computer sends its picture in a way that HangarDive does not know (\(kind)).")
        }
    }
}
