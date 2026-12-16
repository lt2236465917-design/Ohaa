// Embedded in the existing offline product-review shell. No network, microphone or app permissions.
export function renderBlind(rubric) {
  const $ = (selector) => document.querySelector(selector);
  const { sheet, audio } = JSON.parse($("#data").textContent);
  const { outcomes, reasons, notes, blank, merge, validate } = rubric;
  const cache = `ohaa-review-${sheet.binding}`;
  const batch = sheet.binding.slice(0, 12);
  document.title = `Ohaa · ${sheet.rows.length} 段盲评 · ${batch}`;
  const progress = $("#progress"),
    hint = $("#hint"),
    main = $("main");
  const add = (parent, tag, text, cls) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    parent.append(el);
    return el;
  };
  function button(parent, title, action, cls) {
    const el = add(parent, "button", title, cls);
    el.type = "button";
    el.onclick = action;
    return el;
  }
  add(
    document.head,
    "style",
    [
      "body{max-width:59rem;margin:1.2rem auto 3rem}h1{font-size:1.55rem}#help{font-size:.94rem;margin:.2rem 0}nav{padding:.6rem 0}button{font-size:.91rem;font-weight:530;min-height:37px}button:hover:not(:disabled){border-color:var(--accent)}button:disabled{opacity:.47;cursor:default}",
      ".line{display:flex;flex-wrap:wrap;align-items:center;gap:.45rem}.between{justify-content:space-between}.track{height:4px;background:var(--line);border-radius:2px;margin:.55rem 0 .25rem}.fill{height:100%;background:var(--accent);border-radius:inherit}",
      "#hint{display:block;min-height:1.4em}#hint[data-warn=yes]{color:light-dark(#9d3418,#ffb998)}.line b{font-size:.92rem}.mini{font-size:.84rem;color:var(--sub)}.clip{margin:.8rem 0 .4rem}.clip select{font-size:.9rem;margin:0}",
      "audio{margin:.5rem 0}section{margin:.7rem 0;padding:.8rem 1rem;min-width:0}section.active{border-color:var(--accent);box-shadow:inset 3px 0 var(--accent)}.output{margin:.2rem 0 .65rem;font-size:1.12rem;background:transparent;padding:0;color:var(--ink);white-space:break-spaces;unicode-bidi:plaintext}",
      ".activeText{color:var(--accent);font-weight:620}.picked,.primary{background:var(--accent);color:var(--panel);border-color:var(--accent)}.pill{border-radius:22px;font-size:.84rem;min-height:30px;padding:.15rem .6rem}.muted{color:var(--sub);font-size:.84rem;margin-left:auto;border-color:transparent;background:transparent}",
      ".editor{margin-top:.8rem}.why{margin:.65rem 0 .25rem}.why>span{font-size:.85rem;color:var(--sub)}label{font-size:.92rem}textarea{display:block;box-sizing:border-box;margin:.35rem 0 .5rem;padding:.55rem .7rem;resize:vertical;width:100%;min-height:5rem;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:.5rem}",
      ".actions{padding:.65rem 0;border-top:1px solid var(--line);margin-top:.75rem}details,summary{color:var(--sub);font-size:.86rem}summary{cursor:pointer}.audioHint{padding:1rem 0;color:var(--sub)}.kbd{font-size:.82rem;margin:.6rem 0}#names{margin:0;width:100%}.pad{margin:.3rem 0 .6rem}#listen{padding:.34rem .9rem}",
      ".sound{margin:0 0 .65rem}.sound summary,.sound a{color:var(--accent)}.sound p{margin:.4rem 0}.batch{white-space:nowrap;font-variant-numeric:tabular-nums}#hint{overflow-wrap:anywhere}",
      "@media(max-width:580px){body{padding:0 .7rem;margin:.6rem auto}h1{font-size:1.3rem}nav{position:static}.bar{gap:.4rem}#progress{flex-basis:100%}section{padding:.65rem}.muted{margin-left:0}.line{gap:.36rem}button{padding:.26rem .42rem}}",
    ].join("\n"),
  );
  $("h1").textContent = "这份听写能直接用吗？";
  $("#help").textContent =
    "听完再评，相同文字只评一次。能直接发就选「可直接用」，会手动修就选「需要改字」，会放弃这份文字重新说就选「需要重说」。";
  $("#save").textContent = "导出评分";
  $("#next").textContent = "下一条待评";
  const badge = add(progress.parentElement, "span", `批次 ${batch}`, "mini batch");
  progress.after(badge);
  const track = document.createElement("div");
  track.className = "track";
  hint.before(track);
  const fill = add(track, "div", undefined, "fill");
  hint.setAttribute("role", "status");
  const say = (message, warn = false) => {
    hint.textContent = message;
    hint.dataset.warn = warn ? "yes" : "no";
  };
  let rows = blank(sheet),
    index = 0,
    focus = 0,
    drafts = {},
    stored = true,
    stale = false,
    last = null;
  const complete = (row) => row.choices.every((c) => c.outcome);
  function refresh() {
    const done = rows.filter(complete).length;
    const partial = rows.filter((r) => r.choices.some((c) => c.outcome) && r.choices.some((c) => !c.outcome)).length;
    progress.textContent = `已评 ${done} / ${rows.length}${partial ? ` · 部分评完 ${partial}` : ""}`;
    fill.style.width = `${(100 * done) / rows.length}%`;
    $("#next").disabled = done === rows.length;
    $("#save").textContent = done === rows.length ? "全部评完 · 导出评分" : "导出评分";
  }
  function save() {
    refresh();
    if (stored && !stale) {
      try {
        if (localStorage.getItem(cache) !== last) stale = true;
        else {
          last = JSON.stringify({ rows, index, focus, drafts });
          localStorage.setItem(cache, last);
        }
      } catch {
        stored = false;
      }
    }
    if (stale) say("另一个页面改过进度。本页暂停暂存，请先导出，再刷新合并。", true);
    else if (!stored) say("浏览器无法暂存，请在离开前导出。", true);
    else say("进度仅存于这个浏览器。可分次完成，最后导出一次。");
  }
  try {
    last = localStorage.getItem(cache);
    if (last !== null) {
      const prior = JSON.parse(last);
      validate(sheet, prior.rows);
      if (
        !Number.isInteger(prior.index) ||
        !sheet.rows[prior.index] ||
        !Number.isInteger(prior.focus) ||
        !sheet.rows[prior.index].choices[prior.focus] ||
        !prior.drafts ||
        Object.values(prior.drafts).some((v) => typeof v !== "string")
      )
        throw Error();
      ({ rows, index, focus, drafts } = prior);
    }
  } catch {
    stored = false;
  }
  const playerLine = add(main, "div", undefined, "clip line between");
  const position = add(playerLine, "select");
  position.setAttribute("aria-label", "跳到录音");
  const listen = button(playerLine, "播放原音", () => toggle(), "primary");
  listen.id = "listen";
  const mark = add(playerLine, "select");
  mark.setAttribute("aria-label", "跳过原因或确认无内容");
  for (const [k, v] of [["", "跳过原因 / 无内容"], ...Object.entries(notes)]) add(mark, "option", v).value = k;
  const player = add(main, "audio");
  player.controls = true;
  player.preload = "metadata";
  const sound = add(main, "details", undefined, "sound");
  add(sound, "summary", "听不到声音？");
  add(
    sound,
    "p",
    "轻声录音已适度放大。先检查播放器、标签页和系统输出设备。仍然无声时，导出进度，用 Chrome 打开原目录的 index.html，再导入同一批次的评分。",
  );
  const separate = add(sound, "a", "在新标签页试听本段 WAV");
  separate.target = "_blank";
  separate.rel = "noopener";
  const banner = add(main, "div", undefined, "audioHint");
  const list = add(main, "div");
  const spell = add(main, "details", undefined, "pad");
  add(spell, "summary", "可选 · 补记这段录音里听到的专名");
  const termLabel = add(spell, "label", "只填确定听到的名称，多个名称用顿号分开");
  const names = add(termLabel, "input");
  names.id = "names";
  names.maxLength = 500;
  names.autocomplete = "off";
  names.spellcheck = false;
  names.oninput = () => {
    rows[index].terms = names.value;
    save();
  };
  const footer = add(main, "div", undefined, "line between actions");
  const prev = button(footer, "← 上一段", () => move(index - 1));
  const prevChoice = button(footer, "切换成品 ↓", () => selectChoice((focus + 1) % rows[index].choices.length));
  const forward = button(footer, "下一段 →", () => advance(), "primary");
  add(main, "p", "空格 播放或暂停　1 直接用　2 改字　3 重说　↑ ↓ 切换成品　← → 切换录音", "kbd");
  add(main, "small", "可直接用须保留原意、专名、数字和否定。无法判断请留空。录音和导出都留在本机。");
  let silentPlayback = false;
  const quiet = () => player.muted || player.volume === 0;
  function audioWarning(message) {
    sound.open = true;
    say(message, true);
  }
  function toggle() {
    if (!player.paused) {
      player.pause();
      return;
    }
    if (player.ended) player.currentTime = 0;
    const src = player.src;
    player.play().catch((error) => {
      if (player.src === src && error.name !== "AbortError")
        audioWarning("暂时无法播放，请检查试听文件或换用 Chrome。");
    });
  }
  player.onvolumechange = () => {
    if (quiet() && !player.paused) {
      silentPlayback = true;
      audioWarning("播放器已静音，请恢复音量后从头播放。");
    }
  };
  player.onplay = () => {
    if (player.currentTime < 0.05) silentPlayback = false;
    if (quiet()) {
      silentPlayback = true;
      audioWarning("播放器已静音，请恢复音量后从头播放。");
    }
    listen.textContent = "暂停";
  };
  player.onpause = () => {
    listen.textContent = "播放原音";
  };
  player.onerror = () => audioWarning("录音未加载，请检查试听文件是否仍在原目录。");
  player.onended = () => {
    if (player.currentSrc !== player.src || !player.ended) return;
    listen.textContent = "重播原音";
    if (!rows[index].heard) {
      const played = player.played;
      if (
        silentPlayback ||
        quiet() ||
        !played.length ||
        played.start(0) > 0.05 ||
        played.length !== 1 ||
        played.end(0) < player.duration - 0.05
      ) {
        audioWarning("这段还没完整听完，请确认音量后从头重播。");
        return;
      }
      rows[index].heard = true;
      save();
      render();
    }
  };
  function titles() {
    position.replaceChildren();
    for (const [i, row] of rows.entries()) {
      const status = row.choices.every((c) => c.outcome)
        ? " · 已评"
        : row.note
          ? ` · ${notes[row.note]}`
          : row.choices.some((c) => c.outcome)
            ? " · 部分已评"
            : "";
      add(position, "option", `第 ${i + 1} / ${rows.length} 段${status}`).value = i;
    }
    position.value = String(index);
  }
  position.onchange = () => move(Number(position.value));
  mark.onchange = () => {
    const r = rows[index],
      next = mark.value || null;
    try {
      validate(
        sheet,
        rows.map((row, i) => (i === index ? { ...row, note: next } : row)),
      );
    } catch {
      mark.value = r.note ?? "";
      say("请先听完原音，检查已填的专名、判断和修订是否与标记冲突。", true);
      return;
    }
    r.note = next;
    save();
    render();
  };
  function move(i) {
    if (!rows[i]) return;
    player.pause();
    index = i;
    focus = Math.max(
      0,
      rows[i].choices.findIndex((c) => !c.outcome),
    );
    spell.open = false;
    sound.open = false;
    silentPlayback = false;
    separate.href = audio[i];
    player.src = audio[i];
    player.setAttribute("aria-label", `播放第 ${i + 1} 段原音`);
    listen.textContent = "播放原音";
    render();
    save();
    listen.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function nextOpen() {
    for (let step = 1; step <= rows.length; step++) {
      const i = (index + step) % rows.length;
      if (rows[i].choices.some((c) => !c.outcome)) {
        move(i);
        return;
      }
    }
    $("#save").focus();
  }
  function advance() {
    if (index < rows.length - 1) move(index + 1);
    else if (rows.every((r) => r.choices.every((c) => c.outcome))) $("#save").click();
    else nextOpen();
  }
  $("#next").onclick = nextOpen;
  function highlight() {
    for (const [i, card] of [...list.children].entries()) {
      card.classList.toggle("active", i === focus);
      card.querySelector("b").textContent = label(i) + (i === focus ? " · 当前" : "");
    }
  }
  function selectChoice(i) {
    if (!rows[index].choices[i]) return;
    focus = i;
    highlight();
    save();
    list.children[i]?.scrollIntoView({ block: "nearest" });
  }
  const label = (i) => (rows[index].choices.length === 1 ? "成品" : `成品 ${String.fromCharCode(65 + i)}`);
  function rate(i, outcome) {
    const r = rows[index],
      choice = r.choices[i],
      candidate = sheet.rows[index].choices[i];
    if (!r.heard || r.note === "ineligible") {
      say("请先听完这段原音。练习或重复录音无需评分。", true);
      return;
    }
    if (
      (candidate.error && outcome && outcome !== "retry") ||
      (outcome === "usable" && r.note === "silent" && candidate.text)
    ) {
      say("这份成品与当前判断不符，请核对。", true);
      return;
    }
    if (choice.outcome !== outcome) {
      if (outcome !== "edit" && choice.revision !== null) {
        drafts[choice.ref] = choice.revision;
        choice.revision = null;
      }
      if (!["edit", "retry"].includes(outcome)) choice.reasons = [];
      choice.outcome = outcome;
    }
    if (outcome && r.note !== "silent" && r.choices.every((c) => c.outcome)) r.note = null;
    focus = i;
    if (outcome === "usable") {
      const next = r.choices.findIndex((c) => c.outcome === null);
      if (next !== -1) focus = next;
    }
    render();
    save();
  }
  function render() {
    const row = rows[index];
    titles();
    mark.value = row.note ?? "";
    mark.querySelector('[value="silent"]').disabled = !row.heard;
    prev.disabled = index === 0;
    forward.textContent =
      index < rows.length - 1
        ? "下一段 →"
        : rows.every((r) => r.choices.every((c) => c.outcome))
          ? "导出评分"
          : "返回待评";
    names.value = row.terms;
    const show = row.heard && row.note !== "ineligible";
    spell.hidden = !show || row.note === "silent";
    prevChoice.hidden = !show || row.choices.length === 1;
    banner.hidden = show;
    banner.textContent =
      row.note === "ineligible" ? "已标记为非日常录音，保留记录，不计分。" : "播放完原音后显示文字。听不清可以跳过。";
    list.replaceChildren();
    if (!show) return;
    for (const [i, choice] of row.choices.entries()) {
      const source = sheet.rows[index].choices[i];
      const card = add(list, "section");
      card.onfocusin = () => {
        if (focus !== i) {
          focus = i;
          highlight();
        }
      };
      const top = add(card, "div", undefined, "line between");
      add(top, "b", label(i), "activeText");
      add(top, "span", outcomes[choice.outcome] ?? "未评", "mini");
      add(card, "p", source.error ? "（没有生成成品）" : source.text || "（没有文字）", "output");
      const bar = add(card, "div", undefined, "line");
      for (const [k, v] of Object.entries(outcomes)) {
        const el = button(bar, v, () => rate(i, k), choice.outcome === k ? "picked" : "");
        el.setAttribute("aria-pressed", String(choice.outcome === k));
        el.disabled =
          (source.error && k !== "retry") || Boolean(k === "usable" && row.note === "silent" && source.text);
      }
      if (choice.outcome) button(bar, "清除判断", () => rate(i, null), "muted");
      if (!["edit", "retry"].includes(choice.outcome)) continue;
      const why = add(card, "div", undefined, "line why");
      add(why, "span", "原因可多选");
      for (const [k, v] of Object.entries(reasons)) {
        const el = button(
          why,
          v,
          () => {
            choice.reasons = choice.reasons.includes(k)
              ? choice.reasons.filter((s) => s !== k)
              : [...choice.reasons, k];
            el.classList.toggle("picked", choice.reasons.includes(k));
            el.setAttribute("aria-pressed", String(choice.reasons.includes(k)));
            save();
          },
          `pill${choice.reasons.includes(k) ? " picked" : ""}`,
        );
        el.setAttribute("aria-pressed", String(choice.reasons.includes(k)));
      }
      if (choice.outcome !== "edit") continue;
      const area = add(card, "div", undefined, "editor");
      const wrap = add(area, "label", "可选 · 改成你愿意直接使用的文字");
      const text = add(wrap, "textarea");
      text.rows = 2;
      text.spellcheck = false;
      text.autocomplete = "off";
      text.value = choice.revision ?? drafts[choice.ref] ?? source.text;
      const line = add(area, "div", undefined, "line");
      const confirm = button(line, "确认修订", () => {
        if (text.value === source.text || (!text.value.trim() && row.note !== "silent")) {
          say("请改好文字再确认。若要删空，先标记「确认无输入内容」。", true);
          return;
        }
        choice.revision = text.value;
        delete drafts[choice.ref];
        updateEditor();
        save();
      });
      const state = add(line, "span", undefined, "mini");
      function updateEditor() {
        confirm.disabled = choice.revision !== null;
        confirm.textContent = choice.revision !== null ? "已确认修订" : "确认修订";
        state.textContent = choice.revision !== null ? "再编辑需重新确认" : "未确认不计算修改量";
      }
      text.oninput = () => {
        drafts[choice.ref] = text.value;
        choice.revision = null;
        updateEditor();
        save();
      };
      text.onkeydown = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          confirm.click();
        }
      };
      updateEditor();
    }
    highlight();
  }
  window.addEventListener("keydown", (e) => {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.repeat ||
      e.target.matches("textarea,input,select")
    )
      return;
    if (e.key === " " && !e.target.matches("button,summary,audio")) toggle();
    else if (e.key === "ArrowLeft" && e.target !== player) move(index - 1);
    else if (e.key === "ArrowRight" && e.target !== player) move(index + 1);
    else if (["ArrowUp", "ArrowDown"].includes(e.key) && e.target !== player) {
      const n = rows[index].choices.length;
      selectChoice((focus + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (["1", "2", "3"].includes(e.key)) rate(focus, ["usable", "edit", "retry"][Number(e.key) - 1]);
    else return;
    e.preventDefault();
  });
  async function sign(body, transfer = sheet.transfer) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(transfer), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]);
    const bytes = await crypto.subtle.sign("HMAC", key, enc.encode(JSON.stringify(body)));
    return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
  }
  $("#save").onclick = async () => {
    try {
      const body = { kind: sheet.kind, binding: sheet.binding, rows: structuredClone(rows) };
      validate(sheet, body.rows);
      const done = body.rows.filter(complete).length;
      const total = body.rows.length;
      const missing = body.rows
        .flatMap((r) => r.choices)
        .filter((c) => c.outcome === "edit" && c.revision === null).length;
      const note = missing ? `有 ${missing} 份改字尚未确认，只计类别。` : "";
      if (
        (done < total || missing) &&
        !window.confirm(`批次 ${batch} 已评 ${done} / ${total} 段。${note}现在导出这份进度吗？`)
      ) {
        say("未导出，原进度保留。");
        return;
      }
      const fileName = `ohaa-blind-${batch}-${done}of${total}.json`;
      const value = { ...body, mac: await sign(body) };
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
      link.href = url;
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      say(`已请求下载 ${fileName} · 已评 ${done} / ${total} 段。${note}请在下载列表中核对批次。`);
    } catch (e) {
      say(`未能导出。请用 Chrome 打开原页面并检查评分。${e.message}`, true);
    }
  };
  $("#restore").onclick = () => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".json,application/json";
    say("请选择本页导出的评分文件。");
    picker.oncancel = () => say("已取消导入，原进度保留。");
    picker.onchange = async () => {
      try {
        if (!picker.files[0]) return;
        say("正在核对批次和评分…");
        const { mac, ...body } = JSON.parse(await picker.files[0].text());
        const parent = sheet.parent && body.binding === sheet.parent.binding ? sheet.parent : null;
        if (
          body.kind !== sheet.kind ||
          (!parent && body.binding !== sheet.binding) ||
          Object.keys(body).sort().join() !== "binding,kind,rows"
        )
          throw Error(`不是这一批的评分，请选择批次 ${batch} 的文件。`);
        if ((await sign(body, parent?.transfer)) !== mac) throw Error("评分文件已改变");
        const incoming = parent ? rubric.expand(sheet, body.rows) : body.rows;
        const merged = merge(sheet, rows, incoming);
        rows = merged;
        render();
        save();
        say("已合并同一批次进度。重复的判断只计一次。");
      } catch (e) {
        say(`导入失败，已保留原进度。${e.message}`, true);
      }
    };
    picker.click();
  };
  const savedFocus = focus;
  move(index);
  focus = savedFocus;
  highlight();
  save();
}
