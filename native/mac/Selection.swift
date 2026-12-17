// 划词翻译要的选区：选中的字和它在屏幕上的位置（App 按它在选区下方摆卡片）。
// 先问辅助功能：焦点元素的 AXSelectedText，位置是 AXSelectedTextRange 的 AXBoundsForRange（全局坐标，左上角为原点，
// 和 CGEvent、capture 的 regions 同一套）。原生控件、Safari 都问得到；问不到字的（多数 Electron 应用、没开辅助功能树的
// Chrome）再模拟 ⌘C 从剪贴板取，取完把剪贴板还原，这条路拿不到位置。
// 问辅助功能不在主线程上：主线程跑着三个 tap 的回调，前台应用卡住时一次最多等 0.5 秒，全系统的按键会跟着卡
// （同 Windows 版把 UIA 放在别的线程上）。模拟 ⌘C 回到主线程，和贴字排在同一队剪贴板的活里（Paste.swift）。
// 和 Windows 版（native/windows/selection*.go）的回执一字不差：
//   {"event":"selection","id":7,"text":"…","rect":{…},"via":"ax","ms":12}
//   text 为空时带 reason（none 没选中 / not_trusted 没有辅助功能权限 / failed），不带 rect

import AppKit
import Carbon.HIToolbox

/// 一行 JSON 别太大：选得再多也只交出前这么多个 UTF-16 单元（同 Windows 版）
let maxSelectionUnits = 65536
/// 问辅助功能最多等多久：前台应用卡住时别把我们也拖住
private let axTimeout: Float = 0.5
/// 模拟 ⌘C 之前等用户把修饰键松开最多多久（他是按着右⌥按回车触发的）
private let releaseWait: TimeInterval = 1.0
/// 模拟 ⌘C 之后等剪贴板变化最多多久
private let copyWait: TimeInterval = 0.4
/// 问辅助功能的那条线：一次问一个
let axQueue = DispatchQueue(label: "ohaa.selection", qos: .userInitiated)
// 只在 axQueue 上读写。标识随焦点输入框变化，不回传进程、窗口标题等信息。
private var lastField: AXUIElement?
private var fieldId = UUID().uuidString
private let cKeyCode: CGKeyCode = 8

// MARK: - 纯逻辑（tests/main.swift 测）

/// 截到 limit 个 UTF-16 单元以内，不把一个字符（含代理对、组合字符）劈开
func clipSelection(_ text: String, limit: Int = maxSelectionUnits) -> String {
    if text.utf16.count <= limit { return text }
    var clipped = ""
    var units = 0
    for character in text {
        let size = String(character).utf16.count
        if units + size > limit { break }
        clipped.append(character)
        units += size
    }
    return clipped
}

/// 位置像不像样：宽高都要大于 0，没有 NaN（有的应用对空选区回一个全 0 的框）
func usableRect(_ rect: CGRect?) -> CGRect? {
    guard let rect, rect.width > 0, rect.height > 0, rect.origin.x.isFinite, rect.origin.y.isFinite else { return nil }
    return rect
}

/// 拼出回执。text 为空时不带 rect（App 不拿没意义的位置摆卡片）
func selectionEvent(id: Int, text: String, rect: CGRect?, via: String, reason: String?, ms: Int) -> [String: Any] {
    var event: [String: Any] = ["event": "selection", "id": id, "text": clipSelection(text), "via": via, "ms": ms]
    if text.isEmpty {
        event["reason"] = reason ?? "none"
        return event
    }
    if let rect = usableRect(rect) {
        event["rect"] = ["x": rect.origin.x, "y": rect.origin.y, "width": rect.width, "height": rect.height]
    }
    return event
}

// MARK: - 辅助功能

// 仅用于划词、纠错学习和可选的窗口上下文读取，不参与听写粘贴。
enum TextReader {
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
}

func belongsTo(_ element: AXUIElement, _ pid: pid_t) -> Bool {
    var owner: pid_t = 0
    return AXUIElementGetPid(element, &owner) == .success && owner == pid
}

func secureField(_ element: AXUIElement) -> Bool {
    IsSecureEventInputEnabled() || attribute(element, kAXSubroleAttribute) as? String == "AXSecureTextField"
        || attribute(element, "AXProtectedContent") as? Bool == true
}

private func selectedRange(_ element: AXUIElement) -> NSRange? {
    guard let value = attribute(element, kAXSelectedTextRangeAttribute),
          CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    guard AXValueGetValue(unsafeBitCast(value, to: AXValue.self), .cfRange, &range),
          range.location >= 0, range.length >= 0 else { return nil }
    return NSRange(location: range.location, length: range.length)
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

private func focusedElement(timeout: Float = axTimeout) -> AXUIElement? {
    guard let pid = TextReader.interactiveFrontPID else { return nil }
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, timeout)
    guard let value = attribute(system, kAXFocusedUIElementAttribute),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    let element = value as! AXUIElement
    guard belongsTo(element, pid) else { return nil }
    AXUIElementSetMessagingTimeout(element, timeout)
    return element
}

private func selectedText(_ element: AXUIElement) -> String? {
    attribute(element, kAXSelectedTextAttribute) as? String
}

/// 选区的外接框：AXSelectedTextRange 交给 AXBoundsForRange
private func selectionBounds(_ element: AXUIElement) -> CGRect? {
    guard let range = attribute(element, kAXSelectedTextRangeAttribute),
          CFGetTypeID(range) == AXValueGetTypeID() else { return nil }
    var bounds: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(
        element, kAXBoundsForRangeParameterizedAttribute as CFString, range, &bounds) == .success,
        let bounds, CFGetTypeID(bounds) == AXValueGetTypeID() else { return nil }
    var rect = CGRect.zero
    guard AXValueGetValue(bounds as! AXValue, .cgRect, &rect) else { return nil }
    return rect
}

// MARK: - 模拟 ⌘C

private let heldModifiers: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]

/// 合成的 ⌘C 带上自己的记号，匹配器认出来不当成用户按的键（同 Paste.swift 的 ⌘V）
private func postCommandC(to pid: pid_t) {
    let source = CGEventSource(stateID: .combinedSessionState)
    source?.userData = ourEventTag
    for keyDown in [true, false] {
        let event = CGEvent(keyboardEventSource: source, virtualKey: cKeyCode, keyDown: keyDown)
        event?.flags = .maskCommand
        event?.postToPid(pid)
    }
}

/// 每 20ms 看一次 until，成了或到点就调 done（主线程上，不阻塞）
private func poll(every interval: TimeInterval = 0.02, for limit: TimeInterval, until: @escaping () -> Bool,
                  done: @escaping (Bool) -> Void)
{
    let deadline = Date().addingTimeInterval(limit)
    func tick() {
        if until() { return done(true) }
        if Date() >= deadline { return done(false) }
        DispatchQueue.main.asyncAfter(deadline: .now() + interval, execute: tick)
    }
    tick()
}

/// 只有同一前台应用、仍是本次选区、用户没有继续输入时才用模拟复制。
/// 超时就结束，不能再拿下一次手动复制的内容当作迟到的选区去还原。
private func copySelection(pid: pid_t, original: AXUIElement, range: NSRange?,
                           canStart: @escaping () -> Bool,
                           valid: @escaping () -> Bool, done: @escaping (String) -> Void) {
    poll(for: releaseWait, until: {
        CGEventSource.flagsState(.hidSystemState).intersection(heldModifiers).isEmpty
    }) { released in
        guard released, valid(), canStart() else { return done("") }
        clipboardJobs.add { finished in
            // 等修饰键和前一件剪贴板工作结束后，原来的控件或选区可能已经切换。
            axQueue.async {
                let same = focusedElement(timeout: 0.12).map {
                    CFEqual($0, original) && !secureField($0) && selectedRange($0) == range
                } == true
                DispatchQueue.main.async {
                    guard same, valid(), canStart() else {
                        done("")
                        return finished()
                    }
                    copyNow(pid: pid, canStart: canStart, valid: valid, done: done, finished: finished)
                }
            }
        }
    }
}

// 划词会临时发出 ⌘C。无法完整保存用户剪贴板时放弃复制。
private func snapshotForCopy(_ pasteboard: NSPasteboard) -> PasteboardSnapshot? {
    guard let items = pasteboard.pasteboardItems else { return pasteboard.types?.isEmpty == false ? nil : [] }
    var saved: PasteboardSnapshot = []
    for item in items {
        var entries: [(NSPasteboard.PasteboardType, Data)] = []
        // 延迟提供的文件、富文本等有任何一种没读全，都不能拿残缺副本覆盖原来的内容。
        for type in item.types {
            guard let data = item.data(forType: type) else { return nil }
            entries.append((type, data))
        }
        guard !entries.isEmpty else { return nil }
        saved.append(entries)
    }
    return saved
}

private func restoreAfterCopy(_ pasteboard: NSPasteboard, from snapshot: PasteboardSnapshot, ifUnchanged version: Int) {
    var items = [NSPasteboardItem]()
    for entries in snapshot {
        let item = NSPasteboardItem()
        for (type, data) in entries {
            guard item.setData(data, forType: type) else { return }
        }
        items.append(item)
    }
    guard pasteboard.changeCount == version else { return }
    let cleared = pasteboard.clearContents()
    if !items.isEmpty, pasteboard.changeCount == cleared { pasteboard.writeObjects(items) }
}

private func copyNow(pid: pid_t, canStart: @escaping () -> Bool, valid: @escaping () -> Bool, done: @escaping (String) -> Void,
                     finished: @escaping () -> Void) {
    let pasteboard = NSPasteboard.general
    let before = pasteboard.changeCount
    guard let saved = snapshotForCopy(pasteboard), valid(), canStart(), pasteboard.changeCount == before else {
        done("")
        return finished()
    }
    postCommandC(to: pid)
    poll(for: copyWait, until: { pasteboard.changeCount != before }) { changed in
        defer { finished() }
        guard changed, valid() else { return done("") }
        let copied = pasteboard.changeCount
        let text = pasteboard.string(forType: .string) ?? ""
        guard valid(), pasteboard.changeCount == copied else { return done("") }
        restoreAfterCopy(pasteboard, from: saved, ifUnchanged: copied)
        done(text)
    }
}

// MARK: - selection 命令

// 主线程：收起卡片或开始另一轮后，旧的选区不能再发 ⌘C。
private var selectionID: Int?
func cancelSelection() { selectionID = nil }

func selection(id: Int) {
    selectionID = id
    let started = Date()
    let elapsed = { Int(Date().timeIntervalSince(started) * 1000) }
    guard AXIsProcessTrusted() else {
        // 没有辅助功能权限：问不了，也发不了 ⌘C
        emit(selectionEvent(id: id, text: "", rect: nil, via: "ax", reason: "not_trusted", ms: 0))
        return
    }
    guard let pid = TextReader.interactiveFrontPID, !IsSecureEventInputEnabled() else {
        return emit(selectionEvent(id: id, text: "", rect: nil, via: "ax", reason: "failed", ms: elapsed()))
    }
    let revision = inputRevision
    let clipboardVersion = NSPasteboard.general.changeCount
    let canStart = {
        selectionID == id && NSPasteboard.general.changeCount == clipboardVersion
    }
    let valid = {
        NSWorkspace.shared.frontmostApplication?.processIdentifier == pid && revision == inputRevision
            && AXIsProcessTrusted() && !IsSecureEventInputEnabled()
    }
    axQueue.async {
        let focused = focusedElement()
        let safe = focused.map { belongsTo($0, pid) && !secureField($0) } ?? false
        let initialRange = safe ? focused.flatMap(selectedRange) : nil
        let text = safe ? focused.flatMap(selectedText) : nil
        let bounds = text?.isEmpty == false ? focused.flatMap(selectionBounds) : nil
        let same = safe && focusedElement().map { CFEqual($0, focused) && !secureField($0) && selectedRange($0) == initialRange } == true
        DispatchQueue.main.async {
            guard selectionID == id, valid(), same, let focused, elapsed() < 2700 else {
                return emit(selectionEvent(id: id, text: "", rect: nil, via: "ax", reason: "failed", ms: elapsed()))
            }
            if let text, !text.isEmpty {
                return emit(selectionEvent(id: id, text: text, rect: bounds, via: "ax", reason: nil, ms: elapsed()))
            }
            // 只有插入光标时，部分编辑器会把整行复制出来，不能当作用户主动选中的文字。
            if initialRange?.length == 0 || (text == "" && initialRange == nil) {
                return emit(selectionEvent(id: id, text: "", rect: nil, via: "ax", reason: "none", ms: elapsed()))
            }
            copySelection(pid: pid, original: focused, range: initialRange, canStart: canStart,
                          valid: { valid() && elapsed() < 3150 }) { text in
                // 发出复制才取消时仍要有条件地还原剪贴板，但不回传文字。
                let selected = selectionID == id ? text : ""
                emit(selectionEvent(id: id, text: selected, rect: nil, via: "copy", reason: nil, ms: elapsed()))
            }
        }
    }
}

// MARK: - field 命令

/// 读输入框最多交回这么多个 UTF-16 单元。再长的文档截断后对不准贴进去的那一段，宁可不学
private let maxFieldUnits = 8_000

/// 终端的整段缓冲区在辅助功能里就是「输入框」，读出来会带上刚打印的密钥。这些应用直接不读
private let skippedBundles: Set<String> = [
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "com.mitchellh.ghostty",
    "dev.warp.Warp-Stable",
    "io.alacritty",
    "net.kovidgoyal.kitty",
    "com.github.wez.wezterm",
]

private func fieldEvent(id: Int, text: String, reason: String?, truncated: Bool) -> [String: Any] {
    var event: [String: Any] = ["event": "field", "id": id, "text": text, "truncated": truncated]
    if let reason { event["reason"] = reason }
    return event
}

/// Chromium 平时不建完整的辅助功能树。打开这一项，下一次采样才读得到网页里的输入框
private func enableEnhanced(_ element: AXUIElement) {
    var pid: pid_t = 0
    guard AXUIElementGetPid(element, &pid) == .success, pid > 0 else { return }
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, axTimeout)
    AXUIElementSetAttributeValue(application, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
}

private func bundleIdentifier(_ element: AXUIElement) -> String? {
    var pid: pid_t = 0
    guard AXUIElementGetPid(element, &pid) == .success, pid > 0 else { return nil }
    return NSRunningApplication(processIdentifier: pid)?.bundleIdentifier
}

/// 读焦点输入框的整段文字。密码框和终端不读。读不到就带 reason，不拿剪贴板去猜整段
func field(id: Int) {
    guard let pid = TextReader.interactiveFrontPID else {
        return emit(fieldEvent(id: id, text: "", reason: "skipped", truncated: false))
    }
    guard AXIsProcessTrusted() else {
        emit(fieldEvent(id: id, text: "", reason: "not_trusted", truncated: false))
        return
    }
    axQueue.async {
        guard let focused = focusedElement(), belongsTo(focused, pid) else {
            emit(fieldEvent(id: id, text: "", reason: "unread", truncated: false))
            return
        }
        if secureField(focused) {
            emit(fieldEvent(id: id, text: "", reason: "secure", truncated: false))
            return
        }
        if let bundle = bundleIdentifier(focused), skippedBundles.contains(bundle) {
            emit(fieldEvent(id: id, text: "", reason: "skipped", truncated: false))
            return
        }
        enableEnhanced(focused)
        let value = attribute(focused, kAXValueAttribute)
        let text = (value as? String) ?? (value as? NSAttributedString)?.string
        guard let text else {
            emit(fieldEvent(id: id, text: "", reason: "unread", truncated: false))
            return
        }
        let truncated = text.utf16.count > maxFieldUnits
        if lastField.map({ !CFEqual($0, focused) }) ?? true {
            lastField = focused
            fieldId = UUID().uuidString
        }
        var event = fieldEvent(
            id: id,
            text: clipSelection(text, limit: maxFieldUnits),
            reason: truncated ? "truncated" : nil,
            truncated: truncated
        )
        event["fieldId"] = fieldId
        if !truncated, let raw = attribute(focused, kAXSelectedTextRangeAttribute),
           CFGetTypeID(raw as CFTypeRef) == AXValueGetTypeID() {
            var range = CFRange()
            if AXValueGetValue(unsafeBitCast(raw as CFTypeRef, to: AXValue.self), .cfRange, &range) {
                event["selection"] = ["start": range.location, "length": range.length]
            }
        }
        emit(event)
    }
}
