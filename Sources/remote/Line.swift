// The TCP connection to the computer: every read and write has a limit in time, so nothing here waits for ever.
import Darwin
import Foundation

struct Fail: Error, CustomStringConvertible {
    let code: String, description: String
    init(_ code: String, _ why: String) { self.code = code; description = why }
}

final class Line {
    let fd: Int32
    private let writing = NSLock()
    private var until: ContinuousClock.Instant?, late = ""
    /// True once Stop was pressed: a write that is stuck then goes on trying, as the keys are let go behind it. The process ends soon anyway.
    var ending: () -> Bool = { false }
    init(_ fd: Int32) { self.fd = fd }

    /// Tries every address of the name, IPv4 and IPv6.
    static func open(_ host: String, _ port: Int, seconds: Int32 = 8) throws -> Line {
        var hints = addrinfo(), list: UnsafeMutablePointer<addrinfo>?
        hints.ai_socktype = SOCK_STREAM
        hints.ai_flags = AI_NUMERICSERV
        guard getaddrinfo(host, String(port), &hints, &list) == 0 else { throw Fail("unreachable", "There is no computer with this name or address.") }
        defer { freeaddrinfo(list) }
        var last: Int32 = 0
        var next = list
        while let a = next {
            next = a.pointee.ai_next
            let fd = socket(a.pointee.ai_family, SOCK_STREAM, 0)
            guard fd >= 0 else { last = errno; continue }
            set(fd)
            let flags = fcntl(fd, F_GETFL)
            _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)
            var why: Int32 = connect(fd, a.pointee.ai_addr, a.pointee.ai_addrlen) == 0 ? 0 : errno
            if why == EINPROGRESS {
                var p = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
                if poll(&p, 1, seconds * 1000) == 1 { var n = socklen_t(4); getsockopt(fd, SOL_SOCKET, SO_ERROR, &why, &n) } else { why = ETIMEDOUT }
            }
            if why == 0 { _ = fcntl(fd, F_SETFL, flags); return Line(fd) }
            last = why
            Darwin.close(fd)
        }
        switch last {
        case ECONNREFUSED: throw Fail("refused", "Nothing answers on port \(port) of this computer. Check that its VNC server runs, and the port.")
        case EHOSTUNREACH, ENETUNREACH, EHOSTDOWN, EPERM, EACCES: throw Fail("unreachable", "This computer cannot be reached. Check the address and the network, and that macOS allows HangarDive in System Settings, Privacy & Security, Local Network.")
        default: throw Fail("unreachable", "This computer does not answer. Check the address, the network and whether the computer is on.")
        }
    }

    private static func set(_ fd: Int32) {
        var on: Int32 = 1, idle: Int32 = 5, every: Int32 = 3, times: Int32 = 3
        let four = socklen_t(4)
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, four)
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, four)
        // A computer that is gone without a word is noticed after 14 seconds.
        setsockopt(fd, SOL_SOCKET, SO_KEEPALIVE, &on, four)
        setsockopt(fd, IPPROTO_TCP, TCP_KEEPALIVE, &idle, four)
        setsockopt(fd, IPPROTO_TCP, TCP_KEEPINTVL, &every, four)
        setsockopt(fd, IPPROTO_TCP, TCP_KEEPCNT, &times, four)
        // A read or write wakes up this often, to look whether its time is over.
        var limit = timeval(tv_sec: 1, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
    }

    /// By when everything that is read from now on has to be there, however slowly it comes. nil: a screen on which nothing happens may be silent as long as the connection lasts. Only for the thread that reads.
    func within(_ seconds: Int?, _ why: String = "The computer stopped in the middle of an answer.") { until = seconds.map { ContinuousClock.now + .seconds($0) }; late = why }

    /// With MSG_PEEK it only waits for the first byte and leaves it there.
    func read(_ count: Int, _ flags: Int32 = 0) throws -> [UInt8] {
        guard count > 0 else { return [] }
        var at = 0
        var why: Fail?
        let all = [UInt8](unsafeUninitializedCapacity: count) { buffer, done in
            while at < count {
                if let until, ContinuousClock.now >= until { why = Fail("server", late); break }
                let n = recv(fd, buffer.baseAddress! + at, count - at, flags)
                if n > 0 { at += n; continue }
                if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
                why = n == 0 ? Fail("lost", "The computer closed the connection.") : Fail("lost", "The connection to the computer was lost.")
                break
            }
            done = at
        }
        if let why { throw why }
        return all
    }
    func skip(_ count: Int) throws { var left = count; while left > 0 { let n = min(left, 65536); _ = try read(n); left -= n } }
    func u8() throws -> Int { Int(try read(1)[0]) }
    func u16() throws -> Int { let b = try read(2); return Int(b[0]) << 8 | Int(b[1]) }
    func u32() throws -> Int { let b = try read(4); return b.reduce(0) { $0 << 8 | Int($1) } }

    func write(_ bytes: [UInt8]) throws {
        writing.lock()
        defer { writing.unlock() }
        var at = 0, end = ContinuousClock.now + .seconds(5)
        while at < bytes.count {
            let n = bytes.withUnsafeBytes { send(fd, $0.baseAddress! + at, bytes.count - at, 0) }
            if n > 0 { at += n; end = ContinuousClock.now + .seconds(5); continue }
            if n < 0 && errno == EINTR || n < 0 && errno == EAGAIN && (ContinuousClock.now < end || ending()) { continue }
            throw Fail("lost", "The connection to the computer was lost.")
        }
    }

    /// Waits until the other end has everything that was sent. With a tunnel that is the end of the tunnel on this Mac.
    func arrived(within ms: Int, unless off: () -> Bool = { false }) -> Bool {
        let end = ContinuousClock.now + .milliseconds(ms)
        while true {
            var left: Int32 = 0, n = socklen_t(4)
            guard getsockopt(fd, SOL_SOCKET, SO_NWRITE, &left, &n) == 0 else { return false }
            if left == 0 { return true }
            if off() || ContinuousClock.now >= end { return false }
            usleep(500)
        }
    }
    /// Nothing is on its way that is known here: all that was sent has arrived, and nothing has come that was not read yet.
    var silent: Bool {
        var come: Int32 = 0, left: Int32 = 0, n = socklen_t(4)
        return ioctl(fd, UInt(0x4004667f), &come) == 0 && come == 0 && getsockopt(fd, SOL_SOCKET, SO_NWRITE, &left, &n) == 0 && left == 0      // the first is FIONREAD, which Swift does not know
    }
    func close() { shutdown(fd, SHUT_RDWR) }
}

func big16(_ n: Int) -> [UInt8] { [UInt8(n >> 8 & 255), UInt8(n & 255)] }
func big32(_ n: Int) -> [UInt8] { [UInt8(n >> 24 & 255), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)] }
