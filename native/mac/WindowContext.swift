import AppKit
import Carbon

// WindowServer 只提供窗口顺序、归属和几何位置；所有正文都来自辅助功能。
private struct DesktopWindow {
    let pid: pid_t
    let frame: CGRect
    let visible: [CGRect]
}

private let contextQueue = DispatchQueue(label: "ohaa.window-context", qos: .userInitiated)
private let now = { ProcessInfo.processInfo.systemUptime }

func excluding(_ cover: CGRect, from area: CGRect) -> [CGRect] {
    let cut = area.intersection(cover)
    guard !cut.isNull && !cut.isEmpty else { return [area] }
    return [
        CGRect(x: area.minX, y: area.minY, width: area.width, height: cut.minY - area.minY),
        CGRect(x: area.minX, y: cut.maxY, width: area.width, height: area.maxY - cut.maxY),
        CGRect(x: area.minX, y: cut.minY, width: cut.minX - area.minX, height: cut.height),
        CGRect(x: cut.maxX, y: cut.minY, width: area.maxX - cut.maxX, height: cut.height),
    ].filter { !$0.isEmpty }
}

private func visibleWindows() -> [DesktopWindow] {
    let screens = NSScreen.screens.compactMap { screen -> CGRect? in
        guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
        return CGDisplayBounds(id.uint32Value)
    }
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var free = screens
    var result: [DesktopWindow] = []
    for info in list {
        guard let layer = info[kCGWindowLayer as String] as? Int, layer >= 0,
              let alpha = info[kCGWindowAlpha as String] as? Double, alpha > 0,
              let pid = info[kCGWindowOwnerPID as String] as? pid_t,
              let bounds = info[kCGWindowBounds as String] as? [String: CGFloat],
              let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary), !frame.isEmpty else { continue }
        // Dock 等系统覆盖层可以是全屏透明画布。逐个文字再做 AX 命中核验，避免它挡掉整个桌面。
        let app = NSRunningApplication(processIdentifier: pid)
        if layer > 0 && (app == nil || app?.bundleIdentifier == "com.apple.dock" || app?.bundleIdentifier == "com.apple.WindowManager") { continue }
        let visible = free.map { $0.intersection(frame) }.filter { !$0.isNull && !$0.isEmpty }
        guard !visible.isEmpty else { continue }
        free = free.flatMap { excluding(frame, from: $0) }
        // 保留遮挡关系，但不向排除的应用请求辅助功能或读取窗口内容。
        if let app, pid != getpid(), pid != getppid(), !TextReader.skipsAccessibility(app),
           visible.contains(where: { $0.width >= 8 && $0.height >= 8 }) {
            result.append(DesktopWindow(pid: pid, frame: frame, visible: visible))
        }
        if free.isEmpty { break }
    }
    return result
}

private func rectOf(_ element: AXUIElement) -> CGRect? {
    guard let p = attribute(element, kAXPositionAttribute), let s = attribute(element, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(unsafeBitCast(p, to: AXValue.self), .cgPoint, &point),
          AXValueGetValue(unsafeBitCast(s, to: AXValue.self), .cgSize, &size), size.width > 0, size.height > 0 else { return nil }
    return CGRect(origin: point, size: size)
}

private func sameFrame(_ a: CGRect, _ b: CGRect) -> Bool {
    abs(a.minX - b.minX) < 2 && abs(a.minY - b.minY) < 2 && abs(a.width - b.width) < 2 && abs(a.height - b.height) < 2
}

private func hitWindow(_ system: AXUIElement, at point: CGPoint, pid: pid_t) -> AXUIElement? {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit) == .success, let hit else { return nil }
    var actual: pid_t = 0
    guard AXUIElementGetPid(hit, &actual) == .success && actual == pid else { return nil }
    if let window = attribute(hit, kAXWindowAttribute), CFGetTypeID(window) == AXUIElementGetTypeID() {
        return unsafeBitCast(window, to: AXUIElement.self)
    }
    return attribute(hit, kAXRoleAttribute) as? String == "AXWindow" ? hit : nil
}

private func linesFrom(_ element: AXUIElement, accept: (CGRect) -> Bool, deadline: TimeInterval, limit: Int) -> String {
    // 文本编辑器常把整篇文档放进 AXValue。逐行核验实际位置，只取可见范围，绝不读整份缓冲区。
    guard let raw = attribute(element, kAXVisibleCharacterRangeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() else { return "" }
    var visible = CFRange()
    guard AXValueGetValue(unsafeBitCast(raw, to: AXValue.self), .cfRange, &visible),
          visible.location >= 0, visible.length > 0, visible.location <= Int.max - visible.length else { return "" }
    func parameter(_ name: String, _ arg: CFTypeRef) -> CFTypeRef? {
        var value: CFTypeRef?
        return AXUIElementCopyParameterizedAttributeValue(element, name as CFString, arg, &value) == .success ? value : nil
    }
    // 部分原生输入框提供可见字符范围，但不提供逐行接口。整个控件露出时直接按范围取文字。
    if let box = rectOf(element), accept(box) {
        var part = CFRange(location: visible.location + max(0, visible.length - limit), length: min(visible.length, limit))
        if let range = AXValueCreate(.cfRange, &part),
           let text = parameter(kAXStringForRangeParameterizedAttribute, range) as? String {
            return clipSelection(text, limit: limit)
        }
    }
    var end = visible.location + visible.length
    var lines: [String] = []
    var units = 0
    for _ in 0..<32 where end > visible.location && units < limit && now() < deadline {
        guard let number = parameter(kAXLineForIndexParameterizedAttribute, NSNumber(value: end - 1)),
              let range = parameter(kAXRangeForLineParameterizedAttribute, number), CFGetTypeID(range) == AXValueGetTypeID()
        else { break }
        var line = CFRange()
        guard AXValueGetValue(unsafeBitCast(range, to: AXValue.self), .cfRange, &line), line.location >= 0, line.location < end else { break }
        let next = line.location
        line.location = max(next, visible.location)
        line.length = min(line.length, end - line.location)
        end = next
        guard line.length > 0, line.length <= 4096, let part = AXValueCreate(.cfRange, &line),
              let bounds = parameter(kAXBoundsForRangeParameterizedAttribute, part), CFGetTypeID(bounds) == AXValueGetTypeID() else { continue }
        var rect = CGRect.zero
        guard AXValueGetValue(unsafeBitCast(bounds, to: AXValue.self), .cgRect, &rect), accept(rect),
              let text = parameter(kAXStringForRangeParameterizedAttribute, part) as? String else { continue }
        let clipped = clipSelection(text.trimmingCharacters(in: .whitespacesAndNewlines), limit: limit - units)
        if !clipped.isEmpty { lines.append(clipped); units += clipped.utf16.count + 1 }
    }
    return lines.reversed().joined(separator: "\n")
}

private func excerpt(_ info: DesktopWindow, app: AXUIElement, system: AXUIElement, limit: Int, deadline: TimeInterval) -> String {
    let windows = attribute(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let matches = windows.filter { rectOf($0).map { sameFrame($0, info.frame) } == true }
    guard !matches.isEmpty else { return "" }
    let window: AXUIElement
    if matches.count == 1 { window = matches[0] }
    else {
        let hit = info.visible.compactMap { hitWindow(system, at: CGPoint(x: $0.midX, y: $0.midY), pid: info.pid) }.first
        guard let hit, matches.contains(where: { CFEqual($0, hit) }) else { return "" }
        window = hit
    }
    var stack = [(window, info.frame)]
    var pieces: [String] = []
    var seen = Set<String>()
    var units = 0
    var visits = 0
    while let (node, clip) = stack.popLast(), visits < 1600, units < limit, now() < deadline {
        visits += 1
        let role = attribute(node, kAXRoleAttribute) as? String ?? ""
        let sub = attribute(node, kAXSubroleAttribute) as? String ?? ""
        if sub == "AXSecureTextField" || attribute(node, "AXProtectedContent") as? Bool == true { continue }
        if attribute(node, "AXHidden") as? Bool == true { continue }
        let rect = rectOf(node)
        func readable(_ box: CGRect) -> Bool {
            guard box.width > 0, box.height > 0, clip.contains(box), info.visible.reduce([box], { pieces, cover in pieces.flatMap { excluding(cover, from: $0) } }).isEmpty,
                  let hit = hitWindow(system, at: CGPoint(x: box.midX, y: box.midY), pid: info.pid) else { return false }
            return CFEqual(window, hit)
        }
        var text: String?
        if role == "AXTextArea" || role == "AXTextField" || role == "AXComboBox" {
            text = linesFrom(node, accept: readable, deadline: deadline, limit: limit - units)
        } else if role == "AXStaticText", let rect, !clip.contains(rect), clip.intersects(rect) {
            text = linesFrom(node, accept: readable, deadline: deadline, limit: limit - units)
        } else if ["AXStaticText", "AXButton", "AXLink", "AXHeading", "AXCell", "AXImage", "AXWindow"].contains(role),
                  let rect, readable(rect) {
            if role == "AXStaticText" { text = attribute(node, kAXValueAttribute) as? String }
            if text?.isEmpty != false {
                text = attribute(node, kAXTitleAttribute) as? String
            }
        }
        if let text, !text.isEmpty, seen.insert(text).inserted {
            let part = clipSelection(text.trimmingCharacters(in: .whitespacesAndNewlines), limit: limit - units)
            if !part.isEmpty { pieces.append(part); units += part.utf16.count + 1 }
        }
        let viewport = ["AXScrollArea", "AXWebArea", "AXList", "AXTable", "AXOutline"].contains(role)
        let next = viewport ? rect.map { clip.intersection($0) } ?? clip : clip
        if !next.isNull, info.visible.contains(where: { $0.intersects(next) }),
           let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] {
            stack.append(contentsOf: children.suffix(1600).map { ($0, next) })
        }
    }
    return pieces.reversed().joined(separator: "\n")
}

func windowContext(id: Int) {
    let front = TextReader.interactiveFrontPID
    let send: (String) -> Void = { contents in
        DispatchQueue.main.async {
            let current = front != nil && TextReader.interactiveFrontPID == front
            emit(["event": "window_context", "id": id, "text": current ? contents : ""])
        }
    }
    guard let pid = front, AXIsProcessTrusted(),
          !IsSecureEventInputEnabled() else { return send("") }
    let deadline = now() + 1.8
    let windows = visibleWindows()
    contextQueue.async {
        guard !windows.isEmpty, TextReader.interactiveFrontPID == pid else { return send("") }
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.06)
        if let raw = attribute(system, kAXFocusedUIElementAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() {
            let focus = unsafeBitCast(raw, to: AXUIElement.self)
            guard belongsTo(focus, pid), !secureField(focus) else { return send("") }
        }
        var apps: [pid_t: AXUIElement] = [:]
        for pid in Set(windows.map(\.pid)) {
            let app = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(app, 0.06)
            AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
            apps[pid] = app
        }
        var pieces = Array(repeating: "", count: windows.count)
        let limit = min(1200, 2380 / max(1, windows.count))
        for pass in 0..<2 {
            if pass > 0 {
                guard pieces.contains(""), now() + 0.12 < deadline else { break }
                Thread.sleep(forTimeInterval: 0.12)
            }
            for (i, window) in windows.enumerated() where pieces[i].isEmpty {
                if now() >= deadline || IsSecureEventInputEnabled() { break }
                guard let app = apps[window.pid] else { continue }
                let budget = (deadline - now()) / Double(max(1, windows.count - i))
                pieces[i] = excerpt(window, app: app, system: system, limit: limit, deadline: now() + budget)
            }
        }
        send(IsSecureEventInputEnabled() ? "" : clipSelection(pieces.filter { !$0.isEmpty }.joined(separator: "\n\n"), limit: 2400))
    }
}
