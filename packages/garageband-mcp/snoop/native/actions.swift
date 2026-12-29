// Snoop's GarageBand actions. scripts/build-helper.mjs compiles this file together with yuta-ron's
// native/helper.swift (copied in as main.swift) into bin/gb-helper, and the helper's dispatch hands
// every action that starts with "snoop." to snoopAction() below.
//
// They reuse the helper's lookups (named, control, rows, select, move, until), so controls are found
// by the same English and Japanese names that come with each request, and nothing is sent as
// keystrokes or mouse events: GarageBand can stay in the background. Each action reads the state it
// changed back and returns it, so the caller never has to trust that a press landed.

import Cocoa

struct SnoopTimed: Decodable { let seconds: Double; let bytes: [UInt8] }
struct SnoopTrackChange: Decodable { let track: Int; let mute: Bool?; let solo: Bool?; let expectedName: String? }

struct SnoopRequest: Decodable {
  let action: String
  let command: String?
  let bar: Int?
  let cycle: Bool?
  let metronome: Bool?
  let countIn: Bool?
  let changes: [SnoopTrackChange]?
  let track: Int?
  let kind: String?
  let path: [String]?
  let notes: [Note]?
  let timed: [SnoopTimed]?
  let query: String?
  let choose: String?
  let exact: Bool?
  let control: String?
  let value: Double?
  let visible: Bool?
}

let snoop = try! JSONDecoder().decode(SnoopRequest.self, from: CommandLine.arguments[1].data(using: .utf8)!)

/// The value of a two-state control in the control bar, or nil when this GarageBand has no such control.
func snoopFlag(_ key: String) -> Bool? {
  guard let element = try? control(key) else { return nil }
  let value = number(element)
  return value.isNaN ? nil : value == 1
}

func snoopTransportState() throws -> [String: Any] {
  guard let playing = snoopFlag("play") else { throw Failure("Unable to read the GarageBand play control.") }
  var out: [String: Any] = ["playing": playing]
  if let recording = snoopFlag("record") { out["recording"] = recording }
  for key in ["cycle", "metronome", "countIn"] {
    if let on = snoopFlag(key) { out[key] = on }
  }
  if let position = playhead() { out["bar"] = position.bar; out["beat"] = position.beat }
  return out
}

/// Turns a control bar switch on or off, then confirms it changed.
func snoopSwitch(_ key: String, _ on: Bool) throws {
  let element = try control(key)
  if (number(element) == 1) == on { return }
  try press(element)
  _ = try until("\(key) to turn \(on ? "on" : "off")") { (try? control(key)).map { number($0) == 1 } == on ? true : nil }
}

func snoopTransport() throws -> Any {
  switch snoop.command ?? "status" {
  case "status":
    break
  case "continue":
    if snoopFlag("play") != true { try press(try control("play")) }
    wait(0.5)
  case "record":
    if !dialogs().isEmpty { throw Failure("GarageBand is showing a dialog. Close it first.") }
    try press(try control("record"))
    wait(0.5)
  case "rewind":
    try rewind()
    wait(0.3)
    if let position = playhead(), position.bar > 1 {
      throw Failure("The playhead is still at bar \(position.bar) after going to the beginning.")
    }
  case "playhead":
    guard let bar = snoop.bar, bar >= 1 else { throw Failure("Give a bar number from 1.") }
    if snoopFlag("play") == true, let stop = all(try controlBar()).first(where: { named($0, "stop") }) { try press(stop); wait(0.3) }
    let display = try need(all(try controlBar()).first { named($0, "playheadPosition") })
    let sliders = kids(display)
    guard sliders.count >= 2 else { throw Failure(unsupported) }
    move(sliders[0], Double(bar))
    move(sliders[1], 1)
    wait(0.3)
    guard let position = playhead(), position.bar == bar else {
      throw Failure("The playhead did not move to bar \(bar); it reads \(playhead().map { "bar \($0.bar)" } ?? "nothing").")
    }
  default:
    throw Failure("Unknown transport command \(snoop.command ?? "")")
  }
  if let on = snoop.cycle { try snoopSwitch("cycle", on) }
  if let on = snoop.metronome { try snoopSwitch("metronome", on) }
  if let on = snoop.countIn { try snoopSwitch("countIn", on) }
  return try snoopTransportState()
}

// MARK: Tracks

func snoopRowSwitch(_ row: AXUIElement, _ key: String) -> AXUIElement? {
  all(row).first { named($0, key) && !number($0).isNaN }
}

func snoopTrackStates() throws -> [[String: Any]] {
  let selected = (try? header()).flatMap { attr($0, "AXSelectedChildren") as? [AXUIElement] } ?? []
  return try rows().enumerated().map { index, row in
    var out: [String: Any] = ["track": index + 1, "name": trackName(row), "selected": selected.contains { CFEqual($0, row) }]
    // Read only a visible Library. Never open panels while polling.
    if selected.count == 1 && CFEqual(selected[0], row),
       let window = try? tracksWindow(), let panel = kids(window).first(where: { named($0, "library") }) {
      var path: [String] = []
      for column in all(panel).filter({ role($0) == "AXList" }) {
        let chosen = attr(column, "AXSelectedChildren") as? [AXUIElement] ?? []
        guard chosen.count == 1, let entry = entries(column).first(where: { CFEqual($0.element, chosen[0]) }), !entry.downloadable else { break }
        path.append(entry.name)
        if !entry.folder { out["libraryPath"] = path; break }
      }
    }
    if let mute = snoopRowSwitch(row, "mute") { out["muted"] = number(mute) == 1 }
    if let solo = snoopRowSwitch(row, "solo") { out["soloed"] = number(solo) == 1 }
    return out
  }
}

func snoopTracks() throws -> Any {
  if let track = snoop.track { try select(track) }
  for change in snoop.changes ?? [] {
    let all = try rows()
    guard change.track >= 1 && change.track <= all.count else { throw Failure("There is no track \(change.track).") }
    if let expected = change.expectedName, trackName(all[change.track - 1]) != expected {
      throw Failure("Track identity changed during stem export.")
    }
    for (key, wanted) in [("mute", change.mute), ("solo", change.solo)] {
      guard let on = wanted else { continue }
      let element = try need(snoopRowSwitch(all[change.track - 1], key))
      if (number(element) == 1) != on {
        try press(element)
        _ = try until("track \(change.track) \(key) to turn \(on ? "on" : "off")") {
          (try? rows()).flatMap { $0.count >= change.track ? snoopRowSwitch($0[change.track - 1], key) : nil }.map { number($0) == 1 } == on ? true : nil
        }
      }
    }
  }
  return try snoopTrackStates()
}

/// Adds a track of any kind, optionally with a sound and a recorded performance. A generalised copy of
/// the helper's addTrack: drummer and audio tracks, and timed CC and pitch bend as well as notes.
func snoopAddTrack() throws -> Any {
  if !dialogs().isEmpty { throw Failure("GarageBand is showing a dialog. Close it first.") }
  let kind = snoop.kind ?? "software"
  let radioKey = ["software": "softwareInstrument", "drummer": "drummer", "audio": "audioTrack"][kind]
  guard let key = radioKey else { throw Failure("Unknown track kind \(kind)") }
  let count = try rows().count
  try press(try menuItem("trackMenu", "newTrack"))
  let sheet = try until("the New Track dialog") { dialogs().first { role($0) == "AXSheet" } }
  let radio = try need(all(sheet).first { element in
    role(element) == "AXRadioButton" && (request.ui[key] ?? []).contains { text(element, "AXDescription").contains($0) || text(element, "AXTitle").contains($0) }
  })
  try press(radio)
  wait(0.3)
  try press(try need(all(sheet).first { named($0, "create") }))
  _ = try until("the new track") { (try? rows().count) == count + 1 ? true : nil }
  wait(1.0)
  let added = try need(try rows().firstIndex { row in
    (attr(try header(), "AXSelectedChildren") as? [AXUIElement] ?? []).contains { CFEqual($0, row) }
  }) + 1
  do {
    if let path = snoop.path { try setSound(path) }
    let extra = (snoop.timed ?? []).map { (time: $0.seconds, bytes: $0.bytes) }
    if !(snoop.notes ?? []).isEmpty || !extra.isEmpty {
      try record(snoop.notes ?? [], extra: extra)
      let description = text(try rows()[added - 1], "AXDescription")
      let recorded = all(try tracksWindow()).contains {
        role($0) == "AXLayoutArea" && text($0, "AXDescription") == description && !kids($0).isEmpty
      }
      if !recorded { throw Failure("GarageBand did not record the performance.") }
    }
  } catch let failure as Failure {
    throw Failure("Track \(added) was added, but then: \(failure.message) Delete it before trying again.")
  }
  return ["added": added, "tracks": try snoopTrackStates()]
}

// MARK: Library search

func snoopFindSound() throws -> Any {
  guard let track = snoop.track else { throw Failure("Give a track number.") }
  guard let query = snoop.query, !query.isEmpty else { throw Failure("Give words to search for.") }
  try select(track)
  let field = try need(all(try library()).first { role($0) == "AXTextField" })
  AXUIElementSetAttributeValue(field, "AXValue" as CFString, query as CFString)
  AXUIElementPerformAction(field, "AXConfirm" as CFString)
  wait(1.5)
  defer {
    if let field = (try? library()).flatMap({ all($0).first { role($0) == "AXTextField" } }) {
      AXUIElementSetAttributeValue(field, "AXValue" as CFString, "" as CFString)
      AXUIElementPerformAction(field, "AXConfirm" as CFString)
    }
  }
  var found: [(Entry, AXUIElement)] = []
  for column in try columns() { found += entries(column).map { ($0, column) } }
  let results = found.map { pair -> [String: Any] in
    var out: [String: Any] = ["name": pair.0.name]
    if pair.0.folder { out["category"] = true }
    if pair.0.downloadable { out["needsDownload"] = true }
    return out
  }
  guard let wanted = snoop.choose else { return ["results": results] }
  let sounds = found.filter { !$0.0.folder }
  let lower = wanted.lowercased()
  let matches = sounds.filter { $0.0.name.lowercased() == lower }
  if snoop.exact == true && matches.count > 1 { throw Failure("Multiple sounds have this name. Choose a Library path.") }
  guard let (entry, column) = matches.first ?? (snoop.exact == true ? nil : sounds.first(where: { $0.0.name.lowercased().contains(lower) }))
  else { throw Failure("No sound called \"\(wanted)\" in the results. Found: \(sounds.map(\.0.name).joined(separator: ", "))") }
  if entry.downloadable { throw Failure("\"\(entry.name)\" is not installed. Choose another sound, or download it in GarageBand first.") }
  choose(entry, column)
  wait(0.5)
  if !dialogs().isEmpty {
    throw Failure("An unexpected dialog appeared while selecting a sound. Inspect GarageBand before retrying.")
  }
  return ["chose": entry.name, "results": results, "tracks": try snoopTrackStates()]
}

// MARK: Smart Controls

func snoopSmartOpen() -> AXUIElement? { (try? tracksWindow()).flatMap { kids($0).first { named($0, "smartControls") } } }

func snoopSmartPanel(show: Bool) throws -> AXUIElement? {
  func panel() -> AXUIElement? { snoopSmartOpen() }
  if let open = panel() { return open }
  if !show { return nil }
  try press(try control("smartControls"))
  return try until("the Smart Controls", panel)
}

let snoopSmartRoles: Set<String> = ["AXSlider", "AXCheckBox", "AXPopUpButton", "AXValueIndicator"]

func snoopSmartList(_ panel: AXUIElement) -> [(name: String, element: AXUIElement)] {
  all(panel).compactMap { element in
    let name = text(element, "AXDescription").isEmpty ? text(element, "AXTitle") : text(element, "AXDescription")
    return snoopSmartRoles.contains(role(element)) && !name.isEmpty ? (name, element) : nil
  }
}

func snoopDescribe(_ name: String, _ element: AXUIElement) -> [String: Any] {
  var out: [String: Any] = ["name": name, "kind": role(element).replacingOccurrences(of: "AX", with: "")]
  if let value = attr(element, "AXValue") as? NSNumber { out["value"] = value.doubleValue }
  else if let value = attr(element, "AXValue") as? String { out["value"] = value }
  if let low = attr(element, "AXMinValue") as? NSNumber { out["min"] = low.doubleValue }
  if let high = attr(element, "AXMaxValue") as? NSNumber { out["max"] = high.doubleValue }
  return out
}

func snoopSmartControls() throws -> Any {
  if let track = snoop.track { try select(track) }
  if snoop.visible == false {
    if snoopSmartOpen() != nil {
      try press(try control("smartControls"))
      _ = try until("the Smart Controls to close") { snoopSmartOpen() == nil ? true : nil }
    }
    return ["visible": false]
  }
  let panel = try need(try snoopSmartPanel(show: true))
  wait(0.3)
  if let name = snoop.control {
    let list = snoopSmartList(panel)
    let lower = name.lowercased()
    guard let (found, element) = list.first(where: { $0.name.lowercased() == lower }) ?? list.first(where: { $0.name.lowercased().contains(lower) })
    else { throw Failure("No Smart Control called \"\(name)\". This sound has: \(list.map(\.name).joined(separator: ", "))") }
    guard let value = snoop.value else { throw Failure("Give a value for \(found).") }
    switch role(element) {
    case "AXCheckBox":
      if (number(element) == 1) != (value >= 0.5) { try press(element); wait(0.3) }
    case "AXSlider", "AXValueIndicator":
      move(element, value)
      wait(0.2)
    default:
      throw Failure("\(found) is a menu; choose from it with gb_click.")
    }
    return ["visible": true, "changed": snoopDescribe(found, element), "controls": snoopSmartList(panel).map { snoopDescribe($0.name, $0.element) }]
  }
  return ["visible": true, "controls": snoopSmartList(panel).map { snoopDescribe($0.name, $0.element) }]
}

func snoopAction() throws -> Any {
  switch snoop.action {
  case "snoop.transport": return try snoopTransport()
  case "snoop.tracks": return try snoopTracks()
  case "snoop.addTrack": return try snoopAddTrack()
  case "snoop.findSound": return try snoopFindSound()
  case "snoop.smartControls": return try snoopSmartControls()
  default: throw Failure("Unknown action \(snoop.action)")
  }
}
