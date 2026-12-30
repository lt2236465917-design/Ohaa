// 悬浮条：把按键和点击喂给状态机，按状态机给出的动作去录音、上传、交付。
// 画面不在这里：该是什么样子由 bar-view.mjs 算，画出来由 bar-ui.mjs 管。
// 说话的功能不止一个（语音输入、语音翻译）：每个功能开口时发什么、提示行左边画什么、交给主进程存什么，
// 都在 features/ 里各管各的，这里只认那个接口，不认功能的名字。

import { chordKeycaps } from "../../hotkeys/chord.mjs";
import { LocalizedError, msg, problemOf } from "../../i18n/index.mjs";
import { localize, setLocale, t } from "../shared/i18n.mjs";
import { userProblem } from "../shared/setup-text.mjs";
import { createBarUi } from "./bar-ui.mjs";
import { hintLearned, View, viewOf } from "./bar-view.mjs";
import { featureOf } from "./features/index.mjs";
import { Action, eventTypeOf, initialState, LONG_PRESS_MS, Phase, transition } from "./machine.mjs";
import { startRecording } from "./recorder.mjs";
import { VoiceSocket } from "./voice-socket.mjs";

/** 原版的单次录音上限：9 分钟 */
const MAX_DURATION_MS = 540_000;

// 页面的 lang 跟着界面语言：提示是 aria-live 的，读屏软件按它挑用哪种语言念
localize();
const {
  serverUrl,
  hotkeys: initialHotkeys,
  barControls,
  barHint: initialBarHint,
  captureDiagnostics,
} = await window.ohaa.config();
/** 现在每个动作的热键（组合列表）。提示里写开始这一次的那个组合，按界面语言写 */
let hotkeys = initialHotkeys;
let state = initialState;
/**
 * 开始这一次（或者升级到）的是哪个动作的第几个组合：几个组合都能结束，提示里写按下的那个，不容易看糊涂
 */
let pressed = { action: "dictate", index: 0 };
const keycapsOf = (codes) => (codes ? chordKeycaps(codes).map((cap) => t.text(cap)) : []);
function hintKeys() {
  const action = state.action ?? pressed.action;
  const chords = hotkeys[action] ?? [];
  const index = pressed.action === action ? pressed.index : 0;
  return { keys: keycapsOf(chords[index] ?? chords[0]) };
}
const voice = new VoiceSocket(serverUrl);
let recovery = null;
let recoveryTimer = null;

function dismissRecovery() {
  recovery = null;
  clearTimeout(recoveryTimer);
}

function recoveryMessage() {
  if (recovery.pending) return t("bar.copying");
  if (recovery.failed) return t("bar.retryCopy");
  return t(recovery.final ? "bar.recoverResult" : "bar.recover", { reason: t.text(recovery.reason) });
}

function offerRecovery(audioId, reason, final = false) {
  if (!controls) return;
  dismissRecovery();
  recovery = { audioId, reason, final };
  ui.show(View.LEARN, recoveryMessage(), "history.copy");
  recoveryTimer = setTimeout(() => {
    dismissRecovery();
    ui.show(View.HIDDEN);
  }, 8_000);
}

async function copyRecovery(request) {
  if (request.pending) return;
  request.pending = true;
  ui.show(View.LEARN, recoveryMessage(), "bar.copying");
  let copied;
  try {
    copied = await window.ohaa.copyRecovery(request.audioId);
  } catch {
    if (recovery !== request) return;
    request.pending = false;
    request.failed = true;
    ui.show(View.LEARN, recoveryMessage(), "history.copy");
    return;
  }
  // 剪贴板响应可能晚于下一次听写、Esc 或找回时限。
  if (recovery !== request) return;
  dismissRecovery();
  ui.show(copied ? View.NOTICE : View.ERROR, t(copied ? "history.copied" : "bar.copyFailed"));
}

const ui = createBarUi({
  document,
  host: { setVisible: window.ohaa.setBarVisible, capture: window.ohaa.captureBarInput },
  keys: hintKeys(),
  t,
  onPick: pick,
});
ui.setControls(barControls);
const HINT_KEY = "bar.hintLessons";
let barHint = initialBarHint;
let lessons;
try {
  const stored = Number(window.localStorage.getItem(HINT_KEY));
  lessons = Number.isSafeInteger(stored) && stored >= 0 ? stored : 0;
} catch (error) {
  console.warn("读取悬浮条提示次数失败", error);
  lessons = null;
}
function saveLessons(count) {
  try {
    window.localStorage.setItem(HINT_KEY, String(count));
    lessons = count;
  } catch (error) {
    console.warn("保存悬浮条提示次数失败", error);
    lessons = null;
  }
}
function syncHint() {
  ui.setHintShown(barHint === "on" && (lessons === null || !hintLearned(lessons)));
}
syncHint();
window.ohaa.onBarHint((value) => {
  barHint = value;
  if (value === "on") saveLessons(0);
  syncHint();
});
window.ohaa.onHotkeysChanged((next) => {
  hotkeys = next;
  pressed = { action: pressed.action, index: 0 };
  ui.setKeys(hintKeys());
});
// 设置里换了语言：悬浮条不重新加载（可能正在听写），换掉翻译，下一句就是新的语言
window.ohaa.onLocaleChanged((locale) => {
  setLocale(locale);
  ui.setKeys(hintKeys());
  ui.setTranslator(t, recovery ? recoveryMessage() : userProblem(state.message, t));
});

/**
 * 正在进行的那一次：{ audioId, recording, cancelled, feature, state, ready, begun }。
 * feature 是这一次的功能（features/），state 是它这一次的状态（语音翻译译成哪种）；
 * ready 是主进程现读的设置到了、功能定下来了，begun 是服务端那边开始了（之后才能换模式）
 */
let session = null;
let holdTimer = null;
let maxDurationTimer = null;

function dispatch(event) {
  const previous = state;
  const result = transition(state, event);
  state = result.state;
  // 状态没动（比如空闲时松开热键）就不重画
  if (state !== previous) {
    // 整理中取消也会回到空闲，只有本次收到交付回执才能显示完成。
    const view = viewOf(state, event.type === "RESULT" ? previous.phase : null);
    if (view === View.DONE && lessons !== null) {
      saveLessons(lessons + 1);
      syncHint();
    }
    ui.show(view, userProblem(state.message, t));
  }
  for (const action of result.actions) ACTIONS[action]();
}

const ACTIONS = {
  [Action.START]: start,
  [Action.CANCEL]: cancel,
  [Action.STOP]: stop,
  [Action.SWITCH]: switchFeature,
  [Action.ARM_HOLD_TIMER]: () => {
    holdTimer = setTimeout(() => dispatch({ type: "LONG_HOLD" }), LONG_PRESS_MS);
  },
  [Action.CLEAR_HOLD_TIMER]: () => clearTimeout(holdTimer),
};

/** 一个错误给人看的那句话：一句 msg（到画出来时才按界面语言翻），或者现成的字 */
const describe = problemOf;

/** 这一次换成某个功能：按设置定下它的状态，提示行跟着换 */
function adopt(current, action, config) {
  const feature = featureOf(action);
  if (feature === null) throw new Error(`悬浮条不认识的说话功能：${action}`);
  current.feature = feature;
  current.state = feature.open(config);
  showFeature(current);
}

function showFeature(current) {
  ui.setFeature({ chip: current.feature.chip(current.state), finishing: current.feature.finishing });
}

/** 把这一次的模式和参数告诉服务端（set_mode_config）：升级成别的功能、换了语言时 */
function sendMode(current) {
  const parameters = current.feature.parameters(current.state) ?? {};
  voice.configure({ configMode: current.feature.configMode, parameters });
}

/**
 * 录音时的暂定文字：只画在悬浮条的录音块上，不进输入栏、不碰剪贴板，也不进历史。
 * 迟到的那一次录音的消息（换过 session）、取消了的、已经不在听的、升级成翻译的，都不算
 */
function showPreview(current, text) {
  if (session !== current || current.cancelled) return;
  if (state.phase !== Phase.RECORDING || current.feature?.id !== "dictate") return;
  ui.setPreview(text);
}

function captureMark(current, event) {
  if (current.timing) current.timing[event] = performance.now() - current.pressedAt;
}

function reportCapture(current) {
  if (current.timing) window.ohaa.captureTimings({ ...current.timing, audioId: current.audioId });
}

function start() {
  dismissRecovery();
  const current = {
    audioId: crypto.randomUUID(),
    recording: null,
    cancelled: false,
    abort: new AbortController(),
    feature: null,
    state: null,
    ready: null,
    begun: null,
    pressedAt: performance.now(),
    timing: captureDiagnostics ? {} : null,
  };
  session = current;
  ui.setPreview(null);
  // 设置每次开口时现读：设置里换了目标语言，下一次就按新的
  current.ready = window.ohaa.sessionConfig(current.audioId).then((config) => {
    current.abort.signal.throwIfAborted();
    current.config = config;
    adopt(current, state.action, config);
  });
  const context =
    state.action === "dictate" && window.ohaa.platform === "darwin"
      ? current.ready.then(() => window.ohaa.readWindowContext(current.audioId)).catch(() => "")
      : Promise.resolve("");
  current.begun = current.ready.then(() =>
    voice.begin(current.audioId, {
      mode: current.feature.mode,
      configMode: current.feature.configMode,
      parameters: current.feature.parameters(current.state),
      onPartial: (text) => showPreview(current, text),
      signal: current.abort.signal,
    }),
  );
  Promise.all([context, current.begun])
    .then(([excerpt]) => {
      if (!excerpt || session !== current || current.stopping || current.cancelled || current.feature.id !== "dictate")
        return;
      voice.configure({
        configMode: current.feature.configMode,
        parameters: { ...current.feature.parameters(current.state), window_context: excerpt },
      });
    })
    .catch(() => {}); // 上下文是可选项，连接失败仍走录音本身的错误处理。
  // 握手和麦克风并行。慢连接时保留最先到的分块，只在当前会话建立后按序发送。
  let connected = false;
  const early = [];
  const connection = current.begun.then(() => {
    if (session !== current) return;
    connected = true;
    for (const { chunk, options } of early) voice.sendChunk(chunk, options);
    early.length = 0;
  });
  const microphone = startRecording({
    signal: current.abort.signal,
    onChunk: (chunk, options) => {
      if (session !== current || current.interruption) return;
      if (current.timing?.firstChunk === undefined) captureMark(current, "firstChunk");
      captureMark(current, "lastChunk");
      if (connected) voice.sendChunk(chunk, options);
      else early.push({ chunk, options });
    },
    onLevel: (level) => {
      if (session !== current) return;
      if (level > 0 && current.timing?.firstSignal === undefined) captureMark(current, "firstSignal");
      ui.level(level);
    },
    onError: (error) => {
      if (session === current) dispatch({ type: "FAILED", message: describe(error) });
    },
  }).then((recording) => {
    if (session !== current) return recording.cancel();
    current.recording = recording;
    captureMark(current, "micReady");
  });
  Promise.all([connection, microphone])
    .then(() => {
      if (session !== current) return;
      maxDurationTimer = setTimeout(() => dispatch({ type: "MAX_DURATION" }), MAX_DURATION_MS);
      dispatch({ type: "MIC_READY" });
    })
    .catch((error) => {
      if (session !== current) return;
      console.error("开始录音失败", error?.problem?.key ?? error?.name);
      dispatch({ type: "FAILED", message: describeStartError(error) });
    });
}

/** 按着语音输入的键又凑成了语音翻译的组合（升级）：这一次换成它，录音不断，告诉服务端换模式 */
function switchFeature() {
  const current = session;
  if (!current) return;
  const action = state.action;
  current.ready
    .then(() => {
      if (session !== current || current.stopping) return;
      adopt(current, action, current.config);
      // 升级成翻译：刚才那些暂定的听写文字不再作数
      ui.setPreview(null);
      return current.begun.then(() => {
        if (session === current && !current.stopping) sendMode(current);
      });
    })
    // 开始那一步失败了的，start 已经报过
    .catch((error) => console.warn("换功能没成", error));
}

/** 在胶囊里选了一项（语音翻译临时换一种语言）：只管这一次 */
function pick(id) {
  const current = session;
  if (!current?.feature || current.stopping) return;
  const next = current.feature.pick(current.state, id);
  if (next === current.state) return;
  current.state = next;
  showFeature(current);
  current.begun
    .then(() => {
      if (session === current && !current.stopping) sendMode(current);
    })
    .catch((error) => console.warn("换语言没发出去", error));
}

function describeStartError(error) {
  if (error?.name === "NotAllowedError") return msg("bar.noMicPermission");
  if (error?.name === "NotFoundError") return msg("bar.noMicrophone");
  return describe(error);
}

function cancel() {
  clearTimeout(maxDurationTimer);
  if (!session) return;
  session.cancelled = true;
  clearTimeout(session.originalTimer);
  session.abort.abort();
  window.ohaa.cancelDictation?.(session.audioId);
  session.recording?.cancel();
  reportCapture(session);
  session = null;
  voice.close();
  ui.setFeature({ chip: null, finishing: null });
}

async function stop() {
  clearTimeout(maxDurationTimer);
  const current = session;
  let recorded = null;
  let fallback = null;
  try {
    current.stopping = true;
    const stoppedAt = performance.now();
    captureMark(current, "stopRequested");
    recorded = await current.recording.stop();
    if (session !== current) return;
    if (current.interruption) throw new LocalizedError(current.interruption);
    if (!recorded.hadSignal) {
      voice.close();
      throw new LocalizedError(msg("bar.noSignal"));
    }
    if (session !== current || current.cancelled) return;
    const result = await voice.finish({
      timeoutMs: current.config?.refineTimeoutMs,
      durationSeconds: recorded.durationSeconds,
      onOriginalReady: () => {
        if (current.originalTimer || current.feature.id !== "dictate") return;
        current.originalTimer = setTimeout(
          () => {
            if (session === current && !current.deliveryStarted && controls) ui.setOriginal(true);
          },
          Math.max(0, 1500 - (performance.now() - stoppedAt)),
        );
      },
      onFallback:
        controls && current.feature.id === "dictate"
          ? (text) => {
              fallback = text;
            }
          : undefined,
    });
    if (session !== current) return;
    current.deliveryStarted = true;
    clearTimeout(current.originalTimer);
    ui.setOriginal(false);
    const audio = await recorded.blob.arrayBuffer();
    if (session !== current) return;
    const { notice, canRecover, discarded, undelivered } = await window.ohaa.deliver({
      audioId: current.audioId,
      kind: current.feature.id,
      text: result.text,
      ...(result.verbatim ? { verbatim: true } : {}),
      ...(result.reason ? { reason: result.reason } : {}),
      ...(result.recovery ? { recovery: result.recovery } : {}),
      ...current.feature.delivered(current.state, result),
      durationSeconds: recorded.durationSeconds,
      audio,
    });
    if (session !== current) return;
    if (discarded) {
      dispatch({ type: "USER_CANCEL" });
      return;
    }
    captureMark(current, "deliveryComplete");
    dispatch({ type: "RESULT", message: notice });
    if (canRecover) offerRecovery(current.audioId, notice, undelivered);
  } catch (error) {
    if (session !== current) return;
    clearTimeout(current.originalTimer);
    ui.setOriginal(false);
    voice.close();
    if (!recorded) window.ohaa.cancelDictation?.(current.audioId);
    console.error("这次听写失败", error?.problem?.key ?? error?.name);
    const message = describe(error);
    let report;
    // 录音还在的话交给主进程存下来，失败了话也不会白说。历史里记的是这一刻界面上的那句话
    if (recorded) {
      const audio = await recorded.blob.arrayBuffer();
      if (session !== current) return;
      report = await window.ohaa
        .reportFailure({
          audioId: current.audioId,
          kind: current.feature.id,
          ...current.feature.delivered(current.state, { text: "", source: null }),
          error: t.text(message),
          ...(fallback ? { recovery: fallback } : {}),
          durationSeconds: recorded.durationSeconds,
          audio,
        })
        .catch((saveError) => console.error("失败记录没有存上", saveError));
    }
    if (session === current) {
      dispatch({ type: "FAILED", message });
      if (report?.canRecover) offerRecovery(current.audioId, msg("bar.polishFailed"));
    }
  } finally {
    if (session === current) {
      reportCapture(current);
      session = null;
      ui.setFeature({ chip: null, finishing: null });
    }
  }
}

// ---------- 来自主进程的事件 ----------

window.ohaa.onInterrupt?.((reason) => {
  if (reason === "helper") {
    // 整理中的录音已由用户明确停止，照常接收成品。尚在收音的只保存失败记录，不发去整理。
    const message = msg("bar.helperLost");
    if (state.phase === Phase.STARTING) dispatch({ type: "FAILED", message });
    else if (state.phase === Phase.RECORDING && session) {
      session.interruption = message;
      voice.close();
      dispatch({ type: "USER_CONFIRM" });
    }
    return;
  }
  dismissRecovery();
  dismissLearn();
  dispatch({ type: "USER_CANCEL" });
  ui.show(View.HIDDEN);
});

window.ohaa.onInput((input) => {
  if (input.event === "click" && input.id === "use-transcript") {
    if (controls && ui.originalOffered() && session?.feature.id === "dictate") voice.useOriginal(session.audioId);
    return;
  }
  // 胶囊上的点击（展开、选一项）由画面自己处理
  if (input.event === "click" && ui.click(input.id)) return;
  if (recovery) {
    const pending = eventTypeOf(input);
    if (pending === "USER_CONFIRM" || pending === "USER_CANCEL") {
      if (pending === "USER_CONFIRM") {
        void copyRecovery(recovery);
      } else {
        const { audioId } = recovery;
        dismissRecovery();
        ui.show(View.HIDDEN);
        window.ohaa.cancelDictation?.(audioId);
      }
      return;
    }
  }
  if (offered) {
    if (input.event === "click" && input.id === "confirm") {
      acceptLearn();
      return;
    }
    if (input.event === "click" && input.id === "cancel") {
      dismissLearn();
      ui.show(View.HIDDEN);
      return;
    }
    const pending = eventTypeOf(input);
    // Esc 是不要这个词。听写热键仍然要能开口，所以先收起问句再交给状态机
    if (pending === "USER_CANCEL") {
      dismissLearn();
      ui.show(View.HIDDEN);
      return;
    }
    if (pending === "KEY_DOWN") dismissLearn();
  }
  const type = eventTypeOf(input);
  if (type === undefined) {
    console.warn("不认识的输入事件", input);
    return;
  }
  if (type === null) return;
  dispatch({ type, action: input.action, to: input.to });
  // 开始这一次、或者升级到的那个组合（主进程带着是第几个）：提示里写它
  if (type === "KEY_DOWN" && input.action === state.action && Number.isInteger(input.chord)) {
    if (state.phase === Phase.STARTING || state.phase === Phase.RECORDING) {
      pressed = { action: input.action, index: input.chord };
      ui.setKeys(hintKeys());
    }
  }
});

window.ohaa.onNotice((message) => {
  if (recovery) return;
  // 权限之类的提醒只在空闲时显示，不打断正在进行的听写
  if (state.phase !== Phase.IDLE && state.phase !== Phase.ERROR) return;
  dismissLearn();
  dismissRecovery();
  state = { ...state, message };
  ui.show(viewOf(state, state.phase), userProblem(message, t));
});

/** 正在问要不要把这个词收进词典。没有在问是 null。问的时候不抢输入框的焦点，点按钮走小帮手截击 */
let offered = null;
let learnTimer = null;
/** 问句在屏幕上留多久，没人理就当不要 */
const LEARN_MS = 8_000;

function dismissLearn(accepted = false) {
  if (!accepted && typeof offered === "string") window.ohaa.resolveTerm(offered, false).catch(() => {});
  offered = null;
  clearTimeout(learnTimer);
  learnTimer = null;
}

function acceptLearn() {
  const term = offered;
  dismissLearn(true);
  ui.show(View.HIDDEN);
  if (!term) return;
  const word = typeof term === "string";
  const save = word ? window.ohaa.resolveTerm(term, true) : window.ohaa.confirmAlias(term.from, term.to);
  const failed = () => {
    if (!session && !offered && !recovery)
      ui.show(View.ERROR, t(word ? "bar.learnFailed" : "vocabulary.aliases.saveFailed"));
  };
  save.then((saved) => {
    if (word && !saved) failed();
  }, failed);
}

window.ohaa.onVocabOffer((term) => {
  // 正在听的时候不插一嘴；没有辅助功能就点不了这两个按钮，也不问
  if (!controls || recovery || (state.phase !== Phase.IDLE && state.phase !== Phase.ERROR)) return;
  if (!(typeof term === "string" ? term : term?.from && term?.to)) return;
  dismissLearn();
  offered = term;
  ui.show(View.LEARN, typeof term === "string" ? t("bar.learn", { term }) : t("vocabulary.aliases.confirm", term));
  learnTimer = setTimeout(() => {
    if (offered !== term) return;
    dismissLearn();
    ui.show(View.HIDDEN);
  }, LEARN_MS);
});

let controls = barControls;
window.ohaa.onBarControls((enabled) => {
  controls = enabled;
  ui.setControls(enabled);
  if (!enabled && (offered || recovery)) {
    dismissLearn();
    dismissRecovery();
    ui.show(View.HIDDEN);
  }
});
