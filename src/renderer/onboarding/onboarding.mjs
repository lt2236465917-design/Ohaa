import { chordKeycaps, sortChord } from "../../hotkeys/chord.mjs";
import { h, svg } from "../shared/dom.mjs";
import { recordBlocker } from "../shared/hotkey-editor.mjs";
import { localize, t } from "../shared/i18n.mjs";
import { meterLevels, openMicrophone } from "../shared/level-meter.mjs";
import { describeError, permissionGranted, permissionText } from "../shared/setup-text.mjs";
import { engineReady, FEATURES, PERMISSIONS, permissionsOff, stepDone, stepsFor } from "./flow.mjs";
import { actionOfChord, createGesture, helperPassed } from "./key-check.mjs";
import { createScene, PLAY_MS } from "./scene.mjs";

// 首次引导：欢迎（含功能演示）→ 权限（只有 Mac）→ 快捷键 → 引擎（flow.mjs）。哪一步都能退回去、往前跳、跳过。
// 引导里不选识别方式、不填密钥、不下模型：最后一步把人送到主窗口的引擎页（弹出推荐组合），在那里配。
// 快捷键那一步两路都认（key-check.mjs）：窗口自己收到的按键，和小帮手转来的（主进程的 onboarding:hotkey）。
// 状态都在主进程，这里管走到哪一步、每一步怎么画。走完了主进程关掉这个窗口、打开主窗口。

const $ = (id) => document.getElementById(id);
const STEPS = stepsFor(window.ohaa.platform);
/** 顶上那几段：欢迎不算 */
const GROUPS = STEPS.filter((step) => step !== "welcome");
/** 麦克风那一行几根电平条，中间的高、两边的矮 */
const LEVEL_SHAPE = [0.5, 0.8, 1, 0.8, 0.5];

const NAV_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
window.addEventListener(
  "keydown",
  (event) => {
    if (NAV_KEYS.has(event.key)) document.documentElement.dataset.focusMode = "keyboard";
  },
  true,
);
window.addEventListener(
  "pointerdown",
  () => {
    delete document.documentElement.dataset.focusMode;
  },
  true,
);

localize();

let setup = null;
let step = null;
/** 快捷键那一步按到了哪几个功能 */
const passed = new Set();

let request = 0;
async function refresh() {
  const id = ++request;
  try {
    const next = await window.ohaa.getSetup();
    if (id !== request) return;
    if (setup && step === "permissions" && !permissionsReady() && permissionsOff(next) === 0) {
      $("permission-message").textContent = t("onboarding.permissions.ready");
    }
    setup = next;
    $("setup-error").hidden = true;
    render();
  } catch (error) {
    if (id !== request) return;
    $("setup-error").textContent = describeError(error);
    $("setup-error").hidden = false;
  }
}

const permissionsReady = () => !STEPS.includes("permissions") || permissionsOff(setup) === 0;
const ready = () => setup.summary?.ready === true && permissionsReady();
const finish = (options) =>
  window.ohaa.finishOnboarding(options).catch((error) => {
    $("setup-error").textContent = describeError(error);
    $("setup-error").hidden = false;
  });

/** 这个功能现在装着的组合：画键帽、演示按的都是第一个；一个都没有（划词翻译能清空）是 [] */
const chordOf = (feature) => setup.hotkeyActions.find((action) => action.id === feature)?.inEffect[0] ?? [];
const actionName = (feature) => t(`actions.${feature}.name`);

/** 一个组合的一排键帽，每块记着自己是哪个键（按下时让对应的那块亮） */
const keycaps = (codes) =>
  sortChord(codes).map((code) =>
    h("kbd", { class: "keycap", "data-code": code, text: t.text(chordKeycaps([code])[0]) }),
  );

/** 结论：一个勾加一句 */
const done = (text) => h("span", { class: "done" }, svg("i-check"), h("span", { text }));

// ---------- 顶上几段 ----------

function renderGroups() {
  const index = GROUPS.indexOf(step);
  $("groups").replaceChildren(
    ...GROUPS.map((each, i) =>
      h(
        "li",
        {},
        h("button", {
          type: "button",
          "data-state": i < index ? "done" : i === index ? "current" : "todo",
          "aria-current": i === index ? "step" : "false",
          id: `group-${each}`,
          text: t(`onboarding.groups.${each}`),
          onclick: () => go(each),
        }),
      ),
    ),
  );
}

// ---------- 功能：只演示 ----------

const scene = createScene($("scene"), {
  platform: window.ohaa.platform,
  chords: () => Object.fromEntries(FEATURES.map((feature) => [feature, chordOf(feature)])),
});
/** 正在放哪一项 */
let playing = FEATURES[0];
let loopRun = 0;

function renderFeatures() {
  const focused = $("key-tests").contains(document.activeElement) && document.activeElement.id;
  $("key-tests").replaceChildren(
    ...FEATURES.map((feature) => {
      const current = feature === playing;
      return h(
        "button",
        {
          type: "button",
          class: "key-test",
          id: `preview-${feature}`,
          "aria-label": t("onboarding.preview", { feature: actionName(feature) }),
          "aria-pressed": String(current),
          "data-feature": feature,
          "aria-current": current ? "true" : null,
          "data-playing": current ? "" : null,
          style: current ? `--dur: ${PLAY_MS[feature]}ms` : null,
          onclick: () => loop(feature, { pinned: true }),
        },
        h("span", { class: "key-test-line", "aria-hidden": "true" }),
        h("span", { class: "key-test-name", text: actionName(feature) }),
        h("span", { class: "keycaps" }, ...keycaps(chordOf(feature))),
      );
    }),
  );
  if (focused) $(focused)?.focus({ preventScroll: true });
}

/** 没人动时三项一项接一项轮着放；点了哪一项就只循环放那一项。离开这一步就停 */
async function loop(start, { pinned = false } = {}) {
  const ticket = ++loopRun;
  await scene.ready;
  let index = FEATURES.indexOf(start);
  while (ticket === loopRun && step === "welcome") {
    const feature = FEATURES[index];
    playing = feature;
    renderFeatures();
    const finished = await scene.play(feature, { onPress: () => flash(feature) });
    if (!finished || ticket !== loopRun || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!pinned) index = (index + 1) % FEATURES.length;
  }
}

/** 时间线上按下快捷键的那一下：这一项的键帽亮一下 */
function flash(feature) {
  const node = $("key-tests").querySelector(`[data-feature="${feature}"]`);
  node?.setAttribute("data-pressed", "");
  setTimeout(() => node?.removeAttribute("data-pressed"), 260);
}

// ---------- 快捷键 ----------

/** 窗口自己收到的按键 */
const gesture = createGesture();
/** 小帮手说正按着的那个功能 */
let helperHeld = null;
/**
 * 正在重录的那一个：{ feature, token, codes, reason }；没在录是 null。录键在主进程和小帮手那边（app/hotkey-recording.mjs），
 * 和设置页同一路：存的时候查冲突、两键以内这些规矩
 */
let recording = null;
let lastToken = 0;
/** 每个功能那一行下面的一句话（重录被拒的原因、录不了的原因） */
const notes = new Map();

/** 小帮手听不听得到键：听得到时空格、回车会被它吞掉，窗口收不全，只认它转来的 */
const helperHears = () => setup.helper === "running" && setup.permissions.listen === true;

function renderKeys() {
  $("next").disabled = Boolean(recording);
  // 还没按到的头一个：键帽一明一暗，等人按
  const focused = $("key-rows").contains(document.activeElement) && document.activeElement.id;
  const next = passed.has("dictate") ? null : "dictate";
  $("key-rows").replaceChildren(
    ...FEATURES.map((feature) => {
      const live = recording?.feature === feature ? recording : null;
      const chord = chordOf(feature);
      const note = live?.reason ?? notes.get(feature);
      let caps;
      if (live) {
        caps =
          live.codes.length > 0
            ? h("span", { class: "keycaps big" }, ...keycaps(live.codes))
            : h("span", { class: "chord-prompt", text: t("onboarding.keys.record") });
      } else if (chord.length > 0) caps = h("span", { class: "keycaps big" }, ...keycaps(chord));
      else caps = h("span", { class: "hint-text", text: t("onboarding.engine.unset") });
      return h(
        "li",
        {
          "data-feature": feature,
          "data-await": feature === next && !live && chord.length > 0 ? "" : null,
          "data-held": helperHeld === feature ? "" : null,
        },
        h("span", { class: "key-row-name", text: actionName(feature) }),
        caps,
        h(
          "span",
          { class: "key-row-state", role: "status" },
          live
            ? h("span", { class: "hint-text", text: t("onboarding.keys.pending") })
            : passed.has(feature)
              ? done(t("onboarding.keys.passed"))
              : h("span", {
                  class: "hint-text",
                  text: t(feature === "dictate" ? "onboarding.keys.press" : "onboarding.keys.optional"),
                }),
        ),
        h("button", {
          type: "button",
          class: "button ghost small",
          id: `key-${feature}`,
          "aria-label": t(live ? "onboarding.keys.stop" : "onboarding.keys.replace", { feature: actionName(feature) }),
          "data-recording": live ? "" : null,
          text: t(live ? "onboarding.keys.cancel" : "onboarding.keys.change"),
          onclick: () => (live ? stopRecording("reclick") : startRecording(feature)),
        }),
        note ? h("p", { class: "key-row-note", role: "status", text: t.text(note) }) : null,
      );
    }),
  );
  lightHeld();
  if (focused) $(focused)?.focus({ preventScroll: true });
}

/** 按着的键：同一个键的键帽一起亮；小帮手说正按着哪个功能，那一行的键帽全亮（被它吞掉的键窗口看不到） */
function lightHeld() {
  for (const cap of document.querySelectorAll(".key-rows kbd[data-code]")) {
    const row = cap.closest("[data-feature]");
    cap.toggleAttribute("data-down", gesture.held.has(cap.dataset.code) || row?.dataset.feature === helperHeld);
  }
}

function startRecording(feature) {
  notes.delete(feature);
  const blocker = recordBlocker(setup);
  if (blocker !== null) {
    notes.set(feature, t(blocker));
    renderKeys();
    return;
  }
  const token = ++lastToken;
  recording = { feature, token, codes: [], reason: null };
  syncCapture();
  renderKeys();
  window.ohaa.recordHotkey(feature, 0, token).catch((error) => {
    if (recording?.token !== token) return;
    recording = null;
    notes.set(feature, describeError(error));
    syncCapture();
    renderKeys();
  });
}

/** reason 记进日志（app/hotkey-recording.mjs 的 PAGE_REASONS） */
function stopRecording(reason) {
  if (recording === null) return;
  recording = null;
  window.ohaa.stopRecordingHotkey(reason);
  syncCapture();
  renderKeys();
}

window.ohaa.onHotkeyRecording((payload) => {
  if (recording === null || payload.token !== recording.token) return;
  const { feature } = recording;
  if (payload.state === "recording") {
    // 被拒的原因留到下一次按下：全部松开时的那份空快照不能把它冲掉
    recording = { ...recording, codes: payload.codes, reason: payload.codes.length > 0 ? null : recording.reason };
  } else if (payload.state === "rejected") {
    recording = { ...recording, codes: payload.codes, reason: payload.reason };
  } else {
    recording = null;
    if (payload.reason === "changed") notes.set(feature, t("hotkeyRecord.changed"));
    if (payload.reason === "timeout") notes.set(feature, t("hotkeyRecord.timeout"));
    if (payload.reason === "helper") notes.set(feature, t("hotkeyRecord.helperStopped"));
    // 存好了：换了键，得重新按一下
    if (payload.state === "saved") {
      passed.delete(feature);
      if (payload.note) notes.set(feature, payload.note);
      refresh();
    }
    syncCapture();
  }
  renderKeys();
});

/** 按的这一下认成了哪个功能：快捷键那一步算它按到了（输入监控通了不通，这一按本身就证明） */
function pressed(feature) {
  if (step === "keys") {
    passed.add(feature);
    notes.delete(feature);
  }
  render();
}

/** 窗口收键的时候：快捷键那一步（没在重录） */
const windowListens = () => step === "keys" && recording === null;

window.addEventListener("keydown", (event) => {
  if (!windowListens() || event.repeat) return;
  // 组合里的空格、回车不让它点到按钮（单按照常，键盘还能用来点"继续"）
  if (gesture.held.size > 0 || event.code.startsWith("Alt")) event.preventDefault();
  gesture.down(event.code);
  lightHeld();
});

window.addEventListener("keyup", (event) => {
  if (!windowListens()) return;
  const chord = gesture.up(event.code);
  lightHeld();
  if (chord === null || helperHears()) return;
  const feature = actionOfChord(setup.hotkeyActions, chord);
  if (feature) pressed(feature);
});

// 切走了窗口：按着的都算松开，免得键帽一直亮着
window.addEventListener("blur", () => {
  gesture.reset();
  helperHeld = null;
  lightHeld();
});

// 小帮手转来的：{ action, event, down }。主进程只在这个窗口要了（captureHotkey）、人正看着它时才转
window.ohaa.onOnboardingHotkey((event) => {
  if (event.event === "binding" && event.down) helperHeld = event.action;
  else if (helperHeld === event.action) helperHeld = null;
  lightHeld();
  const feature = helperPassed(event);
  if (feature) pressed(feature);
});

/** 要不要主进程把热键转到这里（不去开悬浮条、不弹卡片）：只在快捷键那一步、且没在重录时 */
let capturing = false;
function syncCapture() {
  const wanted = step === "keys" && recording === null;
  if (wanted === capturing) return;
  capturing = wanted;
  window.ohaa.captureHotkey(wanted);
}

// ---------- 权限 ----------

const PERMISSION_ICONS = { microphone: "i-mic", listen: "i-keyboard", trusted: "i-person-standing" };

async function checkPermission(name) {
  const message = $("permission-message");
  const button = $("recheck");
  if (button.disabled) return;
  button.disabled = true;
  message.textContent = t("permissions.checking");
  try {
    if (name) await window.ohaa.openPrivacySettings(name);
    else await window.ohaa.recheckPermissions({ permissionsOnly: true });
    await refresh();
    message.textContent = permissionsReady() ? t("onboarding.permissions.ready") : t("onboarding.permissions.return");
  } catch {
    message.textContent = t("onboarding.permissions.failed");
  } finally {
    button.disabled = false;
  }
}

function renderGrants() {
  $("recheck").hidden = permissionsReady() && !$("permission-message").textContent;
  $("grants").replaceChildren(
    ...PERMISSIONS.map((name) => {
      const granted = permissionGranted(name, setup.permissions[name]);
      let state;
      if (granted === null) state = h("span", { class: "hint-text", text: t("permissions.checking") });
      else if (!granted) {
        state = h("button", {
          type: "button",
          class: "button",
          id: `grant-${name}`,
          text: permissionText(name, setup.permissions[name], t)[2],
          "aria-label": t("onboarding.permissions.open", { name: t(`permissions.${name}`) }),
          onclick: () => checkPermission(name),
        });
      } else state = done(t("onboarding.permissions.on"));
      return h(
        "li",
        { "data-permission": name, "data-granted": String(granted === true) },
        svg(PERMISSION_ICONS[name], "icon row-icon"),
        h(
          "div",
          {},
          h("p", { class: "grant-primary", text: t(`permissions.${name}`) }),
          h("span", { class: "grant-detail", text: t(`onboarding.permissions.${name}`) }),
        ),
        granted === true ? check(name) : h("span"),
        state,
      );
    }),
  );
  lightHeld();
}

/** 开了以后当场测的那一块：麦克风出电平。输入监控不用测——快捷键那一步按一下本身就证明小帮手收到了 */
function check(name) {
  if (name === "microphone") {
    return h("span", { class: "level", id: "level", "aria-hidden": "true" }, ...LEVEL_SHAPE.map(() => h("i")));
  }
  return h("span");
}

let meter = null;
let stream = null;
/** 第几次打开麦克风：等麦克风回来时对不上号的就是过时了的（人已经离开了这一步） */
let meterRun = 0;
let opening = false;

/** 权限那一步、麦克风开着：那一行的几根条跟着音量动 */
async function startMeter() {
  if (opening || meter !== null || stream !== null) return;
  opening = true;
  const run = ++meterRun;
  let opened;
  try {
    opened = await openMicrophone();
  } catch {
    if (run === meterRun) {
      $("permission-message").textContent = t("onboarding.permissions.noDevice");
      $("recheck").hidden = false;
    }
    return;
  } finally {
    if (run === meterRun) opening = false;
  }
  if (run !== meterRun) {
    for (const track of opened.getTracks()) track.stop();
    return;
  }
  stream = opened;
  function lostDevice() {
    if (run !== meterRun) return;
    stopMeter();
    $("permission-message").textContent = t("onboarding.permissions.noDevice");
    $("recheck").hidden = false;
  }
  for (const track of stream.getTracks()) track.addEventListener("ended", lostDevice, { once: true });
  try {
    meter = meterLevels(stream, (level) => {
      const bars = $("level")?.children;
      if (!bars) return;
      // 说话的音量一般只到满格的一两成，放大一点才看得出在动
      const loud = Math.min(1, level * 4);
      [...bars].forEach((bar, i) => {
        bar.style.setProperty("--h", (0.18 + loud * LEVEL_SHAPE[i] * (0.7 + Math.random() * 0.3)).toFixed(3));
      });
    });
  } catch {
    lostDevice();
  }
}

function stopMeter() {
  opening = false;
  meterRun += 1;
  meter?.stop();
  meter = null;
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
}

// ---------- 引擎 ----------

/** 只列还没做完的：快捷键没按全、权限没开全（只在 Mac 上），各行一个回去的链接；全都做完就不列了 */
function renderSummary() {
  const off = permissionsOff(setup);
  const untested = passed.has("dictate") ? 0 : 1;
  const configured = engineReady(setup);
  $("engine-title").textContent = t(configured ? "onboarding.engine.saved" : "onboarding.engine.title");
  $("engine-note").textContent = t(configured ? "onboarding.engine.configured" : "onboarding.engine.hint");
  $("go-engine").textContent = t(
    configured ? (ready() ? "onboarding.practice" : "onboarding.home") : "onboarding.engine.go",
  );
  $("later").textContent = t(configured ? "onboarding.engine.go" : "onboarding.engine.later");
  const row = (icon, name, text, target) =>
    h(
      "li",
      {},
      svg(icon, "icon row-icon"),
      h("span", { class: "summary-name", text: name }),
      h("button", { type: "button", class: "link", text, onclick: () => go(target) }),
    );
  const rows = [
    untested > 0
      ? row("i-keyboard", t("preferences.hotkey"), t("onboarding.engine.untested", { count: untested }), "keys")
      : null,
    STEPS.includes("permissions") && off > 0
      ? row(
          "i-shield-check",
          t("preferences.permissions"),
          t("onboarding.engine.missing", { count: off }),
          "permissions",
        )
      : null,
  ].filter(Boolean);
  const summary = $("summary");
  summary.replaceChildren(...rows);
  summary.hidden = rows.length === 0;
}

// ---------- 走到哪一步 ----------

/** 这一步配的东西在主窗口哪里随时能改：图标和主窗口里那个入口一样（设置是齿轮，引擎是侧栏那个图标） */
const WHERE = {
  keys: { icon: "i-settings", path: () => [t("hub.settings"), t("preferences.hotkey")] },
  permissions: { icon: "i-settings", path: () => [t("hub.settings"), t("preferences.permissions")] },
  engine: { icon: "i-workflow", path: () => [t("hub.models")] },
};

function renderWhere() {
  const where = WHERE[step];
  if (!where) {
    $("where").replaceChildren();
    return;
  }
  const place = h("span", { class: "where-path" }, svg(where.icon), where.path().join(" › "));
  $("where").replaceChildren(...t.parts("onboarding.where", { place }));
}

/** 离开、进入某一步时要做的 */
const leave = {
  welcome: () => {
    loopRun += 1;
    scene.stop();
  },
  keys: () => {
    stopRecording("left");
    gesture.reset();
  },
  permissions: () => stopMeter(),
};
const enter = {
  welcome: () => loop(playing),
};

function go(next) {
  if (next === step) return;
  if (step) leave[step]?.();
  step = next;
  helperHeld = null;
  document.body.dataset.step = step;
  for (const section of document.querySelectorAll(".step")) section.hidden = section.dataset.step !== step;
  $("stage").scrollTop = 0;
  // 换语言时页面重新加载：记在地址里，回到的还是这一步
  history.replaceState(null, "", `?step=${step}`);
  enter[step]?.();
  render();
  const first = step === "engine" ? $("go-engine") : step === "permissions" && $("grants").querySelector("button");
  (first || $("next")).focus({ preventScroll: true });
}

const goBy = (offset) => go(STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(step) + offset))]);

function render() {
  if (setup === null || step === null) return;
  const focused = document.activeElement.id;
  syncCapture();
  renderGroups();
  renderWhere();
  if (step === "welcome") renderFeatures();
  if (step === "keys") renderKeys();
  if (step === "permissions") {
    renderGrants();
    if (permissionGranted("microphone", setup.permissions.microphone)) startMeter();
    else stopMeter();
  }
  if (step === "engine") renderSummary();

  // 底下：返回（第一步没有）、跳过引导、继续。引擎页有自己的"前往引擎"，不出"继续"；
  // 第一步的"返回"只是看不见、照样占着位置：不然"跳过引导"在这一步挪到最右边，到下一步又往左挪
  $("back").style.visibility = step === STEPS[0] ? "hidden" : "visible";
  $("skip-all").hidden = step === "engine";
  const next = $("next");
  next.hidden = step === "engine";
  // 完整检测仍保留三个功能。进入第一次听写只需主快捷键，翻译可随后再试。
  const finished = stepDone(step, { passed, setup }) || (step === "keys" && passed.has("dictate"));
  const direct = (step === "welcome" || step === "permissions") && ready();
  $("skip-all").textContent = t(direct ? "onboarding.checkKeys" : "onboarding.skipAll");
  next.textContent = t(
    direct
      ? "onboarding.practice"
      : step === "welcome"
        ? "onboarding.splash.start"
        : step === "keys"
          ? engineReady(setup)
            ? ready()
              ? "onboarding.practice"
              : "onboarding.home"
            : "onboarding.engine.go"
          : finished
            ? "onboarding.next"
            : "onboarding.checkKeys",
  );
  next.classList.toggle("primary", direct || finished || step === "keys");
  if (focused && document.activeElement === document.body) {
    ($(focused) || $("grants").querySelector("button") || next).focus({ preventScroll: true });
  }
}

// ---------- 用户的操作 ----------

function openDestination() {
  if (engineReady(setup)) return finish({ practice: ready() });
  return finish({ engine: true });
}

$("back").addEventListener("click", () => goBy(-1));
$("recheck").addEventListener("click", () => checkPermission());
$("next").addEventListener("click", () => {
  if (!setup) return refresh();
  if (step === "keys" || ready()) return openDestination();
  if (step === "welcome" && permissionsReady()) return go("keys");
  goBy(1);
});
$("skip-all").addEventListener("click", () => {
  if (setup && step !== "keys" && ready()) return go("keys");
  finish();
});
$("later").addEventListener("click", () => finish(engineReady(setup) ? { engine: true } : {}));
$("go-engine").addEventListener("click", openDestination);

// ---------- 主进程来的 ----------

window.ohaa.onSetupChanged(refresh);

await refresh();
const wanted = new URLSearchParams(location.search).get("step");
go(STEPS.includes(wanted) ? wanted : STEPS[0]);
