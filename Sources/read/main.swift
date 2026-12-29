// Reads the pictures of a machine for the check of a step, with the text recognition of macOS. Nothing leaves the Mac.
// Standard input, any number of times: 4 bytes length (big endian, without these 4), 1 byte kind, content. Each gets one line of JSON on standard output, in the same order.
//   R, a JPEG:                                       {"width", "height", "words": [[text, line, x, y, w, h], …]}, in pixels from the top left
//   T, x y w h (4 bytes each), a JPEG:               {"jpeg": that part of it, in base64}
//   C, x y w h and the length of the first JPEG (4 bytes each), two JPEGs:   {"box": [columns, rows] with a visible difference inside x y w h, "all": share of the whole picture that differs}
import CoreGraphics
import Foundation
import ImageIO
import Vision

func picture(_ d: Data) -> CGImage? {
    guard let s = CGImageSourceCreateWithData(d as CFData, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(s, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
}
/// Vision's boxes for words also cover the space between them. Where the writing itself begins and ends tells one entry of a menu bar from the next.
func ink(_ p: [UInt8], _ width: Int, _ height: Int, _ x: Int, _ y: Int, _ w: Int, _ h: Int) -> (Int, Int) {
    let xs = max(0, x)..<max(max(0, x), min(width, x + w)), ys = max(0, y)..<max(max(0, y), min(height, y + h))
    var seen: [Int: Int] = [:]
    for y in ys { for x in xs { let i = (y * width + x) * 4; seen[Int(p[i]) / 16 * 256 + Int(p[i + 1]) / 16 * 16 + Int(p[i + 2]) / 16, default: 0] += 1 } }
    guard let ground = seen.max(by: { $0.value < $1.value })?.key else { return (x, w) }
    let r = (ground >> 8) * 16 + 8, g = (ground >> 4 & 15) * 16 + 8, b = (ground & 15) * 16 + 8
    let marked = xs.filter { x in ys.contains { y in let i = (y * width + x) * 4; return abs(Int(p[i]) - r) + abs(Int(p[i + 1]) - g) + abs(Int(p[i + 2]) - b) > 150 } }
    guard let first = marked.first, let last = marked.last else { return (x, w) }
    return (first, last - first + 1)
}
/// After an update of the app or of macOS, macOS first prepares the recognition for the Neural Engine. That takes up to half a minute and can fail while other programs do the same, but works soon after. The app starts a new reader if this one gives up.
func recognise(_ image: CGImage) -> [VNRecognizedTextObservation]? {
    for pause in [1.0, 3, 0] {
        let request = VNRecognizeTextRequest()
        set(request)
        do { try VNImageRequestHandler(cgImage: image).perform([request]); return request.results ?? [] }
        catch { FileHandle.standardError.write(Data("text recognition: \(error)\n".utf8)); Thread.sleep(forTimeInterval: pause) }
    }
    return nil
}
func set(_ request: VNRecognizeTextRequest) {
    request.recognitionLevel = CommandLine.arguments.contains("--fast") ? .fast : .accurate
    request.usesLanguageCorrection = false                 // names of files and buttons stay as they are written
    request.recognitionLanguages = ["en-US", "de-DE"]
}
func words(_ d: Data) -> [String: Any]? {
    guard let image = picture(d) else { return nil }
    guard let found = recognise(image) else { return nil }
    let w = Double(image.width), h = Double(image.height), dots = pixels(image); var out: [[Any]] = []
    for (n, line) in found.enumerated() {
        guard let best = line.topCandidates(1).first else { continue }
        // Word by word: a whole menu bar is one line for Vision.
        for part in best.string.split(separator: " ") {
            let box = ((try? best.boundingBox(for: part.startIndex..<part.endIndex)) ?? nil)?.boundingBox ?? line.boundingBox
            let (x, wide) = ink(dots, image.width, image.height, Int(box.minX * w), Int((1 - box.maxY) * h), Int((box.width * w).rounded(.up)), Int((box.height * h).rounded(.up)))
            out.append([String(part), n, x, Int((1 - box.maxY) * h), wide, Int((box.height * h).rounded(.up))])
        }
    }
    return ["width": image.width, "height": image.height, "words": out]
}
func pixels(_ image: CGImage) -> [UInt8] {
    var out = [UInt8](repeating: 0, count: image.width * image.height * 4)
    out.withUnsafeMutableBytes { CGContext(data: $0.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height)) }
    return out
}
func compare(_ d: Data) -> [String: Any]? {
    guard d.count > 20 else { return nil }
    let n = (0..<5).map { Int(Int32(bitPattern: number(d, $0 * 4))) }
    guard n[4] >= 0, d.count >= 20 + n[4], let a = picture(d.subdata(in: 20..<20 + n[4])), let b = picture(d.subdata(in: 20 + n[4]..<d.count)) else { return nil }
    if a.width != b.width || a.height != b.height { return ["box": [n[2], n[3]], "all": 1] }
    let p = pixels(a), q = pixels(b), w = a.width, h = a.height
    let left = max(0, n[0]), top = max(0, n[1]), right = min(w, n[0] + n[2]), bottom = min(h, n[1] + n[3])
    var columns = Set<Int>(), rows = Set<Int>(), all = 0
    p.withUnsafeBufferPointer { p in q.withUnsafeBufferPointer { q in
        for y in 0..<h { for x in 0..<w {
            let i = (y * w + x) * 4
            // 48 of 255: more than the noise of a JPEG.
            guard abs(Int(p[i]) - Int(q[i])) > 48 || abs(Int(p[i + 1]) - Int(q[i + 1])) > 48 || abs(Int(p[i + 2]) - Int(q[i + 2])) > 48 else { continue }
            all += 1
            if x >= left, x < right, y >= top, y < bottom { columns.insert(x); rows.insert(y) }
        } }
    } }
    return ["box": [columns.count, rows.count], "all": Double(all) / Double(w * h)]
}
/// The place around a step, for a model or a person who should look at it.
func cut(_ d: Data) -> [String: Any]? {
    guard d.count > 16, let image = picture(d.subdata(in: 16..<d.count)) else { return nil }
    let n = (0..<4).map { Int(Int32(bitPattern: number(d, $0 * 4))) }, out = NSMutableData()
    guard let part = image.cropping(to: CGRect(x: n[0], y: n[1], width: n[2], height: n[3])), let to = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(to, part, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    return CGImageDestinationFinalize(to) ? ["jpeg": (out as Data).base64EncodedString()] : nil
}
func number(_ d: Data, _ at: Int) -> UInt32 { d.subdata(in: at..<at + 4).reduce(0) { $0 << 8 | UInt32($1) } }

let input = FileHandle.standardInput
func take(_ n: Int) -> Data? {
    var d = Data()
    while d.count < n { guard let more = try? input.read(upToCount: n - d.count), !more.isEmpty else { return nil }; d.append(more) }
    return d
}
while let head = take(4), case let size = Int(number(head, 0)), size > 0, size < 64 << 20, let body = take(size) {
    autoreleasepool {
        let content = body.subdata(in: 1..<body.count), out = body[0] == UInt8(ascii: "R") ? words(content) : body[0] == UInt8(ascii: "C") ? compare(content) : cut(content)
        var line = (try? JSONSerialization.data(withJSONObject: out ?? ["error": "not a picture"])) ?? Data("{}".utf8)
        line.append(10); FileHandle.standardOutput.write(line)
    }
}
