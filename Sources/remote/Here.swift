// Is the other end this Mac itself? Asked after the connection stands and before anything is said on it, the password least of all.
import Darwin
import Foundation

enum Here {
    /// These show the screen of the Mac they run on. launchd listens for the first two until somebody connects.
    static let mirrors = ["screensharingd", "launchd", "ARDAgent", "AppleVNCServer", "OSXvnc-server", "Vine Server"]

    /// `local`: the person was told that the address is on this Mac, so it has to be.
    static func check(_ line: Line, _ port: Int, local: Bool) throws {
        let peer = address(line.fd), loop = peer.map { $0.hasPrefix("127.") || $0 == "::1" } ?? false
        if local && !loop { throw Fail("unreachable", "This address does not lead to this Mac itself. Enter the address of the other computer.") }
        guard let peer, loop || own().contains(peer) else { return }
        if let name = listener(peer, port, tables()), mirrors.contains(where: { name.hasPrefix($0) || $0.hasPrefix(name) && name.count > 6 }) {
            throw Fail("this-mac", "This is the screen of the Mac that HangarDive runs on. It cannot control itself.")
        }
    }

    /// Without the name of the interface, and an IPv4 address in its short form.
    private static func plain(_ a: UnsafePointer<sockaddr>) -> String? {
        var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        guard [AF_INET, AF_INET6].contains(Int32(a.pointee.sa_family)), getnameinfo(a, socklen_t(a.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { return nil }
        let s = String(cString: text).split(separator: "%")[0]
        return s.lowercased().hasPrefix("::ffff:") ? String(s.dropFirst(7)) : String(s)
    }
    private static func address(_ fd: Int32) -> String? {
        var all = sockaddr_storage(), n = socklen_t(MemoryLayout<sockaddr_storage>.size)
        return withUnsafeMutablePointer(to: &all) { p in p.withMemoryRebound(to: sockaddr.self, capacity: 1) { getpeername(fd, $0, &n) == 0 ? plain($0) : nil } }
    }
    private static func own() -> Set<String> {
        var list: UnsafeMutablePointer<ifaddrs>?, out = Set<String>()
        guard getifaddrs(&list) == 0 else { return out }
        defer { freeifaddrs(list) }
        var next = list
        while let i = next { if let a = i.pointee.ifa_addr, let s = plain(a) { out.insert(s) }; next = i.pointee.ifa_next }
        return out
    }
    private static func tables() -> String {
        let p = Process(), out = Pipe()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/netstat")
        p.arguments = ["-anv", "-p", "tcp"]
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return "" }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return String(decoding: data, as: UTF8.self)
    }
    /// The program that listens for this address: one that asked for exactly this address goes before one that takes all.
    static func listener(_ address: String, _ port: Int, _ table: String) -> String? {
        var any: String?, other: String?
        for row in table.split(separator: "\n") where row.contains("LISTEN") {
            // proto recv send local foreign state … name:pid …, and the name may have spaces
            let parts = row.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
            guard parts.count > 6, let state = parts.firstIndex(of: "LISTEN"), let at = parts[3].lastIndex(of: "."), parts[3][parts[3].index(after: at)...] == String(port) else { continue }
            let local = String(parts[3][..<at]).split(separator: "%")[0], rest = parts[(state + 1)...].joined(separator: " ")
            guard let m = rest.firstMatch(of: #/([A-Za-z][^:]*):\d+/#) else { continue }
            let name = String(m.1).trimmingCharacters(in: .whitespaces)
            if local == address { return name }
            // One program can take a port for IPv4 and another one for IPv6.
            if local == "*" { if parts[0].hasSuffix("46") || parts[0].hasSuffix(address.contains(":") ? "6" : "4") { any = any ?? name } else { other = other ?? name } }
        }
        return any ?? other
    }
}
