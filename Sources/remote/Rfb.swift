// The protocol of VNC (RFC 6143), as much of it as this app needs. What comes in was written by another computer: every size is checked before it is used.
import CommonCrypto
import Foundation
import zlib

/// Packed pixels, blue in the lowest byte.
struct Canvas {
    private(set) var width = 0, height = 0
    private(set) var pixels: [UInt32] = []
    private(set) var changed = false
    static let most = 16384, area = 40_000_000

    mutating func resize(_ w: Int, _ h: Int) throws {
        guard w > 0, h > 0, w <= Self.most, h <= Self.most, w * h <= Self.area else { throw Fail("server", "The screen of this computer has a size that HangarDive cannot use: \(w) by \(h).") }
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

/// One zlib stream for the whole connection, as ZRLE wants it.
final class Unpacker {
    private var z = z_stream()
    init() throws { guard inflateInit_(&z, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw Fail("server", "The picture cannot be unpacked.") } }
    deinit { inflateEnd(&z) }
    func unpack(_ packed: [UInt8], most: Int) throws -> [UInt8] {
        var input = packed, out: [UInt8] = [], piece = [UInt8](repeating: 0, count: 1 << 16)
        try input.withUnsafeMutableBufferPointer { p in
            z.next_in = p.baseAddress; z.avail_in = UInt32(p.count)
            while true {
                let (n, state): (Int, Int32) = piece.withUnsafeMutableBufferPointer { o in
                    z.next_out = o.baseAddress; z.avail_out = UInt32(o.count)
                    let state = inflate(&z, Z_SYNC_FLUSH)
                    return (o.count - Int(z.avail_out), state)
                }
                guard state == Z_OK || state == Z_BUF_ERROR, out.count + n <= most else { throw Fail("server", "The computer sent a picture that cannot be read.") }
                out.append(contentsOf: piece[..<n])
                if n < 1 << 16 { break }
            }
            z.next_in = nil; z.avail_in = 0
        }
        return out
    }
}

/// Reads bytes that are there already.
private struct Bytes {
    let all: [UInt8]; var at = 0
    init(_ all: [UInt8]) { self.all = all }
    mutating func one() throws -> Int { guard at < all.count else { throw Fail("server", "The computer sent a picture that cannot be read.") }; at += 1; return Int(all[at - 1]) }
    mutating func pixel() throws -> UInt32 { guard at + 3 <= all.count else { throw Fail("server", "The computer sent a picture that cannot be read.") }; at += 3; return UInt32(all[at - 3]) | UInt32(all[at - 2]) << 8 | UInt32(all[at - 1]) << 16 }
    mutating func run() throws -> Int { var n = 1; while true { let b = try one(); n += b; if b != 255 { return n }; guard n <= 4096 else { throw Fail("server", "The computer sent a picture that cannot be read.") } } }
}

enum Zrle {
    static func most(_ w: Int, _ h: Int) -> Int { w * h * 4 + ((w + 63) / 64) * ((h + 63) / 64) * 400 }
    static func draw(_ data: [UInt8], _ x: Int, _ y: Int, _ w: Int, _ h: Int, _ canvas: inout Canvas) throws {
        let bad = Fail("server", "The computer sent a picture that cannot be read.")
        var b = Bytes(data), tile = [UInt32](repeating: 0, count: 64 * 64)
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
    }
}

enum Secret {
    static let kinds: [Int: String] = [1: "no password at all", 2: "VNC password", 5: "RA2", 6: "RA2ne", 13: "RealVNC RSA-AES", 16: "Tight", 17: "UltraVNC", 18: "TLS", 19: "VeNCrypt", 20: "SASL", 22: "xvp", 30: "a Mac account", 33: "a Mac account", 35: "a Mac account", 36: "a Mac account", 113: "MS-Logon", 129: "RSA-AES-256"]
    static func name(_ kind: Int) -> String { kinds[kind].map { "\($0) (\(kind))" } ?? "number \(kind)" }
    /// The 16 bytes of the computer, encrypted with the password. VNC turns the bits of each byte of the key round and uses 8 characters at most.
    static func answer(_ challenge: [UInt8], _ password: String) -> [UInt8] {
        var key = Array(password.utf8.prefix(8)); key += [UInt8](repeating: 0, count: 8 - key.count)
        key = key.map { b in (0..<8).reduce(UInt8(0)) { $0 | (b >> UInt8($1) & 1) << UInt8(7 - $1) } }
        var out = [UInt8](repeating: 0, count: 16), n = 0
        CCCrypt(CCOperation(kCCEncrypt), CCAlgorithm(kCCAlgorithmDES), CCOptions(kCCOptionECBMode), key, 8, nil, challenge, 16, &out, 16, &n)
        return out
    }
}

/// The client side of one connection.
final class Rfb {
    let line: Line
    private(set) var canvas = Canvas()
    private var unpacker: Unpacker
    init(_ line: Line) throws { self.line = line; unpacker = try Unpacker() }

    /// Words of the other computer, for the person: short and without control characters.
    private func reason() -> String {
        guard let n = try? line.u32(), n > 0, n <= 65536, let b = try? line.read(n) else { return "" }
        let t = String(decoding: b, as: UTF8.self).unicodeScalars.filter { $0.value >= 32 && !(127...159).contains($0.value) && $0.properties.generalCategory != .format }
        return String(String.UnicodeScalarView(t)).trimmingCharacters(in: .whitespaces).prefix(160).description
    }
    private func says(_ r: String) -> String { r.isEmpty ? "" : " It says: “\(r)”" }

    func greet(_ password: String) throws {
        line.patience(10)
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
        try ask(all: true)
    }
    func ask(all: Bool) throws { try line.write([3, all ? 0 : 1, 0, 0, 0, 0] + big16(canvas.width) + big16(canvas.height)) }

    /// Reads up to the end of the next update. True: something looks different.
    func update() throws -> Bool {
        while true {
            switch try line.u8() {
            case 0:
                _ = try line.u8()
                let n = try line.u16(), before = canvas.width * 65536 + canvas.height
                for _ in 0..<n { try rectangle() }
                try ask(all: before != canvas.width * 65536 + canvas.height)
                let changed = canvas.changed
                canvas.seen()
                return changed
            case 1: _ = try line.read(3); try line.skip(try line.u16() * 6)
            case 2: break
            case 3:                                          // its clipboard: read and forgotten
                _ = try line.read(3)
                let n = try line.u32()
                guard n <= 64 << 20 else { throw Fail("server", "The computer sent something that HangarDive does not know.") }
                try line.skip(n)
            default: throw Fail("server", "The computer sent something that HangarDive does not know.")
            }
        }
    }

    private func rectangle() throws {
        let x = try line.u16(), y = try line.u16(), w = try line.u16(), h = try line.u16(), kind = Int32(truncatingIfNeeded: try line.u32())
        if kind == -223 { return try canvas.resize(w, h) }
        try canvas.check(x, y, w, h)
        switch kind {
        case 0:
            guard w > 0 else { return }
            for r in 0..<h {
                let b = try line.read(w * 4)
                let p = [UInt32](unsafeUninitializedCapacity: w) { to, n in b.withUnsafeBytes { from in for i in 0..<w { to[i] = from.loadUnaligned(fromByteOffset: i * 4, as: UInt32.self) & 0xff_ffff } }; n = w }
                p.withUnsafeBufferPointer { canvas.row(x, y + r, $0.baseAddress!, w) }
            }
        case 1:
            let sx = try line.u16(), sy = try line.u16()
            try canvas.check(sx, sy, w, h)
            canvas.copy(sx, sy, x, y, w, h)
        case 16:
            let n = try line.u32(), most = Zrle.most(w, h)
            guard n <= most + 65536 else { throw Fail("server", "The computer sent a picture that cannot be read.") }
            try Zrle.draw(try unpacker.unpack(try line.read(n), most: most), x, y, w, h, &canvas)
        default: throw Fail("server", "The computer sends its picture in a way that HangarDive does not know (\(kind)).")
        }
    }
}
