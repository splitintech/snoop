// Edits the open GarageBand project without bringing GarageBand to the front and without
// sending keystrokes or mouse events: controls are driven through the Accessibility API,
// and notes are played into a virtual MIDI source while GarageBand records.
//
// Usage: helper '<request JSON>'. Prints a JSON result, or an error message on stderr.

import Cocoa
import CoreMIDI

struct Note: Decodable { let pitch: UInt8; let start: Double; let duration: Double; let velocity: UInt8 }

struct Request: Decodable {
  let action: String
  let ui: [String: [String]]
  let tracksWindow: String
  var track: Int?
  var name: String?
  var path: [String]?
  var tempo: Int?
  var masterVolume: Int?
  var notes: [Note]?
}

struct Failure: Error { let message: String; init(_ m: String) { message = m } }

let request = try! JSONDecoder().decode(Request.self, from: CommandLine.arguments[1].data(using: .utf8)!)
let unsupported = "GarageBand's window was not recognized. Its controls are found by name, in English or Japanese only."

// MARK: Accessibility

func attr(_ e: AXUIElement, _ n: String) -> AnyObject? {
  var v: AnyObject?
  AXUIElementCopyAttributeValue(e, n as CFString, &v)
  return v
}
func text(_ e: AXUIElement, _ n: String) -> String { attr(e, n) as? String ?? "" }
func number(_ e: AXUIElement) -> Double { (attr(e, "AXValue") as? NSNumber)?.doubleValue ?? .nan }
func role(_ e: AXUIElement) -> String { text(e, "AXRole") }
func kids(_ e: AXUIElement) -> [AXUIElement] { attr(e, "AXChildren") as? [AXUIElement] ?? [] }
func all(_ e: AXUIElement, _ depth: Int = 0) -> [AXUIElement] {
  depth > 10 ? [] : kids(e).flatMap { [$0] + all($0, depth + 1) }
}
func wait(_ seconds: Double) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

/// True when the element's title or description is one of the names listed under `key`.
func named(_ e: AXUIElement, _ key: String) -> Bool {
  let names = request.ui[key] ?? []
  return names.contains(text(e, "AXTitle")) || names.contains(text(e, "AXDescription"))
}

func press(_ e: AXUIElement) throws {
  let result = AXUIElementPerformAction(e, "AXPress" as CFString)
  if result != .success { throw Failure("GarageBand refused a button press (\(result.rawValue)). Check it for a dialog.") }
}

func need<T>(_ value: T?) throws -> T {
  guard let value = value else { throw Failure(unsupported) }
  return value
}

func until<T>(_ what: String, _ find: () -> T?) throws -> T {
  for _ in 0..<40 {
    if let found = find() { return found }
    wait(0.25)
  }
  throw Failure("Timed out waiting for \(what). Check GarageBand for a dialog.")
}

// MARK: GarageBand

guard AXIsProcessTrusted() else {
  FileHandle.standardError.write("not allowed assistive access".data(using: .utf8)!)
  exit(1)
}
guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.garageband10").first else {
  FileHandle.standardError.write("GarageBand is not running.".data(using: .utf8)!)
  exit(1)
}
let app = AXUIElementCreateApplication(running.processIdentifier)

func windows() -> [AXUIElement] { attr(app, "AXWindows") as? [AXUIElement] ?? [] }

func tracksWindow() throws -> AXUIElement {
  let pattern = try! NSRegularExpression(pattern: request.tracksWindow)
  let window = windows().first {
    let title = text($0, "AXTitle")
    return pattern.firstMatch(in: title, range: NSRange(title.startIndex..., in: title)) != nil
  }
  guard let found = window else { throw Failure("No project is open in GarageBand (or its window was not recognized; only English and Japanese are).") }
  return found
}

func controlBar() throws -> AXUIElement {
  try need(kids(try tracksWindow()).first { named($0, "controlBar") })
}

func control(_ key: String) throws -> AXUIElement {
  try need(all(try controlBar()).first { named($0, key) })
}

func header() throws -> AXUIElement {
  try need(all(try tracksWindow()).first { named($0, "tracksHeader") })
}

func rows() throws -> [AXUIElement] { kids(try header()).filter { role($0) == "AXLayoutItem" } }

/// A row is described as `Track 1 “Name”`.
func trackName(_ row: AXUIElement) -> String {
  let description = text(row, "AXDescription")
  guard let open = description.firstIndex(of: "“"), let close = description.lastIndex(of: "”"), open < close
  else { return description }
  return String(description[description.index(after: open)..<close])
}

func trackList() throws -> [[String: Any]] {
  try rows().enumerated().map { ["track": $0.offset + 1, "name": trackName($0.element)] }
}

@discardableResult
func select(_ track: Int) throws -> AXUIElement {
  let all = try rows()
  guard track >= 1 && track <= all.count else { throw Failure("There is no track \(track).") }
  let row = all[track - 1]
  AXUIElementSetAttributeValue(try header(), "AXSelectedChildren" as CFString, [row] as CFArray)
  _ = try until("track \(track) to be selected") {
    let selected = (try? header()).flatMap { attr($0, "AXSelectedChildren") as? [AXUIElement] } ?? []
    return selected.count == 1 && CFEqual(selected[0], row) ? true : nil
  }
  wait(0.5)
  return row
}

func menuItem(_ menu: String, _ item: String) throws -> AXUIElement {
  let bar = attr(app, "AXMenuBar") as! AXUIElement
  let top = try need(kids(bar).first { named($0, menu) })
  return try need(kids(try need(kids(top).first)).first { named($0, item) })
}

/// Alerts are windows without a title, or sheets on the tracks window.
func dialogs() -> [AXUIElement] {
  let alerts = windows().filter { text($0, "AXTitle").isEmpty }
  let sheets = (try? tracksWindow()).map { kids($0).filter { role($0) == "AXSheet" } } ?? []
  return alerts + sheets
}

// MARK: Library

func library() throws -> AXUIElement {
  func panel() -> AXUIElement? { (try? tracksWindow()).flatMap { kids($0).first { named($0, "library") } } }
  if let open = panel() { return open }
  try press(try control("library"))
  return try until("the Library", panel)
}

/// The Library's columns, left to right.
func columns() throws -> [AXUIElement] { all(try library()).filter { role($0) == "AXList" } }

struct Entry { let name: String; let folder: Bool; let downloadable: Bool; let element: AXUIElement }

func entries(_ column: AXUIElement) -> [Entry] {
  kids(column).map { item in
    var name = text(item, "AXValue")
    let prefix = (request.ui["downloadablePrefix"] ?? []).first { name.hasPrefix($0) }
    if let prefix = prefix { name.removeFirst(prefix.count) }
    let help = text(item, "AXHelp")
    let folder = (request.ui["categoryHelp"] ?? []).contains { help.hasPrefix($0) }
    return Entry(name: name, folder: folder, downloadable: prefix != nil, element: item)
  }
}

func find(_ name: String, in level: Int) throws -> (Entry, AXUIElement) {
  let column = try until("column \(level + 1) of the Library") { () -> AXUIElement? in
    let all = (try? columns()) ?? []
    return level < all.count ? all[level] : nil
  }
  let list = entries(column)
  guard let entry = list.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) else {
    throw Failure("The Library has no \"\(name)\" there. Choose one of: \(list.map(\.name).joined(separator: ", "))")
  }
  return (entry, column)
}

func choose(_ entry: Entry, _ column: AXUIElement) {
  AXUIElementSetAttributeValue(column, "AXSelectedChildren" as CFString, [entry.element] as CFArray)
  wait(1.0)
}

/// Opens the folders in `path` and returns what is inside the last one.
func browse(_ path: [String]) throws -> [[String: Any]] {
  for (level, name) in path.enumerated() {
    let (entry, column) = try find(name, in: level)
    // Choosing a sound changes the track, so listing only ever opens folders.
    if !entry.folder { throw Failure("\"\(name)\" is a sound, not a category.") }
    choose(entry, column)
  }
  let all = try columns()
  guard path.count < all.count else { return [] }
  return entries(all[path.count]).map { e in
    var out: [String: Any] = ["name": e.name]
    if e.folder { out["category"] = true }
    if e.downloadable { out["needsDownload"] = true }
    return out
  }
}

func setSound(_ path: [String]) throws {
  for (level, name) in path.enumerated() {
    let (entry, column) = try find(name, in: level)
    if level == path.count - 1 && entry.folder {
      choose(entry, column)
      let inside = try columns()
      let names = level + 1 < inside.count ? entries(inside[level + 1]).map(\.name) : []
      throw Failure("\"\(name)\" is a category. Add one of these to the path: \(names.joined(separator: ", "))")
    }
    if !entry.folder && entry.downloadable {
      throw Failure("\"\(name)\" is not installed. Choose another sound, or download it in GarageBand first.")
    }
    choose(entry, column)
  }
  wait(0.5)
  if let dialog = dialogs().first {
    if let cancel = all(dialog).first(where: { named($0, "cancel") }) { try press(cancel) }
    throw Failure("GarageBand asked something when choosing this sound (it may need a download). It was cancelled.")
  }
}

// MARK: Sliders

/// Writing a value moves these sliders a single step towards it, so repeat until it arrives or passes.
func move(_ slider: AXUIElement, _ target: Double) {
  var current = number(slider)
  let up = target > current
  for _ in 0..<400 where up ? current < target : current > target {
    AXUIElementSetAttributeValue(slider, "AXValue" as CFString, NSNumber(value: target))
    let next = number(slider)
    if next == current { break }
    current = next
  }
}

func tempoSlider() throws -> AXUIElement { try control("tempo") }

func songSettings() throws -> [String: Any] {
  [
    "tempo": Int(number(try tempoSlider()).rounded()),
    "masterVolume": Int((number(try control("masterVolume")) * 127).rounded()),
  ]
}

// MARK: Recording

var client = MIDIClientRef()
var source = MIDIEndpointRef()

func send(_ bytes: [UInt8]) {
  var list = MIDIPacketList()
  let packet = MIDIPacketListInit(&list)
  _ = MIDIPacketListAdd(&list, MemoryLayout<MIDIPacketList>.size, packet, 0, bytes.count, bytes)
  MIDIReceived(source, &list)
}

func playhead() -> (bar: Int, beat: Int)? {
  // The display is rebuilt when recording starts, so it is looked up each time.
  guard let bar = try? controlBar(), let display = all(bar).first(where: { named($0, "playheadPosition") })
  else { return nil }
  let sliders = kids(display)
  guard sliders.count >= 2, !number(sliders[0]).isNaN, !number(sliders[1]).isNaN else { return nil }
  return (Int(number(sliders[0])), Int(number(sliders[1])))
}

func isOn(_ key: String) throws -> Bool { number(try control(key)) == 1 }

func rewind() throws {
  let bar = try controlBar()
  // One button, two names: "Stop", or "Go to Beginning" once stopped partway through.
  if let stop = all(bar).first(where: { named($0, "stop") }) { try press(stop); wait(0.3) }
  if let back = all(try controlBar()).first(where: { named($0, "goToBeginning") }) { try press(back); wait(0.3) }
}

/// Records the notes into the selected track, from the start of the song, in real time.
// Snoop: `extra` carries timed messages (CC, pitch bend, notes) already converted to seconds from bar 1.
func record(_ notes: [Note], extra: [(time: Double, bytes: [UInt8])] = []) throws {
  MIDIClientCreate("garageband-mcp" as CFString, nil, nil, &client)
  MIDISourceCreate(client, "garageband-mcp" as CFString, &source)
  wait(1.5)

  let tempo = number(try tempoSlider())
  let signature = text(try control("timeSignature"), "AXValue").split(separator: "/").compactMap { Double($0) }
  let beatsPerBar = signature.count == 2 ? signature[0] : 4
  let beat = 60 / tempo * 4 / (signature.count == 2 ? signature[1] : 4)

  try rewind()
  if try isOn("cycle") { try press(try control("cycle")) }
  // The count-in is what the notes are synchronised to.
  let countIn = try isOn("countIn")
  if !countIn { try press(try control("countIn")) }

  var events: [(time: Double, order: Int, bytes: [UInt8])] = []
  for n in notes {
    let on = n.start * 60 / tempo
    events.append((on, 1, [0x90, n.pitch, n.velocity]))
    events.append((on + n.duration * 60 / tempo - 0.005, 0, [0x80, n.pitch, 0]))
  }
  for message in extra {
    let status = (message.bytes.first ?? 0) & 0xF0
    let off = status == 0x80 || (status == 0x90 && message.bytes.count > 2 && message.bytes[2] == 0)
    events.append((message.time, off ? 0 : 1, message.bytes))
  }
  events.sort { ($0.time, $0.order) < ($1.time, $1.order) }

  let recordButton = try control("record")
  try press(recordButton)
  defer {
    if let stop = (try? controlBar()).flatMap({ all($0).first { named($0, "stop") } }) { try? press(stop) }
    wait(1.0)
    try? rewind()
    if !countIn, let button = try? control("countIn") { try? press(button) }
  }

  // Estimate when bar 1 begins from the moments the count-in beats appear on the display.
  var estimates: [Double] = []
  var last = ""
  var start: Double?
  let pressed = ProcessInfo.processInfo.systemUptime
  while start == nil {
    let now = ProcessInfo.processInfo.systemUptime
    if now - pressed > beat * beatsPerBar + 5 { throw Failure("GarageBand did not start recording. Check it for a dialog.") }
    if let p = playhead(), "\(p.bar).\(p.beat)" != last {
      let first = last.isEmpty
      last = "\(p.bar).\(p.beat)"
      // The first reading may predate the recording, so it says nothing about timing.
      if !first && p.bar < 1 { estimates.append(now + (beatsPerBar - Double(p.beat - 1)) * beat) }
      if p.bar >= 1 && !estimates.isEmpty { start = estimates.sorted()[estimates.count / 2] }
    }
    if let latest = estimates.last, now >= latest - 0.15 { start = estimates.sorted()[estimates.count / 2] }
    wait(0.005)
  }

  for event in events {
    // Sent early because the display lags the song. Measured lag varied from 12 to 38 ms between takes.
    let delay = start! + event.time - 0.01 - ProcessInfo.processInfo.systemUptime
    if delay > 0 { Thread.sleep(forTimeInterval: delay) }
    send(event.bytes)
  }
  Thread.sleep(forTimeInterval: 0.3)
}

// MARK: Actions

func run() throws -> Any {
  switch request.action {
  case "setSong":
    if let tempo = request.tempo { move(try tempoSlider(), Double(tempo)) }
    if let volume = request.masterVolume { move(try control("masterVolume"), Double(volume) / 127) }
    wait(0.3)
    return try songSettings()

  case "listSounds":
    try select(request.track!)
    return try browse(request.path ?? [])

  case "setSound":
    try select(request.track!)
    try setSound(request.path!)
    return try trackList()

  case "addTrack":
    if !dialogs().isEmpty { throw Failure("GarageBand is showing a dialog. Close it first.") }
    let count = try rows().count
    try press(try menuItem("trackMenu", "newTrack"))
    let sheet = try until("the New Track dialog") { dialogs().first { role($0) == "AXSheet" } }
    let kind = try need(all(sheet).first { element in
      role(element) == "AXRadioButton"
        && (request.ui["softwareInstrument"] ?? []).contains { text(element, "AXDescription").contains($0) }
    })
    try press(kind)
    wait(0.3)
    try press(try need(all(sheet).first { named($0, "create") }))
    _ = try until("the new track") { (try? rows().count) == count + 1 ? true : nil }
    wait(1.0)
    // GarageBand selects the track it has just added.
    let added = try need(try rows().firstIndex { row in
      (attr(try header(), "AXSelectedChildren") as? [AXUIElement] ?? []).contains { CFEqual($0, row) }
    }) + 1
    do {
      if let path = request.path { try setSound(path) }
      if let notes = request.notes, !notes.isEmpty {
        try record(notes)
        // The track's lane in the arrangement shares its header's description; its children are regions.
        let description = text(try rows()[added - 1], "AXDescription")
        let recorded = all(try tracksWindow()).contains {
          role($0) == "AXLayoutArea" && text($0, "AXDescription") == description && !kids($0).isEmpty
        }
        if !recorded { throw Failure("GarageBand did not record the notes.") }
      }
    } catch let failure as Failure {
      throw Failure("Track \(added) was added, but then: \(failure.message) Delete it before trying again.")
    }
    return ["added": added, "tracks": try trackList()]

  case "deleteTrack":
    if !dialogs().isEmpty { throw Failure("GarageBand is showing a dialog. Close it first.") }
    let count = try rows().count
    if count < 2 { throw Failure("This is the only track, so it is not deleted.") }
    let track = request.track!
    guard track >= 1 && track <= count else { throw Failure("There is no track \(track).") }
    let actual = trackName(try rows()[track - 1])
    if actual != request.name! { throw Failure("Track \(track) is \"\(actual)\", not \"\(request.name!)\".") }
    try select(track)
    try press(try menuItem("trackMenu", "deleteTrack"))
    // A track with regions asks for confirmation.
    for _ in 0..<12 {
      wait(0.25)
      if let confirm = dialogs().flatMap({ all($0) }).first(where: { named($0, "delete") }) {
        try press(confirm)
        break
      }
      if try rows().count < count { break }
    }
    _ = try until("the track to be deleted") { (try? rows().count) == count - 1 ? true : nil }
    return try trackList()

  default:
    // Snoop: its own actions live in snoop/native/actions.swift.
    if request.action.hasPrefix("snoop.") { return try snoopAction() }
    throw Failure("Unknown action \(request.action)")
  }
}

do {
  let result = try run()
  print(String(data: try JSONSerialization.data(withJSONObject: result), encoding: .utf8)!)
} catch let failure as Failure {
  FileHandle.standardError.write(failure.message.data(using: .utf8)!)
  exit(1)
}
