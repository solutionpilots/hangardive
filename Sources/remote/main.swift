// Controls another computer over VNC. One process for one connection; the app talks to it on descriptor 3, in the same way as to the helper of a virtual machine.
// The first request is "connect" with the address and the password, so neither ever stands in the arguments, which every program can read.
import Accelerate
import Foundation
import ImageIO
import UniformTypeIdentifiers

private struct Request: Decodable {
    let id: UInt32
    let command: String
    var events: [Action]?
    var after: UInt32?
    var waitMs, width, height, port: Int?
    var host, password: String?
    var held: Held?
    var on: UInt32?                                          // the picture an input is meant for
    var fresh, local: Bool?
    var maybe: [Action]?                                     // with "release": what a helper was sent that ended without a word, as events of a screen of width and height
    enum CodingKeys: String, CodingKey { case id, command = "do", events, after, waitMs, width, height, port, host, password, held, on, fresh, local, maybe }
}

private enum Wire {
    private static let lock = NSLock()
    static func read(_ count: Int) -> Data? {
        var data = Data(count: count), at = 0
        while at < count {
            let n = data.withUnsafeMutableBytes { Darwin.read(3, $0.baseAddress! + at, count - at) }
            if n < 0 && errno == EINTR { continue }
            guard n > 0 else { return nil }
            at += n
        }
        return data
    }
    static func write(_ kind: UInt8, _ body: Data) {
        let packet = Data(big32(body.count + 1)) + [kind] + body
        lock.lock()
        defer { lock.unlock() }
        var at = 0
        while at < packet.count {
            let n = packet.withUnsafeBytes { Darwin.write(3, $0.baseAddress! + at, packet.count - at) }
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { return }                             // the app is gone, and the reader notices it
            at += n
        }
    }
    static func json(_ object: [String: Any]) { write(74, try! JSONSerialization.data(withJSONObject: object)) }
    static func no(_ id: UInt32, _ e: Error, partial: Bool = false) {
        var reply: [String: Any] = ["id": id, "ok": false, "why": String(describing: e)]
        if let f = e as? Fail { reply["code"] = f.code }
        if partial { reply["partial"] = true }
        json(reply)
    }
}

/// Large screens are made smaller, as no model looks at more. The app only ever sees this size.
private func fitting(_ w: Int, _ h: Int) -> (Int, Int) {
    let s = min(1, 1920 / Double(w), 1200 / Double(h))
    return s == 1 ? (w, h) : (max(1, Int((Double(w) * s).rounded())), max(1, Int((Double(h) * s).rounded())))
}

private final class Remote {
    private let rfb: Rfb, hand: Hand
    private let state = NSCondition()
    // Under `state`: the newest whole picture, and the size the screen has right now.
    private var shown: Canvas, seq: UInt32 = 0, size: (Int, Int), granted = 0, stop = 0, ending = false, lost = false
    // The first picture of the screen as it is laid out now. nil: it has just got another size, and nobody has seen it yet. Nothing goes out for an older one.
    private var layout: UInt32? = 1
    // How long the screen is known to be as in `shown`. While a message is on its way it may look different by now.
    private var receiving = false, known = ContinuousClock.now
    // A new size waits until the message on its way is out, and no input meant for the old one follows it. `aim`: the layout of the input on its way, nil for letting go, which always may. Only `inputs` changes it.
    private let gate = NSLock()
    private var aim: UInt32?
    private var sent = false                                 // something of the input on its way has gone out
    private let drawing = NSLock()
    private var jpeg: (seq: UInt32, data: Data, width: Int, height: Int)?, told = (0, 0)
    private let inputs = DispatchQueue(label: "inputs"), pictures = DispatchQueue(label: "pictures", attributes: .concurrent)

    init(_ r: Request) throws {
        guard let host = r.host, let port = r.port, let password = r.password, (1...65535).contains(port) else { throw Fail("input", "Missing address.") }
        let line = try Line.open(host, port)
        try Here.check(line, port, local: r.local ?? false)
        rfb = try Rfb(line)
        try rfb.greet(password)
        repeat { _ = try rfb.update() } while rfb.owed      // the first whole picture
        var out: ((Int, Int) -> [UInt8]) throws -> Void = { _ in }
        hand = Hand { try out($0) }
        shown = rfb.canvas; seq = 1; size = (shown.width, shown.height)
        out = { [unowned self] message in
            gate.lock(); defer { gate.unlock() }
            state.lock(); let now = layout, (w, h) = size; state.unlock()
            if let aim, aim != now { throw Resized() }
            sent = true
            try rfb.line.write(message(w, h))
        }
        line.ending = { [unowned self] in isEnding() }
        rfb.receiving = { [unowned self] on in state.lock(); receiving = on; state.unlock() }
        rfb.resized = { [unowned self] w, h in gate.lock(); defer { gate.unlock() }; state.lock(); size = (w, h); layout = nil; state.broadcast(); state.unlock() }
    }

    func start() {
        Thread.detachNewThread { [self] in
            do {
                while true {
                    let began = ContinuousClock.now, changed = try rfb.update()
                    let c = rfb.canvas
                    state.lock()
                    granted = rfb.granted; receiving = false
                    if !rfb.owed { known = max(known, rfb.asked) }
                    // Right after a new size the picture is empty, or there only in part. It is shown once all of it has come.
                    if !rfb.owed, changed || layout == nil { shown = c; seq &+= 1; if layout == nil { layout = seq } }
                    state.broadcast()
                    state.unlock()
                    // A film on the other screen must not fill the network: 30 pictures a second are enough.
                    let spent = ContinuousClock.now - began
                    if spent < .milliseconds(33) { usleep(UInt32(max(0, 33 - Int(spent / .milliseconds(1)))) * 1000) }
                }
            } catch { drop(error) }
        }
    }

    /// The connection is gone. What was still pressed goes along, so that the next connection can let it go.
    private func drop(_ e: Error) {
        state.lock()
        let first = !lost && !ending
        lost = true
        state.broadcast()
        state.unlock()
        guard first else { return }                          // during Stop `end` closes it, once the keys are let go
        rfb.line.close()
        inputs.async { [self] in                             // after the step on its way has its answer
            let held = (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(hand.open))) ?? [:]
            Wire.json(["event": "dropped", "why": String(describing: e), "held": held])
            // Not gone at once: a request of the app that then finds nobody would throw away the message above before it is read. The app closes its end once it has read it.
            shutdown(3, SHUT_WR)
            DispatchQueue.global().asyncAfter(deadline: .now() + 5) { exit(1) }
        }
    }

    func handle(_ r: Request) {
        switch r.command {
        case "frame": pictures.async { self.frame(r) }
        case "input": state.lock(); let mine = stop; state.unlock(); inputs.async { self.input(r, mine) }
        case "release":
            state.lock(); stop += 1; state.broadcast(); state.unlock()
            inputs.async { [self] in
                do {
                    if let held = r.held { try hand.take(held) }
                    if let maybe = r.maybe, let w = r.width, let h = r.height, w > 0, h > 0 { state.lock(); let s = size; state.unlock(); try hand.free(maybe, Double(s.0) / Double(w), Double(s.1) / Double(h)) }
                    try hand.release()
                    try land()
                    Wire.json(["id": r.id, "ok": true])
                } catch { Wire.no(r.id, error); if !(error is Cancelled) { drop(error) } }
            }
        default: Wire.no(r.id, Fail("input", "Unknown command."))
        }
    }

    private func isEnding() -> Bool { state.lock(); defer { state.unlock() }; return ending }
    private func isLost() -> Bool { state.lock(); defer { state.unlock() }; return lost }
    /// Waits until the other side has everything. A line that is lost has nothing left to send either, so that alone says nothing. Stop does not wait for that, and it is no lost connection either: `end` still needs it, to let go of the keys.
    private func land() throws {
        guard rfb.line.arrived(within: 5000, unless: { isEnding() || isLost() }), !isLost() else { throw isEnding() ? Cancelled() : Fail("lost", "The connection to the computer was lost.") }
        hand.landed()
    }

    /// Asks for the whole screen as it is now. Twice, as the first answer may have been on its way already.
    private func renew() -> Bool {
        let end = Date(timeIntervalSinceNow: 5)
        for _ in 0..<2 {
            state.lock(); let (w, h) = size; state.unlock()
            guard let need = try? rfb.again(w, h) else { return false }
            state.lock()
            while !lost, !ending, granted < need || layout == nil, Date() < end { state.wait(until: end) }
            let ok = granted >= need && layout != nil
            state.unlock()
            guard ok else { return false }
        }
        return true
    }

    /// Under `state`: with nothing on its way, the picture is true up to now.
    private func confirm() { let now = ContinuousClock.now; if !receiving, layout != nil, rfb.line.silent { known = now } }      // the time first: something may come while it looks

    private func frame(_ r: Request) {
        let came = ContinuousClock.now
        if r.fresh == true, !renew() { return Wire.no(r.id, Fail("server", "The computer does not send a new picture, so HangarDive cannot check that it is not this Mac.")) }
        let end = Date(timeIntervalSinceNow: Double(min(60_000, max(0, r.waitMs ?? 0))) / 1000)
        state.lock()
        confirm()
        while !lost, !ending, r.after == seq, Date() < end { state.wait(until: end) }
        confirm()
        let canvas = shown, n = seq, gone = lost, old = max(0, Int(((came - known) / .milliseconds(1)).rounded(.up)))
        state.unlock()
        if gone { return Wire.no(r.id, Fail("lost", "The connection to the computer was lost.")) }
        drawing.lock()
        defer { drawing.unlock() }
        // Several may wait for the same picture. An older one is not drawn again after a newer one.
        if jpeg == nil || Int32(bitPattern: n &- jpeg!.seq) > 0 {
            guard let (data, w, h) = Self.draw(canvas) else { return Wire.no(r.id, Fail("server", "The picture of the computer cannot be shown.")) }
            jpeg = (n, data, w, h)
        }
        let j = jpeg!
        if told != (j.width, j.height) { told = (j.width, j.height); Wire.json(["event": "size", "width": j.width, "height": j.height]) }
        Wire.write(80, Data(big32(Int(r.id)) + big32(Int(j.seq)) + big32(old)) + j.data)
    }

    private static func draw(_ c: Canvas) -> (Data, Int, Int)? {
        let (w, h) = fitting(c.width, c.height)
        var pixels = c.pixels
        if (w, h) != (c.width, c.height) {
            var small = [UInt32](repeating: 0, count: w * h)
            let ok = pixels.withUnsafeBytes { from in small.withUnsafeMutableBytes { to in     // only read, so that no copy of the large one is made
                var a = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: from.baseAddress!), height: vImagePixelCount(c.height), width: vImagePixelCount(c.width), rowBytes: c.width * 4)
                var b = vImage_Buffer(data: to.baseAddress, height: vImagePixelCount(h), width: vImagePixelCount(w), rowBytes: w * 4)
                return vImageScale_ARGB8888(&a, &b, nil, vImage_Flags(kvImageHighQualityResampling)) == kvImageNoError
            } }
            guard ok else { return nil }
            pixels = small
        }
        let data = pixels.withUnsafeBytes { Data($0) }, out = NSMutableData()
        let format = CGBitmapInfo.byteOrder32Little.union(.init(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue))
        guard let from = CGDataProvider(data: data as CFData),
              let image = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: format, provider: from, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
              let to = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(to, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        return CGImageDestinationFinalize(to) ? (out as Data, w, h) : nil
    }

    private struct Resized: Error, CustomStringConvertible { let description = "The screen size changed." }
    private struct Cancelled: Error, CustomStringConvertible { let description = "Input was cancelled." }

    private func input(_ r: Request, _ mine: Int) {
        sent = false
        func now() throws -> (Int, Int) { state.lock(); defer { state.unlock() }; if lost { throw Fail("lost", "The connection to the computer was lost.") }; if ending || stop != mine { throw Cancelled() }; return size }
        do {
            guard let events = r.events, let w = r.width, let h = r.height else { throw Fail("input", "Missing input.") }
            func full() throws -> (Int, Int) {
                let s = try now()
                state.lock(); let first = layout; state.unlock()
                guard let first, r.on.map({ $0 >= first }) ?? true, fitting(s.0, s.1) == (w, h) else { throw Resized() }
                return s
            }
            _ = try full()
            state.lock(); aim = layout ?? 0; state.unlock()    // 0 is none
            defer { aim = nil }
            try Hand.check(events, w, h)
            for e in events {
                _ = try now()
                switch e.t {
                case "text":
                    let shift = hand.isDown("shift")
                    for c in e.text! { _ = try full(); try hand.type(c); usleep(2000) }
                    try hand.key("shift", shift)
                case "key": _ = try full(); try hand.key(e.key!.lowercased(), e.down!); usleep(2000)
                case "pause":
                    let end = Date(timeIntervalSinceNow: Double(e.ms!) / 1000)
                    state.lock(); while !lost, !ending, stop == mine, Date() < end { state.wait(until: end) }; state.unlock()
                    _ = try now()
                default:
                    let s = try full(), x = Int((Double(e.x!) + 0.5) * Double(s.0) / Double(w)), y = Int((Double(e.y!) + 0.5) * Double(s.1) / Double(h))
                    if e.t == "down" || e.t == "up" { try hand.button(e.button!, e.t == "down", x, y); continue }
                    try hand.move(x, y)
                    if e.t == "wheel" { try hand.wheel(e.dx!, e.dy!) { _ = try full(); usleep(5000) } }
                }
            }
            try land()
            Wire.json(["id": r.id, "ok": true])
        } catch {
            let part = sent
            if error is Resized { try? hand.release() }
            if error is Resized && part { Wire.no(r.id, Fail("partial", "The screen size changed after part of the input was sent."), partial: true) } else { Wire.no(r.id, error) }
            if let f = error as? Fail, f.code == "lost" { drop(error) }
        }
    }

    /// The app has closed its end, for Stop or because it is gone. Nothing stays pressed on the other computer, which keeps running.
    func end() -> Never {
        state.lock(); ending = true; let dead = lost; state.broadcast(); state.unlock()
        let done = DispatchSemaphore(value: 0)
        inputs.async { if !dead { try? self.hand.release(); _ = self.rfb.line.arrived(within: 1000, unless: self.isLost) }; done.signal() }      // over a lost connection nothing can be let go
        _ = done.wait(timeout: .now() + 7)                   // also a write that is stuck may still come through
        rfb.line.close()
        exit(0)
    }
}

signal(SIGPIPE, SIG_IGN)
private var remote: Remote?
private var connecting = false
private let turn = NSLock()

Thread.detachNewThread {
    while let head = Wire.read(4) {
        let n = head.reduce(0) { $0 << 8 | Int($1) }
        guard n > 1, n <= 1 << 20, let packet = Wire.read(n), packet.first == 74, let r = try? JSONDecoder().decode(Request.self, from: packet.dropFirst()) else { break }
        turn.lock(); let now = remote; turn.unlock()
        if let now { now.handle(r); continue }
        guard r.command == "connect", !connecting else { Wire.no(r.id, Fail("input", "Not connected.")); continue }
        connecting = true
        // On a thread of its own: an app that is gone meanwhile is noticed here.
        Thread.detachNewThread {
            do {
                let made = try Remote(r)
                turn.lock(); remote = made; turn.unlock()
                made.start()
                Wire.json(["id": r.id, "ok": true])
            } catch { Wire.no(r.id, error); exit(1) }
        }
    }
    turn.lock(); let last = remote; turn.unlock()
    last?.end()
    exit(0)
}
dispatchMain()
