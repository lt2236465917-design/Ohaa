import AppKit

// 用户没有指定光标时，只有原前台窗口里唯一、可见且空的普通输入框可以接收听写。
// 查角色、字符数和选区，不查窗口标题、文本值、占位文案或网页内容。
struct AutomaticInput {
    let window: AXUIElement
    let page: AXUIElement?
    let field: AXUIElement

    enum Lookup {
        case loading
        case unavailable
        case found(AutomaticInput)
    }

    private static let inputs: Set<String> = ["AXTextArea", "AXTextField"]
    private static let blocked: Set<String> = [
        "AXSheet", "AXDialog", "AXSystemDialog", "AXPopover", "AXMenu",
        "AXSearchField", "AXSecureTextField", "AXComboBox",
        // Chromium 的网页对话框可能标为非模态的 AXGroup，只能从子角色区分。
        "AXApplicationDialog", "AXApplicationAlertDialog", "AXLandmarkSearch",
    ]

    // 每个节点只做一次跨进程查询。遍历不完整就无法排除第二个输入框。
    static func find(in window: AXUIElement, pid: pid_t, until deadline: DispatchTime) -> Lookup {
        guard attribute(window, kAXSubroleAttribute) as? String == "AXStandardWindow",
              attribute(window, kAXModalAttribute) as? Bool != true else { return .unavailable }
        let keys = [kAXRoleAttribute, kAXSubroleAttribute, kAXChildrenAttribute, kAXModalAttribute] as CFArray
        var pending = [(window, false)]
        var page: AXUIElement?
        var field: AXUIElement?
        var banner: AXUIElement?
        var inPage = false
        var remaining = 6000
        while let (node, insidePage) = pending.popLast() {
            guard remaining > 0, DispatchTime.now() < deadline, belongsTo(node, pid) else { return .unavailable }
            remaining -= 1
            AXUIElementSetMessagingTimeout(node, 0.08)
            var values: CFArray?
            guard AXUIElementCopyMultipleAttributeValues(node, keys, [], &values) == .success,
                  let attrs = values as? [Any], attrs.count == 4, let role = attrs[0] as? String,
                  !blocked.contains(role), attrs[3] as? Bool != true else { return .unavailable }
            let subrole = attrs[1] as? String ?? ""
            if !insidePage && subrole == "AXApplicationAlertDialog" {
                // 浏览器把页外通知栏也标为警告框。只在确认它与网页完全分开时允许输入。
                guard banner == nil, attrs[3] as? Bool == false else { return .unavailable }
                banner = node
            } else if blocked.contains(subrole) { return .unavailable }
            // 浏览器工具栏里的地址栏不参与网页输入框的选择。已经手动聚焦时走原来的路径。
            if !insidePage && role == "AXToolbar" { continue }
            if inputs.contains(role) {
                guard field == nil else { return .unavailable }
                field = node
                inPage = insidePage
                continue
            }
            if role == "AXWebArea" {
                guard page == nil else { return .unavailable }
                page = node
            }
            if role == "AXStaticText" || role == "AXImage" { continue }
            // 原生窗口按钮、滚动条等叶节点没有 AXChildren。通信失败则不能继续。
            guard let children = attrs[2] as? [AXUIElement] else {
                var count = 0
                let status = AXUIElementGetAttributeValueCount(node, kAXChildrenAttribute as CFString, &count)
                guard status == .attributeUnsupported || status == .noValue || (status == .success && count == 0)
                else { return .unavailable }
                continue
            }
            guard children.count <= remaining - pending.count else { return .unavailable }
            for child in children { pending.append((child, insidePage || role == "AXWebArea")) }
        }
        // 冷启动的 Chromium 可能只暴露窗口壳。只有尚未出现页面和输入框时才继续等。
        if page == nil && field == nil { return .loading }
        if let banner {
            guard let page, let strip = rectOf(banner), let content = rectOf(page),
                  strip.maxY <= content.minY, attribute(banner, kAXFocusedAttribute) as? Bool != true
            else { return .unavailable }
        }
        guard let field, inPage == (page != nil),
              let owner = elementAttribute(field, kAXWindowAttribute), CFEqual(window, owner),
              isEmpty(field, web: inPage) else { return .unavailable }
        let input = AutomaticInput(window: window, page: page, field: field)
        return input.noSelection ? .found(input) : .unavailable
    }

    var noSelection: Bool {
        guard let page else { return true }
        if let range = selectedRange(page) { return range.length == 0 }
        return noMarkerSelection(page)
    }

    // 在工具栏、警告条等页面以外操作时，不把焦点移进网页。
    func containsFocus(_ origin: AXUIElement) -> Bool {
        guard let page else { return true }
        var current = origin
        for _ in 0..<64 {
            if CFEqual(current, page) { return true }
            guard !CFEqual(current, window), let parent = elementAttribute(current, kAXParentAttribute) else { return false }
            current = parent
        }
        return false
    }

    func matches(_ other: AutomaticInput) -> Bool {
        guard CFEqual(field, other.field), CFEqual(window, other.window) else { return false }
        if let page, let current = other.page { return CFEqual(page, current) }
        return page == nil && other.page == nil
    }

    static func isEmpty(_ field: AXUIElement, web: Bool) -> Bool {
        guard attribute(field, "AXHidden") as? Bool != true,
              let count = attribute(field, kAXNumberOfCharactersAttribute) as? Int,
              selectedRange(field)?.length == 0 else { return false }
        if count == 0 { return true }
        // 富文本编辑器的空段落有一个换行。单字草稿有文本子节点，不能只凭长度放行。
        guard web, count == 1, attribute(field, kAXRoleAttribute) as? String == "AXTextArea",
              let children = attribute(field, kAXChildrenAttribute) as? [AXUIElement] else { return false }
        guard emptyLineBreak(field) else { return false }
        if children.isEmpty { return true }
        guard children.count == 1, let paragraph = children.first,
              attribute(paragraph, kAXRoleAttribute) as? String == "AXGroup" else { return false }
        return (attribute(paragraph, kAXChildrenAttribute) as? [AXUIElement])?.isEmpty == true
    }

    // 命中测试不移动鼠标。Chromium 首次常只返回外层网页，等它更新后再核对一次。
    func visible(to pid: pid_t) -> Bool {
        guard let frame = rectOf(window), let bounds = rectOf(field),
              let box = usableRect(frame.intersection(bounds)) else { return false }
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.08)
        // 悬浮条有时挡住正中，再核验编辑框内侧的另一个点。
        for (horizontal, vertical) in [(0.5, 0.5), (0.12, 0.25)] {
            var hit: AXUIElement?
            let x = Float(box.minX + box.width * horizontal)
            let y = Float(box.minY + box.height * vertical)
            // 第一次也可能拿到遮挡前的缓存，只采信刷新后的结果。此处只占用后台辅助功能队列。
            guard AXUIElementCopyElementAtPosition(system, x, y, &hit) == .success else { return false }
            Thread.sleep(forTimeInterval: 0.02)
            guard AXUIElementCopyElementAtPosition(system, x, y, &hit) == .success else { return false }
            for _ in 0..<8 {
                guard let node = hit, belongsTo(node, pid) else { break }
                if CFEqual(node, field) { return true }
                hit = elementAttribute(node, kAXParentAttribute)
            }
        }
        return false
    }

    // WebKit 的页面通过文本标记提供选区。只看是否有选区及其长度，不取选中的文字。
    // 仅接受明确支持该属性的页面。通信失败、属性不支持和无选区是不同状态。
    private func noMarkerSelection(_ page: AXUIElement) -> Bool {
        let key = "AXSelectedTextMarkerRange"
        var names: CFArray?
        guard AXUIElementCopyAttributeNames(page, &names) == .success,
              let attributes = names as? [String], attributes.contains(key),
              !attributes.contains(kAXSelectedTextRangeAttribute) else { return false }
        var marker: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(page, key as CFString, &marker)
        if status == .noValue { return true }
        var length: CFTypeRef?
        guard status == .success, let marker,
              AXUIElementCopyParameterizedAttributeValue(page, "AXLengthForTextMarkerRange" as CFString,
                                                        marker, &length) == .success else { return false }
        return length as? Int == 0
    }

    // 单独的 <br> 和空段落里的 <br> 都没有排版矩形。
    // WebKit 的单空格草稿也可能有空的段落子节点，但仍有行高。
    private static func emptyLineBreak(_ field: AXUIElement) -> Bool {
        var first = CFRange(location: 0, length: 1)
        var value: CFTypeRef?
        guard let range = AXValueCreate(.cfRange, &first),
              AXUIElementCopyParameterizedAttributeValue(field, kAXBoundsForRangeParameterizedAttribute as CFString,
                                                        range, &value) == .success,
              let value, CFGetTypeID(value) == AXValueGetTypeID() else { return false }
        var rect = CGRect.null
        return AXValueGetValue(unsafeBitCast(value, to: AXValue.self), .cgRect, &rect)
            && !rect.isNull && rect.size == .zero
    }
}
