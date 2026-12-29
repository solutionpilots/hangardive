// Two things only macOS can do for the app.
// 1. Asks the person at this Mac to confirm with Touch ID, or with their password where there is none: HangarDive "reason"
//    Exit code 0: confirmed. 1: not confirmed. 2: this Mac cannot ask. With --check it only tells whether it could.
// 2. Keeps logins in the Keychain: HangarDive --keychain save|delete ID, and --keychain read ID "reason", which always asks the person first. Secrets go through standard input and output, never through arguments.
//    Exit code 0: done. 3: there is no such entry. 4: the Keychain refused; the reason is on standard error.
import Foundation
import LocalAuthentication
import Security

func confirm(_ reason: String, _ then: @escaping () -> Never) -> Never {
    let context = LAContext(); var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { print(error?.localizedDescription ?? "not available"); exit(2) }
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: String(reason.prefix(200))) { ok, _ in if ok { then() } else { exit(1) } }
    dispatchMain()
}
func keychain(_ what: String, _ id: String) -> Never {
    let entry: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "HangarDive login", kSecAttrAccount as String: id]
    func end(_ s: OSStatus) -> Never {
        if s == errSecSuccess { exit(0) }
        FileHandle.standardError.write(Data(((SecCopyErrorMessageString(s, nil) as String?) ?? "error \(s)").utf8))
        exit(s == errSecItemNotFound ? 3 : 4)
    }
    switch what {
    case "save":
        let data = FileHandle.standardInput.readDataToEndOfFile()
        guard !data.isEmpty, data.count < 20000 else { exit(4) }
        let s = SecItemUpdate(entry as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if s != errSecItemNotFound { end(s) }
        end(SecItemAdd(entry.merging([kSecValueData as String: data, kSecAttrLabel as String: "HangarDive login"]) { $1 } as CFDictionary, nil))
    case "read":
        var out: CFTypeRef?
        let s = SecItemCopyMatching(entry.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &out)
        if s == errSecSuccess, let d = out as? Data { FileHandle.standardOutput.write(d) }
        end(s)
    case "delete": end(SecItemDelete(entry as CFDictionary))
    default: exit(4)
    }
}
let arguments = CommandLine.arguments
if arguments.count >= 4, arguments[1] == "--keychain" {
    if arguments[2] != "read" { keychain(arguments[2], arguments[3]) }
    confirm(arguments.count > 4 ? arguments[4] : "read a saved login") { keychain("read", arguments[3]) }
}

if arguments.contains("--check") {
    let context = LAContext(); var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { print(error?.localizedDescription ?? "not available"); exit(2) }
    let touch = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    print(touch ? "Touch ID" : "password"); exit(0)
}
confirm(arguments.count > 1 ? arguments[1] : "approve one step") { exit(0) }
