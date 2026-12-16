// 贴字：存剪贴板 → 写入文字 → 模拟 ⌘V → 恢复剪贴板。只有粘贴这一条路，和原版一样。
// 和划词的模拟 ⌘C（Selection.swift）排在同一队剪贴板的活里（clipboardJobs）。

import AppKit
import Carbon.HIToolbox

private let vKeyCode: CGKeyCode = 9
/// 剪贴板管理工具之间的约定：带这个类型的内容是临时的，不要记进历史
private let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
// changeCount 只能证明读过版本号之后没有变化。还要排除在写入和读回版本号之间发生的复制。
private let receiptType = NSPasteboard.PasteboardType("app.ohaa.paste-receipt")
/// 模拟粘贴之后等多久再恢复剪贴板。原版的值没有读到；太短的话目标应用还没来得及读
private let restoreDelay: TimeInterval = 0.3
// 冷启动的 Electron 输入框实测约 2 秒才出现。给粘贴请求的 2.6 秒有效期留出复核时间。
private let focusTimeout: TimeInterval = 2.35
private let containerRoles: Set<String> = ["AXWindow", "AXWebArea", "AXGroup"]

// MARK: - 剪贴板

typealias PasteboardSnapshot = [[(NSPasteboard.PasteboardType, Data)]]

/// 存下剪贴板里每一项的每一种格式，这样图片、文件、富文本都能原样还回去（划词模拟 ⌘C 时也用，Selection.swift）
func snapshotPasteboard(_ pasteboard: NSPasteboard) -> PasteboardSnapshot? {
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

func restorePasteboard(_ pasteboard: NSPasteboard, from snapshot: PasteboardSnapshot, ifUnchanged version: Int) {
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

private func writeTransientText(_ pasteboard: NSPasteboard, _ text: String, receipt: Data, ifUnchanged version: Int) -> Bool {
    let item = NSPasteboardItem()
    guard item.setString(text, forType: .string),
          item.setData(Data(), forType: transientType),
          item.setData(receipt, forType: receiptType),
          pasteboard.changeCount == version else { return false }
    let cleared = pasteboard.clearContents()
    return pasteboard.changeCount == cleared && pasteboard.writeObjects([item])
}

// MARK: - 剪贴板的活一件一件来

/// 一件做完才开始下一件：每件拿到一个 finished，做完了调它（可以晚一点调，比如等剪贴板还原完）。只在主线程上用
final class SerialJobs {
    private var waiting: [(@escaping () -> Void) -> Void] = []
    private var busy = false

    func add(_ job: @escaping (_ finished: @escaping () -> Void) -> Void) {
        waiting.append(job)
        next()
    }

    private func next() {
        guard !busy, !waiting.isEmpty else { return }
        busy = true
        let job = waiting.removeFirst()
        var done = false
        job { [self] in
            // 同一件说两次做完只算一次，不多放一件进来
            guard !done else { return }
            done = true
            busy = false
            next()
        }
    }
}

/// 贴字、取选区的模拟 ⌘C 都是"存下 → 改 → 等 → 还原"，两件交叠的话剪贴板会被还原成另一件存下的东西，
/// 还可能把用户原来复制的字当成选区。排成一队，按来的先后做（同 Windows 版的 clipboardJobs）
let clipboardJobs = SerialJobs()

// MARK: - 贴字

// 主线程只持有目标的编号、进程和剪贴板版本。焦点元素和光标位置只在 axQueue 上比较。
// 匹配时不读取输入框里的文字，取消和新录音都能作废正在排队的旧请求。
private struct PasteTarget {
    let token: String
    let pid: pid_t
    let change: Int
    let revision: UInt64
    let ready = DispatchGroup()
    var used = false
}

private var activeTarget: PasteTarget?
private var anchor: (token: String, element: AXUIElement, range: NSRange)?

func secureField(_ element: AXUIElement) -> Bool {
    IsSecureEventInputEnabled() || attribute(element, kAXSubroleAttribute) as? String == "AXSecureTextField"
        || attribute(element, "AXProtectedContent") as? Bool == true
}

func selectedRange(_ element: AXUIElement) -> NSRange? {
    guard let value = attribute(element, kAXSelectedTextRangeAttribute),
          CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    guard AXValueGetValue(unsafeBitCast(value, to: AXValue.self), .cfRange, &range),
          range.location >= 0, range.length >= 0 else { return nil }
    return NSRange(location: range.location, length: range.length)
}

private func elementAttribute(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    let result = value as! AXUIElement
    AXUIElementSetMessagingTimeout(result, 0.12)
    return result
}

// 部分聊天窗口的系统级焦点查询会超时，但原应用仍能给出具体输入框。
private func pasteFocus(_ app: AXUIElement) -> AXUIElement? {
    focusedElement(timeout: 0.12) ?? elementAttribute(app, kAXFocusedUIElementAttribute)
}

private func isWritableField(_ field: AXUIElement) -> Bool {
    guard AXIsProcessTrusted(), !secureField(field),
          attribute(field, kAXEnabledAttribute) as? Bool != false else { return false }
    let role = attribute(field, kAXRoleAttribute) as? String ?? ""
    let editable = attribute(field, "AXEditable") as? Bool
    guard editable != false, attribute(field, "AXReadOnly") as? Bool != true else { return false }
    if editable == true { return true }
    // 网页的外层容器可能也声称能设置选区，不能把它当成真正的输入框。
    if containerRoles.contains(role) { return false }
    // 仅凭角色区分不了只读文本框。缺少 AXEditable 时再查能否写选区或文本值。
    func writable(_ name: String) -> Bool {
        var canWrite = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(field, name as CFString, &canWrite) == .success && canWrite.boolValue
    }
    if writable(kAXSelectedTextAttribute) { return true }
    let textRole = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(role)
    return textRole && writable(kAXValueAttribute)
}

func belongsTo(_ element: AXUIElement, _ pid: pid_t) -> Bool {
    var owner: pid_t = 0
    return AXUIElementGetPid(element, &owner) == .success && owner == pid
}

func sameTargetField(_ token: String, _ field: AXUIElement) -> Bool {
    guard let anchor, anchor.token == token else { return false }
    return CFEqual(anchor.element, field)
}

// 只在开始听写时绑定。Electron 可能先返回窗口，稍后才提供网页中的输入框。
// 等待期间不占用辅助功能队列。原窗口、前台进程或用户输入一变就放弃，不在粘贴时另找目标。
private func bindFocus(_ target: PasteTarget, window: AXUIElement? = nil, until deadline: DispatchTime) {
    let app = AXUIElementCreateApplication(target.pid)
    AXUIElementSetMessagingTimeout(app, 0.12)
    if let window {
        guard let current = elementAttribute(app, kAXFocusedWindowAttribute), CFEqual(window, current) else {
            return target.ready.leave()
        }
    }
    let field = pasteFocus(app)
    if let field {
        guard belongsTo(field, target.pid), !secureField(field) else { return target.ready.leave() }
        if isWritableField(field), let range = selectedRange(field) {
            anchor = (target.token, field, range)
            return target.ready.leave()
        }
        guard let role = attribute(field, kAXRoleAttribute) as? String,
              containerRoles.contains(role) else { return target.ready.leave() }
    }
    guard DispatchTime.now() < deadline,
          let original = window ?? elementAttribute(app, kAXFocusedWindowAttribute) else { return target.ready.leave() }
    if window == nil {
        let manual = "AXManualAccessibility" as CFString
        guard AXUIElementSetAttributeValue(app, manual, kCFBooleanTrue) == .success else { return target.ready.leave() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
        guard targetIsCurrent(target.token), DispatchTime.now() < deadline else { return target.ready.leave() }
        axQueue.async { bindFocus(target, window: original, until: deadline) }
    }
}

func trackTarget(_ token: String) {
    activeTarget = nil
    guard !token.isEmpty, AXIsProcessTrusted(), !IsSecureEventInputEnabled(),
          let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return }
    let target = PasteTarget(token: token, pid: pid, change: NSPasteboard.general.changeCount, revision: inputRevision)
    target.ready.enter()
    activeTarget = target
    let deadline = DispatchTime.now() + focusTimeout
    axQueue.async {
        anchor = nil
        bindFocus(target, until: deadline)
    }
}

func dropTarget(_ token: String) {
    if activeTarget?.token == token { activeTarget = nil }
    axQueue.async { if anchor?.token == token { anchor = nil } }
}

func targetIsCurrent(_ token: String) -> Bool {
    guard let target = activeTarget, target.token == token, target.revision == inputRevision, !IsSecureEventInputEnabled() else { return false }
    return NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid
}

/// 按下、松开都造好才投递。只把按键交给原来的应用，防止发键时恰好切换前台。
private func postCommandV(to pid: pid_t) -> Bool {
    let source = CGEventSource(stateID: .combinedSessionState)
    source?.userData = ourEventTag
    guard let down = CGEvent(keyboardEventSource: source, virtualKey: vKeyCode, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: vKeyCode, keyDown: false) else { return false }
    for event in [down, up] {
        event.flags = .maskCommand
        event.postToPid(pid)
    }
    return true
}

// 观察到光标抵达预期位置便可提前还原剪贴板。没有回执时不重发，提示去历史核对。
private func awaitPaste(_ token: String, caret: Int?, completion: @escaping (Bool) -> Void) {
    var done = false
    func answer(_ confirmed: Bool) {
        if done { return }
        done = true
        completion(confirmed)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + restoreDelay) { answer(false) }
    guard let caret else { return }
    func check(_ remaining: Int) {
        guard !done, targetIsCurrent(token) else { return }
        axQueue.async {
            let matched: Bool
            if let field = anchor, field.token == token, let range = selectedRange(field.element) {
                matched = range.location == caret && range.length == 0
            } else { matched = false }
            DispatchQueue.main.async {
                if matched { answer(true) }
                else if remaining > 0 && !done {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.055) { check(remaining - 1) }
                }
            }
        }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.045) { check(3) }
}

func paste(id: Int, text: String, target token: String, expires: Double) {
    clipboardJobs.add { finished in
        func report(_ reason: String?) {
            var event: [String: Any] = ["event": "pasted", "id": id, "ok": reason == nil]
            if let reason { event["reason"] = reason }
            emit(event)
            finished()
        }
        guard let target = activeTarget, !target.used, targetIsCurrent(token), !text.isEmpty else { return report("changed") }
        activeTarget?.used = true
        func valid() -> Bool {
            targetIsCurrent(token) && Date().timeIntervalSince1970 * 1000 < expires && AXIsProcessTrusted()
        }
        let pasteboard = NSPasteboard.general
        guard pasteboard.changeCount == target.change else { return report("clipboard_changed") }
        guard let saved = snapshotPasteboard(pasteboard) else { return report("clipboard") }
        target.ready.notify(queue: axQueue) {
            let app = AXUIElementCreateApplication(target.pid)
            AXUIElementSetMessagingTimeout(app, 0.12)
            guard let anchor, anchor.token == token, let field = pasteFocus(app) else {
                DispatchQueue.main.async { report("target_unavailable") }
                return
            }
            let range = anchor.range
            guard belongsTo(field, target.pid), sameTargetField(token, field),
                  isWritableField(field), range == selectedRange(field) else {
                DispatchQueue.main.async { report("changed") }
                return
            }
            let count = text.utf16.count
            let caret = range.location <= Int.max - count ? range.location + count : nil
            DispatchQueue.main.async {
                let pasteboard = NSPasteboard.general
                guard valid() else { return report("changed") }
                guard pasteboard.changeCount == target.change else { return report("clipboard_changed") }
                let receipt = Data(UUID().uuidString.utf8)
                guard writeTransientText(pasteboard, text, receipt: receipt, ifUnchanged: target.change) else {
                    if pasteboard.types?.isEmpty != false {
                        restorePasteboard(pasteboard, from: saved, ifUnchanged: target.change &+ 1)
                    }
                    return report("clipboard")
                }
                let written = pasteboard.changeCount
                guard pasteboard.data(forType: receiptType) == receipt else { return report("clipboard_changed") }
                func finish(_ confirmed: Bool) {
                    restorePasteboard(pasteboard, from: saved, ifUnchanged: written)
                    report(confirmed ? nil : "unconfirmed")
                }
                guard valid(), pasteboard.changeCount == written, postCommandV(to: target.pid) else { return finish(false) }
                awaitPaste(token, caret: caret, completion: finish)
            }
        }
    }
}

// MARK: - 自检（不发按键，只验证剪贴板存取能原样还原）

func selfTest() -> Bool {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    pasteboard.setString("self-test", forType: .string)
    guard let before = snapshotPasteboard(pasteboard) else { return false }
    let receipt = Data(UUID().uuidString.utf8)
    guard writeTransientText(pasteboard, "ohaa 自检", receipt: receipt, ifUnchanged: pasteboard.changeCount),
          pasteboard.data(forType: receiptType) == receipt else { return false }
    let wroteText = pasteboard.string(forType: .string) == "ohaa 自检"
    let markedTransient = pasteboard.types?.contains(transientType) ?? false
    restorePasteboard(pasteboard, from: before, ifUnchanged: pasteboard.changeCount)
    guard let after = snapshotPasteboard(pasteboard) else { return false }
    let restored = before.count == after.count && zip(before, after).allSatisfy { old, new in
        old.count == new.count && zip(old, new).allSatisfy { $0.0 == $1.0 && $0.1 == $1.1 }
    }
    emit(["event": "selftest", "wrote_text": wroteText, "marked_transient": markedTransient,
          "restored": restored, "items": before.count])
    return wroteText && markedTransient && restored
}
