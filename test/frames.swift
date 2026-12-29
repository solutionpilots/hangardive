// The network stack of the helper without a virtual machine, for test/frames.test.ts: frames on stdin and stdout, each after its length in 4 bytes.
// Descriptor 4 goes to the test, which answers as the app does. Built together with Sources/hangardive-vm/Stack.swift.
import Foundation

@main struct Frames {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        var ends: [Int32] = [-1, -1]
        guard socketpair(AF_UNIX, SOCK_DGRAM, 0, &ends) == 0 else { exit(1) }
        var size: Int32 = 1 << 22
        for fd in ends { setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &size, 4); setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &size, 4) }
        // The limits can be made smaller, so that a test does not wait: tcp, halfClosed, young, pieces.
        let small = CommandLine.arguments.dropFirst().compactMap(Double.init)
        var limits = Stack.Limits()
        if small.count == 4 { limits.tcp = Int(small[0]); limits.halfClosed = small[1]; limits.young = small[2]; limits.pieces = small[3] }
        let stack = Stack(link: ends[1], gate: 4, mtu: 1500, limits: limits), end = ends[0]
        Thread { stack.run(); exit(0) }.start()
        Thread {
            var frame = [UInt8](repeating: 0, count: 65536)
            while true {
                let n = recv(end, &frame, frame.count, 0)
                guard n > 0 else { exit(0) }
                var out = withUnsafeBytes(of: UInt32(n).bigEndian, Array.init) + frame[..<n]
                while !out.isEmpty { let w = write(1, out, out.count); guard w > 0 else { exit(0) }; out.removeFirst(w) }
            }
        }.start()
        func bytes(_ n: Int) -> [UInt8] {
            var all = [UInt8](repeating: 0, count: n), at = 0
            while at < n { let r = all.withUnsafeMutableBytes { read(0, $0.baseAddress! + at, n - at) }; guard r > 0 else { exit(0) }; at += r }
            return all
        }
        while true {
            let n = bytes(4).reduce(0) { $0 << 8 | Int($1) }, frame = bytes(n)
            while send(end, frame, n, 0) < 0 && errno == ENOBUFS { usleep(100) }
        }
    }
}
