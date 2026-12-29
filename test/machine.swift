// Test only. Observe the Mac while the VM runs, or read text from one guest picture.
import AppKit
import Vision

if CommandLine.arguments.contains("--session") {
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    let locked = session?["CGSSessionScreenIsLocked"] as? Bool == true
    print(locked ? "locked" : "unlocked", CGDisplayIsAsleep(CGMainDisplayID()) != 0 ? "asleep" : "awake")
    exit(0)
}

if CommandLine.arguments.contains("--watch") {
    let workspace = NSWorkspace.shared
    let front = workspace.frontmostApplication?.processIdentifier
    let pointer = NSEvent.mouseLocation
    let start = ProcessInfo.processInfo.systemUptime
    var samples = 0, focus = 0, moves = 0, asleep = 0
    let observer = workspace.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification,
                                                            object: nil, queue: .main) { _ in focus += 1 }
    print("ready")
    fflush(stdout)
    let pipe = DispatchSource.makeReadSource(fileDescriptor: 0, queue: .main)
    pipe.setEventHandler {
        print("\(samples) samples in \(Int(ProcessInfo.processInfo.systemUptime - start)) s, \(asleep) asleep, \(focus) focus changes, \(moves) pointer changes")
        exit(focus == 0 && moves == 0 ? 0 : 1)
    }
    pipe.resume()
    let timer = Timer.scheduledTimer(withTimeInterval: 0.01, repeats: true) { _ in
        samples += 1
        if CGDisplayIsAsleep(CGMainDisplayID()) != 0 { asleep += 1 }
        if workspace.frontmostApplication?.processIdentifier != front { focus += 1 }
        if NSEvent.mouseLocation != pointer { moves += 1 }
    }
    RunLoop.main.run()
    workspace.notificationCenter.removeObserver(observer)
    timer.invalidate()
}

let bytes = FileHandle.standardInput.readDataToEndOfFile()
let image = NSBitmapImageRep(data: bytes)!
if CommandLine.arguments.contains("--dimensions") {
    print("\(image.pixelsWide)x\(image.pixelsHigh)")
    exit(0)
}
if CommandLine.arguments.contains("--moved") {
    if image.colorAt(x: 100, y: 100)!.redComponent < 0.7 && image.colorAt(x: 800, y: 400)!.redComponent > 0.9 { print("moved") }
    exit(0)
}
if CommandLine.arguments.contains("--desktop") {
    // The light Xfce panel, the background and the bottom launcher.
    func light(_ x: Int, _ y: Int) -> Bool { image.colorAt(x: x, y: y)!.redComponent > 0.7 }
    if light(200, 10) && !light(200, 50) && light(500, 755) { print("ready") }
    exit(0)
}
let request = VNRecognizeTextRequest()
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
try VNImageRequestHandler(cgImage: image.cgImage!).perform([request])
for line in request.results ?? [] {
    if let best = line.topCandidates(1).first { print(best.string) }
}
