import AppKit

// 只在本次听写开始和交付时核对前台窗口。粘贴由应用处理，不遍历或聚焦输入框。
// 终端和远控即使自报有可写输入框也不自动粘贴。只看应用身份和系统角色，不读标题或正文。
final class WindowPasteSession {
    // 微信与其他应用使用相同的系统粘贴。跳过读控件、划词和上下文，不影响用户发起的听写。
    static func skipsAccessibility(_ app: NSRunningApplication) -> Bool {
        if let id = app.bundleIdentifier?.lowercased(),
           ["com.tencent.xinwechat", "com.tencent.wechat", "com.tencent.weixin"].contains(where: {
               id == $0 || id.hasPrefix($0 + ".")
           }) { return true }
        let names = [app.executableURL?.lastPathComponent, app.bundleURL?.deletingPathExtension().lastPathComponent]
        return names.contains { ["wechat", "weixin", "微信"].contains($0?.lowercased() ?? "") }
    }

    static var interactiveFrontPID: pid_t? {
        guard let app = NSWorkspace.shared.frontmostApplication, !skipsAccessibility(app) else { return nil }
        return app.processIdentifier
    }

    static func isRestricted(_ app: NSRunningApplication) -> Bool {
        let names = [app.bundleIdentifier, app.executableURL?.lastPathComponent,
                     app.bundleURL?.deletingPathExtension().lastPathComponent].compactMap { $0?.lowercased() }
        let components: Set<String> = [
            "iterm", "iterm2", "warp", "hyper", "tabby", "kitty", "rio", "rdp", "rdc", "ssh", "remmina", "vnc",
            "parsec", "parsecd", "nomachine", "nxplayer", "citrix", "vmware", "parallels", "oray", "mstsc",
        ]
        let markers = [
            "terminal", "ghostty", "alacritty", "wezterm", "termius", "xterm", "securecrt", "shellfish",
            "screensharing", "remotedesktop", "remotecontrol", "windowsapp", "jumpdesktop", "vncviewer",
            "anydesk", "teamviewer", "rustdesk", "sunlogin", "splashtop", "screenconnect", "royaltsx",
            "远程桌面", "远程控制", "屏幕共享", "向日葵", "终端",
        ]
        return names.contains { name in
            let words = name.components(separatedBy: CharacterSet.alphanumerics.inverted)
            let compact = words.joined()
            // ToDesk 要从独立单词起始处匹配，避免误拦 Autodesk 等普通软件。
            return !components.isDisjoint(with: words) || words.contains { $0.hasPrefix("todesk") }
                || markers.contains { compact.contains($0) }
        }
    }

    // 有些编辑器内嵌终端。只采信系统明确标出的角色，不从用户的聊天或标签页标题推断。
    static func isRestrictedControl(_ element: AXUIElement) -> Bool {
        let roles: Set<String> = ["AXTerminal", "AXTerminalView", "AXRemoteDesktop", "AXRemoteControl", "AXScreenSharing"]
        return [kAXRoleAttribute, kAXSubroleAttribute].contains { key in
            guard let value = attribute(element, key) as? String else { return false }
            return roles.contains(value)
        }
    }

    // 系统按前后顺序列出窗口。只取普通窗口的进程和编号，不读标题、聊天内容或图像。
    private static func frontWindow(of pid: pid_t) -> CGWindowID? {
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                       kCGNullWindowID) as? [[String: Any]] else { return nil }
        for info in windows {
            guard info[kCGWindowLayer as String] as? Int == 0,
                  let alpha = info[kCGWindowAlpha as String] as? Double, alpha > 0 else { continue }
            guard info[kCGWindowOwnerPID as String] as? pid_t == pid,
                  let number = info[kCGWindowNumber as String] as? CGWindowID, number != kCGNullWindowID
            else { return nil }
            return number
        }
        return nil
    }

    private let pid: pid_t
    private let window: CGWindowID
    private let clicks: [UInt32]
    private var observation: NSObjectProtocol?
    private var leftApplication = false

    init?(_ app: NSRunningApplication) {
        pid = app.processIdentifier
        clicks = Self.pointerEvents()
        guard app.activationPolicy == .regular, let number = Self.frontWindow(of: pid) else { return nil }
        window = number
        observation = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didDeactivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.leftApplication = true }
    }

    deinit {
        if let observation { NSWorkspace.shared.notificationCenter.removeObserver(observation) }
    }

    // 快捷键助手会在松开录音键时结束捕获。识别期间的点击也要让此次粘贴失效。
    // 只比较事件数量，不取位置、键值或内容。
    private static func pointerEvents() -> [UInt32] {
        [CGEventType.leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel].map {
            CGEventSource.counterForEventType(.combinedSessionState, eventType: $0)
        }
    }

    var uninterrupted: Bool { !leftApplication && clicks == Self.pointerEvents() }

    var sameWindow: Bool {
        Self.frontWindow(of: pid) == window && NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }
}
