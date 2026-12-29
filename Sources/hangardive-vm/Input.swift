import AppKit
import IOKit.hidsystem
import Virtualization

// AppKit events for this view alone. The hardware flags, timing and wheel units
// follow OSMates ADR-0011, 0054, 0066 and 0067.
struct Action: Decodable {
    let t: String
    var x, y, ms: Int?
    var dx, dy: Double?
    var button, key, text: String?
    var down: Bool?
}

struct PartialInput: Error, CustomStringConvertible {
    let description = "The screen size changed after part of the input was sent."
}

@MainActor
final class Input {
    let view: VZVirtualMachineView
    var size: CGSize {
        didSet {
            if size != oldValue { pointerReady = .now + .milliseconds(50) }
        }
    }
    private var pointerReady = ContinuousClock.now
    private var keys: [String] = []
    private var buttons: [String] = []
    private var flags = NSEvent.ModifierFlags(rawValue: UInt(NX_NONCOALSESCEDMASK))
    private var point = NSPoint.zero
    private var keyboard: Bool?
    private var last = ContinuousClock.now

    init(_ view: VZVirtualMachineView, size: CGSize) {
        self.view = view
        self.size = size
    }

    // ANSI key positions, independent of the layout in use on the Mac.
    private static let codes: [String: UInt16] = {
        var table: [String: UInt16] = [
            "enter": 36, "tab": 48, "space": 49, "backspace": 51, "escape": 53,
            "super": 55, "shift": 56, "alt": 58, "ctrl": 59,
            "home": 115, "pageup": 116, "delete": 117, "end": 119, "pagedown": 121,
            "left": 123, "right": 124, "down": 125, "up": 126,
        ]
        for (i, code) in [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111].enumerated() {
            table["f\(i + 1)"] = UInt16(code)
        }
        let positions = "asdfhgzxcv bqweryt123465=97-80]ou[ip lj'k;\\,/nm."
        for (i, c) in positions.enumerated() where c != " " { table[String(c)] = UInt16(i) }
        table["`"] = 50
        return table
    }()
    private static let modifiers: [String: NSEvent.ModifierFlags] = [
        "ctrl": [.control, .init(rawValue: UInt(NX_DEVICELCTLKEYMASK))],
        "shift": [.shift, .init(rawValue: UInt(NX_DEVICELSHIFTKEYMASK))],
        "alt": [.option, .init(rawValue: UInt(NX_DEVICELALTKEYMASK))],
        "super": [.command, .init(rawValue: UInt(NX_DEVICELCMDKEYMASK))],
    ]
    private static let shifted = Dictionary(uniqueKeysWithValues:
        zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ~!@#$%^&*()_+{}|:\"<>?", "abcdefghijklmnopqrstuvwxyz`1234567890-=[]\\;',./"))

    private func stroke(_ c: Character) throws -> (String, Bool) {
        if let key = Self.shifted[c] { return (String(key), true) }
        switch c {
        case " ": return ("space", false)
        case "\t": return ("tab", false)
        case "\n", "\r", "\r\n": return ("enter", false)
        default:
            guard Self.codes[String(c)] != nil else { throw Fail(description: "Text needs a US keyboard character.") }
            return (String(c), false)
        }
    }

    // Set up can use the Mac's characters with a US guest, or pass physical
    // keys through to a guest that already uses the same layout.
    var translate = true
    private var translated = Set<UInt16>()
    private var typing: Task<Void, Never>?
    private var optionAlone = false

    func person(_ event: NSEvent) -> NSEvent? {
        guard event.window === view.window, translate else { return event }
        if event.type == .keyUp, translated.remove(event.keyCode) != nil { return nil }
        let flags = event.modifierFlags
        let shift = flags.contains(.shift)
        let alt = flags.contains(.option)
        if event.type != .keyDown && event.type != .keyUp && event.type != .flagsChanged {
            guard alt else { return event }
            optionAlone = false
            let location = view.convert(event.locationInWindow, from: nil)
            guard view.bounds.contains(location) else { return event }
            // Keep the mouse behind the Option press, even if both arrive in one turn.
            type {
                try await self.key("alt", true)
                self.forwardMouse(event)
            }
            return nil
        }
        if event.type == .flagsChanged {
            if event.keyCode == 57 { return nil }  // Caps Lock is already in the character.
            if [56, 60].contains(event.keyCode) {
                type { try await self.key("shift", shift) }
                return nil
            }
            if [58, 61].contains(event.keyCode) {
                let tap = !alt && optionAlone
                optionAlone = alt && !flags.contains(.command)
                if !alt {
                    type {
                        if tap { try await self.key("alt", true) }
                        try await self.key("alt", false)
                    }
                }
                return nil
            }
        }
        if event.type == .keyDown || flags.contains(.command) { optionAlone = false }
        if flags.contains(.command) { return event }
        if event.type == .keyDown, flags.intersection([.control, .function]).isEmpty, event.characters == "" {
            // A dead key has no text yet. AppKit supplies its character on the next key.
            translated.insert(event.keyCode)
            return nil
        }
        guard event.type == .keyDown, flags.intersection([.control, .function]).isEmpty,
              let characters = event.characters, characters.allSatisfy({ c in
                  !c.isNewline && (!c.isWhitespace || c == " ") &&
                  c.unicodeScalars.first?.properties.generalCategory != .privateUse &&
                  (c.asciiValue.map { $0 >= 32 && $0 < 127 } ?? true)
              }) else {
            // Return, Backspace and shortcuts must follow any queued letters.
            type {
                if event.type == .keyDown && flags.contains(.option) { try await self.key("alt", true) }
                if event.type == .flagsChanged { self.view.flagsChanged(with: event) }
                else if event.type == .keyDown { self.view.keyDown(with: event) }
                else { self.view.keyUp(with: event) }
            }
            return nil
        }
        translated.insert(event.keyCode)
        type {
            try await self.key("alt", false)
            for c in characters { try await self.character(c) }
            try await self.key("shift", shift)
        }
        return nil
    }

    private func character(_ c: Character) async throws {
        if let (name, needsShift) = try? stroke(c) {
            try await key("shift", needsShift)
            try await tap(name)
            return
        }
        // GTK and other Linux applications accept Ctrl+Shift+U and a Unicode number.
        for scalar in c.unicodeScalars {
            try await key("ctrl", true)
            try await key("shift", true)
            try await tap("u")
            try await key("shift", false)
            try await key("ctrl", false)
            for digit in String(scalar.value, radix: 16) { try await tap(String(digit)) }
            try await tap("space")
        }
    }

    private func tap(_ name: String) async throws {
        try await key(name, true)
        try await key(name, false)
    }

    private func type(_ action: @escaping () async throws -> Void) {
        let previous = typing
        typing = Task {
            await previous?.value
            do { try await action() } catch { NSSound.beep() }
        }
    }

    func finishTyping() {
        translated.removeAll()
        optionAlone = false
        type { try await self.release(currentSize: { self.size }) }
    }

    // The view takes a few turns to follow a window resize. Check again
    // after waiting, including when a second resize overtook the first.
    private func settlePointer(_ currentSize: () -> CGSize) async throws -> CGSize {
        while true {
            let current = currentSize()
            if .now >= pointerReady { return current }
            try await ContinuousClock().sleep(until: pointerReady)
        }
    }

    // Check the whole batch before pressing anything.
    func send(_ events: [Action], expected: CGSize, currentSize: () -> CGSize) async throws {
        var sent = false
        func checkSize() async throws {
            guard try await settlePointer(currentSize) == expected else {
                try await release(currentSize: currentSize)
                if sent { throw PartialInput() }
                throw Fail(description: "The screen size changed.")
            }
        }
        for e in events {
            switch e.t {
            case "text":
                guard let text = e.text else { throw Fail(description: "Missing text.") }
                for c in text { _ = try stroke(c) }
            case "key":
                guard let name = e.key?.lowercased(), Self.codes[name] != nil, e.down != nil else {
                    throw Fail(description: "Unknown key.")
                }
            case "pause":
                guard let ms = e.ms, (0...60_000).contains(ms) else { throw Fail(description: "Invalid pause.") }
            case "move", "down", "up", "wheel":
                try await checkSize()
                guard let x = e.x, let y = e.y, x >= 0, y >= 0, x < Int(size.width), y < Int(size.height) else {
                    throw Fail(description: "Point outside the screen.")
                }
                if e.t == "down" || e.t == "up" {
                    guard ["left", "middle", "right"].contains(e.button ?? "") else { throw Fail(description: "Unknown button.") }
                }
                if e.t == "wheel" {
                    guard let dx = e.dx, let dy = e.dy, abs(dx) <= 1000, abs(dy) <= 1000 else {
                        throw Fail(description: "Invalid wheel distance.")
                    }
                }
            default: throw Fail(description: "Unknown input.")
            }
        }
        for e in events {
            try Task.checkCancellation()
            switch e.t {
            case "text":
                let held = keys.contains("shift")
                for c in e.text! {
                    let (name, shift) = try stroke(c)
                    try await key("shift", shift)
                    try await tap(name)
                }
                try await key("shift", held)
            case "key": try await key(e.key!.lowercased(), e.down!)
            case "pause": try await Task.sleep(for: .milliseconds(e.ms!))
            default:
                try await handOver(false)
                try await checkSize()
                point = NSPoint(x: (Double(e.x!) + 0.5) / size.width, y: (Double(e.y!) + 0.5) / size.height)
                try mouse("move", buttons.first)
                if e.t == "wheel" {
                    sent = true
                    try await wheel(e.dx!, e.dy!, checkSize: checkSize)
                }
                if let button = e.button, e.t == "down" || e.t == "up" {
                    if e.t == "down" && !buttons.contains(button) { buttons.append(button) }
                    if e.t == "up" { buttons.removeAll { $0 == button } }
                    try mouse(e.t, button)
                }
            }
            if e.t != "pause" { sent = true }
        }
    }

    func release(currentSize: () -> CGSize) async throws {
        for name in keys.reversed() { try await key(name, false) }
        if !buttons.isEmpty {
            try await handOver(false)
            _ = try await settlePointer(currentSize)
        }
        for button in buttons { try mouse("up", button) }
        buttons.removeAll()
    }

    // The guest reads the keyboard and pointer on different paths.
    private func handOver(_ toKeyboard: Bool) async throws {
        if let keyboard, keyboard != toKeyboard { try await Task.sleep(for: .milliseconds(50)) }
        keyboard = toKeyboard
    }

    private func key(_ name: String, _ down: Bool) async throws {
        if keys.contains(name) == down { return }
        try await handOver(true)
        // The view loses changes in the same turn of the run loop.
        try await ContinuousClock().sleep(until: last + .milliseconds(10))
        try Task.checkCancellation()
        let modifier = Self.modifiers[name]
        let type: NSEvent.EventType = modifier != nil ? .flagsChanged : down ? .keyDown : .keyUp
        if let modifier { flags.formSymmetricDifference(modifier) }
        let chars = ["enter": "\r", "tab": "\t", "space": " ", "backspace": "\u{7f}", "escape": "\u{1b}"][name]
            ?? (name.count == 1 ? name : "")
        guard let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: view.window!.windowNumber,
                context: nil, characters: chars, charactersIgnoringModifiers: chars,
                isARepeat: false, keyCode: Self.codes[name]!) else { throw Fail(description: "Cannot make a key event.") }
        if down { keys.append(name) } else { keys.removeAll { $0 == name } }
        if modifier != nil { view.flagsChanged(with: event) }
        else if down { view.keyDown(with: event) }
        else { view.keyUp(with: event) }
        last = .now
    }

    private func mouseEvent(_ type: NSEvent.EventType) throws -> CGEvent {
        let bounds = view.bounds
        let location = view.convert(NSPoint(x: point.x * bounds.width,
            y: (view.isFlipped ? point.y : 1 - point.y) * bounds.height), to: nil)
        guard let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: flags,
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: view.window!.windowNumber,
                context: nil, eventNumber: 0, clickCount: type == .mouseMoved ? 0 : 1,
                pressure: [.leftMouseDown, .rightMouseDown, .otherMouseDown].contains(type) ? 1 : 0)?.cgEvent?.copy()
        else { throw Fail(description: "Cannot make a pointer event.") }
        return event
    }

    private func mouse(_ action: String, _ button: String?) throws {
        let number = button == "right" ? 1 : button == "middle" ? 2 : 0
        let types: [NSEvent.EventType]
        switch action {
        case "down": types = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        case "up": types = [.leftMouseUp, .rightMouseUp, .otherMouseUp]
        default: types = [.leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        }
        let type = button == nil ? NSEvent.EventType.mouseMoved : types[number]
        let copy = try mouseEvent(type)
        copy.setIntegerValueField(.mouseEventButtonNumber, value: Int64(number))
        guard let event = NSEvent(cgEvent: copy) else { throw Fail(description: "Cannot send a pointer event.") }
        forwardMouse(event)
    }

    private func forwardMouse(_ event: NSEvent) {
        switch event.type {
        case .scrollWheel: view.scrollWheel(with: event)
        case .mouseMoved: view.mouseMoved(with: event)
        case .leftMouseDown: view.mouseDown(with: event)
        case .leftMouseUp: view.mouseUp(with: event)
        case .leftMouseDragged: view.mouseDragged(with: event)
        case .rightMouseDown: view.rightMouseDown(with: event)
        case .rightMouseUp: view.rightMouseUp(with: event)
        case .rightMouseDragged: view.rightMouseDragged(with: event)
        case .otherMouseDown: view.otherMouseDown(with: event)
        case .otherMouseUp: view.otherMouseUp(with: event)
        default: view.otherMouseDragged(with: event)
        }
    }

    // A USB wheel notch is 12 lines. Keep the window and point of the mouse event.
    private func wheel(_ dx: Double, _ dy: Double, checkSize: () async throws -> Void) async throws {
        var x = Int32((12 * dx).rounded(.awayFromZero))
        var y = Int32((-12 * dy).rounded(.awayFromZero))
        while x != 0 || y != 0 {
            let h = min(3264, max(-3264, x)), v = min(3264, max(-3264, y))
            guard let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2,
                                      wheel1: v, wheel2: h, wheel3: 0)
            else { throw Fail(description: "Cannot make a wheel event.") }
            let copy = try mouseEvent(.mouseMoved)
            copy.type = .scrollWheel
            for field in [CGEventField.scrollWheelEventDeltaAxis1, .scrollWheelEventDeltaAxis2,
                          .scrollWheelEventPointDeltaAxis1, .scrollWheelEventPointDeltaAxis2, .scrollWheelEventIsContinuous] {
                copy.setIntegerValueField(field, value: wheel.getIntegerValueField(field))
            }
            for field in [CGEventField.scrollWheelEventFixedPtDeltaAxis1, .scrollWheelEventFixedPtDeltaAxis2] {
                copy.setDoubleValueField(field, value: wheel.getDoubleValueField(field))
            }
            guard let event = NSEvent(cgEvent: copy) else { throw Fail(description: "Cannot send a wheel event.") }
            view.scrollWheel(with: event)
            x -= h
            y -= v
            if x != 0 || y != 0 {
                try await Task.sleep(for: .milliseconds(10))
                try await checkSize()
            }
        }
    }
}
