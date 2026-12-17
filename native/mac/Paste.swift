// 贴字：存剪贴板 → 写入文字 → 模拟 ⌘V → 恢复剪贴板。只有粘贴这一条路，和原版一样。
// 和划词的模拟 ⌘C（Selection.swift）排在同一队剪贴板的活里（clipboardJobs）。

import AppKit
import Carbon.HIToolbox

private let vKeyCode: CGKeyCode = 9
/// 剪贴板管理工具之间的约定：带这个类型的内容是临时的，不要记进历史
private let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
// changeCount 只能证明读过版本号之后没有变化。还要排除在写入和读回版本号之间发生的复制。
private let receiptType = NSPasteboard.PasteboardType("app.ohaa.paste-receipt")
/// 普通输入框在光标确认后立即还原。无光标回执且仍未有人读取时，短暂延长等待。
private let restoreDelay: TimeInterval = 0.3
private let windowReadTimeout: TimeInterval = 0.66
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

// 有些编辑器完成粘贴后不更新光标。通过延迟供给纯文本得知是否已有读取请求。读取者可能是剪贴板工具，
// 所以这个信号只影响还原时机，不能确认目标应用已经写入。
private final class PasteTextProvider: NSObject, NSPasteboardItemDataProvider {
    private let text: String
    private(set) var supplied = false

    init(_ text: String) { self.text = text }

    func pasteboard(_ pasteboard: NSPasteboard?, item: NSPasteboardItem, provideDataForType type: NSPasteboard.PasteboardType) {
        if type == .string, item.setString(text, forType: type) {
            DispatchQueue.main.async { self.supplied = true }
        }
    }
}

private func writeTransientText(_ pasteboard: NSPasteboard, _ text: String, receipt: Data, ifUnchanged version: Int,
                                provider: PasteTextProvider? = nil) -> Bool {
    let item = NSPasteboardItem()
    let hasText = provider.map { item.setDataProvider($0, forTypes: [.string]) } ?? item.setString(text, forType: .string)
    guard hasText,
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
    let restricted: Bool
    let fromDictation: Bool
    let windowPaste: WindowPasteSession?
    var hasFocusSnapshot = false
    var used = false
}

private var activeTarget: PasteTarget?
// 只在 axQueue 使用。已有光标可以核验落字并用于学习，找不到光标也允许系统处理粘贴。
private enum PasteAnchor {
    case blocked
    case field(AXUIElement, NSRange)
}
private var anchor: (token: String, location: PasteAnchor)?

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

func elementAttribute(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    let result = value as! AXUIElement
    AXUIElementSetMessagingTimeout(result, 0.12)
    return result
}

private func protectedFocus(_ field: AXUIElement) -> Bool {
    if secureField(field) || WindowPasteSession.isRestrictedControl(field) { return true }
    let role = attribute(field, kAXRoleAttribute) as? String ?? ""
    if role == "AXSecureTextField" { return true }
    guard ["AXTextArea", "AXTextField", "AXComboBox", "AXSearchField"].contains(role) else { return false }
    return attribute(field, "AXReadOnly") as? Bool == true || attribute(field, "AXEditable") as? Bool == false
        || attribute(field, kAXEnabledAttribute) as? Bool == false
}

private func isWritableField(_ field: AXUIElement) -> Bool {
    guard AXIsProcessTrusted(), !secureField(field), !WindowPasteSession.isRestrictedControl(field),
          attribute(field, kAXEnabledAttribute) as? Bool != false else { return false }
    let role = attribute(field, kAXRoleAttribute) as? String ?? ""
    let editable = attribute(field, "AXEditable") as? Bool
    guard editable != false, attribute(field, "AXReadOnly") as? Bool != true else { return false }
    if editable == true { return true }
    // 网页的外层容器可能也声称能设置选区，不能把它当成真正的输入框。
    if containerRoles.contains(role) { return false }
    // 仅凭角色区分不了只读文本框。缺少 AXEditable 时先查文本值能否写入。
    func writable(_ name: String) -> Bool {
        var canWrite = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(field, name as CFString, &canWrite) == .success && canWrite.boolValue
    }
    let textRole = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(role)
    if textRole && writable(kAXValueAttribute) { return true }
    guard writable(kAXSelectedTextAttribute) else { return false }
    // WebKit 的只读输入框仍允许写 AXSelectedText，甚至会收到 paste 事件。
    // 只暴露选区写入的原生编辑器仍可用。网页标准文本框需要明确的内容写权限。
    if textRole {
        var current = field
        for _ in 0..<64 {
            guard let parent = elementAttribute(current, kAXParentAttribute),
                  let role = attribute(parent, kAXRoleAttribute) as? String else { return false }
            if role == "AXWebArea" { return false }
            if role == "AXWindow" { return true }
            current = parent
        }
        return false
    }
    return true
}

func belongsTo(_ element: AXUIElement, _ pid: pid_t) -> Bool {
    var owner: pid_t = 0
    return AXUIElementGetPid(element, &owner) == .success && owner == pid
}

func sameTargetField(_ token: String, _ field: AXUIElement) -> Bool {
    guard let anchor, anchor.token == token, case let .field(element, _) = anchor.location else { return false }
    return CFEqual(element, field)
}

// 只接受开始听写时保存的原窗口。只记录已存在的焦点，不遍历控件、不更改焦点、不等输入框出现。
func trackTarget(_ token: String, fromDictation: Bool = false) {
    activeTarget = nil
    guard !token.isEmpty, AXIsProcessTrusted(), !IsSecureEventInputEnabled(),
          let app = NSWorkspace.shared.frontmostApplication else { return }
    let skip = WindowPasteSession.skipsAccessibility(app)
    let restricted = WindowPasteSession.isRestricted(app) || (!fromDictation && skip)
    let window = fromDictation && !restricted ? WindowPasteSession(app) : nil
    let target = PasteTarget(token: token, pid: app.processIdentifier,
                             change: restricted ? 0 : NSPasteboard.general.changeCount,
                             revision: pasteInputRevision, restricted: restricted,
                             fromDictation: fromDictation, windowPaste: window)
    activeTarget = target
    guard !restricted, !skip, !fromDictation || window != nil else { return }
    axQueue.async {
        anchor = nil
        guard let field = focusedElement(timeout: 0.08), belongsTo(field, target.pid) else { return }
        if protectedFocus(field) {
            anchor = (token, .blocked)
        } else if let range = selectedRange(field), isWritableField(field) {
            anchor = (token, .field(field, range))
        } else { return }
        DispatchQueue.main.async {
            if activeTarget?.token == token { activeTarget?.hasFocusSnapshot = true }
        }
    }
}

func dropTarget(_ token: String) {
    if activeTarget?.token == token { activeTarget = nil }
    axQueue.async { if anchor?.token == token { anchor = nil } }
}

// 只回传拦截的类别，不传键值、窗口、输入内容或光标位置。
private func targetFailure(_ token: String) -> String? {
    guard let target = activeTarget, target.token == token else { return "session" }
    guard !target.restricted else { return "restricted" }
    guard !IsSecureEventInputEnabled() else { return "secure" }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid else { return "application" }
    guard target.revision == pasteInputRevision else { return "input" }
    if target.fromDictation {
        guard let window = target.windowPaste else { return "application" }
        guard window.uninterrupted else { return "input" }
    }
    return nil
}

func targetIsCurrent(_ token: String) -> Bool {
    targetFailure(token) == nil
}

/// 听写沿用旧版的系统 ⌘V。无录音窗口绑定的旧指令仍要求已确认的输入框，只向原进程投递。
private func postCommandV(to target: PasteTarget) -> Bool {
    let source = CGEventSource(stateID: .combinedSessionState)
    source?.userData = ourEventTag
    guard let down = CGEvent(keyboardEventSource: source, virtualKey: vKeyCode, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: vKeyCode, keyDown: false) else { return false }
    for event in [down, up] {
        event.flags = .maskCommand
        if target.fromDictation { event.post(tap: .cghidEventTap) }
        else { event.postToPid(target.pid) }
    }
    return true
}

// 光标回执只用于学习和提前还原剪贴板。发出系统粘贴后，缺少回执不弹窗、不重发。
private func awaitPaste(_ token: String, caret: Int?, provider: PasteTextProvider?, expires: Double,
                        completion: @escaping (Bool) -> Void) {
    var done = false
    func answer(_ confirmed: Bool) {
        if done { return }
        done = true
        completion(confirmed)
    }
    // 主进程给 expires 之后的清理和回报预留 400 毫秒。临近截止时不额外延长等待。
    let remaining = expires / 1000 - Date().timeIntervalSince1970
    let limit = DispatchTime.now() + min(windowReadTimeout, max(restoreDelay, remaining))
    func checkReader() {
        guard !done else { return }
        if let provider, !provider.supplied, DispatchTime.now() < limit, targetIsCurrent(token) {
            DispatchQueue.main.asyncAfter(deadline: min(limit, .now() + 0.03)) { checkReader() }
        } else { answer(false) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + restoreDelay) { checkReader() }
    guard let caret else { return }
    func check(_ remaining: Int) {
        guard !done, targetIsCurrent(token) else { return }
        axQueue.async {
            let matched: Bool
            if let anchor, anchor.token == token, case let .field(element, _) = anchor.location,
               let range = selectedRange(element) {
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
        func report(_ reason: String?, cause: String? = nil) {
            var event: [String: Any] = ["event": "pasted", "id": id, "ok": reason == nil]
            if let reason { event["reason"] = reason }
            if let cause { event["cause"] = cause }
            emit(event)
            finished()
        }
        if let cause = targetFailure(token) {
            return cause == "restricted" ? report("restricted") : report("changed", cause: cause)
        }
        guard let target = activeTarget, !target.used, !text.isEmpty else { return report("changed", cause: "session") }
        activeTarget?.used = true
        func failure() -> String? {
            if let cause = targetFailure(token) { return cause }
            if target.fromDictation {
                guard target.windowPaste?.sameWindow == true else { return "application" }
                let held = CGEventSource.flagsState(.hidSystemState)
                guard held.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift]).isEmpty else { return "input" }
            }
            guard Date().timeIntervalSince1970 * 1000 < expires else { return "expired" }
            return AXIsProcessTrusted() ? nil : "permission"
        }
        func deliver(caret: Int?) {
            if let cause = failure() { return report("changed", cause: cause) }
            let pasteboard = NSPasteboard.general
            guard pasteboard.changeCount == target.change else { return report("clipboard_changed") }
            guard let saved = snapshotPasteboard(pasteboard) else { return report("clipboard") }
            let receipt = Data(UUID().uuidString.utf8)
            let provider = target.fromDictation ? PasteTextProvider(text) : nil
            guard writeTransientText(pasteboard, text, receipt: receipt, ifUnchanged: target.change, provider: provider) else {
                if pasteboard.types?.isEmpty != false {
                    restorePasteboard(pasteboard, from: saved, ifUnchanged: target.change &+ 1)
                }
                return report("clipboard")
            }
            let written = pasteboard.changeCount
            guard pasteboard.data(forType: receiptType) == receipt else { return report("clipboard_changed") }
            func finish(_ reason: String?, cause: String? = nil) {
                restorePasteboard(pasteboard, from: saved, ifUnchanged: written)
                report(reason, cause: cause)
            }
            // 保存和写入剪贴板期间可能换窗。紧贴发键点再核对一次，失败只还原，不再重试。
            if let cause = failure() { return finish("changed", cause: cause) }
            guard pasteboard.changeCount == written else { return finish("clipboard_changed") }
            guard postCommandV(to: target) else { return finish("unconfirmed") }
            awaitPaste(token, caret: caret, provider: provider, expires: expires) { confirmed in
                if confirmed { return finish(nil) }
                finish(target.fromDictation ? "paste_requested" : "unconfirmed")
            }
        }

        // 不等辅助功能响应，也不因没有光标而拦截听写。无录音绑定的旧指令仍需核对输入框。
        if target.fromDictation && !target.hasFocusSnapshot { return deliver(caret: nil) }
        axQueue.async {
            func complete(_ caret: Int? = nil) {
                DispatchQueue.main.async {
                    if caret == nil && !target.fromDictation { return report("target_unavailable") }
                    deliver(caret: caret)
                }
            }
            guard let anchor, anchor.token == token else { return complete() }
            guard case let .field(original, range) = anchor.location else {
                return DispatchQueue.main.async { report("restricted") }
            }
            guard let field = focusedElement(timeout: 0.08), belongsTo(field, target.pid) else { return complete() }
            if protectedFocus(field) { return DispatchQueue.main.async { report("restricted") } }
            guard CFEqual(field, original), selectedRange(field) == range, target.fromDictation || isWritableField(field) else {
                return complete()
            }
            let count = text.utf16.count
            complete(range.location <= Int.max - count ? range.location + count : nil)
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
