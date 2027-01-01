// Presses a button in a window of another program, as a person would, through macOS accessibility. For test/release-update.ts: the app takes no debugger.
// Usage: press PID TITLE SECONDS GIVE_UP. Waits for the button. Ends with 1 if it does not come or a button GIVE_UP shows up, with 2 if macOS does not allow this.
import ApplicationServices
import Foundation

func fail(_ status: Int32, _ why: String) -> Never { FileHandle.standardError.write("\(why)\n".data(using: .utf8)!); exit(status) }
let args = CommandLine.arguments
guard args.count == 5, let pid = pid_t(args[1]), let seconds = Double(args[3]) else { fail(64, "usage: press PID TITLE SECONDS GIVE_UP") }
let want = args[2], giveUp = args[4]
if !AXIsProcessTrusted() { fail(2, "macOS does not let this program use accessibility") }
let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 5)      // no single question may hang

func value(_ e: AXUIElement, _ name: String) -> AnyObject? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
var seen: [String] = [], buttons: [String: AXUIElement] = [:], looked = 0, asked = false
func read(_ e: AXUIElement, _ depth: Int) {
  looked += 1; if depth > 60 || looked > 20000 { return }
  let role = value(e, kAXRoleAttribute) as? String ?? ""
  let said = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].compactMap { value(e, $0) as? String }.filter { !$0.isEmpty }
  if role == kAXButtonRole { for s in said { buttons[s] = e } }
  if role == kAXButtonRole || role == kAXStaticTextRole { seen += said }
  for child in value(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] { read(child, depth + 1) }
}

let end = Date().addingTimeInterval(seconds)
repeat {
  // Chromium builds the tree of its pages only once somebody asks for it, and 2 seconds later: asking again starts those anew, so once is all.
  if !asked { asked = AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success }
  seen = []; buttons = [:]; looked = 0
  for window in value(app, kAXWindowsAttribute) as? [AXUIElement] ?? [] { read(window, 0) }
  if let button = buttons[want] {
    let result = AXUIElementPerformAction(button, kAXPressAction as CFString)
    if result == .success { exit(0) }
    fail(1, "pressing \(want) did not work: error \(result.rawValue)")
  }
  if buttons[giveUp] != nil { break }
  Thread.sleep(forTimeInterval: 0.5)
} while Date() < end
// A locked screen shows other programs no window: the application itself comes back in its place.
let locked = (value(app, kAXWindowsAttribute) as? [AXUIElement])?.contains { value($0, kAXRoleAttribute) as? String == kAXApplicationRole } == true
fail(1, "no button \(want).\(locked ? " macOS shows no window, is the screen locked?" : "") On the screen: \(seen.joined(separator: " | ").prefix(2000))")
