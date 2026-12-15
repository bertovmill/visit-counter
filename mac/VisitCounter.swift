// Visit Counter for Mac: the same pause as the Chrome extension, for the
// desktop Slack and Messages (iMessage) apps.
//
// A "visit" starts when Slack or Messages comes to the front after 10+ minutes
// away from it. Each visit hides the app behind a full-screen gate: today's
// count on a green/yellow/red gauge and a box where you must say why you're
// opening it. Continue unlocks after the wait (iMessage 3s, Slack 2.5s) AND a reason. Counts and
// reasons are kept per day in ~/Library/Application Support/VisitCounter.
// Cancel (or Esc) backs out: the visit is not counted and the app is hidden.
//
// Agent pass: `VisitCounter --agent-pass [minutes] [slack|imessage]` lets an
// agent use the app (default iMessage, 10 minutes) with no gate and no count.
// `VisitCounter --agent-done` ends it early. A pass only skips the gate while
// it lasts; you opening the app afterwards is a normal visit.
// A menu-bar item shows today's counts; a small pill stays in the corner while
// the app is in front.

import AppKit
import ServiceManagement

// MARK: - Settings

let GAP: TimeInterval = 10 * 60 // away this long = a new visit
let HEARTBEAT: TimeInterval = 30 // how often a front app says "still here"
let PAUSE_SECONDS: Double = 3 // seconds; Watched.pause overrides
let MIN_REASON = 8 // characters
let GAUGE_MAX = 9
let KEEP_DAYS = 60

struct Watched {
  let id: String
  let name: String
  let bundleID: String
  let short: String
  var pause: Double = PAUSE_SECONDS
}

let WATCHED: [Watched] = [
  Watched(id: "slack", name: "Slack", bundleID: "com.tinyspeck.slackmacgap", short: "S", pause: 2.5), // work tool: shorter wait
  Watched(id: "imessage", name: "iMessage", bundleID: "com.apple.MobileSMS", short: "iM"),
]

func watched(_ app: NSRunningApplication?) -> Watched? {
  guard let b = app?.bundleIdentifier else { return nil }
  return WATCHED.first { $0.bundleID == b }
}

// 1-3 green, 4-6 yellow, 7+ red
func zoneColor(_ n: Int) -> NSColor {
  n <= 3
    ? NSColor(srgbRed: 0x22 / 255, green: 0xc5 / 255, blue: 0x5e / 255, alpha: 1)
    : n <= 6
      ? NSColor(srgbRed: 0xea / 255, green: 0xb3 / 255, blue: 0x08 / 255, alpha: 1)
      : NSColor(srgbRed: 0xef / 255, green: 0x44 / 255, blue: 0x44 / 255, alpha: 1)
}

func dayKey(_ d: Date = Date()) -> String {
  let f = DateFormatter()
  f.calendar = Calendar(identifier: .gregorian)
  f.locale = Locale(identifier: "en_CA")
  f.dateFormat = "yyyy-MM-dd"
  return f.string(from: d)
}

func yesterdayKey() -> String {
  dayKey(Calendar.current.date(byAdding: .day, value: -1, to: Date())!)
}

// MARK: - Storage

struct Reason: Codable {
  var visit: Int
  var at: String
  var reason: String
}

struct Pending: Codable {
  var date: String
  var visit: Int
}

struct AppState: Codable {
  var days: [String: Int] = [:]
  var reasons: [String: [Reason]] = [:]
  var lastSeen: Double = 0
  var pending: Pending? = nil
}

final class Store {
  private let url: URL
  private(set) var apps: [String: AppState] = [:]

  init() {
    let dir = supportDir
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    url = dir.appendingPathComponent("state.json")
    if let data = try? Data(contentsOf: url),
      let decoded = try? JSONDecoder().decode([String: AppState].self, from: data)
    {
      apps = decoded
    }
  }

  subscript(id: String) -> AppState {
    get { apps[id] ?? AppState() }
    set {
      var s = newValue
      s.days = trim(s.days)
      s.reasons = trim(s.reasons)
      apps[id] = s
      save()
    }
  }

  private func trim<T>(_ d: [String: T]) -> [String: T] {
    let keep = Set(d.keys.sorted().suffix(KEEP_DAYS))
    return d.filter { keep.contains($0.key) }
  }

  private func save() {
    let enc = JSONEncoder()
    enc.outputFormatting = [.prettyPrinted, .sortedKeys]
    if let data = try? enc.encode(apps) { try? data.write(to: url, options: .atomic) }
  }
}

// MARK: - Agent pass

struct AgentPass: Codable {
  var app: String
  var until: Double
}

let supportDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
  .appendingPathComponent("VisitCounter", isDirectory: true)
let agentPassURL = supportDir.appendingPathComponent("agent-pass.json")

func agentPassActive(_ site: Watched) -> Bool {
  guard let data = try? Data(contentsOf: agentPassURL),
    let p = try? JSONDecoder().decode(AgentPass.self, from: data)
  else { return false }
  return p.app == site.id && p.until > Date().timeIntervalSince1970
}

// MARK: - Gate window

// A non-activating panel takes the keyboard without macOS having to switch
// apps to Visit Counter (which it may refuse for a background helper).
final class KeyPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}

func gateWindow(_ screen: NSScreen) -> KeyPanel {
  let w = KeyPanel(
    contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel],
    backing: .buffered, defer: false)
  w.level = .screenSaver
  w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
  w.backgroundColor = NSColor(white: 0.067, alpha: 1)
  w.isOpaque = true
  w.isReleasedWhenClosed = false
  w.hidesOnDeactivate = false
  w.setFrame(screen.frame, display: false)
  return w
}

final class GateController: NSObject, NSTextFieldDelegate {
  let window: KeyPanel
  private let backdrops: [KeyPanel] // plain cover for the other screens
  let site: Watched
  let count: Int
  private let input = NSTextField()
  private let button = NSButton()
  private let cancelButton = NSButton()
  private var left: Double = PAUSE_SECONDS
  private var timer: Timer?
  private var done = false
  var onDone: ((String) -> Void)?
  var onCancel: (() -> Void)?

  init(site: Watched, count: Int, yesterday: Int, earlier: [Reason], screen: NSScreen) {
    self.site = site
    self.count = count
    left = site.pause
    window = gateWindow(screen)
    backdrops = NSScreen.screens.filter { $0 != screen }.map(gateWindow)
    super.init()

    let fg = NSColor(white: 0.98, alpha: 1)
    let dim = NSColor(white: 0.64, alpha: 1)
    let dimmer = NSColor(white: 0.45, alpha: 1)

    func label(_ s: String, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = fg)
      -> NSTextField
    {
      let l = NSTextField(labelWithString: s)
      l.font = .systemFont(ofSize: size, weight: weight)
      l.textColor = color
      l.alignment = .center
      return l
    }

    let n = label("#\(count)", size: 88, weight: .bold, color: zoneColor(count))
    let title = label("\(site.name) visit today", size: 20)

    let gauge = NSStackView()
    gauge.orientation = .horizontal
    gauge.spacing = 6
    for i in 1...GAUGE_MAX {
      let cell = NSView()
      cell.wantsLayer = true
      cell.layer?.cornerRadius = 3
      cell.layer?.borderWidth = 1
      cell.layer?.borderColor = zoneColor(i).cgColor
      cell.layer?.backgroundColor = i <= count ? zoneColor(i).cgColor : NSColor.clear.cgColor
      cell.translatesAutoresizingMaskIntoConstraints = false
      cell.widthAnchor.constraint(equalToConstant: 28).isActive = true
      cell.heightAnchor.constraint(equalToConstant: 10).isActive = true
      gauge.addArrangedSubview(cell)
    }
    gauge.setAccessibilityLabel("\(count) of \(GAUGE_MAX)")

    let scale = NSStackView(views: [
      label("1", size: 11, color: dimmer), NSView(),
      label(count > GAUGE_MAX ? "past \(GAUGE_MAX)" : "\(GAUGE_MAX)", size: 11, color: dimmer),
    ])
    scale.orientation = .horizontal
    scale.translatesAutoresizingMaskIntoConstraints = false
    scale.widthAnchor.constraint(equalToConstant: 282).isActive = true

    let q = "Why are you on \(site.name) right now?"
    input.placeholderString = q
    input.setAccessibilityLabel(q)
    input.font = .systemFont(ofSize: 16)
    input.textColor = fg
    input.backgroundColor = NSColor(white: 0.11, alpha: 1)
    input.drawsBackground = true
    input.isBezeled = true
    input.bezelStyle = .roundedBezel
    input.focusRingType = .none
    input.delegate = self
    input.target = self
    input.action = #selector(finish)
    input.translatesAutoresizingMaskIntoConstraints = false
    input.widthAnchor.constraint(equalToConstant: 440).isActive = true
    input.heightAnchor.constraint(equalToConstant: 36).isActive = true

    button.bezelStyle = .rounded
    button.controlSize = .large
    button.target = self
    button.action = #selector(finish)
    button.translatesAutoresizingMaskIntoConstraints = false
    button.widthAnchor.constraint(equalToConstant: 440).isActive = true

    let quick = NSStackView(views: ["Morning check", "Evening check"].map { t in
      let b = NSButton(title: t, target: self, action: #selector(pickQuick(_:)))
      b.bezelStyle = .rounded
      return b
    })
    quick.orientation = .horizontal
    quick.distribution = .fillEqually
    quick.spacing = 8
    quick.translatesAutoresizingMaskIntoConstraints = false
    quick.widthAnchor.constraint(equalToConstant: 440).isActive = true

    cancelButton.title = "Cancel, I don't need it"
    cancelButton.isBordered = false
    cancelButton.contentTintColor = dim
    cancelButton.font = .systemFont(ofSize: 13)
    cancelButton.keyEquivalent = "\u{1b}" // Esc
    cancelButton.target = self
    cancelButton.action = #selector(cancel)
    cancelButton.setAccessibilityLabel("Cancel this visit")

    var views: [NSView] = [n, title, gauge, scale]
    if yesterday > 0 { views.append(label("Yesterday: \(yesterday)", size: 14, color: dim)) }
    let beforeInput = views.last!
    views += [input, quick, button, cancelButton]
    if !earlier.isEmpty {
      let head = label("EARLIER TODAY", size: 11, color: dimmer)
      head.alignment = .left
      views.append(head)
      for r in earlier.suffix(4) {
        let row = label("#\(r.visit) · \(r.reason)", size: 13, color: dim)
        row.alignment = .left
        row.lineBreakMode = .byTruncatingTail
        row.translatesAutoresizingMaskIntoConstraints = false
        row.widthAnchor.constraint(equalToConstant: 440).isActive = true
        views.append(row)
      }
    }

    let stack = NSStackView(views: views)
    stack.orientation = .vertical
    stack.alignment = .centerX
    stack.spacing = 12
    stack.setCustomSpacing(26, after: beforeInput)
    stack.setCustomSpacing(4, after: button)
    stack.setCustomSpacing(24, after: cancelButton)
    stack.translatesAutoresizingMaskIntoConstraints = false

    let content = NSView()
    content.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: content.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: content.centerYAnchor),
    ])
    window.contentView = content
    window.setAccessibilityLabel("\(site.name) visit check")
    window.appearance = NSAppearance(named: .darkAqua)
    refresh()
  }

  func show() {
    backdrops.forEach { $0.orderFrontRegardless() }
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(input)
    if timer == nil {
      timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] t in
        guard let self else { return t.invalidate() }
        self.left -= 0.5
        self.refresh()
        if self.left <= 0 { t.invalidate() }
      }
    }
  }

  func hide() {
    window.orderOut(nil)
    backdrops.forEach { $0.orderOut(nil) }
  }

  private var reason: String {
    input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func refresh() {
    if left > 0 {
      button.isEnabled = false
      button.title = "Wait \(Int(left.rounded(.up)))s"
    } else if reason.count < MIN_REASON {
      button.isEnabled = false
      button.title = "Say why to continue"
    } else {
      button.isEnabled = true
      button.title = "Continue"
      button.keyEquivalent = "\r"
    }
  }

  func controlTextDidChange(_ obj: Notification) { refresh() }

  // Esc in the text field also cancels.
  func control(_ c: NSControl, textView: NSTextView, doCommandBy sel: Selector) -> Bool {
    if sel == #selector(NSResponder.cancelOperation(_:)) {
      cancel()
      return true
    }
    return false
  }

  @objc func cancel() {
    guard !done else { return }
    done = true
    timer?.invalidate()
    hide()
    onCancel?()
  }

  // Quick picks for the routine twice-a-day check.
  @objc func pickQuick(_ sender: NSButton) {
    input.stringValue = sender.title
    finish() // goes through once the wait is over
    window.makeFirstResponder(input)
  }

  @objc func finish() {
    refresh()
    guard button.isEnabled, !done else { return }
    done = true
    timer?.invalidate()
    hide()
    onDone?(reason)
  }
}

// MARK: - Corner pill

final class Pill {
  private let panel: NSPanel
  private let text = NSTextField(labelWithString: "")
  private let bar = NSView()

  init() {
    panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 360, height: 26),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    panel.level = .floating
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.ignoresMouseEvents = true
    panel.hasShadow = false
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]

    let box = NSView()
    box.wantsLayer = true
    box.layer?.backgroundColor = NSColor(white: 0.067, alpha: 0.9).cgColor
    box.layer?.cornerRadius = 6
    bar.wantsLayer = true
    text.font = .systemFont(ofSize: 12)
    text.textColor = NSColor(white: 0.98, alpha: 1)
    text.lineBreakMode = .byTruncatingTail
    for v in [bar, text] {
      v.translatesAutoresizingMaskIntoConstraints = false
      box.addSubview(v)
    }
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: box.leadingAnchor),
      bar.topAnchor.constraint(equalTo: box.topAnchor),
      bar.bottomAnchor.constraint(equalTo: box.bottomAnchor),
      bar.widthAnchor.constraint(equalToConstant: 4),
      text.leadingAnchor.constraint(equalTo: bar.trailingAnchor, constant: 8),
      text.trailingAnchor.constraint(lessThanOrEqualTo: box.trailingAnchor, constant: -10),
      text.centerYAnchor.constraint(equalTo: box.centerYAnchor),
    ])
    panel.contentView = box
  }

  func show(site: Watched, count: Int, reason: String) {
    bar.layer?.backgroundColor = zoneColor(count).cgColor
    text.stringValue = "\(site.name) visit #\(count) today" + (reason.isEmpty ? "" : " · \(reason)")
    let width = min(360, text.intrinsicContentSize.width + 26)
    let screen = NSScreen.main ?? NSScreen.screens[0]
    let v = screen.visibleFrame
    panel.setFrame(NSRect(x: v.minX + 12, y: v.minY + 12, width: width, height: 26), display: true)
    panel.orderFrontRegardless()
  }

  func showAgent(site: Watched) {
    bar.layer?.backgroundColor = NSColor.systemBlue.cgColor
    text.stringValue = "Agent on \(site.name) · not counted"
    let width = min(360, text.intrinsicContentSize.width + 26)
    let screen = NSScreen.main ?? NSScreen.screens[0]
    let v = screen.visibleFrame
    panel.setFrame(NSRect(x: v.minX + 12, y: v.minY + 12, width: width, height: 26), display: true)
    panel.orderFrontRegardless()
  }

  func hide() { panel.orderOut(nil) }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  let store = Store()
  var statusItem: NSStatusItem!
  var gate: GateController?
  let pill = Pill()
  var front: Watched? // watched app currently in front (gate not counted)
  var agentFront: Watched? // watched app in front under an agent pass
  var justCanceled: String? // ignore the deactivation caused by hiding after Cancel

  func applicationDidFinishLaunching(_ n: Notification) {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    menu.delegate = self
    statusItem.menu = menu
    updateStatus()

    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(
      self, selector: #selector(didActivate(_:)),
      name: NSWorkspace.didActivateApplicationNotification, object: nil)
    ws.addObserver(
      self, selector: #selector(didDeactivate(_:)),
      name: NSWorkspace.didDeactivateApplicationNotification, object: nil)

    Timer.scheduledTimer(withTimeInterval: HEARTBEAT, repeats: true) { [weak self] _ in
      self?.heartbeat()
    }
    // New day: refresh the menu-bar counts.
    Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
      self?.updateStatus()
    }

    if let site = watched(NSWorkspace.shared.frontmostApplication) { arrived(site) }
  }

  // MARK: Visits

  @objc func didActivate(_ n: Notification) {
    let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
    if let site = watched(app) {
      arrived(site)
    } else if let g = gate, app?.processIdentifier != getpid() {
      // Switching to some other app leaves the gate pending; it comes back
      // the next time Slack or Messages is opened.
      g.hide()
    }
  }

  @objc func didDeactivate(_ n: Notification) {
    let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
    guard let site = watched(app) else { return }
    if agentFront?.id == site.id {
      agentFront = nil
      pill.hide()
      return
    }
    if justCanceled == site.id {
      justCanceled = nil
      return
    }
    guard gate == nil else { return }
    var s = store[site.id]
    s.lastSeen = Date().timeIntervalSince1970
    store[site.id] = s
    if front?.id == site.id {
      front = nil
      pill.hide()
    }
  }

  func heartbeat() {
    guard gate == nil, let site = watched(NSWorkspace.shared.frontmostApplication) else { return }
    if agentFront?.id == site.id {
      if agentPassActive(site) { return }
      // Pass ran out with the app still open: whoever is there now gets the gate.
      agentFront = nil
      arrived(site)
      return
    }
    var s = store[site.id]
    s.lastSeen = Date().timeIntervalSince1970
    store[site.id] = s
  }

  func arrived(_ site: Watched) {
    if agentPassActive(site) {
      // The agent is using it: no gate, no count. Leave any pending visit for
      // later, and make sure your next open after the pass is a fresh visit.
      if let g = gate, g.site.id == site.id { g.hide() }
      var s = store[site.id]
      s.lastSeen = 0
      store[site.id] = s
      agentFront = site
      front = nil
      pill.showAgent(site: site)
      return
    }
    if let g = gate {
      // Gate already up: show it again (for this app) or leave the other one pending.
      if g.site.id == site.id { g.show() }
      return
    }
    var s = store[site.id]
    let key = dayKey()
    let now = Date().timeIntervalSince1970

    // A visit whose reason was never given asks again.
    if let p = s.pending, p.date == key {
      openGate(site, count: p.visit, state: s)
      return
    }
    let newDay = dayKey(Date(timeIntervalSince1970: s.lastSeen)) != key
    if !newDay && now - s.lastSeen < GAP {
      s.lastSeen = now
      store[site.id] = s
      front = site
      pill.show(site: site, count: s.days[key] ?? 1, reason: s.reasons[key]?.last?.reason ?? "")
      return
    }
    let count = (s.days[key] ?? 0) + 1
    s.days[key] = count
    s.lastSeen = now
    s.pending = Pending(date: key, visit: count)
    store[site.id] = s
    updateStatus()
    openGate(site, count: count, state: s)
  }

  func openGate(_ site: Watched, count: Int, state s: AppState) {
    pill.hide()
    front = nil
    let screen =
      NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }
      ?? NSScreen.main ?? NSScreen.screens[0]
    let g = GateController(
      site: site, count: count, yesterday: s.days[yesterdayKey()] ?? 0,
      earlier: s.reasons[dayKey()] ?? [], screen: screen)
    g.onDone = { [weak self] reason in self?.finished(site, count: count, reason: reason) }
    g.onCancel = { [weak self] in self?.canceled(site, count: count) }
    gate = g
    g.show()
  }

  func finished(_ site: Watched, count: Int, reason: String) {
    var s = store[site.id]
    let key = dayKey()
    s.reasons[key, default: []].append(
      Reason(visit: count, at: ISO8601DateFormatter().string(from: Date()), reason: reason))
    s.lastSeen = Date().timeIntervalSince1970
    s.pending = nil
    store[site.id] = s
    gate = nil
    updateStatus()
    front = site
    pill.show(site: site, count: count, reason: reason)
    // Make sure the app is in front (it usually already is, under the gate).
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: site.bundleID) {
      let cfg = NSWorkspace.OpenConfiguration()
      cfg.activates = true
      NSWorkspace.shared.openApplication(at: url, configuration: cfg)
    }
  }

  // Backed out: take the visit off today's count and put the app away.
  func canceled(_ site: Watched, count: Int) {
    var s = store[site.id]
    let key = dayKey()
    if s.days[key] == count {
      s.days[key] = count > 1 ? count - 1 : nil
    }
    s.pending = nil
    s.lastSeen = 0 // opening it again is a new visit
    store[site.id] = s
    gate = nil
    updateStatus()
    if let running = NSRunningApplication.runningApplications(withBundleIdentifier: site.bundleID).first,
      running.isActive
    {
      justCanceled = site.id
      running.hide()
    }
  }

  // MARK: Menu bar

  func updateStatus() {
    let key = dayKey()
    let title = NSMutableAttributedString()
    for (i, site) in WATCHED.enumerated() {
      let n = store[site.id].days[key] ?? 0
      if i > 0 {
        title.append(NSAttributedString(string: "  "))
      }
      title.append(NSAttributedString(string: "\(site.short) "))
      title.append(
        NSAttributedString(
          string: "\(n)",
          attributes: n > 0
            ? [
              .foregroundColor: zoneColor(n),
              .font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold),
            ]
            : [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .regular)]))
    }
    statusItem.button?.attributedTitle = title
    statusItem.button?.setAccessibilityLabel(
      WATCHED.map { "\($0.name) \(store[$0.id].days[key] ?? 0) visits today" }.joined(separator: ", "))
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    let key = dayKey()
    for site in WATCHED {
      let s = store[site.id]
      let n = s.days[key] ?? 0
      let y = s.days[yesterdayKey()] ?? 0
      let head = NSMenuItem(title: "\(site.name): \(n) today · yesterday \(y)", action: nil, keyEquivalent: "")
      head.isEnabled = false
      menu.addItem(head)
      for r in (s.reasons[key] ?? []).suffix(6) {
        let item = NSMenuItem(title: "   #\(r.visit) · \(r.reason)", action: nil, keyEquivalent: "")
        item.isEnabled = false
        menu.addItem(item)
      }
      menu.addItem(.separator())
    }
    let login = NSMenuItem(title: "Open at Login", action: #selector(toggleLogin), keyEquivalent: "")
    login.target = self
    login.state = SMAppService.mainApp.status == .enabled ? .on : .off
    menu.addItem(login)
    let quit = NSMenuItem(title: "Quit Visit Counter", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    menu.addItem(quit)
  }

  @objc func toggleLogin() {
    do {
      if SMAppService.mainApp.status == .enabled {
        try SMAppService.mainApp.unregister()
      } else {
        try SMAppService.mainApp.register()
      }
    } catch {
      NSLog("Visit Counter login item: \(error)")
    }
  }
}

// `VisitCounter --open-at-login` turns on Open at Login from the shell
// (same as the menu item), prints the result and exits.
if CommandLine.arguments.contains("--open-at-login") {
  do {
    try SMAppService.mainApp.register()
  } catch {
    print("Could not turn on Open at Login: \(error)")
  }
  print(SMAppService.mainApp.status == .enabled ? "Open at Login: on" : "Open at Login: \(SMAppService.mainApp.status)")
  exit(0)
}

// `VisitCounter --agent-pass [minutes] [slack|imessage]` lets an agent use the
// app with no gate and no count (default: iMessage for 10 minutes).
// `VisitCounter --agent-done` ends the pass.
let args = CommandLine.arguments
if let i = args.firstIndex(of: "--agent-pass") {
  let rest = args.dropFirst(i + 1)
  let minutes = rest.compactMap { Double($0) }.first ?? 10
  let id = rest.first { a in WATCHED.contains { $0.id == a } } ?? "imessage"
  try? FileManager.default.createDirectory(at: supportDir, withIntermediateDirectories: true)
  let pass = AgentPass(app: id, until: Date().timeIntervalSince1970 + min(minutes, 60) * 60)
  try? JSONEncoder().encode(pass).write(to: agentPassURL, options: .atomic)
  print("Agent pass: \(id) for \(Int(min(minutes, 60))) min. End it with --agent-done.")
  exit(0)
}
if args.contains("--agent-done") {
  try? FileManager.default.removeItem(at: agentPassURL)
  print("Agent pass ended.")
  exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
