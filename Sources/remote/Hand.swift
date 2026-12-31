// Mouse and keyboard for the other computer. Keys go out as on a US keyboard, with Shift pressed where that keyboard needs it.
import Foundation

struct Action: Decodable {
    let t: String
    var x, y, ms: Int?
    var dx, dy: Double?
    var button, key, text: String?
    var down: Bool?
}
/// A key with the sign that went out when it was pressed: only that one lets it go again, whatever Shift does meanwhile.
struct Pressed: Codable, Equatable { let name: String, code: Int }
/// What a lost connection leaves pressed. The next one lets it go first.
/// `wheel`: a notch is a button, too, and went down without coming up.
struct Held: Codable { var keys: [Pressed] = [], buttons: [String] = [], wheel = false, x = 0, y = 0 }

final class Hand {
    /// Makes the message only when it goes out, for the size the screen has in that moment.
    private let write: ((Int, Int) -> [UInt8]) throws -> Void
    private func send(_ bytes: [UInt8]) throws { try write { _, _ in bytes } }
    private(set) var held = Held()
    /// Let go, but nobody knows yet whether that has arrived.
    private var loose = Held()
    /// What may still be pressed there if the connection breaks now.
    var open: Held { Held(keys: held.keys + loose.keys.filter { !held.keys.contains($0) }, buttons: held.buttons + loose.buttons.filter { !held.buttons.contains($0) }, wheel: held.wheel || loose.wheel, x: held.x, y: held.y) }
    func landed() { loose = Held() }
    init(_ write: @escaping ((Int, Int) -> [UInt8]) throws -> Void) { self.write = write }

    static let codes: [String: Int] = {
        var t = ["enter": 0xff0d, "tab": 0xff09, "space": 0x20, "backspace": 0xff08, "escape": 0xff1b, "super": 0xffeb, "shift": 0xffe1, "alt": 0xffe9, "ctrl": 0xffe3,
                 "home": 0xff50, "left": 0xff51, "up": 0xff52, "right": 0xff53, "down": 0xff54, "pageup": 0xff55, "pagedown": 0xff56, "end": 0xff57, "delete": 0xffff]
        for i in 1...12 { t["f\(i)"] = 0xffbd + i }
        for c in "abcdefghijklmnopqrstuvwxyz0123456789`-=[]\\;',./" { t[String(c)] = Int(c.asciiValue!) }
        return t
    }()
    /// Which key writes this character, with Shift or without.
    private static let shifted = Dictionary(uniqueKeysWithValues: zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ~!@#$%^&*()_+{}|:\"<>?", "abcdefghijklmnopqrstuvwxyz`1234567890-=[]\\;',./"))
    private static let upper = Dictionary(uniqueKeysWithValues: shifted.map { (String($1), Int($0.asciiValue!)) })
    static func stroke(_ c: Character) -> (String, Bool)? {
        if let k = shifted[c] { return (String(k), true) }
        switch c {
        case " ": return ("space", false)
        case "\t": return ("tab", false)
        case "\n", "\r", "\r\n": return ("enter", false)
        default: return codes[String(c)].map { _ in (String(c), false) }
        }
    }
    private static let bits = ["left": 1, "middle": 2, "right": 4]

    /// Everything is checked before the first key goes out.
    static func check(_ events: [Action], _ width: Int, _ height: Int) throws {
        for e in events {
            switch e.t {
            case "text":
                guard let text = e.text else { throw Fail("input", "Missing text.") }
                guard text.allSatisfy({ stroke($0) != nil }) else { throw Fail("input", "Text needs a US keyboard character.") }
            case "key": guard let k = e.key?.lowercased(), codes[k] != nil, e.down != nil else { throw Fail("input", "Unknown key.") }
            case "pause": guard let ms = e.ms, (0...60_000).contains(ms) else { throw Fail("input", "Invalid pause.") }
            case "move", "down", "up", "wheel":
                guard let x = e.x, let y = e.y, x >= 0, y >= 0, x < width, y < height else { throw Fail("input", "Point outside the screen.") }
                if e.t == "down" || e.t == "up" { guard bits[e.button ?? ""] != nil else { throw Fail("input", "Unknown button.") } }
                if e.t == "wheel" { guard let dx = e.dx, let dy = e.dy, abs(dx) <= 1000, abs(dy) <= 1000 else { throw Fail("input", "Invalid wheel distance.") } }
            default: throw Fail("input", "Unknown input.")
            }
        }
    }

    func key(_ name: String, _ down: Bool) throws {
        if let k = held.keys.first(where: { $0.name == name }) { if !down { try letGo(k) }; return }
        guard down else { return }
        // With Shift held the sign that comes out is named, as other VNC programs do.
        let k = Pressed(name: name, code: isDown("shift") ? Self.upper[name] ?? Self.codes[name]! : Self.codes[name]!)
        held.keys.append(k)                                  // before it goes out: if that fails, nobody knows
        try send([4, 1, 0, 0] + big32(k.code))
    }
    private func letGo(_ k: Pressed) throws {
        if !loose.keys.contains(k) { loose.keys.append(k) }
        try send([4, 0, 0, 0] + big32(k.code))
        held.keys.removeAll { $0 == k }
    }
    func isDown(_ name: String) -> Bool { held.keys.contains { $0.name == name } }
    func type(_ c: Character) throws {
        let (name, shift) = Self.stroke(c)!
        try key("shift", shift)
        try key(name, true)
        try key(name, false)
    }
    /// Letting go may come after the screen has become smaller, so the place is kept inside it.
    private func pointer(_ more: Int = 0) throws {
        let mask = UInt8(held.buttons.reduce(more) { $0 | Self.bits[$1]! })
        try write { w, h in self.held.x = min(max(0, self.held.x), w - 1); self.held.y = min(max(0, self.held.y), h - 1); return [5, mask] + big16(self.held.x) + big16(self.held.y) }
    }
    func move(_ x: Int, _ y: Int) throws { held.x = x; held.y = y; try pointer() }
    /// Place and button in one message, so that the button never goes down at the place before.
    func button(_ name: String, _ down: Bool, _ x: Int, _ y: Int) throws {
        held.x = x; held.y = y
        if down { if !held.buttons.contains(name) { held.buttons.append(name) }; try pointer() }
        else { let was = held.buttons; if !loose.buttons.contains(name) { loose.buttons.append(name) }; held.buttons.removeAll { $0 == name }; do { try pointer() } catch { held.buttons = was; throw error } }
    }
    private var rest = (x: 0.0, y: 0.0)
    /// A notch is a press of button 4 to 7. Parts of a notch, from a trackpad, add up.
    func wheel(_ dx: Double, _ dy: Double, _ go: () throws -> Void) throws {
        if rest.x * dx < 0 { rest.x = 0 }
        if rest.y * dy < 0 { rest.y = 0 }
        rest.x += dx; rest.y += dy
        let x = Int(rest.x), y = Int(rest.y)
        rest.x -= Double(x); rest.y -= Double(y)
        for (n, bit) in [(abs(y), y < 0 ? 8 : 16), (abs(x), x < 0 ? 32 : 64)] { for _ in 0..<n { try go(); held.wheel = true; try pointer(bit); try wheelUp() } }
    }
    private func wheelUp() throws { loose.wheel = true; try pointer(); held.wheel = false }
    func release() throws {
        for k in held.keys.reversed() { try letGo(k) }
        if held.wheel { try wheelUp() }
        if !held.buttons.isEmpty { let was = held.buttons; loose.buttons += was.filter { !loose.buttons.contains($0) }; held.buttons = []; do { try pointer() } catch { held.buttons = was; throw error } }
    }
    /// Lets go of everything that these events may have left pressed. For a key that is up already that does nothing. With Shift another sign may have gone out, so both are let go.
    func free(_ events: [Action], _ sx: Double, _ sy: Double) throws {
        var names: [String] = [], all = Held()
        for e in events {
            if let x = e.x, let y = e.y { all.x = Int((Double(x) + 0.5) * sx); all.y = Int((Double(y) + 0.5) * sy) }
            switch e.t {
            case "text": for c in e.text ?? "" { if let (name, _) = Self.stroke(c) { names += [name, "shift"] } }
            case "key": if e.down == true, let k = e.key { names.append(k.lowercased()) }
            case "down": if let b = e.button, Self.bits[b] != nil, !all.buttons.contains(b) { all.buttons.append(b) }
            case "wheel": all.wheel = true
            default: break
            }
        }
        for name in Set(names) { for code in [Self.codes[name], Self.upper[name]] { if let code { all.keys.append(Pressed(name: name, code: code)) } } }
        // One message with no button in it is enough for buttons and wheel. None with a button goes out: it would press what never arrived.
        loose.buttons += all.buttons.filter { !loose.buttons.contains($0) }; loose.wheel = loose.wheel || all.wheel
        let point = !all.buttons.isEmpty || all.wheel
        all.buttons = []; all.wheel = false; held = all
        if point { try pointer() }
        try release()
    }
    func take(_ from: Held) throws {
        held = from; held.keys = from.keys.filter { Self.codes[$0.name] == $0.code || Self.upper[$0.name] == $0.code }; held.buttons = from.buttons.filter { Self.bits[$0] != nil }
        try release()
    }
}
