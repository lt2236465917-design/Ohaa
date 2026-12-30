const $ = (id) => document.getElementById(id);
const data = JSON.parse($("review-data").textContent);
const cases = new Map(data.cases.map((entry) => [entry.id, entry]));
const priority = new Set(data.priority);
const ordered = [...priority, ...[...cases.keys()].filter((id) => !priority.has(id))];
const references = data.references;
const answerKey = references ? `ohaa-reference-${references.key}` : `ohaa-${data.dataset}`;
const draftKey = `${answerKey}-workbench`;
const containsValidAnswers = (source) =>
  source &&
  typeof source === "object" &&
  !Array.isArray(source) &&
  Object.entries(source).every(
    ([id, answer]) => cases.has(id) && !answerIssue(answer) && (!answer.intended || !answerIssue(answer.intended)),
  );

let storageAvailable = true;
function readSaved(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? fallback : JSON.parse(saved);
  } catch {
    storageAvailable = false;
    return fallback;
  }
}

const previous = data.progress?.answers ?? readSaved(answerKey, references?.answers ?? {});
let answers = Object.fromEntries(
  Object.entries(previous ?? {}).filter(([id, answer]) => cases.has(id) && !answerIssue(answer)),
);
const judgments = structuredClone(
  data.judgments?.runs ?? data.progress?.judgments ?? readSaved(`${answerKey}-judgments`, {}),
);
let occurrences = [];
let intendedOccurrences = [];
const saved = data.progress?.workbench ?? readSaved(draftKey, {}) ?? {};
const drafts = Object.fromEntries(
  Object.entries(saved.drafts ?? {}).filter(([id, draft]) => cases.has(id) && validDraft(draft)),
);

let scope = priority.size && saved.scope !== "all" ? "priority" : "all";
const queue = () => (scope === "priority" ? [...priority] : ordered);
const expectsFinal = data.versions.some((version) => version.stage === "final");
const ready = (answer) => Boolean(answer && answer.v2?.coverage !== "unclear");
const complete = (answer) => ready(answer) && ready(answer.intended);
const frozenReference = (answer) => (references ? complete(answer) : expectsFinal ? answer?.intended?.v2 : answer?.v2);
const firstUnconfirmed = (ids) => ids.find((id) => !frozenReference(answers[id])) ?? ids[0];
let id = queue().includes(saved.id) ? saved.id : firstUnconfirmed(queue());

let saveQueue = Promise.resolve();
let diskSaveFailed = false;
const okStatus = data.systemPlayback ? "进度自动保存在本机" : "草稿自动保存在当前浏览器";
const showHint = (message = "") => {
  $("hint").textContent = message;
};
function showSave(confirmedSaved = false) {
  $("save").textContent = diskSaveFailed
    ? "本机进度暂未保存，请保留此页，或导出已确认答案。"
    : storageAvailable || data.systemPlayback
      ? confirmedSaved
        ? "确认已保存。导出可保留一份答案备份。"
        : okStatus
      : "浏览器未能暂存。离开前请导出已确认答案。";
  $("save").toggleAttribute("data-error", diskSaveFailed || (!storageAvailable && !data.systemPlayback));
}

function writeSaved(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    storageAvailable = false;
  }
}
function savePosition() {
  const workbench = { scope, id, drafts };
  writeSaved(draftKey, workbench);
  if (!data.systemPlayback) return;
  const body = JSON.stringify({ dataset: data.dataset, answers, workbench, judgments });
  saveQueue = saveQueue.then(async () => {
    try {
      const result = await fetch("./progress", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      });
      diskSaveFailed = !result.ok;
    } catch {
      diskSaveFailed = true;
    }
    showSave();
  });
}

function updateQueueItems() {
  for (const item of $("samples").querySelectorAll("button")) {
    const itemId = item.dataset.id;
    const entry = cases.get(itemId);
    const group = drafts[itemId]?.group ?? answers[itemId]?.group ?? entry.group;
    const label = drafts[itemId]
      ? answers[itemId]
        ? "已确认 · 有草稿"
        : "有草稿"
      : answers[itemId]
        ? "已确认"
        : "待确认";
    item.setAttribute("aria-current", String(itemId === id));
    item.children[1].textContent = group;
    item.children[2].textContent =
      references && !drafts[itemId]
        ? complete(answers[itemId])
          ? "已确认两项"
          : ready(answers[itemId])
            ? "待填成品"
            : "待核原声"
        : label;
  }
  const ids = queue();
  const confirmed = ids.filter((key) => answers[key]).length;
  const total = Object.keys(answers).length;
  $("progress").max = ids.length;
  if (references) {
    const spoken = ids.filter((key) => ready(answers[key])).length;
    const final = ids.filter((key) => complete(answers[key])).length;
    $("progress").value = final;
    $("status").textContent = `原声 ${spoken}/${ids.length} · 成品 ${final}/${ids.length}`;
    return;
  }
  $("progress").value = confirmed;
  $("status").textContent =
    scope === "priority"
      ? `优先队列 ${confirmed}/${ids.length} 已确认 · 全部 ${total}/${cases.size}`
      : `全部 ${total}/${cases.size} 已确认`;
}

function buildQueue() {
  const items = queue().map((itemId) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = itemId;
    const number = document.createElement("span");
    number.className = "sample-id";
    number.textContent = itemId;
    const group = document.createElement("span");
    const state = document.createElement("span");
    state.className = "badge";
    button.append(number, group, state);
    row.append(button);
    return row;
  });
  $("samples").replaceChildren(...items);
  updateQueueItems();
}

function showVersions(entry) {
  const reference = frozenReference(answers[id]);
  const frozen = reference && reference.coverage !== "unclear" && !drafts[id];
  $("results").hidden = data.blind || !frozen || data.versions.length === 0;
  $("freeze-hint").hidden = data.blind || frozen || data.versions.length === 0;
  if (data.blind) return;
  $("results").open = false;
  $("versions").replaceChildren();
  // 试听时不把识别文字放进可见界面或无障碍树。点击展开后再把对应样本的结果插入。
  $("results").ontoggle = () => {
    const isOpen = $("results").open;
    $("results-title").textContent = isOpen ? "收起各版本识别结果" : "展开各版本识别结果";
    if (!isOpen) {
      $("versions").replaceChildren();
      return;
    }
    const stage = { asr: "本机识别", final: "最终输出", history: "历史记录" };
    $("versions").replaceChildren(
      ...data.versions.map((version, index) => {
        const result = entry.results[index];
        const card = document.createElement("article");
        card.className = "version";
        const title = document.createElement("h3");
        title.textContent = version.title;
        const meta = document.createElement("p");
        meta.className = "meta";
        meta.textContent = stage[version.stage] ? `${version.name} · ${stage[version.stage]}` : version.name;
        const transcript = document.createElement("p");
        transcript.className = "transcript";
        transcript.textContent = result.error ? "运行失败" : result.text.trim() ? result.text : "（空白）";
        card.append(title, meta, transcript);
        if (result.evidence) {
          const stages = document.createElement("details");
          const label = document.createElement("summary");
          label.textContent = "查看阶段证据";
          stages.append(label);
          for (const [phase, output] of Object.entries(result.evidence.texts ?? {})) {
            const line = document.createElement("p");
            line.textContent = `${phase} · ${output.source ?? "来源未标记"} · ${output.error ? "运行失败" : output.text || "（空白）"}`;
            stages.append(line);
          }
          const delivery = document.createElement("p");
          delivery.textContent = `交付 ${result.evidence.delivery ?? "unknown"} · 粘贴文字 ${result.evidence.texts?.pasted ? "已回读" : "未知"}`;
          stages.append(delivery);
          card.append(stages);
        }
        if (version.hash && version.stage !== "history" && !result.error) addAdjudication(card, version, result.text);
        return card;
      }),
    );
  };
  $("results-title").textContent = "展开各版本识别结果";
}

const toggleSilent = () => {
  const disabled = $("silent").checked || $("coverage").value === "unclear";
  $("answer").disabled = $("terms").disabled = $("add-occurrence").disabled = disabled;
  $("occurrences").hidden = disabled;
  const intendedDisabled = $("intended-silent").checked || $("intended-coverage").value === "unclear";
  $("intended-text").disabled = $("add-intended").disabled = intendedDisabled;
  $("intended-occurrences").hidden = intendedDisabled;
};

function renderOccurrences(list = occurrences, intended = false) {
  $(intended ? "intended-occurrences" : "occurrences").replaceChildren(
    ...list.map((item, index) => {
      const row = document.createElement("div");
      row.className = "toolbar";
      const label = document.createElement("span");
      label.textContent = `${item.standard} [${item.start}, ${item.end}) · ${item.role === "protect" ? "保护词" : "目标词"}`;
      const state = new Option("已确认", "confirmed");
      const stateInput = document.createElement("select");
      stateInput.setAttribute("aria-label", `${item.standard}的标注状态`);
      stateInput.add(new Option("草稿", "draft"));
      stateInput.add(state);
      stateInput.value = item.status;
      stateInput.onchange = () => {
        item.status = stateInput.value;
        recordDraft();
      };
      const aliases = document.createElement("input");
      aliases.type = "text";
      aliases.placeholder = "批准的别名（逗号分隔）";
      aliases.setAttribute("aria-label", `${item.standard}的批准别名`);
      aliases.value = item.aliases.join(", ");
      aliases.onchange = () => {
        item.aliases = splitTerms(aliases.value);
        recordDraft();
      };
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "移除此处";
      remove.onclick = () => {
        list.splice(index, 1);
        renderOccurrences(list, intended);
        recordDraft();
      };
      row.append(label, stateInput, aliases);
      if (intended) {
        const link = document.createElement("select");
        link.setAttribute("aria-label", `关联 ${item.standard} 的录音位置`);
        link.add(new Option("未关联原话", ""));
        for (const source of occurrences.filter(
          (source) => source.standard === item.standard && source.role === item.role,
        ))
          link.add(new Option(`原话位置 ${source.start}`, source.start));
        link.value = item.spokenStart ?? "";
        link.onchange = () => {
          if (link.value) item.spokenStart = Number(link.value);
          else delete item.spokenStart;
          recordDraft();
        };
        row.append(link);
      }
      row.append(remove);
      return row;
    }),
  );
}

function addAdjudication(card, version, text) {
  const answer = version.stage === "final" ? answers[id].intended : answers[id];
  if (!answer?.v2) return;
  const sampleId = id;
  const saved = judgments[version.hash]?.[sampleId] ?? {};
  const insertions = {
    basis: answer.text,
    choices: { ...(saved.$insertions?.basis === answer.text ? saved.$insertions.choices : {}) },
  };
  const decisions = Object.fromEntries(
    answer.v2.occurrences.flatMap((item) => {
      const entry = saved[spanKey(item)];
      return entry?.basis === decisionBasis(answer, item) ? [[spanKey(item), entry]] : [];
    }),
  );
  const confirmation = document.createElement("p");
  confirmation.setAttribute("role", "status");
  const fragment = document.createElement("textarea");
  fragment.readOnly = true;
  fragment.value = text;
  fragment.setAttribute("aria-label", "选取输出中的裁决片段");
  const select = document.createElement("select");
  select.setAttribute("aria-label", "待裁决的术语位置");
  let alignment;
  try {
    alignment = alignTerms(answer.text, text, answer.v2.occurrences, decisions).terms;
  } catch {
    alignment = alignTerms(answer.text, text, answer.v2.occurrences).terms;
  }
  for (const item of alignment.filter(
    (item) => answer.v2.occurrences.find((term) => term.start === item.start).status === "confirmed",
  )) {
    const chosen = item.fragment?.text ?? (item.status === "omission" ? "漏识别" : "待裁决");
    select.add(new Option(`${item.standard} [${item.start}, ${item.end}) · ${chosen}`, spanKey(item)));
  }
  const insertionPanel = document.createElement("div");
  const persist = () => {
    judgments[version.hash] ??= {};
    judgments[version.hash][sampleId] = { ...decisions, $insertions: insertions };
    writeSaved(`${answerKey}-judgments`, judgments);
    savePosition();
    confirmation.textContent = "裁决已记录，可导出供 CLI 重评分。";
  };
  const showInsertions = () => {
    if (answer.v2.coverage !== "complete" || answer.v2.occurrences.some((item) => item.status === "draft")) return;
    let groups;
    try {
      groups = insertionGroups(text, alignTerms(answer.text, text, answer.v2.occurrences, decisions).extra);
    } catch {
      return;
    }
    insertionPanel.replaceChildren(
      ...groups
        .filter((group) => group.canDecide)
        .map((group) => {
          const key = spanKey(group);
          const label = document.createElement("label");
          label.textContent = `额外输出 ${group.text} [${group.start},${group.end})`;
          const verdict = document.createElement("select");
          for (const [text, value] of [
            ["待核", ""],
            ["一个术语", "one"],
            ["每词各一个术语", "separate"],
            ["无需计为术语", "ignore"],
          ])
            verdict.add(new Option(text, value));
          verdict.value = insertions.choices[key] ?? "";
          verdict.onchange = () => {
            if (verdict.value) insertions.choices[key] = verdict.value;
            else delete insertions.choices[key];
            persist();
          };
          label.append(verdict);
          return label;
        }),
    );
  };
  const save = (kind) => {
    const item = answer.v2.occurrences.find((item) => spanKey(item) === select.value);
    const start = fragment.selectionStart;
    const end = fragment.selectionEnd;
    const words = atoms(text);
    if (
      kind === "span" &&
      (!words.some((word) => word.start === start) || !words.some((word) => word.end === end) || start >= end)
    ) {
      confirmation.textContent = "请选中完整的输出片段。";
      return;
    }
    const next = { ...decisions };
    if (kind === "remove") delete next[select.value];
    else next[select.value] = { basis: decisionBasis(answer, item), span: kind === "span" ? { start, end } : null };
    try {
      alignTerms(answer.text, text, answer.v2.occurrences, next);
    } catch {
      confirmation.textContent = "此裁决与其他片段重叠或顺序冲突。";
      return;
    }
    Object.assign(decisions, next);
    if (kind === "remove") delete decisions[select.value];
    persist();
    showInsertions();
  };
  const buttons = [
    ["采用所选输出", "span"],
    ["裁决为漏识别", "omission"],
    ["撤销裁决", "remove"],
  ].map(([label, kind]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => save(kind);
    return button;
  });
  if (select.options.length) card.append(select, fragment, ...buttons);
  showInsertions();
  card.append(insertionPanel, confirmation);
}
let playing = null;
function stopRecording(status = "") {
  playing?.abort();
  playing = null;
  $("stop-recording").disabled = true;
  $("play-recording").textContent = "播放录音";
  $("playback-status").textContent = status;
}

async function playRecording() {
  stopRecording();
  const current = new AbortController();
  playing = current;
  $("stop-recording").disabled = false;
  $("play-recording").textContent = "从头重播";
  $("playback-status").textContent = "正在播放";
  let status = "播放完毕";
  try {
    const result = await fetch("./play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
      signal: current.signal,
    });
    if (!result.ok) status = "播放失败，请重试";
  } catch {
    status = "暂时连不上本机播放器";
  }
  if (playing === current) stopRecording(status);
}

function showSample({ focus = false, message = "" } = {}) {
  const entry = cases.get(id);
  const answer = answers[id];
  const draft = drafts[id];
  const index = queue().indexOf(id);
  $("sample-title").textContent = `录音 ${id}`;
  const duration = Number.isFinite(entry.duration) ? ` · ${entry.duration.toFixed(2)} 秒` : "";
  $("sample-meta").textContent = `${index + 1} / ${queue().length}${duration}`;
  $("group").value = draft?.group ?? answer?.group ?? entry.group;
  $("answer").value = draft?.text ?? answer?.text ?? "";
  $("terms").value = draft?.termInput ?? answer?.terms.join(", ") ?? "";
  $("silent").checked = draft?.silent ?? answer?.silent ?? false;
  $("coverage").value = draft?.coverage ?? answer?.v2?.coverage ?? "";
  $("reason").value = draft?.reason ?? "";
  occurrences = structuredClone(
    draft?.occurrences ?? answer?.v2?.occurrences ?? prefillTerms($("answer").value, splitTerms($("terms").value)),
  );
  const intended = draft?.intended ?? answer?.intended;
  intendedOccurrences = structuredClone(intended?.occurrences ?? intended?.v2?.occurrences ?? []);
  $("intended-text").value = intended?.text ?? "";
  $("intended-silent").checked = intended?.silent ?? false;
  $("intended-coverage").value = intended?.coverage ?? intended?.v2?.coverage ?? "";
  renderOccurrences();
  renderOccurrences(intendedOccurrences, true);
  $("feedback").open = false;
  $("feedback-said").value = answer?.text ?? "";
  $("feedback-wrong").value = $("feedback-symptom").value = $("feedback-problem").value = "";
  $("feedback-status").textContent = "";
  $("audio-error").hidden = true;
  if (data.systemPlayback) {
    stopRecording();
    $("play-recording").disabled = !entry.playback;
    if (!entry.playback) $("playback-status").textContent = "没有可播放的录音";
  } else {
    const original = `audio/${encodeURIComponent(id)}.webm`;
    $("original").href = original;
    $("original").hidden = !entry.playback;
    $("player").src = entry.playback ?? original;
  }
  $("prev").disabled = index === 0;
  $("skip").disabled = queue().length < 2;
  $("remove").disabled = !answer;
  if (answer) $("confirmBtn").textContent = "更新确认并继续";
  else $("confirmBtn").textContent = "确认并继续";
  showVersions(entry);
  toggleSilent();
  updateQueueItems();
  showHint(message);
  showSave();
  if (focus) $("sample-title").focus();
}

function recordDraft() {
  drafts[id] = {
    group: $("group").value,
    text: $("answer").value,
    termInput: $("terms").value,
    silent: $("silent").checked,
    coverage: $("coverage").value,
    reason: $("reason").value,
    occurrences,
    ...(drafts[id]?.previous ? { previous: drafts[id].previous } : {}),
    intended: {
      text: $("intended-text").value,
      silent: $("intended-silent").checked,
      coverage: $("intended-coverage").value,
      occurrences: intendedOccurrences,
    },
  };
  savePosition();
  updateQueueItems();
  showVersions(cases.get(id));
  showHint();
  showSave();
}

function visit(next, options = {}) {
  id = next;
  savePosition();
  showSample(options);
}

$("group").replaceChildren(...GROUPS.map((group) => new Option(group, group)));
if (priority.size) $("scope").add(new Option(`优先校对 · ${priority.size} 条`, "priority"));
$("scope").add(new Option(`全部录音 · ${cases.size} 条`, "all"));
$("scope").value = scope;
$("scope").onchange = () => {
  scope = $("scope").value;
  const ids = queue();
  id = scope === "priority" || !ids.includes(id) ? firstUnconfirmed(ids) : id;
  savePosition();
  buildQueue();
  showSample();
};
$("samples").onclick = (event) => {
  const button = event.target.closest("button[data-id]");
  if (button && button.dataset.id !== id) visit(button.dataset.id);
};
const splitTerms = (text) =>
  text
    .split(/[,，]/)
    .map((term) => term.trim())
    .filter(Boolean);
$("terms").oninput = $("group").onchange = $("reason").oninput = recordDraft;
$("answer").oninput = () => {
  const text = $("answer").value;
  const changed = occurrences.some(
    (item) => text.slice(item.start, item.end) !== item.standard || !termSpan(item, text),
  );
  if (changed) {
    occurrences = [];
    for (const item of intendedOccurrences) delete item.spokenStart;
    renderOccurrences();
    renderOccurrences(intendedOccurrences, true);
  }
  recordDraft();
  if (changed) showHint("答案文字已修改，请重新选择术语位置。");
};
$("coverage").onchange = () => {
  if ($("coverage").value === "unclear") $("silent").checked = false;
  toggleSilent();
  recordDraft();
};
function markSelection(editor, list, role, coverage) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  if (!termSpan({ start, end }, editor.value) || list.some((item) => item.start < end && start < item.end)) {
    showHint("请选中一个完整且尚未标注的英文术语。");
    return;
  }
  list.push({ start, end, standard: editor.value.slice(start, end), role, status: "confirmed", aliases: [] });
  list.sort((a, b) => a.start - b.start);
  if (!coverage.value) coverage.value = "partial";
  renderOccurrences();
  renderOccurrences(intendedOccurrences, true);
  recordDraft();
}
$("add-occurrence").onclick = () => markSelection($("answer"), occurrences, $("term-role").value, $("coverage"));
$("add-intended").onclick = () =>
  markSelection($("intended-text"), intendedOccurrences, $("intended-role").value, $("intended-coverage"));
$("intended-text").oninput = () => {
  const text = $("intended-text").value;
  if (intendedOccurrences.some((item) => text.slice(item.start, item.end) !== item.standard || !termSpan(item, text))) {
    intendedOccurrences = [];
    renderOccurrences(intendedOccurrences, true);
  }
  recordDraft();
};
$("intended-coverage").onchange = $("intended-silent").onchange = () => {
  if ($("intended-coverage").value === "unclear") $("intended-silent").checked = false;
  toggleSilent();
  recordDraft();
};
$("silent").onchange = () => {
  toggleSilent();
  recordDraft();
};
$("player").onerror = () => {
  const player = $("player");
  if (player.src !== $("original").href) {
    player.src = $("original").href;
    return;
  }
  $("audio-error").hidden = false;
};
$("replay").onclick = async () => {
  const player = $("player");
  try {
    player.currentTime = 0;
    await player.play();
  } catch (error) {
    if (error.name !== "AbortError") $("audio-error").hidden = false;
  }
};
$("browser-audio").hidden = Boolean(data.systemPlayback);
$("system-audio").hidden = !data.systemPlayback;
$("play-recording").onclick = playRecording;
$("stop-recording").onclick = () => stopRecording("已停止");
window.addEventListener("pagehide", () => stopRecording());

$("prev").onclick = () => visit(queue()[queue().indexOf(id) - 1], { focus: true });
$("skip").onclick = () => {
  const ids = queue();
  visit(ids[(ids.indexOf(id) + 1) % ids.length], { focus: true });
};
$("remove").onclick = () => {
  if (!answers[id]) return;
  recordDraft();
  drafts[id].previous = answers[id];
  delete answers[id];
  writeSaved(answerKey, answers);
  savePosition();
  showSample({ message: "已撤销确认，填写内容保留为草稿。" });
};

async function freezeAnswer(advance) {
  const frozenId = id;
  const previous = answers[id] ?? drafts[id]?.previous;
  const coverage = $("coverage").value;
  const unclear = coverage === "unclear";
  const silent = $("silent").checked;
  const text = $("answer").value;
  const answer = {
    text: silent || unclear ? "" : coverage ? text : text.trim(),
    terms: silent || unclear ? [] : splitTerms($("terms").value),
    silent,
    group: $("group").value,
  };
  if (coverage) answer.v2 = { coverage, occurrences: silent || unclear ? [] : structuredClone(occurrences) };
  const finalCoverage = $("intended-coverage").value;
  const finalSilent = $("intended-silent").checked;
  const finalText = $("intended-text").value;
  if (finalCoverage || finalSilent || finalText.trim()) {
    answer.intended = {
      text: finalSilent || finalCoverage === "unclear" ? "" : finalText,
      silent: finalSilent,
      terms: [],
      ...(finalCoverage
        ? {
            v2: {
              coverage: finalCoverage,
              occurrences: finalSilent || finalCoverage === "unclear" ? [] : structuredClone(intendedOccurrences),
            },
          }
        : {}),
    };
    const linked = answer.intended.v2?.occurrences.filter((item) => item.spokenStart !== undefined) ?? [];
    if (
      answerIssue(answer.intended) ||
      new Set(linked.map((item) => item.spokenStart)).size !== linked.length ||
      linked.some(
        (item) =>
          !answer.v2?.occurrences.some(
            (source) =>
              source.start === item.spokenStart &&
              source.status === "confirmed" &&
              source.role === item.role &&
              source.standard === item.standard,
          ),
      )
    ) {
      showHint("请检查成品答案、术语和原话位置的关联。");
      return;
    }
  }
  const issue = answerIssue(answer);
  if (issue) {
    showHint(
      {
        text: "请填写标准答案，或勾选没有需要输入的内容。",
        strict: "请检查术语位置、标注状态和别名。",
      }[issue] ?? "旧版重点术语须在答案中出现且不可重复。",
    );
    return;
  }
  if (previous?.v2 && !coverage) {
    showHint("请选择严格标注状态。");
    return;
  }
  if (references && answer.intended && !ready(answer) && ready(answer.intended)) {
    showHint("请先核对原声。听不清时请跳过，或将成品标为无法判断。");
    return;
  }
  const discardHistory = (value) =>
    value?.v2 ? { ...value, v2: { coverage: value.v2.coverage, occurrences: value.v2.occurrences } } : value;
  if (previous && answer.v2 && JSON.stringify(discardHistory(previous)) !== JSON.stringify(answer)) {
    const reason =
      $("reason").value.trim() || (!previous.v2 && previous.text === answer.text ? "补充逐次术语标注" : "");
    if (!reason) {
      showHint("请填写修改原因，再冻结新答案。");
      $("reason").focus();
      return;
    }
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(previous)));
    const digest = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
    answer.v2.revisions = [...(previous.v2?.revisions ?? []), { reason, previous: digest }];
  } else if (previous?.v2?.revisions) {
    answer.v2.revisions = previous.v2.revisions;
  }
  if (id !== frozenId) return;
  answers[id] = structuredClone(answer);
  delete drafts[id];
  writeSaved(answerKey, answers);
  const ids = queue();
  const index = ids.indexOf(id);
  const next =
    advance && [...ids.slice(index + 1), ...ids.slice(0, index)].find((key) => !frozenReference(answers[key]));
  if (next) visit(next, { focus: true });
  else visit(id, { message: "答案已冻结，可以导出。" });
  showSave(true);
}
$("confirmBtn").onclick = () => freezeAnswer(true);
$("freeze").onclick = () => freezeAnswer(false);

function downloadJson(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const download = document.createElement("a");
  download.href = url;
  download.download = name;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
$("exportBtn").onclick = () =>
  downloadJson(references ? "ohaa-references.json" : "ohaa-answers.json", { dataset: data.dataset, answers });
$("export-judgments").onclick = () =>
  downloadJson("ohaa-adjudications.json", { dataset: data.dataset, runs: judgments });
$("export-feedback").onclick = () => {
  const said = $("feedback-said").value.trim();
  if (!said) {
    $("feedback-status").textContent = "请填写当时说出的内容。";
    return;
  }
  downloadJson(`ohaa-feedback-${id}.json`, {
    dataset: data.dataset,
    id,
    problem: $("feedback-problem").value.trim() || "识别错误",
    said,
    wrong: $("feedback-wrong").value.trim(),
    symptom: $("feedback-symptom").value.trim(),
  });
  $("feedback-status").textContent = "反馈已导出，可用本地 feedback 命令归档。";
};
$("restoreBtn").onclick = () => $("restore").click();
$("restore").onchange = async () => {
  const file = $("restore").files[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (imported.dataset !== data.dataset || !containsValidAnswers(imported.answers)) throw Error();
    const workbench = imported.workbench;
    if (
      workbench &&
      (!workbench.drafts ||
        typeof workbench.drafts !== "object" ||
        Array.isArray(workbench.drafts) ||
        !Object.entries(workbench.drafts).every(([key, draft]) => cases.has(key) && validDraft(draft)))
    )
      throw Error();
    if (!confirm("合并导入的校对进度？同一条录音的已确认答案会被替换，当前浏览器里的草稿会保留。")) return;
    answers = { ...answers, ...imported.answers };
    writeSaved(answerKey, answers);
    if (workbench) {
      Object.assign(drafts, { ...workbench.drafts, ...drafts });
      if (workbench.scope === "all" || (workbench.scope === "priority" && priority.size)) scope = workbench.scope;
      if (queue().includes(workbench.id)) id = workbench.id;
      if (!queue().includes(id)) id = firstUnconfirmed(queue());
      $("scope").value = scope;
      buildQueue();
    }
    savePosition();
    showSample({ message: "已导入校对进度。" });
    showSave(true);
  } catch {
    showHint("进度文件不匹配、已损坏或包含无效答案。");
  } finally {
    $("restore").value = "";
  }
};

if (data.blind) {
  $("results").hidden = true;
  $("instructions").textContent = "先听录音，再按实际听到的内容填写。听不清可以跳过。";
}
if (references) {
  document.title = document.querySelector("h1").textContent = "Ohaa 原声与成品参考答案";
  $("instructions").textContent = "盲听后分别填入实际说的话和希望粘贴的文字。两者相同时也要明确填写。听不清可跳过。";
  document.querySelector('label[for="answer"]').textContent = "原声转写";
  $("intended").open = true;
  $("intended-text").placeholder = "保留原意、数字和专名，补齐标点，去掉无意义的重复与语气词";
  $("feedback").hidden = true;
}
buildQueue();
showSample();
