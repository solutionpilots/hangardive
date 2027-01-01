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
    private var open = 0                                   // questions without an answer. What nobody asked for is dropped
    init(_ tell: @escaping (Data) -> Void) { self.tell = tell }

    func listener(_ l: VZVirtioSocketListener, shouldAcceptNewConnection c: VZVirtioSocketConnection,
                  from device: VZVirtioSocketDevice) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard guest < 0 else { return false }
        let fd = dup(c.fileDescriptor)
        guard fd >= 0 else { return false }
        c.close()
        guest = fd; open = 0
        Thread.detachNewThread { [self] in read(fd) }
        return true
    }

    /// False if nobody is there, or takes nothing any more. Never waits.
    func ask(_ id: UInt32, _ what: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard guest >= 0, what.utf8.count < 100, !what.contains(where: \.isNewline) else { return false }
        let line = Array("\(id) \(what)\n".utf8)
        guard send(guest, line, line.count, MSG_DONTWAIT) == line.count else { shutdown(guest, SHUT_RDWR); return false }
        open += 1
        return true
    }

    private func read(_ fd: Int32) {
        var part = [UInt8](repeating: 0, count: 65536), line = Data()
        loop: while true {
            let n = Darwin.read(fd, &part, part.count)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { break }
            var rest = part[..<n]
            while let end = rest.firstIndex(of: 10) {
                line.append(contentsOf: rest[..<end]); rest = rest[(end + 1)...]
                let whole = line; line = Data()
                lock.lock(); let wanted = open > 0; if wanted { open -= 1 }; lock.unlock()
                if wanted { DispatchQueue.main.async { self.tell(whole) } }
            }
            line.append(contentsOf: rest)
            if line.count > Self.most { break loop }
        }
        lock.lock(); guest = -1; lock.unlock()
        close(fd)
    }
}
