// Runs one Linux VM, for the browser or for a desktop.
// The browser's machine has a network card only with --provision. A machine of the person has one with --net, and what it reaches is decided by the app.
import AppKit
import Virtualization

struct Fail: Error, CustomStringConvertible { let description: String }
/// A folder of the Mac for a machine. Only `write` lets the machine change it.
struct Folder: Decodable {
    let name: String, path: String, write: Bool
    var shared: VZSharedDirectory { VZSharedDirectory(url: URL(fileURLWithPath: path, isDirectory: true), readOnly: !write) }
}

// A value can itself look like a switch. Read it once and never scan it again.
private let options: [String: String] = {
    let switches = ["machine", "net", "show", "interactive", "keep", "controls", "provision", "channel", "window"]
    let values = ["disk", "cpus", "memory-mb", "width", "height", "folders", "title", "cdrom", "work", "seed", "seconds", "relay"]
    var args = CommandLine.arguments.dropFirst()
    var out: [String: String] = [:]
    func fail(_ reason: String) -> Never {
        fputs(reason + "\n", stderr)
        exit(2)
    }
    while let arg = args.popFirst() {
        guard arg.hasPrefix("--"), arg.count > 2 else { fail("Expected an option.") }
        let pair = arg.dropFirst(2).split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        let name = String(pair[0])
        guard out[name] == nil else { fail("Repeated option --\(name).") }
        if switches.contains(name) && pair.count == 1 { out[name] = ""; continue }
        guard values.contains(name) else { fail("Unknown option --\(name).") }
        guard let value = pair.count == 2 ? String(pair[1]) : args.popFirst(), !value.isEmpty
        else { fail("Missing value for --\(name).") }
        out[name] = value
    }
    for name in ["cpus", "memory-mb", "width", "height"] {
        if let value = out[name], Int32(value).map({ $0 > 0 }) != true { fail("Invalid --\(name).") }
    }
    if let seconds = out["seconds"], Double(seconds).map({ $0.isFinite && $0 > 0 }) != true { fail("Invalid --seconds.") }
    let other = out["machine"] != nil ? ["provision", "channel", "window", "work", "seed", "seconds", "relay"]
                                     : ["net", "show", "interactive", "keep", "controls", "folders", "title", "cdrom"]
    for name in other where out[name] != nil { fail("Option --\(name) is unavailable in this mode.") }
    return out
}()
func option(_ name: String) -> String? { options[name] }
func flag(_ name: String) -> Bool { options[name] != nil }
func say(_ s: String) {
    print("\(ISO8601DateFormatter().string(from: Date())) \(s)")
    fflush(stdout)
}

/// Reads the guest's reports: one JSON line, then as many PNG bytes as it announces.
final class Reports: NSObject, VZVirtioSocketListenerDelegate {
    let folder: URL
    var count = 0
    init(folder: URL) { self.folder = folder }

    func listener(_ l: VZVirtioSocketListener, shouldAcceptNewConnection c: VZVirtioSocketConnection,
                  from device: VZVirtioSocketDevice) -> Bool {
        let fd = dup(c.fileDescriptor)
        guard fd >= 0 else { return false }
        c.close()
        DispatchQueue.global().async { [self] in
            let h = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            // A guest is not trusted: never read more than this from one report.
            var data = Data()
            while data.count < 8_000_000, let part = try? h.read(upToCount: 65536), !part.isEmpty { data.append(part) }
            guard let end = data.firstIndex(of: 10) else { return }
            let line = String(decoding: data[..<end].prefix(2000), as: UTF8.self)
            DispatchQueue.main.async { self.count += 1; say("guest \(line)") }
            let png = data[data.index(after: end)...]
            // Pictures on disk are for looking at the VM by hand. A job never leaves any.
            if !png.isEmpty && !flag("channel") { try? Data(png).write(to: folder.appendingPathComponent("screen.png")) }
        }
        return true
    }
}

/// Joins the guest's executor (port 5001) to file descriptor 3, which the host app opened for this one job.
/// Only the first connection counts, and that is the executor: it starts the browser itself, and only after it has
/// received the job key. So nothing from the web runs in the guest before the connection is taken.
/// If either end goes away, at any time, the job is over. The bytes are signed at both ends; nothing is changed here.
final class Channel: NSObject, VZVirtioSocketListenerDelegate {
    private let lock = NSLock()
    private var guest: Int32 = -1
    private var early = [UInt8]()                        // what the host sent before the guest was there
    var onEnd: (String) -> Void = { _ in }

    /// A job has no time limit, so this has to work even if the VM does not let itself be stopped.
    private func end(_ why: String) {
        DispatchQueue.main.async { self.onEnd(why) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 10) { _exit(1) }
    }

    /// Reads from the host from the very start, so that a host that dies during boot is noticed.
    func start() {
        Thread.detachNewThread { [self] in
            copy(from: 3) { part in
                lock.lock(); defer { lock.unlock() }
                if guest >= 0 { return send(part, to: guest) }
                early += part
                return early.count < 1 << 20
            }
            end("host closed the channel")
        }
        // The thread above stands still while the guest takes nothing. A host that is gone is noticed all the same.
        Thread.detachNewThread { [self] in
            var host = pollfd(fd: 3, events: Int16(POLLHUP), revents: 0)
            while poll(&host, 1, 0) <= 0 { sleep(2) }
            end("host closed the channel")
        }
    }
    func listener(_ l: VZVirtioSocketListener, shouldAcceptNewConnection c: VZVirtioSocketConnection,
                  from device: VZVirtioSocketDevice) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard guest < 0 else { say("second executor connection refused"); return false }
        let fd = dup(c.fileDescriptor)
        guard fd >= 0 else { return false }
        c.close()
        guest = fd
        say("executor connected")
        if !send(ArraySlice(early), to: fd) { end("executor gone") }
        early = []
        Thread.detachNewThread { [self] in
            copy(from: fd) { send($0, to: 3) }
            end("executor gone")
        }
        return true
    }
    private func copy(from: Int32, _ use: (ArraySlice<UInt8>) -> Bool) {
        var buf = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = read(from, &buf, buf.count)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 || !use(buf[..<n]) { return }
        }
    }
    private func send(_ part: ArraySlice<UInt8>, to: Int32) -> Bool {
        var rest = part
        while !rest.isEmpty {
            let w = rest.withUnsafeBytes { write(to, $0.baseAddress!, $0.count) }
            if w < 0 && errno == EINTR { continue }
            if w <= 0 { return false }
            rest = rest.dropFirst(w)
        }
        return true
    }
}

/// Joins each connection of the guest's browser (port 5002) to the relay of the host app, a socket only this user can open.
/// The relay decides what is reachable. Without --relay nobody listens and the guest has no network at all.
final class Net: NSObject, VZVirtioSocketListenerDelegate {
    let path: String
    private let lock = NSLock()
    private var open = 0
    init(path: String) { self.path = path }

    private func dial() -> Int32? {
        var a = sockaddr_un(); a.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: a.sun_path) else { return nil }
        withUnsafeMutableBytes(of: &a.sun_path) { $0.copyBytes(from: bytes) }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        let r = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        if r != 0 { close(fd); return nil }
        return fd
    }
    private func copy(_ from: Int32, _ to: Int32) {
        var buf = [UInt8](repeating: 0, count: 65536)
        loop: while true {
            let n = read(from, &buf, buf.count)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { break }
            var done = 0
            while done < n {
                let w = buf.withUnsafeBytes { write(to, $0.baseAddress! + done, n - done) }
                if w < 0 && errno == EINTR { continue }
                if w <= 0 { break loop }
                done += w
            }
        }
        shutdown(to, SHUT_WR); shutdown(from, SHUT_RD)
    }
    func listener(_ l: VZVirtioSocketListener, shouldAcceptNewConnection c: VZVirtioSocketConnection,
                  from device: VZVirtioSocketDevice) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard open < 256 else { return false }
        let guest = dup(c.fileDescriptor)
        guard guest >= 0 else { return false }
        guard let host = dial() else { close(guest); return false }
        c.close()
        open += 1
        let both = DispatchGroup()
        for (a, b) in [(guest, host), (host, guest)] {
            both.enter()
            Thread.detachNewThread { self.copy(a, b); both.leave() }
        }
        both.notify(queue: .global()) { close(guest); close(host); self.lock.lock(); self.open -= 1; self.lock.unlock() }
        return true
    }
}

final class Runner: NSObject, NSApplicationDelegate, VZVirtualMachineDelegate {
    var vm: VZVirtualMachine!
    var window: NSWindow?
    var reports: Reports!
    let channel = Channel()
    var ended = false
    let channelListener = VZVirtioSocketListener()
    let net = option("relay").map(Net.init)
    let netListener = VZVirtioSocketListener()
    let provision = flag("provision")
    let work = URL(fileURLWithPath: option("work") ?? ".work")
    let machine = flag("machine")
    var desktop: Desktop?

    func configuration() throws -> VZVirtualMachineConfiguration {
        guard let disk = option("disk") else { throw Fail(description: "--disk is missing") }
        let c = VZVirtualMachineConfiguration()
        c.cpuCount = option("cpus").flatMap(Int.init) ?? 2
        c.memorySize = UInt64(option("memory-mb").flatMap { UInt64($0) } ?? 3072) << 20
        c.platform = VZGenericPlatformConfiguration()

        let boot = VZEFIBootLoader()
        let vars = URL(fileURLWithPath: disk + ".efi")
        boot.variableStore = FileManager.default.fileExists(atPath: vars.path)
            ? VZEFIVariableStore(url: vars) : try VZEFIVariableStore(creatingVariableStoreAt: vars)
        c.bootLoader = boot

        func drive(_ path: String, readOnly: Bool) throws -> VZStorageDeviceConfiguration {
            // Not the automatic mode: with it Linux on Apple silicon can meet read and write errors on a good disk (github.com/utmapp/UTM/issues/4840).
            VZVirtioBlockDeviceConfiguration(
                attachment: try VZDiskImageStorageDeviceAttachment(url: URL(fileURLWithPath: path), readOnly: readOnly, cachingMode: .cached, synchronizationMode: .full))
        }
        c.storageDevices = [try drive(disk, readOnly: false)]
        if !machine, let seed = option("seed") { c.storageDevices.append(try drive(seed, readOnly: true)) }

        if machine, let iso = option("cdrom") {
            let usb = VZXHCIControllerConfiguration()
            let image = try VZDiskImageStorageDeviceAttachment(url: URL(fileURLWithPath: iso), readOnly: true, cachingMode: .cached, synchronizationMode: .full)
            usb.usbDevices = [VZUSBMassStorageDeviceConfiguration(attachment: image)]
            c.usbControllers = [usb]
        }
        if machine, let json = option("folders") {
            guard let all = try? JSONDecoder().decode([Folder].self, from: Data(json.utf8)), !all.isEmpty else { throw Fail(description: "Invalid --folders.") }
            let fs = VZVirtioFileSystemDeviceConfiguration(tag: "hangardive")
            // One is the shared folder itself, several are folders in it, and nothing can be put beside them.
            if all.count == 1 { fs.share = VZSingleDirectoryShare(directory: all[0].shared) }
            else {
                var named: [String: VZSharedDirectory] = [:]
                for f in all {
                    try VZMultipleDirectoryShare.validateName(f.name)
                    guard named.updateValue(f.shared, forKey: f.name) == nil else { throw Fail(description: "Two shared folders have the same name.") }
                }
                fs.share = VZMultipleDirectoryShare(directories: named)
            }
            c.directorySharingDevices = [fs]
        }
        if machine ? flag("net") : provision {
            let nic = VZVirtioNetworkDeviceConfiguration()
            nic.attachment = machine ? try filtered() : VZNATNetworkDeviceAttachment()
            c.networkDevices = [nic]
        }
        let screen = VZVirtioGraphicsDeviceConfiguration()
        let width = option("width").flatMap(Int.init) ?? 1280
        let height = option("height").flatMap(Int.init) ?? 800
        screen.scanouts = [VZVirtioGraphicsScanoutConfiguration(widthInPixels: width, heightInPixels: height)]
        c.graphicsDevices = [screen]
        c.keyboards = [VZUSBKeyboardConfiguration()]
        c.pointingDevices = [VZUSBScreenCoordinatePointingDeviceConfiguration()]
        c.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
        c.memoryBalloonDevices = [VZVirtioTraditionalMemoryBalloonDeviceConfiguration()]
        if machine {
            if flag("interactive") {
                let port = VZVirtioConsolePortConfiguration()
                port.name = VZSpiceAgentPortAttachment.spiceAgentPortName
                let spice = VZSpiceAgentPortAttachment()
                spice.sharesClipboard = true
                port.attachment = spice
                let console = VZVirtioConsoleDeviceConfiguration()
                console.ports[0] = port
                c.consoleDevices = [console]
            }
            // Only for this question. Without it the machine has no such device, and the reader in the ready desktop does nothing.
            if flag("controls") { c.socketDevices = [VZVirtioSocketDeviceConfiguration()] }
            try c.validate()
            return c
        }
        c.socketDevices = [VZVirtioSocketDeviceConfiguration()]

        let log = work.appendingPathComponent("console.log")
        FileManager.default.createFile(atPath: log.path, contents: nil)
        let serial = VZVirtioConsoleDeviceSerialPortConfiguration()
        serial.attachment = VZFileHandleSerialPortAttachment(
            fileHandleForReading: nil, fileHandleForWriting: try FileHandle(forWritingTo: log))
        c.serialPorts = [serial]
        try c.validate()
        return c
    }

    /// Every frame of a machine comes to our own stack, which asks the app over descriptor 4 what may leave. See Stack.swift.
    func filtered() throws -> VZNetworkDeviceAttachment {
        var ends: [Int32] = [-1, -1]
        guard fcntl(4, F_GETFD) >= 0, socketpair(AF_UNIX, SOCK_DGRAM, 0, &ends) == 0 else { throw Fail(description: "The network could not be started.") }
        for fd in ends {
            var out: Int32 = 1 << 20, into: Int32 = 1 << 22            // Apple asks for four times as much to receive
            setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &out, 4); setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &into, 4)
        }
        let attachment = VZFileHandleNetworkDeviceAttachment(fileHandle: FileHandle(fileDescriptor: ends[0], closeOnDealloc: true))
        Stack(link: ends[1], gate: 4, mtu: 1500).start()               // 1500 is also what the attachment expects by itself
        return attachment
    }

    func applicationDidFinishLaunching(_ n: Notification) {
        do { vm = VZVirtualMachine(configuration: try configuration()) } catch {
            if machine { Desktop.finish(error.localizedDescription) }
            say("error \(error)")
            exit(1)
        }
        vm.delegate = self
        if machine {
            desktop = Desktop(vm)
            desktop?.start()
            return
        }
        reports = Reports(folder: work)
        let l = VZVirtioSocketListener()
        l.delegate = reports
        (vm.socketDevices.first as? VZVirtioSocketDevice)?.setSocketListener(l, forPort: 5000)
        if flag("channel") {
            // The host app is gone or ended the job: so does the VM.
            channel.onEnd = { why in
                if self.ended { return }
                self.ended = true
                say(why)
                // A VM that is still starting cannot be stopped. Leaving ends it just as well.
                guard self.vm.canStop else { exit(0) }
                self.vm.stop { _ in exit(0) }
            }
            channel.start()
            channelListener.delegate = channel
            (vm.socketDevices.first as? VZVirtioSocketDevice)?.setSocketListener(channelListener, forPort: 5001)
        }

        if let net {
            netListener.delegate = net
            (vm.socketDevices.first as? VZVirtioSocketDevice)?.setSocketListener(netListener, forPort: 5002)
        }

        if flag("window") {
            // Watch only: the view ignores mouse and keys, and the window never becomes active.
            let view = WatchView(frame: NSRect(x: 0, y: 0, width: 960, height: 600))
            view.virtualMachine = vm
            view.capturesSystemKeys = false
            let w = NSWindow(contentRect: view.frame, styleMask: [.titled, .resizable, .miniaturizable],
                             backing: .buffered, defer: false)
            w.title = "HangarDive VM (watch only)"
            w.contentView = view
            w.orderBack(nil)
            window = w
        }
        let started = Date()
        vm.start { r in
            if case .failure(let e) = r { say("error start: \(e.localizedDescription)"); exit(1) }
            say("started network_cards=\(self.vm.networkDevices.count)")
        }
        if let s = option("seconds").flatMap(Double.init) {
            DispatchQueue.main.asyncAfter(deadline: .now() + s) {
                say("time is up after \(Int(Date().timeIntervalSince(started))) s, reports=\(self.reports.count)")
                self.vm.stop { _ in say("stopped"); exit(self.provision ? 2 : 0) }
            }
        }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard Desktop.matters, let desktop else { return .terminateNow }
        let event = NSAppleEventManager.shared().currentAppleEvent
        let reason = event?.attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason))?.typeCodeValue
        if let reason, [kAELogOut, kAEReallyLogOut, kAERestart, kAEShutDown, kAEQuitAll].contains(reason) {
            MainActor.assumeIsolated { desktop.systemQuit() }
            return .terminateLater
        }
        MainActor.assumeIsolated { desktop.close() }
        return .terminateCancel
    }

    func guestDidStop(_ v: VZVirtualMachine) {
        if machine { MainActor.assumeIsolated { desktop?.stopped() } }
        say("guest shut down")
        exit(0)
    }
    func virtualMachine(_ v: VZVirtualMachine, didStopWithError e: Error) {
        if machine { Desktop.finish(e.localizedDescription) }
        say("error \(e)")
        exit(1)
    }
}

final class WatchView: VZVirtualMachineView {
    override func hitTest(_ p: NSPoint) -> NSView? { nil }
    override var acceptsFirstResponder: Bool { false }
}

signal(SIGPIPE, SIG_IGN)
// AppKit swallows exceptions by default. A VM that did not start must not look like one that runs.
UserDefaults.standard.register(defaults: ["NSApplicationCrashOnExceptions": true])
let app = NSApplication.shared
app.setActivationPolicy(flag("interactive") ? .regular : .accessory)
let runner = Runner()
app.delegate = runner
app.run()
