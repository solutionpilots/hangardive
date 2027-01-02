import AppKit
import ImageIO
import IOSurface
import ScreenCaptureKit
import UniformTypeIdentifiers
import Virtualization

private struct Request: Decodable {
    let id: UInt32
    let command: String
    var events: [Action]?
    var on: Bool?
    var after: UInt32?
    var waitMs: Int?
    var quality: Double?
    var width, height: Int?
    var ask: String?
    enum CodingKeys: String, CodingKey { case id, command = "do", events, on, after, waitMs, quality, width, height, ask }
}

// Descriptor 3 is the only connection. Never hold up AppKit on a read.
private enum Wire {
    static let fd = FileHandle(fileDescriptor: 3)

    static func read(_ count: Int) throws -> Data {
        var data = Data()
        while data.count < count {
            guard let part = try fd.read(upToCount: count - data.count), !part.isEmpty else { throw Fail(description: "The app is gone.") }
            data.append(part)
        }
        return data
    }

    static func write(_ kind: UInt8, _ body: Data) {
        var packet = Data()
        packet.append(contentsOf: withUnsafeBytes(of: UInt32(body.count + 1).bigEndian, Array.init))
        packet.append(kind)
        packet.append(body)
        do { try fd.write(contentsOf: packet) } catch { if !Desktop.matters { exit(0) } }
    }

    static func json(_ object: [String: Any]) {
        write(74, try! JSONSerialization.data(withJSONObject: object))
    }

    static func controls(_ line: Data) { write(67, line) }

    static func picture(_ id: UInt32, _ seq: UInt32, _ jpeg: Data) {
        var data = Data()
        for n in [id, seq] { data.append(contentsOf: withUnsafeBytes(of: n.bigEndian, Array.init)) }
        data.append(jpeg)
        write(80, data)
    }
}

/// What the app hands over for the person's language. Without it the helper speaks English.
private let words = ProcessInfo.processInfo.environment["HD_TEXTS"].flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: String] } ?? [:]
private func said(_ english: String) -> String { words[english] ?? english }

@MainActor
final class Desktop: NSObject, NSWindowDelegate, @preconcurrency VZGraphicsDisplayObserver {
    /// What is on the disk matters beyond this run, in Set Up and for a machine that keeps its changes. It is shut down properly, also when the app is gone.
    nonisolated static let matters = flag("interactive") || flag("keep")
    private let vm: VZVirtualMachine
    private let display: VZGraphicsDisplay
    private let window: NSWindow
    private let input: Input
    private let interactive = flag("interactive")
    private var closing: Task<Void, Never>?
    private var asking = false
    private var terminating = false
    private var quitTimer: Timer?
    private(set) var forced = false
    private var activeInput = false
    private var running: Task<Void, Never>?
    private var queue: [Request] = []
    private var frames: [(request: Request, deadline: ContinuousClock.Instant)] = []
    private var capturing = false
    private var seq: UInt32 = 0
    private var hadSurface = false
    private var pixels: Data?
    private var jpeg = Data()
    private var quality = 0.9
    private let controls = Controls { Wire.controls($0) }
    private let listener = VZVirtioSocketListener()

    init(_ vm: VZVirtualMachine) {
        self.vm = vm
        display = vm.graphicsDevices[0].displays[0]
        let rect = NSRect(origin: .zero, size: display.sizeInPixels)
        let view = interactive ? VZVirtualMachineView(frame: rect) : WatchView(frame: rect)
        view.virtualMachine = vm
        view.automaticallyReconfiguresDisplay = interactive
        input = Input(view, size: rect.size)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable]
        window = NSWindow(contentRect: rect, styleMask: interactive ? style.union(.resizable) : style,
                          backing: .buffered, defer: false)
        super.init()
        window.isReleasedWhenClosed = false
        window.delegate = self
        listener.delegate = controls
        (vm.socketDevices.first as? VZVirtioSocketDevice)?.setSocketListener(listener, forPort: Controls.port)
        window.title = option("title") ?? "HangarDive"
        window.contentView = view
        window.collectionBehavior.insert(interactive ? .fullScreenPrimary : .fullScreenNone)
        window.center()
        display.addObserver(self)
        if interactive {
            keyboardMenu()
            let events: NSEvent.EventTypeMask = [.keyDown, .keyUp, .flagsChanged, .scrollWheel,
                .leftMouseDown, .leftMouseDragged, .leftMouseUp, .rightMouseDown, .rightMouseDragged, .rightMouseUp,
                .otherMouseDown, .otherMouseDragged, .otherMouseUp]
            NSEvent.addLocalMonitorForEvents(matching: events) { [input] event in
                input.person(event)
            }
        }
    }

    private func keyboardMenu() {
        let bar = NSMenu()
        let app = NSMenuItem()
        app.submenu = NSMenu(title: "HangarDive")
        app.submenu?.addItem(withTitle: said("Quit HangarDive"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        bar.addItem(app)
        let keyboard = NSMenuItem()
        let menu = NSMenu(title: said("Keyboard"))
        keyboard.submenu = menu
        bar.addItem(keyboard)
        for title in [said("My Mac’s Layout (US Guest)"), said("Keys as They Are")] {
            let item = menu.addItem(withTitle: title, action: #selector(layout(_:)), keyEquivalent: "")
            item.target = self
        }
        menu.items[0].state = .on
        NSApp.mainMenu = bar
    }

    @objc private func layout(_ sender: NSMenuItem) {
        guard let menu = sender.menu else { return }
        input.finishTyping()
        input.translate = sender === menu.items.first
        for item in menu.items { item.state = item === sender ? .on : .off }
    }

    func start() {
        // Notice a closed descriptor even if the VM never finishes starting.
        Thread.detachNewThread { self.readRequests() }
        vm.start { result in
            if case .failure(let e) = result { Self.finish(e.localizedDescription) }
            self.show(flag("show"))
            self.displayDidEndReconfiguration(self.display)
            Wire.json(["event": "started"])
        }
    }

    nonisolated static func finish(_ why: String) -> Never {
        Wire.json(["event": "ended", "why": why])
        exit(why == "shutdown" ? 0 : 1)
    }

    func close() { _ = windowShouldClose(window) }

    // macOS is ending the session. Give the guest the same time as a window
    // close, then let the Mac continue without putting up a question.
    private var appGone = false

    func systemQuit() {
        guard !terminating else { return }
        terminating = true
        closing?.cancel()
        if vm.canRequestStop { try? vm.requestStop() }
        // AppKit runs a modal loop during termination. A task on the main
        // queue may not run inside it.
        let timer = Timer(timeInterval: 20, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.forced = self.vm.state != .stopped
                self.stopped()
            }
        }
        quitTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func stopped() {
        let why = forced ? "The machine was turned off." : "shutdown"
        if terminating {
            quitTimer?.invalidate()
            quitTimer = nil
            Wire.json(["event": "ended", "why": why])
            if appGone { exit(forced ? 1 : 0) }
            NSApp.reply(toApplicationShouldTerminate: true)
        } else { Self.finish(why) }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if !interactive { sender.orderOut(nil); return false }
        if closing != nil { askToTurnOff(); return false }
        do { try vm.requestStop() } catch { askToTurnOff(); return false }
        closing = Task {
            do { try await Task.sleep(for: .seconds(20)) } catch { return }
            askToTurnOff()
        }
        return false
    }

    private func askToTurnOff() {
        guard !asking else { return }
        closing?.cancel()
        closing = nil
        asking = true
        let alert = NSAlert()
        alert.messageText = said("Shut down now?")
        alert.informativeText = said("What is not saved is lost.")
        alert.addButton(withTitle: said("Turn Off"))
        alert.addButton(withTitle: said("Keep Running")).keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for: window) { answer in
            self.asking = false
            guard !self.terminating, answer == .alertFirstButtonReturn else { return }
            self.forced = true
            guard self.vm.canStop else { Self.finish("The machine was turned off.") }
            self.vm.stop { _ in Self.finish("The machine was turned off.") }
        }
    }

    func windowDidResignKey(_ notification: Notification) {
        if interactive { input.finishTyping() }
    }

    private func show(_ on: Bool) {
        if !on { window.orderOut(nil) }
        else if interactive {
            window.orderFrontRegardless()
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(input.view)
            NSApp.activate()
        } else { window.orderFrontRegardless() }
    }

    func displayDidEndReconfiguration(_ display: VZGraphicsDisplay) {
        // A guest can change modes without updating VZGraphicsDisplay.
        if !interactive && hadSurface { return }
        resize(display.sizeInPixels)
    }

    private func resize(_ size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        input.size = size
        if !interactive && window.contentView?.bounds.size != size { window.setContentSize(size) }
        Wire.json(["event": "size", "width": Int(size.width), "height": Int(size.height)])
    }

    nonisolated private func readRequests() {
        do {
            while true {
                let length = try Wire.read(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self).bigEndian }
                if length > 1 << 20 {
                    var left = Int(length)
                    while left > 0 {
                        let n = min(left, 65536)
                        _ = try Wire.read(n)
                        left -= n
                    }
                    DispatchQueue.main.async { Wire.json(["id": 0, "ok": false, "why": "Request too large."]) }
                    continue
                }
                let data = try Wire.read(Int(length))
                guard data.first == 74 else {
                    DispatchQueue.main.async { Wire.json(["id": 0, "ok": false, "why": "Expected a JSON request."]) }
                    continue
                }
                let body = data.dropFirst()
                do {
                    let request = try JSONDecoder().decode(Request.self, from: body)
                    DispatchQueue.main.async { self.receive(request) }
                } catch {
                    let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any]
                    let id = (object?["id"] as? NSNumber)?.uint32Value ?? 0
                    let reason: String
                    if case DecodingError.typeMismatch(let type, let context) = error {
                        let field = context.codingPath.last?.stringValue ?? "request"
                        reason = type == Int.self || type == UInt32.self ? "IDs, coordinates and times must be whole numbers." : "Invalid \(field). Expected \(type)."
                    } else if case DecodingError.dataCorrupted = error {
                        reason = "Invalid number. IDs, coordinates and times must be whole numbers."
                    } else { reason = "Invalid request. Check the command and its fields." }
                    DispatchQueue.main.async { Wire.json(["id": id, "ok": false, "why": reason]) }
                }
            }
        } catch {
            // The app is gone. A machine whose disk stays still gets a proper shutdown.
            guard Self.matters else { exit(0) }
            DispatchQueue.main.async { self.appGone = true; self.systemQuit() }
        }
    }

    private func receive(_ value: Request) {
        var request = value
        if request.command == "input", request.width == nil, request.height == nil {
            request.width = Int(input.size.width)
            request.height = Int(input.size.height)
        }
        // A long wait for a different picture never blocks input or a fresh look.
        if request.command == "frame" {
            let wait = request.waitMs ?? 0
            guard wait >= 0, wait <= Int(Int32.max) else { reject(request, Fail(description: "Invalid wait time.")); return }
            let deadline = ContinuousClock.now + .milliseconds(wait)
            frames.append((request, deadline))
            if !capturing {
                capturing = true
                Task { await capture() }
            }
            return
        }
        // Not behind the input: it only asks, and the answer comes by itself.
        if request.command == "controls" {
            guard let ask = request.ask, controls.ask(request.id, ask) else { reject(request, Fail(description: "Nobody in the machine says anything about its controls.")); return }
            return
        }
        if request.command == "release" || request.command == "shutdown" {
            if activeInput { running?.cancel() }
            for item in queue where item.command == "input" { reject(item, CancellationError()) }
            queue.removeAll { $0.command == "input" }
        }
        queue.append(request)
        next()
    }

    private func next() {
        guard running == nil, !queue.isEmpty else { return }
        let request = queue.removeFirst()
        activeInput = request.command == "input"
        running = Task {
            do {
                try Task.checkCancellation()
                switch request.command {
                case "input":
                    guard !interactive, let events = request.events else { throw Fail(description: "Input is unavailable.") }
                    guard let width = request.width, let height = request.height, width > 0, height > 0
                    else { throw Fail(description: "Invalid screen size.") }
                    try await input.send(events, expected: CGSize(width: width, height: height), currentSize: currentSize)
                case "show":
                    guard let on = request.on else { throw Fail(description: "Missing window state.") }
                    show(on)
                case "release": try await input.release(currentSize: currentSize)
                case "shutdown":
                    try await input.release(currentSize: currentSize)
                    try vm.requestStop()
                default: throw Fail(description: "Unknown command.")
                }
                Wire.json(["id": request.id, "ok": true])
            } catch { reject(request, error) }
            running = nil
            next()
        }
    }

    private func reject(_ request: Request, _ error: Error) {
        let why = error is CancellationError ? "Input was cancelled." : String(describing: error)
        var reply: [String: Any] = ["id": request.id, "ok": false, "why": why]
        if error is PartialInput { reply["partial"] = true }
        Wire.json(reply)
    }

    private func capture() async {
        while !frames.isEmpty {
            let batch = frames
            frames.removeAll()
            do {
                let image = try await screenshot()
                guard image.width == Int(input.size.width), image.height == Int(input.size.height)
                else { throw Fail(description: "The display changed size.") }
                guard let data = image.dataProvider?.data else { throw Fail(description: "No pixels.") }
                let current = data as Data
                if pixels != current {
                    pixels = current
                    seq &+= 1
                    jpeg.removeAll()
                }
                for item in batch {
                    let request = item.request
                    if request.after == seq && ContinuousClock.now < item.deadline {
                        frames.append(item)
                        continue
                    }
                    do { try picture(request, image) } catch { reject(request, error) }
                }
            } catch {
                for item in batch { reject(item.request, error) }
            }
            if !frames.isEmpty { try? await Task.sleep(for: .milliseconds(15)) }
        }
        capturing = false
    }

    private func picture(_ request: Request, _ image: CGImage) throws {
        let q = request.quality ?? 0.9
        guard (0...1).contains(q) else { throw Fail(description: "Invalid picture quality.") }
        if jpeg.isEmpty || quality != q {
            let bytes = NSMutableData()
            guard let dest = CGImageDestinationCreateWithData(bytes, UTType.jpeg.identifier as CFString, 1, nil)
            else { throw Fail(description: "Cannot write JPEG.") }
            CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: q] as CFDictionary)
            guard CGImageDestinationFinalize(dest) else { throw Fail(description: "Cannot write JPEG.") }
            quality = q
            jpeg = bytes as Data
        }
        Wire.picture(request.id, seq, jpeg)
    }

    // On macOS 27 the view's layer carries the guest's pixels even while the
    // Mac's display sleeps. The first surface can arrive after vm.start.
    private func screenshot() async throws -> CGImage {
        if !interactive {
            for _ in 0..<50 {
                if let image = surfaceImage() {
                    hadSurface = true
                    return image
                }
                if hadSurface { break }
                try await Task.sleep(for: .milliseconds(20))
            }
        }
        // Other versions may only offer the window. ScreenCaptureKit can stall.
        return try await withCheckedThrowingContinuation { reply in
            var pending: CheckedContinuation<CGImage, Error>? = reply
            let timer = Task {
                try? await Task.sleep(for: .seconds(10))
                pending?.resume(throwing: Fail(description: "The Mac could not draw the VM window. The screen may be locked."))
                pending = nil
            }
            Task {
                do { let image = try await captureWindow(); pending?.resume(returning: image) }
                catch { pending?.resume(throwing: error) }
                pending = nil
                timer.cancel()
            }
        }
    }

    private func surface() -> IOSurface? {
        guard let contents = input.view.layer?.sublayers?.first?.contents as AnyObject?,
              CFGetTypeID(contents) == IOSurfaceGetTypeID() else { return nil }
        let surface = contents as! IOSurface
        guard surface.pixelFormat == kCVPixelFormatType_32BGRA, surface.planeCount == 0,
              surface.width > 0, surface.height > 0, surface.bytesPerRow >= 4 * surface.width,
              surface.bytesPerRow <= surface.allocationSize / surface.height else { return nil }
        return surface
    }

    private func useSize(of surface: IOSurface) {
        let size = CGSize(width: surface.width, height: surface.height)
        if input.size != size { resize(size) }
    }

    private func currentSize() -> CGSize {
        if let surface = surface() { useSize(of: surface) }
        return input.size
    }

    private func surfaceImage() -> CGImage? {
        guard let surface = surface() else { return nil }
        useSize(of: surface)
        var before: UInt32 = 0, after: UInt32 = 0
        guard surface.lock(options: .readOnly, seed: &before) == 0 else { return nil }
        // The guest can reuse the surface as soon as we unlock it. Its fourth
        // byte is padding, even for white pixels in the middle of a window.
        let bytes = Data(bytes: surface.baseAddress, count: surface.bytesPerRow * surface.height)
        guard surface.unlock(options: .readOnly, seed: &after) == 0, before == after,
              let provider = CGDataProvider(data: bytes as CFData) else { return nil }
        let format = CGBitmapInfo.byteOrder32Little.union(.init(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue))
        return CGImage(width: surface.width, height: surface.height, bitsPerComponent: 8, bitsPerPixel: 32,
                       bytesPerRow: surface.bytesPerRow, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                       bitmapInfo: format, provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    // Only the display area of our window, even while the window has never been shown.
    private func captureWindow() async throws -> CGImage {
        let content = try await SCShareableContent.currentProcess
        guard let own = content.windows.first(where: { $0.windowID == window.windowNumber })
        else { throw Fail(description: "Cannot see the VM window.") }
        let config = SCStreamConfiguration()
        let rect = input.view.convert(input.view.bounds, to: nil)
        config.sourceRect = CGRect(x: rect.minX, y: window.frame.height - rect.maxY,
                                   width: rect.width, height: rect.height)
        config.width = Int(input.size.width)
        config.height = Int(input.size.height)
        config.scalesToFit = true
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.includeChildWindows = false
        // ScreenCaptureKit can make the window resizable, even on failure.
        defer { if !interactive { window.styleMask.remove(.resizable) } }
        let image = try await SCScreenshotManager.captureImage(
            contentFilter: SCContentFilter(desktopIndependentWindow: own), configuration: config)
        // A missing surface can leave a blank window. Fail rather than report
        // that as the new guest screen, or reuse the last good picture.
        if hadSurface {
            guard let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data),
                  image.bitsPerPixel == 32, image.bytesPerRow >= 4 * image.width,
                  CFDataGetLength(data) >= image.bytesPerRow * image.height else {
                throw Fail(description: "Cannot read the VM window.")
            }
            for y in 0..<image.height {
                let row = bytes.advanced(by: y * image.bytesPerRow)
                for x in 0..<image.width where row[4*x] | row[4*x+1] | row[4*x+2] != 0 { return image }
            }
            throw Fail(description: "The VM window is blank.")
        }
        return image
    }
}
