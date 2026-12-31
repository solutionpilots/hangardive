// hangardive-parakeet transcribe FOLDER_OF_THE_MODEL
// The sound on standard input (16 kHz, mono, 16 bit), the list of words as JSON in HANGARDIVE_WORDS, {"text": …} on standard output.
// It never loads anything from the network: the app has put the model in the folder and checked it.
import FluidAudio
import Foundation

func say(_ v: [String: Any]) { FileHandle.standardOutput.write((try! JSONSerialization.data(withJSONObject: v)) + Data("\n".utf8)) }
func fail(_ why: String) -> Never { say(["error": why]); exit(1) }

let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 2, args[0] == "transcribe" else { fail("usage: transcribe FOLDER") }
ModelHub.offlineMode = true
// Nothing of what is said, and no word of the list, goes into a log.
AppLogger.minimumLevel = .fault
AppLogger.mirrorsToConsole = false
do {
    let sound = (try FileHandle.standardInput.readToEnd()) ?? Data()
    var samples = sound.withUnsafeBytes { $0.bindMemory(to: Int16.self).map { Float($0) / 32768 } }
    if samples.count < 16000 { samples += [Float](repeating: 0, count: 16000 - samples.count) }
    let manager = AsrManager()
    try await manager.loadModels(try await AsrModels.load(from: URL(fileURLWithPath: args[1]), version: .v3))
    let words = (try? JSONSerialization.jsonObject(with: Data((ProcessInfo.processInfo.environment["HANGARDIVE_WORDS"] ?? "[]").utf8))) as? [String] ?? []
    if !words.isEmpty { await manager.setCustomVocabulary(words.map { CustomVocabularyTerm(text: $0) }) }
    var state = TdtDecoderState.make()
    say(["text": try await manager.transcribe(samples, decoderState: &state).text])
} catch { fail(error.localizedDescription) }
