package main

// 录音开始即绑定目标，结束时在键盘钩子线程之外复核可编辑控件。
// 不读取窗口标题、选区或正文，也不把标识写进历史或诊断。
import (
	"time"
	"unsafe"
)

var (
	procGetGUIThreadInfo  = user32.NewProc("GetGUIThreadInfo")
	procGetClipboardOwner = user32.NewProc("GetClipboardOwner")
	currentTarget         *pasteTarget // 只在消息线程访问
	inputRevision         uint64
)

type guiThreadInfo struct {
	size, flags                               uint32
	active, focus, capture, menu, move, caret uintptr
	rect                                      [4]int32
}

type windowFocus struct {
	active, focus, caret uintptr
	rect                 [4]int32
}

func foregroundFocus() windowFocus {
	var info guiThreadInfo
	info.size = uint32(unsafe.Sizeof(info))
	if ok, _, _ := procGetGUIThreadInfo.Call(0, uintptr(unsafe.Pointer(&info))); ok == 0 || info.focus == 0 || info.active == 0 {
		return windowFocus{}
	}
	return windowFocus{info.active, info.focus, info.caret, info.rect}
}

func clipboardSequence() uintptr {
	seq, _, _ := procGetClipboardSequenceNumber.Call()
	return seq
}

type pasteTarget struct {
	token    string
	focus    windowFocus
	sequence uintptr
	revision uint64
	ready    chan string
	used     bool
}

func focusID() string {
	reading, err := uiaRead(500*time.Millisecond, true)
	if err != nil || reading.protected || !reading.writable {
		return ""
	}
	return reading.runtimeID
}

func trackTarget(token string) {
	target := &pasteTarget{token: token, focus: foregroundFocus(), sequence: clipboardSequence(), revision: inputRevision, ready: make(chan string, 1)}
	currentTarget = target
	go func() { target.ready <- focusID() }()
}

func (target *pasteTarget) valid(expires int64) bool {
	return target != nil && currentTarget == target && target.focus.focus != 0 &&
		target.revision == inputRevision && target.focus == foregroundFocus() && time.Now().UnixMilli() < expires
}

func paste(id int, text, token string, expires int64) {
	reject := func(reason string) {
		emit(event{"event": "pasted", "id": id, "ok": false, "reason": reason})
	}
	var target *pasteTarget
	onUIThreadWait(func() {
		if currentTarget != nil && currentTarget.token == token && !currentTarget.used && currentTarget.valid(expires) {
			target = currentTarget
			target.used = true
		}
	})
	if target == nil || text == "" {
		reject("changed")
		return
	}
	select {
	case original := <-target.ready:
		if original == "" || original != focusID() {
			reject("changed")
			return
		}
	case <-time.After(650 * time.Millisecond):
		reject("unconfirmed")
		return
	}
	var restore func()
	onUIThreadWait(func() {
		if !target.valid(expires) || foregroundBlocksInput() {
			reject("changed")
			return
		}
		if target.sequence == 0 || target.sequence != clipboardSequence() {
			reject("clipboard_changed")
			return
		}
		saved, err := board.snapshot()
		if err != nil {
			reject("clipboard")
			return
		}
		if !target.valid(expires) {
			reject("changed")
			return
		}
		if board.writeAt(text, true, target.sequence, saved) != nil {
			reject("clipboard")
			return
		}
		written := clipboardSequence()
		owner, _, _ := procGetClipboardOwner.Call()
		if written == 0 || owner != board.owner {
			reject("clipboard_changed")
			return
		}
		restore = func() {
			if err := board.restoreIfCurrent(saved, written); err != nil {
				emit(event{"event": "error", "message": "还原不了剪贴板"})
			}
		}
		if !target.valid(expires) || clipboardSequence() != written ||
			!sendKeys([]uint16{vkControl, vkV, vkV, vkControl}, []bool{true, true, false, false}) {
			restore()
			restore = nil
			reject("send_input")
		}
	})
	if restore == nil {
		return
	}
	time.Sleep(restoreDelay)
	onUIThreadWait(func() {
		restore()
		// 系统能提供光标位置时，同一点没有变化不能当作已落字。应用自行绘制光标时保留按键回执。
		focus := foregroundFocus()
		if currentTarget != target || focus.active != target.focus.active || focus.focus != target.focus.focus ||
			(target.focus.caret != 0 && focus == target.focus) {
			reject("unconfirmed")
			return
		}
		emit(event{"event": "pasted", "id": id, "ok": true})
	})
}
