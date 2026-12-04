import Cocoa
import WebKit
import UserNotifications

let APP_URL = "http://127.0.0.1:8787/"
let APP_VERSION = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
let APP_BUILD = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
let FRAME_KEY = "ClaudeSessionWindowFrame"
let NARROW_WIDTH: CGFloat = 500

let TOOLBAR_TOGGLE = NSToolbarItem.Identifier("WidthToggle")

// A native window opened by window.open() / target=_blank. Never a browser tab.
class PopupWindowController: NSObject, NSWindowDelegate, WKNavigationDelegate {
    let window: NSWindow
    let webView: WKWebView
    private var titleObs: NSKeyValueObservation?
    var onClose: ((PopupWindowController) -> Void)?

    init(configuration: WKWebViewConfiguration, features: WKWindowFeatures, uiDelegate: WKUIDelegate) {
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.autoresizingMask = [.width, .height]
        webView.allowsBackForwardNavigationGestures = true
        webView.uiDelegate = uiDelegate

        let w = CGFloat(features.width?.doubleValue ?? 1200)
        let h = CGFloat(features.height?.doubleValue ?? 850)
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: max(w, 400), height: max(h, 300)),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        super.init()
        webView.navigationDelegate = self
        window.isReleasedWhenClosed = false
        window.title = "Claude Perfect UI"
        window.contentView = webView
        window.minSize = NSSize(width: 400, height: 300)
        window.delegate = self
        window.cascadeTopLeft(from: NSApp.keyWindow?.frame.origin ?? .zero)
        window.center()
        titleObs = webView.observe(\.title, options: [.new]) { [weak self] wv, _ in
            if let t = wv.title, !t.isEmpty { self?.window.title = t }
        }
    }

    func show() { window.makeKeyAndOrderFront(nil) }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(openExternallyIfNeeded(navigationAction.request.url) ? .cancel : .allow)
    }

    func windowWillClose(_ notification: Notification) {
        titleObs = nil
        webView.stopLoading()
        webView.uiDelegate = nil
        webView.navigationDelegate = nil
        onClose?(self)
    }
}

/// Non-http(s) URLs (mailto:, tel:, ...) go to the system handler. Returns true if handled.
func openExternallyIfNeeded(_ url: URL?) -> Bool {
    guard let url = url, let scheme = url.scheme?.lowercased() else { return false }
    if ["http", "https", "about", "blob", "data", "file"].contains(scheme) { return false }
    NSWorkspace.shared.open(url)
    return true
}

/// Settings → Theme in the page posts "system" | "light" | "dark" (index.html head script).
/// The window chrome (title bar, toolbar, popups) follows: nil = follow macOS.
class ThemeBridge: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let pref = message.body as? String else { return }
        switch pref {
        case "light": NSApp.appearance = NSAppearance(named: .aqua)
        case "dark":  NSApp.appearance = NSAppearance(named: .darkAqua)
        default:      NSApp.appearance = nil
        }
    }
}

/// js/notify.js posts {type:"request"} or {type:"show", title, body, sid}.
/// WKWebView has no web Notification API, so the app shows native macOS notifications.
/// Clicking one brings the window forward and switches the viewer to that session.
class NotifyBridge: NSObject, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    weak var webView: WKWebView?

    override init() {
        super.init()
        UNUserNotificationCenter.current().delegate = self
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let d = message.body as? [String: Any], let type = d["type"] as? String else { return }
        let center = UNUserNotificationCenter.current()
        switch type {
        case "request":
            center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        case "show":
            center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
                guard granted else { return }
                let c = UNMutableNotificationContent()
                c.title = d["title"] as? String ?? "Claude"
                c.body = d["body"] as? String ?? ""
                c.sound = .default
                if let sid = d["sid"] as? String, !sid.isEmpty {
                    c.userInfo = ["sid": sid]
                    c.threadIdentifier = sid
                }
                center.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
            }
        default:
            break
        }
    }

    // show the banner even while the app is in front
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let sid = response.notification.request.content.userInfo["sid"] as? String ?? ""
        DispatchQueue.main.async {
            NSApp.activate(ignoringOtherApps: true)
            self.webView?.window?.makeKeyAndOrderFront(nil)
            // only a session id (uuid) ever reaches the page
            if sid.range(of: "^[0-9a-fA-F-]{36}$", options: .regularExpression) != nil {
                self.webView?.evaluateJavaScript("typeof switchTo==='function'&&switchTo('\(sid)')")
            }
        }
        completionHandler()
    }
}

class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, NSToolbarDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let notifyBridge = NotifyBridge()
    var isNarrow = false
    var wideWidth: CGFloat = 1200
    var popups: [PopupWindowController] = []   // strong refs; removed on close

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        // lets the viewer page show which app version it runs in
        config.applicationNameForUserAgent = "ClaudePerfectUI/\(APP_VERSION) ClaudeView/\(APP_VERSION)"   // old marker kept for older page code
        // page theme -> window appearance (see ThemeBridge)
        config.userContentController.add(ThemeBridge(), name: "theme")
        // page notifications -> native macOS notifications (see NotifyBridge)
        config.userContentController.add(notifyBridge, name: "notify")

        webView = WKWebView(frame: .zero, configuration: config)
        notifyBridge.webView = webView
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.autoresizingMask = [.width, .height]
        webView.allowsBackForwardNavigationGestures = true

        // Default frame, or restore saved one.
        var frame = NSRect(x: 0, y: 0, width: 1200, height: 800)
        let savedFrameStr = UserDefaults.standard.string(forKey: FRAME_KEY)
        if let saved = savedFrameStr {
            let r = NSRectFromString(saved)
            if r.width > 200 && r.height > 200 { frame = r }
        }

        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Claude Perfect UI"
        window.contentView = webView
        window.minSize = NSSize(width: 400, height: 300)
        window.delegate = self

        if savedFrameStr == nil { window.center() }

        wideWidth = frame.width
        setupToolbar()

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        setupMenu()

        if let url = URL(string: APP_URL) {
            webView.load(URLRequest(url: url))
        }
    }

    @objc func showAbout() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationVersion: APP_VERSION,
            .version: "build \(APP_BUILD)",
            .credits: NSAttributedString(string: "Reads your Claude Code sessions right-to-left.\nViewer: \(APP_URL)"),
        ])
    }

    func setupMenu() {
        let mainMenu = NSMenu()

        // App menu (Quit).
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(withTitle: "About Claude Perfect UI", action: #selector(showAbout), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        appMenu.addItem(withTitle: "Quit Claude Perfect UI", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // Edit menu (Copy/Paste/Cut/Select All). nil target = sent to first responder (the web view).
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redo)
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // View menu (Reload / Hard Reload).
        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewItem.submenu = viewMenu

        let reload = NSMenuItem(title: "Reload", action: #selector(doReload), keyEquivalent: "r")
        reload.target = self
        viewMenu.addItem(reload)

        let hard = NSMenuItem(title: "Hard Reload", action: #selector(doHardReload), keyEquivalent: "r")
        hard.keyEquivalentModifierMask = [.command, .shift]
        hard.target = self
        viewMenu.addItem(hard)

        NSApp.mainMenu = mainMenu
    }

    func setupToolbar() {
        let toolbar = NSToolbar(identifier: "MainToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        window.toolbar = toolbar
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.flexibleSpace, TOOLBAR_TOGGLE]
    }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.flexibleSpace, TOOLBAR_TOGGLE]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        guard id == TOOLBAR_TOGGLE else { return nil }
        let item = NSToolbarItem(itemIdentifier: id)
        item.label = "Width"
        let img = NSImage(systemSymbolName: "arrow.right.and.line.vertical.and.arrow.left", accessibilityDescription: "Toggle width")
        let button = NSButton(image: img ?? NSImage(), target: self, action: #selector(toggleWidth))
        button.bezelStyle = .texturedRounded
        item.view = button
        return item
    }

    @objc func toggleWidth() {
        var frame = window.frame
        if isNarrow {
            // Restore wide width; keep height, keep top edge.
            let top = frame.origin.y + frame.height
            frame.size.width = wideWidth
            frame.origin.y = top - frame.height
        } else {
            wideWidth = frame.width
            let top = frame.origin.y + frame.height
            frame.size.width = NARROW_WIDTH
            frame.origin.y = top - frame.height
        }
        isNarrow.toggle()
        window.setFrame(frame, display: true, animate: true)
        updateToggleTitle()
    }

    func updateToggleTitle() {
        guard let button = window.toolbar?.items
            .first(where: { $0.itemIdentifier == TOOLBAR_TOGGLE })?.view as? NSButton else { return }
        let name = isNarrow ? "arrow.left.and.line.vertical.and.arrow.right" : "arrow.right.and.line.vertical.and.arrow.left"
        button.image = NSImage(systemSymbolName: name, accessibilityDescription: "Toggle width")
    }

    // Double-click title bar → toggle width instead of zoom.
    func windowShouldZoom(_ window: NSWindow, toFrame newFrame: NSRect) -> Bool {
        toggleWidth()
        return false
    }

    @objc func doReload() {
        webView.reload()
    }

    @objc func doHardReload() {
        // Clear all cached data, then reload fresh from origin.
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        let since = Date(timeIntervalSince1970: 0)
        WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: since) { [weak self] in
            guard let self = self, let url = URL(string: APP_URL) else { return }
            var req = URLRequest(url: url)
            req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
            self.webView.load(req)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // MARK: - Popups: window.open() and target=_blank open a NEW native window.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // navigationAction.targetFrame == nil (target=_blank clicks) also lands here.
        if openExternallyIfNeeded(navigationAction.request.url) { return nil }
        let popup = PopupWindowController(configuration: configuration, features: windowFeatures, uiDelegate: self)
        popup.onClose = { [weak self] p in self?.popups.removeAll { $0 === p } }
        popups.append(popup)
        popup.show()
        return popup.webView   // WebKit loads the request into it
    }

    // window.close() from JS.
    func webViewDidClose(_ webView: WKWebView) {
        if let p = popups.first(where: { $0.webView === webView }) { p.window.close() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(openExternallyIfNeeded(navigationAction.request.url) ? .cancel : .allow)
    }

    // Local server may not be up yet — retry on failure.
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { retryLoad() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Cancelled navigations (e.g. mailto: handed to the system) are not real failures.
        if (error as NSError).code == NSURLErrorCancelled || (error as NSError).domain == "WebKitErrorDomain" { return }
        retryLoad()
    }
    func retryLoad() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
            guard let self = self, let url = URL(string: APP_URL) else { return }
            self.webView.load(URLRequest(url: url))
        }
    }

    // Persist size/position.
    func windowDidResize(_ notification: Notification) { saveFrame() }
    func windowDidMove(_ notification: Notification) { saveFrame() }
    func saveFrame() {
        UserDefaults.standard.set(NSStringFromRect(window.frame), forKey: FRAME_KEY)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
