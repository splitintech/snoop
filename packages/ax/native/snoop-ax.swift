// snoop-ax: the macOS Accessibility helper for Snoop.
//
// Usage: snoop-ax '<request JSON>'
// Prints one JSON object: {"ok":true,"result":...} (exit 0) or {"ok":false,"error":{"code","message"}} (exit 1).
//
// It is generic: apps are named by bundle identifier or name, and elements by their path of
// child indexes from the application element. Every action can carry the identity it expects
// (role, title, description); if the element at that path has changed, it refuses with "stale".
//
// Built ahead of time by scripts/build-helper.mjs. Snoop never compiles it on a user's machine.
// Parts of the approach follow yuta-ron/garageband-mcp native/helper.swift (MIT) and
// extao15/garageband-llm-bridge garageband_bridge/core.py (MIT); see THIRD_PARTY_NOTICES.md.

import ApplicationServices
import Cocoa
import ImageIO
import CoreMIDI

let PROTOCOL = 1

struct Failure: Error {
  let code: String
  let message: String
  init(_ code: String, _ message: String) { self.code = code; self.message = message }
}

func emit(_ object: [String: Any], exitCode: Int32) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
  exit(exitCode)
}

// MARK: Request access

typealias Request = [String: Any]

func string(_ r: Request, _ key: String) throws -> String {
  guard let value = r[key] as? String, !value.isEmpty else { throw Failure("bad-request", "\(key) is required") }
  return value
}
func int(_ r: Request, _ key: String, _ fallback: Int) -> Int { (r[key] as? NSNumber)?.intValue ?? fallback }
func double(_ r: Request, _ key: String) throws -> Double {
  guard let value = (r[key] as? NSNumber)?.doubleValue else { throw Failure("bad-request", "\(key) must be a number") }
  return value
}
func path(_ r: Request) throws -> [Int] {
  guard let raw = r["path"] as? [NSNumber] else { throw Failure("bad-request", "path must be an array of child indexes") }
  return raw.map { $0.intValue }
}

// MARK: Applications

func runningApp(_ name: String) throws -> NSRunningApplication {
  if let byId = NSRunningApplication.runningApplications(withBundleIdentifier: name).first { return byId }
  if let byName = NSWorkspace.shared.runningApplications.first(where: { $0.localizedName == name }) { return byName }
  throw Failure("not-running", "\(name) is not running")
}

func requireTrust() throws {
  if !AXIsProcessTrusted() {
    throw Failure(
      "not-trusted",
      "macOS has not allowed Accessibility for the app running Snoop. Turn it on in System Settings > Privacy & Security > Accessibility.")
  }
}

func appElement(_ request: Request) throws -> (NSRunningApplication, AXUIElement) {
  try requireTrust()
  let app = try runningApp(try string(request, "app"))
  let element = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(element, Float((request["timeoutSeconds"] as? NSNumber)?.doubleValue ?? 3))
  return (app, element)
}

// MARK: Accessibility attributes

func attr(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}
func text(_ e: AXUIElement, _ name: String) -> String? {
  guard let s = attr(e, name) as? String, !s.isEmpty else { return nil }
  return s
}
func flag(_ e: AXUIElement, _ name: String) -> Bool? {
  guard let v = attr(e, name), CFGetTypeID(v) == CFBooleanGetTypeID() else { return nil }
  return (v as! CFBoolean) == kCFBooleanTrue
}
func children(_ e: AXUIElement) -> [AXUIElement] { attr(e, "AXChildren") as? [AXUIElement] ?? [] }

func point(_ e: AXUIElement) -> [String: Double]? {
  guard let v = attr(e, "AXPosition"), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
  var p = CGPoint.zero
  return AXValueGetValue(v as! AXValue, .cgPoint, &p) ? ["x": Double(p.x), "y": Double(p.y)] : nil
}
func size(_ e: AXUIElement) -> [String: Double]? {
  guard let v = attr(e, "AXSize"), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
  var s = CGSize.zero
  return AXValueGetValue(v as! AXValue, .cgSize, &s) ? ["width": Double(s.width), "height": Double(s.height)] : nil
}

/// AXValue as JSON: strings, numbers and booleans pass through; anything else is left out.
func jsonValue(_ e: AXUIElement) -> Any? {
  guard let v = attr(e, "AXValue") else { return nil }
  if CFGetTypeID(v) == CFBooleanGetTypeID() { return (v as! CFBoolean) == kCFBooleanTrue }
  if let n = v as? NSNumber { return n.doubleValue }
  if let s = v as? String { return s.count > 2000 ? String(s.prefix(2000)) : s }
  return nil
}

func actions(_ e: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(e, &names) == .success ? (names as? [String] ?? []) : []
}

func describe(_ e: AXUIElement, path: [Int], includeActions: Bool) -> [String: Any] {
  var node: [String: Any] = ["path": path, "role": text(e, "AXRole") ?? "", "childCount": children(e).count]
  for (key, name) in [("subrole", "AXSubrole"), ("title", "AXTitle"), ("description", "AXDescription"), ("identifier", "AXIdentifier"), ("help", "AXHelp")] {
    if let s = text(e, name) { node[key] = s }
  }
  if let v = jsonValue(e) { node["value"] = v }
  for (key, name) in [("enabled", "AXEnabled"), ("focused", "AXFocused"), ("selected", "AXSelected")] {
    if let b = flag(e, name) { node[key] = b }
  }
  if let p = point(e) { node["position"] = p }
  if let s = size(e) { node["size"] = s }
  if includeActions { node["actions"] = actions(e) }
  return node
}

func navigate(_ root: AXUIElement, _ path: [Int]) throws -> AXUIElement {
  var current = root
  for (depth, index) in path.enumerated() {
    let kids = children(current)
    guard index >= 0, index < kids.count else {
      throw Failure("stale", "No element at path \(path): level \(depth) has \(kids.count) children")
    }
    current = kids[index]
  }
  return current
}

/// Refuses to act when the element at the path is not the one the caller saw.
func verify(_ e: AXUIElement, _ request: Request, _ path: [Int]) throws {
  guard let expect = request["expect"] as? [String: Any] else { return }
  let actual: [String: String] = [
    "role": text(e, "AXRole") ?? "", "subrole": text(e, "AXSubrole") ?? "",
    "title": text(e, "AXTitle") ?? "", "description": text(e, "AXDescription") ?? "",
    "identifier": text(e, "AXIdentifier") ?? "",
  ]
  for (key, wanted) in expect {
    guard let wanted = wanted as? String else { continue }
    if actual[key] != wanted {
      throw Failure("stale", "The element at path \(path) has \(key) \"\(actual[key] ?? "")\", not \"\(wanted)\". Take a new snapshot.")
    }
  }
}

func perform(_ e: AXUIElement, _ action: String) throws {
  let result = AXUIElementPerformAction(e, action as CFString)
  if result != .success {
    throw Failure("action-failed", "\(action) was refused (AXError \(result.rawValue)). Check the app for a dialog.")
  }
}

// MARK: Commands

func snapshot(_ request: Request) throws -> Any {
  let (_, app) = try appElement(request)
  let rootPath = (request["path"] as? [NSNumber])?.map { $0.intValue } ?? []
  let root = try navigate(app, rootPath)
  let maxDepth = int(request, "maxDepth", 6)
  let maxNodes = min(int(request, "maxNodes", 400), 5000)
  let includeActions = request["includeActions"] as? Bool ?? false
  var nodes: [[String: Any]] = []
  var truncated = false
  func visit(_ e: AXUIElement, _ p: [Int], _ depth: Int) {
    if nodes.count >= maxNodes { truncated = true; return }
    nodes.append(describe(e, path: p, includeActions: includeActions))
    guard depth < maxDepth else { return }
    for (i, child) in children(e).enumerated() { visit(child, p + [i], depth + 1) }
  }
  visit(root, rootPath, 0)
  return ["nodes": nodes, "truncated": truncated]
}

func target(_ request: Request) throws -> (NSRunningApplication, AXUIElement, [Int]) {
  let (app, root) = try appElement(request)
  let p = try path(request)
  let element = try navigate(root, p)
  try verify(element, request, p)
  return (app, element, p)
}

func press(_ request: Request) throws -> Any {
  let (_, element, p) = try target(request)
  try perform(element, (request["action"] as? String) ?? "AXPress")
  return ["path": p]
}

func setValue(_ request: Request) throws -> Any {
  let (_, element, p) = try target(request)
  guard let value = request["value"] else { throw Failure("bad-request", "value is required") }
  let cf: CFTypeRef
  switch value {
  case let b as Bool where CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID(): cf = b ? kCFBooleanTrue : kCFBooleanFalse
  case let n as NSNumber: cf = n
  case let s as String: cf = s as CFString
  default: throw Failure("bad-request", "value must be a string, number or boolean")
  }
  let result = AXUIElementSetAttributeValue(element, "AXValue" as CFString, cf)
  if result != .success { throw Failure("action-failed", "Setting the value was refused (AXError \(result.rawValue))") }
  return ["path": p, "value": jsonValue(element) ?? NSNull()]
}

func performAction(_ request: Request) throws -> Any {
  let (_, element, p) = try target(request)
  let action = try string(request, "action")
  let available = actions(element)
  if !available.contains(action) {
    throw Failure("bad-request", "\(action) is not available here. Available: \(available.joined(separator: ", "))")
  }
  try perform(element, action)
  return ["path": p, "action": action]
}

/// Any attribute value as JSON, for reading one element in full. Elements become their role,
/// arrays are shortened, and long strings are cut.
func plain(_ v: AnyObject, depth: Int = 0) -> Any {
  if CFGetTypeID(v) == CFBooleanGetTypeID() { return (v as! CFBoolean) == kCFBooleanTrue }
  if let n = v as? NSNumber { return n.doubleValue }
  if let s = v as? String { return s.count > 500 ? String(s.prefix(500)) + "…" : s }
  if let u = v as? URL { return u.absoluteString }
  if CFGetTypeID(v) == AXUIElementGetTypeID() {
    let e = v as! AXUIElement
    return ["element": text(e, "AXRole") ?? "", "title": text(e, "AXTitle") ?? text(e, "AXDescription") ?? ""]
  }
  if CFGetTypeID(v) == AXValueGetTypeID() {
    let value = v as! AXValue
    switch AXValueGetType(value) {
    case .cgPoint:
      var p = CGPoint.zero
      if AXValueGetValue(value, .cgPoint, &p) { return ["x": Double(p.x), "y": Double(p.y)] }
    case .cgSize:
      var s = CGSize.zero
      if AXValueGetValue(value, .cgSize, &s) { return ["width": Double(s.width), "height": Double(s.height)] }
    case .cgRect:
      var r = CGRect.zero
      if AXValueGetValue(value, .cgRect, &r) { return ["x": Double(r.origin.x), "y": Double(r.origin.y), "width": Double(r.width), "height": Double(r.height)] }
    case .cfRange:
      var r = CFRange()
      if AXValueGetValue(value, .cfRange, &r) { return ["location": r.location, "length": r.length] }
    default: break
    }
    return "AXValue"
  }
  if let list = v as? [AnyObject] {
    if depth > 0 { return ["count": list.count] }
    return ["count": list.count, "items": list.prefix(20).map { plain($0, depth: depth + 1) }]
  }
  return String(describing: CFCopyTypeIDDescription(CFGetTypeID(v)) as String)
}

/// One element in full: every attribute and its value, which ones can be set, and its actions.
func inspect(_ request: Request) throws -> Any {
  let (_, element, p) = try target(request)
  var node = describe(element, path: p, includeActions: true)
  var names: CFArray?
  var attributes: [String: Any] = [:]
  var settable: [String] = []
  if AXUIElementCopyAttributeNames(element, &names) == .success, let list = names as? [String] {
    for name in list.sorted() {
      if name != "AXParent", name != "AXTopLevelUIElement", name != "AXWindow", let value = attr(element, name) {
        attributes[name] = plain(value)
      }
      var can: DarwinBoolean = false
      if AXUIElementIsAttributeSettable(element, name as CFString, &can) == .success, can.boolValue { settable.append(name) }
    }
  }
  for (key, name) in [("min", "AXMinValue"), ("max", "AXMaxValue")] {
    if let n = attr(element, name) as? NSNumber { node[key] = n.doubleValue }
  }
  node["attributes"] = attributes
  node["settable"] = settable
  return node
}

/// Draws a grid and numbered boxes on a PNG, in the points of the area it shows, and writes a new PNG.
/// The image may have more pixels than points (a Retina capture); the scale is worked out from
/// the width and height given in points.
func annotate(_ request: Request) throws -> Any {
  let input = try string(request, "input"), output = try string(request, "output")
  let pointsWide = try double(request, "width"), pointsHigh = try double(request, "height")
  guard pointsWide > 0, pointsHigh > 0 else { throw Failure("bad-request", "width and height must be above 0") }
  guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: input) as CFURL, nil),
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { throw Failure("bad-request", "Could not read the image at \(input)") }
  let w = image.width, h = image.height
  let sx = Double(w) / pointsWide, sy = Double(h) / pointsHigh
  guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { throw Failure("internal", "Could not make a drawing context") }
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  // Draw with the origin at the top left, as screen points are.
  ctx.translateBy(x: 0, y: CGFloat(h))
  ctx.scaleBy(x: 1, y: -1)
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
  let font = NSFont.monospacedSystemFont(ofSize: CGFloat(11 * sy), weight: .bold)
  func label(_ s: String, at p: CGPoint, background: NSColor) {
    let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor.white]
    let size = (s as NSString).size(withAttributes: attributes)
    let box = CGRect(x: p.x, y: max(0, p.y - size.height - 2 * sy), width: size.width + 6 * sx, height: size.height + 2 * sy)
    background.setFill()
    NSBezierPath(rect: box).fill()
    (s as NSString).draw(at: CGPoint(x: box.minX + 3 * sx, y: box.minY + sy), withAttributes: attributes)
  }
  let step = (request["gridStep"] as? NSNumber)?.doubleValue ?? 0
  if step >= 25 {
    ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.3).cgColor)
    ctx.setLineWidth(CGFloat(sx))
    var x = 0.0
    while x <= pointsWide {
      ctx.strokeLineSegments(between: [CGPoint(x: x * sx, y: 0), CGPoint(x: x * sx, y: Double(h))])
      label(String(Int(x)), at: CGPoint(x: x * sx + 2, y: 16 * sy), background: NSColor.black.withAlphaComponent(0.45))
      x += step
    }
    var y = step
    while y <= pointsHigh {
      ctx.strokeLineSegments(between: [CGPoint(x: 0, y: y * sy), CGPoint(x: Double(w), y: y * sy)])
      label(String(Int(y)), at: CGPoint(x: 2, y: y * sy), background: NSColor.black.withAlphaComponent(0.45))
      y += step
    }
  }
  let boxes = request["boxes"] as? [[String: Any]] ?? []
  let blue = NSColor(calibratedRed: 0.21, green: 0.64, blue: 1, alpha: 0.95)
  for box in boxes {
    guard let x = (box["x"] as? NSNumber)?.doubleValue, let y = (box["y"] as? NSNumber)?.doubleValue,
      let bw = (box["width"] as? NSNumber)?.doubleValue, let bh = (box["height"] as? NSNumber)?.doubleValue
    else { continue }
    let rect = CGRect(x: x * sx, y: y * sy, width: bw * sx, height: bh * sy)
    ctx.setStrokeColor(blue.cgColor)
    ctx.setLineWidth(CGFloat(2 * sx))
    ctx.stroke(rect)
    label(String(describing: box["label"] ?? ""), at: CGPoint(x: rect.minX, y: rect.minY), background: NSColor.black.withAlphaComponent(0.75))
  }
  NSGraphicsContext.current = nil
  guard let drawn = ctx.makeImage(),
    let destination = CGImageDestinationCreateWithURL(URL(fileURLWithPath: output) as CFURL, "public.png" as CFString, 1, nil)
  else { throw Failure("internal", "Could not write \(output)") }
  CGImageDestinationAddImage(destination, drawn, nil)
  if !CGImageDestinationFinalize(destination) { throw Failure("internal", "Could not write \(output)") }
  return ["output": output, "width": w, "height": h, "boxes": boxes.count]
}

let MENU_SHIFT = 1, MENU_OPTION = 2, MENU_CONTROL = 4, MENU_NO_COMMAND = 8

func menuItems(_ menu: AXUIElement, depth: Int, maxDepth: Int) -> [[String: Any]] {
  var out: [[String: Any]] = []
  for item in children(menu) {
    guard let title = text(item, "AXTitle") else { continue }  // separators have no title
    var entry: [String: Any] = ["title": title, "enabled": flag(item, "AXEnabled") ?? false]
    if let key = text(item, "AXMenuItemCmdChar") {
      let mask = (attr(item, "AXMenuItemCmdModifiers") as? NSNumber)?.intValue ?? 0
      var mods: [String] = []
      if mask & MENU_NO_COMMAND == 0 { mods.append("command") }
      if mask & MENU_SHIFT != 0 { mods.append("shift") }
      if mask & MENU_OPTION != 0 { mods.append("option") }
      if mask & MENU_CONTROL != 0 { mods.append("control") }
      entry["shortcut"] = ["key": key, "modifiers": mods]
    }
    if let mark = text(item, "AXMenuItemMarkChar") { entry["checked"] = !mark.isEmpty }
    if let submenu = children(item).first, text(submenu, "AXRole") == "AXMenu" {
      entry["items"] = depth < maxDepth ? menuItems(submenu, depth: depth + 1, maxDepth: maxDepth) : []
    }
    out.append(entry)
  }
  return out
}

func menuBar(_ app: AXUIElement) throws -> AXUIElement {
  guard let bar = attr(app, "AXMenuBar") else { throw Failure("no-menu-bar", "The app has no menu bar it will share") }
  return bar as! AXUIElement
}

func menus(_ request: Request) throws -> Any {
  let (_, app) = try appElement(request)
  let maxDepth = int(request, "maxDepth", 4)
  let only = request["topMenu"] as? String
  var out: [[String: Any]] = []
  for top in children(try menuBar(app)) {
    guard let title = text(top, "AXTitle") else { continue }
    if let only = only, only.lowercased() != title.lowercased() { continue }
    let menu = children(top).first
    out.append(["title": title, "enabled": flag(top, "AXEnabled") ?? true, "items": menu.map { menuItems($0, depth: 1, maxDepth: maxDepth) } ?? []])
  }
  return ["menus": out]
}

func normalized(_ s: String) -> String {
  s.replacingOccurrences(of: "…", with: "...").trimmingCharacters(in: .whitespaces).lowercased()
}

func clickMenu(_ request: Request) throws -> Any {
  let (_, app) = try appElement(request)
  guard let names = request["path"] as? [String], names.count >= 2 else {
    throw Failure("bad-request", "path must name a menu and at least one item, for example [\"File\", \"Save\"]")
  }
  var level = children(try menuBar(app))
  var item: AXUIElement?
  for (i, name) in names.enumerated() {
    let match = level.first { text($0, "AXTitle") == name } ?? level.first { normalized(text($0, "AXTitle") ?? "") == normalized(name) }
    guard let found = match else {
      let options = level.compactMap { text($0, "AXTitle") }
      throw Failure("not-found", "No menu item \"\(name)\" under \(names.prefix(i).joined(separator: " > ")). Options: \(options.joined(separator: ", "))")
    }
    item = found
    if i < names.count - 1 {
      guard let submenu = children(found).first else { throw Failure("not-found", "\"\(name)\" has no submenu") }
      level = children(submenu)
    }
  }
  guard let final = item else { throw Failure("not-found", "Empty menu path") }
  if flag(final, "AXEnabled") == false {
    throw Failure("disabled", "\(names.joined(separator: " > ")) is disabled. Bring the app to the front, or check its state.")
  }
  try perform(final, "AXPress")
  return ["pressed": names]
}

func windows(_ request: Request) throws -> Any {
  let (_, app) = try appElement(request)
  let kids = children(app)
  let list = (attr(app, "AXWindows") as? [AXUIElement] ?? []).map { w -> [String: Any] in
    var entry = describe(w, path: [], includeActions: false)
    if let index = kids.firstIndex(where: { CFEqual($0, w) }) { entry["path"] = [index] } else { entry.removeValue(forKey: "path") }
    if request["document"] as? Bool == true {
      entry["document"] = text(w, "AXDocument")
      entry["edited"] = flag(w, "AXEdited")
    }
    entry["main"] = flag(w, "AXMain") ?? false
    entry["minimized"] = flag(w, "AXMinimized") ?? false
    return entry
  }
  return ["windows": list]
}

func apps(_ request: Request) throws -> Any {
  let list = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map { app -> [String: Any] in
    var entry: [String: Any] = ["pid": Int(app.processIdentifier), "active": app.isActive, "name": app.localizedName ?? ""]
    if let id = app.bundleIdentifier { entry["bundleId"] = id }
    if let url = app.bundleURL { entry["path"] = url.path }
    if let date = app.launchDate { entry["launchedAt"] = date.timeIntervalSince1970 }
    return entry
  }
  return ["apps": list]
}

func activate(_ request: Request) throws -> Any {
  let app = try runningApp(try string(request, "app"))
  app.unhide()
  app.activate()
  let deadline = Date().addingTimeInterval((request["timeoutSeconds"] as? NSNumber)?.doubleValue ?? 3)
  while !app.isActive && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
  return ["frontmost": app.isActive]
}

// MARK: Mouse and keyboard

/// Events go to whichever app is in front, so check it is the intended one first.
func requireFront(_ request: Request) throws {
  try requireTrust()
  guard let name = request["app"] as? String else { return }
  let app = try runningApp(name)
  if !app.isActive { throw Failure("not-frontmost", "\(name) is not the frontmost app. Activate it first.") }
}

func post(_ event: CGEvent?) throws {
  guard let event = event else { throw Failure("event-failed", "macOS would not create the input event") }
  event.post(tap: .cghidEventTap)
}

func click(_ request: Request) throws -> Any {
  try requireFront(request)
  let at = CGPoint(x: try double(request, "x"), y: try double(request, "y"))
  let right = (request["button"] as? String) == "right"
  let count = max(1, min(3, int(request, "count", 1)))
  try post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: at, mouseButton: .left))
  for n in 1...count {
    for type in right ? [CGEventType.rightMouseDown, .rightMouseUp] : [.leftMouseDown, .leftMouseUp] {
      let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: right ? .right : .left)
      event?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
      try post(event)
    }
  }
  return ["x": at.x, "y": at.y, "count": count]
}

func drag(_ request: Request) throws -> Any {
  try requireFront(request)
  let from = CGPoint(x: try double(request, "fromX"), y: try double(request, "fromY"))
  let to = CGPoint(x: try double(request, "toX"), y: try double(request, "toY"))
  let steps = max(2, min(200, int(request, "steps", 20)))
  let seconds = min(10, max(0.05, (request["seconds"] as? NSNumber)?.doubleValue ?? 0.3))
  try post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: from, mouseButton: .left))
  try post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: from, mouseButton: .left))
  for i in 1...steps {
    let t = Double(i) / Double(steps)
    let p = CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
    try post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left))
    usleep(useconds_t(seconds / Double(steps) * 1_000_000))
  }
  try post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: to, mouseButton: .left))
  return ["from": ["x": from.x, "y": from.y], "to": ["x": to.x, "y": to.y]]
}

func typeText(_ request: Request) throws -> Any {
  try requireFront(request)
  let value = try string(request, "text")
  let units = Array(value.utf16)
  var offset = 0
  while offset < units.count {
    let chunk = Array(units[offset..<min(offset + 16, units.count)])
    for down in [true, false] {
      let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
      event?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
      try post(event)
    }
    offset += chunk.count
    usleep(10_000)
  }
  return ["characters": value.count]
}

func key(_ request: Request) throws -> Any {
  try requireFront(request)
  guard let code = (request["keyCode"] as? NSNumber)?.intValue, (0...127).contains(code) else {
    throw Failure("bad-request", "keyCode must be 0-127")
  }
  var flags = CGEventFlags()
  for modifier in request["modifiers"] as? [String] ?? [] {
    switch modifier {
    case "command": flags.insert(.maskCommand)
    case "shift": flags.insert(.maskShift)
    case "option": flags.insert(.maskAlternate)
    case "control": flags.insert(.maskControl)
    default: throw Failure("bad-request", "Unknown modifier \(modifier)")
    }
  }
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: down)
    event?.flags = flags
    try post(event)
  }
  return ["keyCode": code, "modifiers": request["modifiers"] ?? []]
}

// Report CoreMIDI topology without opening an input or sending any events.
// Software-created endpoints can have convincing display names but no device.
func midiEndpoints(_ request: Request) throws -> Any {
  var client = MIDIClientRef()
  guard MIDIClientCreateWithBlock("Snoop port check" as CFString, &client, nil) == noErr else {
    throw Failure("internal", "Cannot inspect CoreMIDI sources")
  }
  defer { MIDIClientDispose(client) }
  func label(_ object: MIDIObjectRef, _ property: CFString) -> String {
    var result: Unmanaged<CFString>?
    guard object != 0, MIDIObjectGetStringProperty(object, property, &result) == noErr,
          let value = result else { return "" }
    return value.takeRetainedValue() as String
  }
  func integer(_ object: MIDIObjectRef, _ property: CFString) -> Int32? {
    var number: Int32 = 0
    guard object != 0, MIDIObjectGetIntegerProperty(object, property, &number) == noErr else { return nil }
    return number
  }
  func describe(_ endpoint: MIDIEndpointRef) -> [String: Any] {
    var entity = MIDIEntityRef()
    var device = MIDIDeviceRef()
    let backed = MIDIEndpointGetEntity(endpoint, &entity) == noErr && entity != 0 &&
        MIDIEntityGetDevice(entity, &device) == noErr && device != 0
    return ["name": label(endpoint, kMIDIPropertyDisplayName),
            "device": label(device, kMIDIPropertyName), "deviceBacked": backed,
            "endpointName": label(endpoint, kMIDIPropertyName),
            "manufacturer": label(device, kMIDIPropertyManufacturer),
            "model": label(device, kMIDIPropertyModel),
            "entityId": integer(entity, kMIDIPropertyUniqueID) ?? 0,
            "online": integer(device, kMIDIPropertyOffline) != 1 && integer(endpoint, kMIDIPropertyOffline) != 1,
            "id": integer(endpoint, kMIDIPropertyUniqueID) ?? 0,
            "deviceId": integer(device, kMIDIPropertyUniqueID) ?? 0]
  }
  return ["inputs": (0..<MIDIGetNumberOfSources()).map { describe(MIDIGetSource($0)) },
          "outputs": (0..<MIDIGetNumberOfDestinations()).map { describe(MIDIGetDestination($0)) }]
}

// MARK: Main

let commands: [String: (Request) throws -> Any] = [
  "midiEndpoints": midiEndpoints,
  "version": { _ in ["protocol": PROTOCOL] },
  "trusted": { _ in ["trusted": AXIsProcessTrusted()] },
  "apps": apps,
  "activate": activate,
  "snapshot": snapshot,
  "press": press,
  "setValue": setValue,
  "action": performAction,
  "inspect": inspect,
  "annotate": annotate,
  "menus": menus,
  "clickMenu": clickMenu,
  "windows": windows,
  "click": click,
  "drag": drag,
  "type": typeText,
  "key": key,
]

guard CommandLine.arguments.count == 2,
  let data = CommandLine.arguments[1].data(using: .utf8),
  let request = (try? JSONSerialization.jsonObject(with: data)) as? Request,
  let name = request["command"] as? String
else {
  emit(["ok": false, "error": ["code": "bad-request", "message": "Usage: snoop-ax '<request JSON with a command>'"]], exitCode: 1)
}
if name == "measureApplication" {
  Task {
    do {
      let result = try await measureApplication(request)
      emit(["ok":true,"result":result], exitCode:0)
    } catch {
      let f = error as? Failure ?? Failure("internal", String(describing:error))
      emit(["ok":false,"error":["code":f.code,"message":f.message]], exitCode:1)
    }
  }
  dispatchMain()
}
guard let command = commands[name] else {
  emit(["ok": false, "error": ["code": "bad-request", "message": "Unknown command \(name)"]], exitCode: 1)
}
do {
  emit(["ok": true, "result": try command(request)], exitCode: 0)
} catch let failure as Failure {
  emit(["ok": false, "error": ["code": failure.code, "message": failure.message]], exitCode: 1)
} catch {
  emit(["ok": false, "error": ["code": "internal", "message": "\(error)"]], exitCode: 1)
}
