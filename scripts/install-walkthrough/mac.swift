// Installs the published Rolla on a Mac the way a visitor does: opens the website in Safari, presses
// Download, drags Rolla into Applications, opens it and presses through every window with a real
// mouse until Rolla shows its first page. The Mac counterpart of windows.ps1, with the same output.
// Started by mac.sh, which sets the computer up. Meant for a throwaway computer: it installs Rolla.
//
//   walkthrough <folder> <address to open> [address to download from instead of pressing Download]
//   walkthrough <folder> installer              the .dmg is in Downloads already
import AppKit
import ApplicationServices

setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
let out = URL(fileURLWithPath: arguments[1])
try! FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let downloads = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
let installed = "/Applications/Rolla.app"
let fromInstaller = arguments[2] == "installer"
guard AXIsProcessTrusted() else { print("This program may not read other apps' windows (Accessibility)."); exit(3) }

@discardableResult func run(_ command: String, _ args: String...) -> String {
  let process = Process(), pipe = Pipe()
  process.executableURL = URL(fileURLWithPath: command); process.arguments = args; process.standardOutput = pipe; process.standardError = pipe
  guard (try? process.run()) != nil else { return "" }
  let data = pipe.fileHandleForReading.readDataToEndOfFile(); process.waitUntilExit()
  return String(decoding: data, as: UTF8.self)
}
func succeeds(_ command: String, _ args: String...) -> Bool {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: command); process.arguments = args; process.standardOutput = nil; process.standardError = nil
  guard (try? process.run()) != nil else { return false }
  process.waitUntilExit(); return process.terminationStatus == 0
}
func pause(_ seconds: Double) { RunLoop.current.run(until: Date(timeIntervalSinceNow: seconds)) }

// ---------- Seeing ----------

struct Item { let app: String; let role: String; let name: String; let frame: CGRect }

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func frame(_ element: AXUIElement) -> CGRect {
  var point = CGPoint.zero, size = CGSize.zero
  if let value = attribute(element, kAXPositionAttribute) { AXValueGetValue(value as! AXValue, .cgPoint, &point) }
  if let value = attribute(element, kAXSizeAttribute) { AXValueGetValue(value as! AXValue, .cgSize, &size) }
  return CGRect(origin: point, size: size)
}
/// The names of everything in the app's windows, menus left out. Stops after a while on a long page.
func items(of app: NSRunningApplication) -> [Item] {
  let name = app.localizedName ?? app.bundleIdentifier ?? "?"
  let root = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(root, 3)
  // Electron describes its page only once something asks for it.
  AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  var found: [Item] = [], visited = 0
  let end = Date(timeIntervalSinceNow: 6)
  var queue = attribute(root, kAXWindowsAttribute) as? [AXUIElement] ?? []
  while !queue.isEmpty, visited < 2500, Date() < end {
    let element = queue.removeFirst(); visited += 1
    let role = attribute(element, kAXRoleAttribute) as? String ?? ""
    for key in [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
      if let text = attribute(element, key) as? String, !text.isEmpty { found.append(Item(app: name, role: role, name: text, frame: frame(element))) }
    }
    queue += attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
  }
  return found
}
/// The apps with a window on screen, front first, and each window's number.
func windows() -> [(number: Int, owner: String, pid: pid_t, title: String)] {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  return list.compactMap { window in
    guard let bounds = window[kCGWindowBounds as String] as? [String: Double], (bounds["Width"] ?? 0) > 60, (bounds["Height"] ?? 0) > 60, (window[kCGWindowAlpha as String] as? Double ?? 1) > 0 else { return nil }
    return (window[kCGWindowNumber as String] as! Int, window[kCGWindowOwnerName as String] as? String ?? "?", pid_t(window[kCGWindowOwnerPID as String] as! Int), window[kCGWindowName as String] as? String ?? "")
  }
}
func view() -> [Item] {
  var seen = Set<pid_t>(), all: [Item] = []
  for window in windows() where !beforeOwners.contains(window.owner) && seen.insert(window.pid).inserted {
    if let app = NSRunningApplication(processIdentifier: window.pid) { all += items(of: app) }
  }
  return all
}
func find(_ view: [Item], _ app: String, _ pattern: String, roles: Set<String>? = nil) -> Item? {
  // A button before a mention of the button in a sentence.
  let found = view.filter { $0.app.range(of: app, options: .regularExpression) != nil && $0.name.range(of: pattern, options: .regularExpression) != nil && (roles == nil || roles!.contains($0.role)) && $0.frame.width > 0 }
  return found.first { $0.role == "AXButton" } ?? found.first
}

// ---------- Recording and pressing ----------

var steps: [[String: Any]] = []
var notes = ""
let started = Date()
func record(_ id: String, _ title: String, _ view: [Item], target: CGRect? = nil, window: String? = nil) {
  let file = String(format: "%02d-%@.jpg", steps.count + 1, id), path = out.appendingPathComponent(file)
  run("/usr/sbin/screencapture", "-x", "-t", "jpg", path.path)
  if let target, let image = NSImage(contentsOf: path), let bitmap = image.representations.first {
    // The picture can be twice the screen's size, on a Retina screen.
    let scale = CGFloat(bitmap.pixelsWide) / CGDisplayBounds(CGMainDisplayID()).width
    let drawn = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: bitmap.pixelsWide, pixelsHigh: bitmap.pixelsHigh, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: drawn)
    image.draw(in: CGRect(x: 0, y: 0, width: bitmap.pixelsWide, height: bitmap.pixelsHigh))
    NSColor.red.setStroke()
    let box = NSBezierPath(rect: CGRect(x: target.minX * scale, y: CGFloat(bitmap.pixelsHigh) - target.maxY * scale, width: target.width * scale, height: target.height * scale).insetBy(dx: -5 * scale, dy: -5 * scale))
    box.lineWidth = 3 * scale; box.stroke(); NSGraphicsContext.restoreGraphicsState()
    try? drawn.representation(using: .jpeg, properties: [.compressionFactor: 0.8])?.write(to: path)
  }
  var step: [String: Any] = ["id": id, "title": title, "picture": file, "seconds": Int(-started.timeIntervalSinceNow), "clicked": [String]()]
  if let window { step["window"] = window }
  steps.append(step)
  notes += "\n===== \(file) \(title)\n" + windows().map { "WINDOW [\($0.title)] \($0.owner)\n" }.joined() + view.map { "  \($0.app) \($0.role) [\($0.name.prefix(140))]\n" }.joined()
  print("[\(step["seconds"]!)s] \(title)")
}
func pressed(_ name: String) { var clicked = steps[steps.count - 1]["clicked"] as! [String]; clicked.append(name); steps[steps.count - 1]["clicked"] = clicked; print("      \(name)") }
func mouse(_ type: CGEventType, _ point: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap); pause(0.03) }
func click(_ frame: CGRect) { let point = CGPoint(x: frame.midX, y: frame.midY); mouse(.mouseMoved, point); pause(0.3); mouse(.leftMouseDown, point); pause(0.08); mouse(.leftMouseUp, point) }
func drag(_ from: CGPoint, _ to: CGPoint) {
  mouse(.mouseMoved, from); pause(0.4); mouse(.leftMouseDown, from); pause(0.6)
  for part in 1...40 { let along = CGFloat(part) / 40; mouse(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along)) }
  pause(1); mouse(.leftMouseUp, to)
}
func finish(_ stopped: String?) -> Never {
  let version = (NSDictionary(contentsOfFile: "\(installed)/Contents/Info.plist")?["CFBundleShortVersionString"] as? String)
  let os = ProcessInfo.processInfo.operatingSystemVersion
  let result: [String: Any] = ["system": "macOS \(os.majorVersion)", "build": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)", "from": fromInstaller ? "installer" : "website", "version": version ?? NSNull(), "stopped": stopped ?? NSNull(), "seen": steps]
  try! JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]).write(to: out.appendingPathComponent("walkthrough.json"))
  try! notes.write(to: out.appendingPathComponent("windows.txt"), atomically: true, encoding: .utf8)
  print(stopped.map { "Stopped: \($0)" } ?? "Installed Rolla \(version ?? "?") in \(steps.count) screens.")
  for app in NSWorkspace.shared.runningApplications where ["Rolla", "Safari"].contains(app.localizedName ?? "") { app.terminate() }
  exit(0)
}

// ---------- The screens it knows, the later ones first ----------

struct Screen { let id, title, app, see: String; var press: String? = nil; var last = false }
let buttons: Set<String> = ["AXButton", "AXLink", "AXStaticText"]
let screens = [
  Screen(id: "ready", title: "Rolla is open on Get started", app: "^Rolla$", see: "^Add an instructional", last: true),
  Screen(id: "sharing", title: "Rolla asks whether to share usage", app: "^Rolla$", see: "^Help improve Rolla", press: "^Don.t share$"),
  Screen(id: "notice", title: "Rolla's own notice", app: "^Rolla$", see: "^Agree and continue$", press: "^Agree and continue$"),
  Screen(id: "downloaded-app", title: "macOS asks about an app downloaded from the internet", app: "^CoreServicesUIAgent$", see: "is an app downloaded from the Internet", press: "^Open$"),
  Screen(id: "safari-allow", title: "Safari asks whether to allow the download", app: "^Safari", see: "allow downloads on", press: "^Allow$"),
  Screen(id: "website", title: "The website", app: "^Safari", see: "^Download for Mac$", press: "^Download for Mac$")
]
let ours: Set<String> = ["Safari", "Finder", "Rolla", "CoreServicesUIAgent"]

let beforeWindows = Set(windows().map(\.number))
let beforeOwners = Set(windows().map(\.owner)).subtracting(ours)
func disk() -> URL? { (try? FileManager.default.contentsOfDirectory(at: downloads, includingPropertiesForKeys: nil))?.first { $0.pathExtension == "dmg" } }
if !fromInstaller {
  run("/usr/bin/open", "-a", "Safari", arguments[2])
} else if var file = disk() {
  // As a browser marks what it downloads. The mark alone, written with xattr, lacks macOS's own note
  // of the download, and then macOS asks about an app "created by the app Safari" instead.
  var values = URLResourceValues()
  values.quarantineProperties = [kLSQuarantineTypeKey as String: kLSQuarantineTypeWebDownload, kLSQuarantineAgentNameKey as String: "Safari", kLSQuarantineAgentBundleIdentifierKey as String: "com.apple.Safari", kLSQuarantineTimeStampKey as String: Date(), kLSQuarantineDataURLKey as String: URL(string: "https://rolla.one/")!]
  do { try file.setResourceValues(values) } catch { finish("it could not mark \(file.lastPathComponent) as downloaded: \(error.localizedDescription)") }
}

// Whatever this hangs on, what it saw so far is still written down.
Thread.detachNewThread {
  Thread.sleep(forTimeInterval: 720)
  run("/usr/bin/sample", "\(getpid())", "1", "-file", out.appendingPathComponent("hang.txt").path)
  finish("the test itself hung after \"\(steps.last?["title"] ?? "opening it")\" (hang.txt says where).")
}
var done = Set<String>(), noticed = Set<Int>(), lastNews = Date(), looks = 0
while true {
  pause(0.7)
  if let stranger = windows().first(where: { !ours.contains($0.owner) && !beforeOwners.contains($0.owner) && !beforeWindows.contains($0.number) && !noticed.contains($0.number) }) {
    noticed.insert(stranger.number); lastNews = Date()
    let app = NSRunningApplication(processIdentifier: stranger.pid)
    record("unknown", "A window nobody expected", app.map(items) ?? [], window: "\(stranger.title) (\(stranger.owner))")
    continue
  }
  let now = view()
  if let screen = screens.first(where: { !done.contains($0.id) && find(now, $0.app, $0.see) != nil }) {
    pause(1.3)
    let settled = view(), target = screen.press.flatMap { find(settled, screen.app, $0, roles: buttons) }
    // Still being drawn, or gone again: look once more.
    if (find(settled, screen.app, screen.see) == nil || (screen.press != nil && target == nil)), looks < 6 { looks += 1; continue }
    looks = 0
    record(screen.id, screen.title, settled, target: target?.frame)
    done.insert(screen.id); lastNews = Date()
    if screen.last { finish(nil) }
    if let press = screen.press {
      guard let target else { finish("\"\(screen.title)\" had nothing named like \"\(press)\" to press.") }
      if screen.id == "website", arguments.count > 3 { run("/usr/bin/open", "-a", "Safari", arguments[3]) } else { click(target.frame) }
      pressed(target.name); pause(1.5)
    }
    continue
  }
  // Between the download and Rolla opening, what the person does is in Finder.
  if !done.contains("disk"), let file = disk() {
    if !fromInstaller { record("downloaded", "Safari has downloaded Rolla", now) }
    run("/usr/bin/open", file.path)
    if !fromInstaller { pressed("Opened \(file.lastPathComponent)") }
    done.insert("disk"); lastNews = Date(); continue
  }
  if done.contains("disk"), !done.contains("drag"), let window = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.finder" }).flatMap({ finder in
    (attribute(AXUIElementCreateApplication(finder.processIdentifier), kAXWindowsAttribute) as? [AXUIElement])?.first { (attribute($0, kAXTitleAttribute) as? String) == "Rolla" } }) {
    pause(3)
    // Where electron-builder.yml puts the two icons, below the window's 28-point title bar.
    let place = frame(window).origin, rolla = CGPoint(x: place.x + 160, y: place.y + 240), folder = CGPoint(x: place.x + 440, y: place.y + 240)
    record("drag", "The disk's window: drag Rolla into Applications", view(), target: CGRect(x: rolla.x - 60, y: rolla.y - 60, width: folder.x - rolla.x + 120, height: 120))
    drag(rolla, folder); pressed("Dragged Rolla into Applications")
    done.insert("drag"); lastNews = Date(); continue
  }
  // The app's signature covers every file, so it holds once Finder has copied them all. Not
  // --strict, which objects to what Finder itself notes on a copy.
  if done.contains("drag"), !done.contains("open"), FileManager.default.fileExists(atPath: installed), succeeds("/usr/bin/codesign", "--verify", installed) {
    // The switch lets this read the names of Rolla's buttons; it changes nothing on screen.
    // Not waited for: "open" returns only once macOS's question about the app is answered.
    pause(2)
    let opening = Process(); opening.executableURL = URL(fileURLWithPath: "/usr/bin/open"); opening.arguments = [installed, "--args", "--force-renderer-accessibility"]
    try? opening.run()
    done.insert("open"); lastNews = Date(); continue
  }
  let patience = done.contains("website") && !done.contains("disk") ? 240.0 : 90.0
  if -lastNews.timeIntervalSinceNow > patience || -started.timeIntervalSinceNow > 600 {
    record("stuck", "Where it got stuck", now)
    finish("nothing it recognised appeared for \(Int(-lastNews.timeIntervalSinceNow)) seconds after \"\(steps.dropLast().last?["title"] ?? "opening it")\".")
  }
}
