// Records from the microphone, and turns speech into text with Apple's recognition. The only part of HangarDive that opens the microphone. The sound stays in memory, on pipes, and is never a file.
//   record [--from FILE]   the sound as 16 kHz, one channel, 16 bit numbers on standard output until standard input closes, at most 5 minutes. Standard error: {"recording":true} or {"error":WHY}. --from reads a file instead of the microphone, for tests.
//   status LANGUAGE        {"os": macOS 26 or newer, "language": the one it would use or null, "installed": …}
//   languages              {"languages": […]}
//   load LANGUAGE          loads it from Apple
//   transcribe LANGUAGE    the sound on standard input, {"text": …}. Nothing leaves the Mac.
import AVFoundation
import Foundation
import Speech

let wanted = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
func say(_ v: [String: Any], to: FileHandle = .standardOutput) {
    var d = (try? JSONSerialization.data(withJSONObject: v)) ?? Data("{}".utf8); d.append(10); try? to.write(contentsOf: d)
}
func fail(_ why: String, to: FileHandle = .standardOutput) -> Never { say(["error": why], to: to); exit(1) }

/// From one format to another, piece by piece. `nil` at the end gives what was still inside.
final class Converter {
    let inner: AVAudioConverter, out: AVAudioFormat
    init?(_ from: AVAudioFormat, _ to: AVAudioFormat) { guard let c = AVAudioConverter(from: from, to: to) else { return nil }; inner = c; out = to }
    func convert(_ buffer: AVAudioPCMBuffer?) -> AVAudioPCMBuffer? {
        let frames = buffer.map { Double($0.frameLength) * out.sampleRate / $0.format.sampleRate } ?? 0
        guard let result = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: AVAudioFrameCount(frames) + 4096) else { return nil }
        var given = false, error: NSError?
        inner.convert(to: result, error: &error) { _, status in
            guard let buffer else { status.pointee = .endOfStream; return nil }
            if given { status.pointee = .noDataNow; return nil }
            given = true; status.pointee = .haveData; return buffer
        }
        return error == nil ? result : nil
    }
}
func send(_ b: AVAudioPCMBuffer?) {
    guard let b, b.frameLength > 0, let data = b.int16ChannelData else { return }
    do { try FileHandle.standardOutput.write(contentsOf: Data(bytes: data[0], count: Int(b.frameLength) * 2)) } catch { exit(1) }
}
/// Until the app closes the pipe, also because it ended.
func wait() { while let d = try? FileHandle.standardInput.read(upToCount: 64), !d.isEmpty {} }

func record(from file: String?) async {
    let err = FileHandle.standardError
    if let file {
        guard let f = try? AVAudioFile(forReading: URL(fileURLWithPath: file)), let all = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(f.length)), (try? f.read(into: all)) != nil, let c = Converter(f.processingFormat, wanted) else { fail("file", to: err) }
        say(["recording": true], to: err); send(c.convert(all)); send(c.convert(nil)); wait(); return
    }
    // macOS asks the person the first time. It asks for the app that started this program.
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: break
    case .notDetermined: if !(await AVCaptureDevice.requestAccess(for: .audio)) { fail("denied", to: err) }
    default: fail("denied", to: err)
    }
    let engine = AVAudioEngine(), input = engine.inputNode, format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0, let c = Converter(format, wanted) else { fail("nomic", to: err) }
    var frames = 0
    input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
        guard frames < 16000 * 300, let out = c.convert(buffer) else { return }
        frames += Int(out.frameLength); send(out)
    }
    do { try engine.start() } catch { fail("start", to: err) }
    say(["recording": true], to: err)
    wait()
    input.removeTap(onBus: 0); engine.stop(); send(c.convert(nil))
}

@available(macOS 26, *)
func language(_ name: String) async -> Locale? { await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: name)) }
@available(macOS 26, *)
func installed(_ l: Locale) async -> Bool { await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == l.identifier(.bcp47) } }

@available(macOS 26, *)
func transcribe(_ name: String, _ sound: Data) async throws -> String {
    guard let locale = await language(name), await installed(locale) else { fail("the language is not loaded") }
    let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
    let count = sound.count / 2
    guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: AVAudioFrameCount(count)), let data = buffer.int16ChannelData else { return "" }
    buffer.frameLength = AVAudioFrameCount(count)
    sound.withUnsafeBytes { _ = memcpy(data[0], $0.baseAddress!, count * 2) }
    var ready = buffer
    if let best = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]), best != wanted {
        guard let c = Converter(wanted, best), let other = c.convert(buffer) else { fail("the sound cannot be converted") }
        ready = other
    }
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    async let text: String = { var all = ""; for try await r in transcriber.results { all += String(r.text.characters) }; return all }()
    feed.yield(AnalyzerInput(buffer: ready)); feed.finish()
    if let last = try await analyzer.analyzeSequence(stream) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
    return try await text
}

let args = Array(CommandLine.arguments.dropFirst())
let what = args.first ?? "", name = args.count > 1 ? args[1] : ""
if what == "record" {
    await record(from: args.count > 2 && args[1] == "--from" ? args[2] : nil)
} else if #available(macOS 26, *) {
    do {
        switch what {
        case "status":
            let l = await language(name)
            var there = false; if let l { there = await installed(l) }
            say(["os": true, "language": l.map { $0.identifier as Any } ?? NSNull(), "installed": there])
        case "languages": say(["languages": await SpeechTranscriber.supportedLocales.map(\.identifier).sorted()])
        case "load":
            guard let l = await language(name) else { fail("unknown language") }
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [SpeechTranscriber(locale: l, preset: .transcription)]) { try await request.downloadAndInstall() }
            say(["ok": true])
        case "transcribe": say(["text": try await transcribe(name, (try FileHandle.standardInput.readToEnd()) ?? Data())])
        default: fail("unknown command")
        }
    } catch { fail(error.localizedDescription) }
} else if what == "status" {
    say(["os": false, "language": NSNull(), "installed": false])
} else if what == "languages" {
    say(["languages": [String]()])
} else {
    fail("needs macOS 26")
}
