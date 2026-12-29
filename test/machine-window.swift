// Compiled into a test copy of the helper. Only post events to this process.
import AppKit
import IOKit.hidsystem
import Virtualization

func testWindow(_ runner: Runner) {
    _ = Task { @MainActor in
        while runner.vm?.state != .running { try await Task.sleep(for: .milliseconds(50)) }
        let window = NSApp.windows.first { $0.contentView is VZVirtualMachineView }!
        if !flag("interactive") {
            while !window.isVisible { try await Task.sleep(for: .milliseconds(20)) }
            precondition(!window.styleMask.contains(.resizable))
            precondition(window.contentView!.bounds.size == CGSize(width: 1280, height: 1600))
            try "fixed".write(toFile: option("disk")! + ".window", atomically: true, encoding: .utf8)
            return
        }

        let translator = Input(window.contentView as! VZVirtualMachineView, size: window.contentView!.bounds.size)
        @MainActor func send(_ type: NSEvent.EventType, _ code: UInt16, _ chars: String, _ flags: NSEvent.ModifierFlags = []) {
            let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
                                        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                        context: nil, characters: chars, charactersIgnoringModifiers: chars,
                                        isARepeat: false, keyCode: code)!
            // Posting a dead key can fill in its empty text or lose part of a pair.
            if type != .flagsChanged && chars.count != 1 { precondition(translator.person(event) == nil) }
            else { NSApp.postEvent(event, atStart: false) }
        }
        @MainActor func key(_ code: UInt16, _ chars: String, _ flags: NSEvent.ModifierFlags = []) {
            send(.keyDown, code, chars, flags)
            send(.keyUp, code, chars, flags)
        }
        let alt: NSEvent.ModifierFlags = [.option, .init(rawValue: UInt(NX_DEVICELALTKEYMASK))]
        let shift: NSEvent.ModifierFlags = [.shift, .init(rawValue: UInt(NX_DEVICELSHIFTKEYMASK))]
        let menu = NSApp.mainMenu!.items[1].submenu!
        precondition(menu.items[0].state == .on)
        try await Task.sleep(for: .seconds(7))
        window.makeFirstResponder(window.contentView)
        send(.flagsChanged, 58, "", alt)
        key(120, "\u{f705}", [.function, alt])
        send(.flagsChanged, 58, "")
        try await Task.sleep(for: .milliseconds(600))
        let logout = option("disk")!.hasSuffix("logout.raw")
        let command = "xfce4-terminal --hold -x sh /home/user/Shared/" + (logout ? "quit.sh" : "type.sh")
        for c in command { key(0, String(c)) }
        key(36, "\r")
        try await Task.sleep(for: .seconds(3))
        if logout {
            // Only our own test helper receives this quit. The Mac stays logged in.
            let event = NSAppleEventDescriptor(eventClass: kCoreEventClass, eventID: kAEQuitApplication,
                targetDescriptor: .currentProcess(), returnID: AEReturnID(kAutoGenerateReturnID),
                transactionID: AETransactionID(kAnyTransactionID))
            event.setAttribute(NSAppleEventDescriptor(typeCode: kAEReallyLogOut), forKeyword: kAEQuitReason)
            _ = try event.sendEvent(options: [.noReply], timeout: 5)
            return
        }

        send(.flagsChanged, 58, "", alt)
        for (code, c) in [(37, "@"), (28, "{"), (25, "}"), (23, "["), (22, "]"), (26, "|")] {
            key(UInt16(code), c, alt)
        }
        send(.flagsChanged, 56, "", [alt, shift])
        key(26, "\\", [alt, shift])
        send(.flagsChanged, 56, "", alt)
        key(18, "€", alt)
        key(45, "", alt)
        send(.flagsChanged, 58, "")
        key(49, "~")
        key(10, "")
        key(49, "^")
        send(.flagsChanged, 56, "", shift)
        key(24, "", shift)
        send(.flagsChanged, 56, "")
        key(49, "`")
        key(24, "")
        key(49, "´")
        key(24, "")
        key(14, "é")
        try await Task.sleep(for: .seconds(2))
        send(.flagsChanged, 58, "", alt)
        key(45, "", alt)
        send(.flagsChanged, 58, "")
        key(44, "~/")
        key(10, "")
        key(11, "^b")
        key(24, "")
        key(1, "´s")
        try await Task.sleep(for: .milliseconds(500))
        key(36, "\r")
        for c in "asdfghjk" { key(0, String(c)) }
        key(36, "\r")
        key(0, "a")
        key(11, "b")
        key(51, "\u{7f}")
        key(36, "\r")
        try await Task.sleep(for: .seconds(2))
        send(.flagsChanged, 58, "", alt)
        try await Task.sleep(for: .milliseconds(200))
        send(.flagsChanged, 58, "")
        try await Task.sleep(for: .milliseconds(200))
        send(.flagsChanged, 58, "", alt)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseDragged, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: type, location: NSPoint(x: type == .leftMouseDown ? 400 : 430, y: 400), modifierFlags: alt,
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
            NSApp.postEvent(event, atStart: false)
            try await Task.sleep(for: .milliseconds(250))
        }
        send(.flagsChanged, 58, "")
        try await Task.sleep(for: .milliseconds(400))
        menu.performActionForItem(at: 1)
        precondition(menu.items[1].state == .on && menu.items[0].state == .off)
        for (code, c) in [(16, "z"), (6, "y"), (44, "-")] {
            key(UInt16(code), c)
            try await Task.sleep(for: .milliseconds(60))
        }
        send(.flagsChanged, 56, "", shift)
        key(47, ":", shift)
        send(.flagsChanged, 56, "")
        try await Task.sleep(for: .milliseconds(100))
        key(36, "\r")
        try await Task.sleep(for: .milliseconds(500))
        NSApp.terminate(nil)
    }
}
