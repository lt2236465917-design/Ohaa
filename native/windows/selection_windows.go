package main

// selection 命令：取前台应用里选中的文字，给划词翻译。先问 UI Automation（uia_windows.go）：记事本、Word、
// Edge 和 Chrome 的网页与输入框都支持，还能给出选区在屏幕上的位置。问不到（应用不支持 TextPattern、
// 没有 TextPattern）再模拟一次 Ctrl+C，从剪贴板里拿，拿完把剪贴板原样还回去；这条路拿不到位置。
// 有 TextPattern、选区是空的，或者前台是终端，就是没选中，不发 Ctrl+C（selection.go 的 copyFallbackAllowed）。
// 都不在钩子线程上等：问 UIA 在它自己的线程上，等修饰键松开、等剪贴板变化在一个 goroutine 里轮询，
// 只有碰剪贴板和发按键那几下交给钩子线程（剪贴板要消息窗口当主人，和贴字一样）。
// 模拟复制和贴字排在同一条剪贴板的活里（clipboard_windows.go 的 clipboardJobs）。

import (
	"fmt"
	"time"
	"unsafe"
)

const (
	// 问 UIA 最多等多久：正常几十毫秒，第一次要加载 UIAutomationCore 慢一些；再久多半是前台应用卡住了
	uiaTimeout = 1200 * time.Millisecond
	// 模拟复制前最多等多久让用户松开修饰键：他是按右 Alt+回车触发的，右 Alt 还按着时发 Ctrl+C，
	// 应用看到的是 Ctrl+Alt+C（AltGr+C），有的布局会打出字来
	modifierWait = time.Second
	// 发了 Ctrl+C 以后最多等多久剪贴板变：应用一般几十毫秒内就写好了
	copyWait = 400 * time.Millisecond
	pollStep = 15 * time.Millisecond

	vkC = 0x43
)

var (
	procGetClipboardSequenceNumber = user32.NewProc("GetClipboardSequenceNumber")
)

// 同一时间只取一次：UIA 一次问一个（模拟复制另外排在剪贴板的活里）
var selectionTurn = make(chan struct{}, 1)

// 在一个 goroutine 里取，取完回一条 selection。不挡着读标准输入，也不挡着钩子线程
func handleSelection(id int) {
	var focus windowFocus
	var revision uint64
	started := time.Now()
	var generation int
	var sequence uintptr
	onUIThreadWait(func() {
		focus = foregroundFocus()
		revision = inputRevision
		generation = captureGeneration
		sequence = clipboardSequence()
	})
	// 只在钩子线程比较。取消或等修饰键时用户自己复制过，就不再发 Ctrl+C。
	canStart := func() bool { return generation == captureGeneration && sequence == clipboardSequence() }
	go func() {
		selectionTurn <- struct{}{}
		defer func() { <-selectionTurn }()
		expired := func() bool { return time.Since(started) > 2800*time.Millisecond }
		result := readSelection(focus, revision, expired, canStart)
		onUIThreadWait(func() {
			if generation != captureGeneration || inputRevision != revision || focus != foregroundFocus() || time.Since(started) > 3300*time.Millisecond {
				result = selection{Via: result.Via, Reason: "failed"}
			}
		})
		e := selectionEvent(id, result)
		// 用了多久：父进程记日志用（选中的文字不进日志，长度、位置有没有、用时都在这一条里）
		e["ms"] = time.Since(started).Milliseconds()
		emit(e)
	}()
}

func readSelection(focus windowFocus, revision uint64, expired, canStart func() bool) selection {
	if foregroundBlocksInput() {
		// 管理员窗口：UIA 问不进去，模拟的 Ctrl+C 也会被系统悄悄拦下
		return selection{Via: "uia", Reason: "elevated"}
	}
	if expired() || focus.focus == 0 || focus != foregroundFocus() {
		return selection{Via: "uia", Reason: "failed"}
	}
	reading, err := uiaRead(uiaTimeout, false)
	if reading.protected || focus != foregroundFocus() {
		return selection{Via: "uia", Reason: "failed"}
	}
	if err == errUIATimeout {
		// 前台应用卡住了：它也不会理模拟的 Ctrl+C，不再试
		emit(event{"event": "error", "message": fmt.Sprintf("取选区时 UI Automation %d 毫秒没回，前台应用可能卡住了", uiaTimeout.Milliseconds())})
		return selection{Via: "uia", Reason: "failed"}
	}
	if err != nil {
		// 未核实控件和密码状态时无需尝试模拟复制。
		emit(event{"event": "error", "message": "取选区时 UI Automation 出错：" + err.Error()})
	}
	if err != nil || reading.runtimeID == "" || expired() {
		return selection{Via: "uia", Reason: "failed"}
	}
	if reading.text != "" {
		if !sameSelectionOwner(reading.runtimeID) {
			return selection{Via: "uia", Reason: "failed"}
		}
		result := selection{Text: reading.text, Via: "uia"}
		if rect, ok := unionRects(reading.rects); ok {
			result.Rect = &rect
		}
		return result
	}
	if !copyFallbackAllowed(err == nil && reading.pattern, foregroundClass()) {
		return selection{Via: "uia", Reason: "none"}
	}
	return copySelection(focus, revision, reading.runtimeID, expired, canStart)
}

// ---------- 模拟复制 ----------

// 超时就放弃；用户之后的复制不能被当成迟到的选区。
func copySelection(focus windowFocus, revision uint64, original string, expired, canStart func() bool) selection {
	if !waitModifiersReleased() {
		return selection{Via: "copy", Reason: "failed"}
	}
	reply := make(chan selection, 1)
	clipboardJobs <- func() { copyInTurn(reply, focus, revision, original, expired, canStart) }
	return <-reply
}

func sameSelectionOwner(original string) bool {
	current, err := uiaRead(350*time.Millisecond, true)
	return err == nil && !current.protected && current.runtimeID == original
}

func clipboardFrom(window uintptr) bool {
	owner, _, _ := procGetClipboardOwner.Call()
	if owner == 0 {
		return false
	}
	var expected, actual uint32
	procGetWindowThreadProcess.Call(window, uintptr(unsafe.Pointer(&expected)))
	procGetWindowThreadProcess.Call(owner, uintptr(unsafe.Pointer(&actual)))
	return expected != 0 && expected == actual
}

func copyInTurn(reply chan<- selection, focus windowFocus, revision uint64, original string, expired, canStart func() bool) {
	if expired() || !sameSelectionOwner(original) {
		reply <- selection{Via: "copy", Reason: "failed"}
		return
	}
	var saved []clipboardEntry
	var sequence uintptr
	var stopped *selection
	onUIThreadWait(func() {
		if focus != foregroundFocus() || inputRevision != revision {
			stopped = &selection{Via: "copy", Reason: "failed"}
			return
		}
		if foregroundBlocksInput() {
			stopped = &selection{Via: "copy", Reason: "elevated"}
			return
		}
		sequence = clipboardSequence()
		var err error
		if saved, err = board.snapshot(); err != nil {
			// 存不下就还原不了：不能为了取个选区把用户剪贴板里的东西换掉
			emit(event{"event": "error", "message": "取选区：存不下剪贴板，不模拟复制：" + err.Error()})
			stopped = &selection{Via: "copy", Reason: "failed"}
			return
		}
		if expired() || !canStart() || sequence == 0 || sequence != clipboardSequence() || focus != foregroundFocus() || inputRevision != revision {
			stopped = &selection{Via: "copy", Reason: "failed"}
			return
		}
		if !sendKeys([]uint16{vkControl, vkC, vkC, vkControl}, []bool{true, true, false, false}) {
			emit(event{"event": "error", "message": "取选区：模拟 Ctrl+C 没发出去"})
			stopped = &selection{Via: "copy", Reason: "failed"}
		}
	})
	if stopped != nil {
		reply <- *stopped
		return
	}
	if !clipboardChanges(sequence, copyWait) {
		reply <- selection{Via: "copy", Reason: "none"}
		return
	}
	copied := clipboardSequence()
	var result selection
	onUIThreadWait(func() {
		if copied == 0 || copied != clipboardSequence() || focus != foregroundFocus() || !clipboardFrom(focus.active) || inputRevision != revision {
			result = selection{Via: "copy", Reason: "failed"}
			return
		}
		text, err := board.readText()
		if clipboardSequence() != copied || focus != foregroundFocus() {
			result = selection{Via: "copy", Reason: "failed"}
			return
		}
		if restoreErr := board.restoreIfCurrent(saved, copied); restoreErr != nil {
			emit(event{"event": "error", "message": "取选区后未能还原剪贴板"})
		}
		if err != nil {
			emit(event{"event": "error", "message": "取选区：复制出来了，但读不出剪贴板：" + err.Error()})
			result = selection{Via: "copy", Reason: "failed"}
			return
		}
		// 复制出来的不是文字（图片、文件）也算没选中字
		result = selection{Text: text, Via: "copy", Reason: "none"}
	})
	reply <- result
}

// 剪贴板在 limit 以内变没变（序号和 sequence 不一样了）
func clipboardChanges(sequence uintptr, limit time.Duration) bool {
	for waited := time.Duration(0); waited < limit; waited += pollStep {
		time.Sleep(pollStep)
		if now, _, _ := procGetClipboardSequenceNumber.Call(); now != sequence {
			return true
		}
	}
	return false
}

// 修饰键一直按住时不发，避免发出别的快捷键。
func waitModifiersReleased() bool {
	modifiers := []uintptr{vkLMenu, vkRMenu, vkLControl, vkRControl, vkLShift, vkRShift, vkLWin, vkRWin}
	for waited := time.Duration(0); waited < modifierWait; waited += pollStep {
		held := false
		for _, vk := range modifiers {
			if state, _, _ := procGetAsyncKeyState.Call(vk); state&0x8000 != 0 {
				held = true
				break
			}
		}
		if !held {
			return true
		}
		time.Sleep(pollStep)
	}
	return false
}
