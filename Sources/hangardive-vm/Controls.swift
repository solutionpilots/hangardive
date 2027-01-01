import Foundation
import Virtualization

/// The line to the reader in the ready desktop, `guest/controls.py`. A question goes in, one line comes back, and it goes on to the app unread.
/// Any program in the machine can connect here in its place, so nothing here relies on what comes, only on how much.
final class Controls: NSObject, VZVirtioSocketListenerDelegate {
    static let port: UInt32 = 5003
    private static let most = 1 << 18                     // for one answer
    private let tell: (Data) -> Void
    private let lock = NSLock()
    private var guest: Int32 = -1
    private var open: Set<UInt32> = []                     // questions without an answer. What nobody asked for is dropped
    private static let stray = 100                         // and after so many lines of that, so is the one who sends them
    init(_ tell: @escaping (Data) -> Void) { self.tell = tell }

    func listener(_ l: VZVirtioSocketListener, shouldAcceptNewConnection c: VZVirtioSocketConnection,
                  from device: VZVirtioSocketDevice) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard guest < 0 else { return false }
        let fd = dup(c.fileDescriptor)
        guard fd >= 0 else { return false }
        c.close()
        guest = fd; open = []
        Thread.detachNewThread { [self] in read(fd) }
        return true
    }

    /// False if nobody is there, or takes nothing any more. Never waits.
    func ask(_ id: UInt32, _ what: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard guest >= 0, what.utf8.count < 100, !what.contains(where: \.isNewline) else { return false }
        let line = Array("\(id) \(what)\n".utf8)
        guard send(guest, line, line.count, MSG_DONTWAIT) == line.count else { shutdown(guest, SHUT_RDWR); return false }
        if open.count > 50 { open = [] }                    // nobody waits that long
        open.insert(id)
        return true
    }

    private func read(_ fd: Int32) {
        var part = [UInt8](repeating: 0, count: 65536), line = Data(), stray = 0
        loop: while true {
            let n = Darwin.read(fd, &part, part.count)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { break }
            var rest = part[..<n]
            while let end = rest.firstIndex(of: 10) {
                line.append(contentsOf: rest[..<end]); rest = rest[(end + 1)...]
                if line.count > Self.most { break loop }
                let whole = line; line = Data()
                let id = whole.prefix(11).firstIndex(of: 32).flatMap { UInt32(String(decoding: whole[..<$0], as: UTF8.self)) }
                lock.lock(); let wanted = id.map { open.remove($0) != nil } ?? false; lock.unlock()
                if wanted { stray = 0; DispatchQueue.main.async { self.tell(whole) } } else { stray += 1 }
                if stray > Self.stray { break loop }
            }
            line.append(contentsOf: rest)
            if line.count > Self.most { break loop }
        }
        lock.lock(); guest = -1; lock.unlock()
        close(fd)
    }
}
