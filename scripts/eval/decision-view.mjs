import { join } from "node:path";
import { blindRubric } from "./blind-rubric.mjs";
import { cards, fileLink, fraction, escapeHtml as h, ms, page, percent, shellPath, table } from "./dashboard.mjs";
import { metrics } from "./decision-score.mjs";

export const outcomes = {
  stop: ["暂停采用候选", "先修复拦截项。已确认的退步单独保留，即使总体指标有所提升。", "risk"],
  incomplete: ["还缺证据", "先补齐影响判断的评审或配对证据。暂时保留基线。", "review"],
  flat: ["未达到收益目标", "本轮没有证明预设收益。保留基线，优先处理两版都失败的录音。", "review"],
  advance: ["可进入下一轮验证", "本轮主指标达到目标。归档已确认的修复，另行完成候选包固定错例和真实使用验收。", "ok"],
};
const roles = { validation: "主验证", development: "开发", challenge: "专项" };
const stages = {
  asr: "本机转写",
  polisherRaw: "整理回复",
  polished: "整理收尾",
  delivered: "最终交付",
  pasted: "输入框回读",
};
const factors = {
  retry: "复听策略",
  dynamic: "短录音热词筛选",
  vocabulary: "词典",
  model: "识别模型",
  code: "代码 / 构建",
  aliases: "个人纠错",
  route: "识别链路",
  echoProbe: "词典复述复听试算",
  dictationDigits: "听写数字格式",
};
const display = (r) => (r.error ? "（运行失败）" : r.text || "（空白）");
const numbers = (value, metric) => (metric === "latency" ? ms(value) : percent(value));
const pair = (values, format = (x) => x) => values.map(format).join(" → ");
const task = (dir, command) => `npm run eval -- ${command} --dir ${shellPath(dir)}`;
const pValue = (p) => (p === null ? "—" : p < 0.001 ? "< 0.001" : p.toFixed(3));

function directions(rows) {
  const buckets = new Map();
  for (const r of rows)
    for (const [type, tags] of [
      ["拦截", r.harms],
      ["待核", r.pending],
      ["遗留", r.remaining],
      ["改善", r.gains],
    ]) {
      for (const label of tags) {
        const key = `${type} · ${label}`;
        if (!buckets.has(key)) buckets.set(key, { type, label, ids: [] });
        buckets.get(key).ids.push(r.id);
      }
    }
  const order = ["拦截", "待核", "遗留", "改善"];
  return [...buckets.values()].sort(
    (a, b) => order.indexOf(a.type) - order.indexOf(b.type) || b.ids.length - a.ids.length,
  );
}

function guardDraft(row, input, versions) {
  const { ids, labels, labelsPath, runs, dir, data } = input;
  const answer = labels.answers[row.id];
  if (
    !row.guard &&
    (runs[0].stage !== "asr" ||
      !row.harms.length ||
      !row.changed ||
      !labelsPath ||
      !answer ||
      answer.v2?.coverage === "unclear" ||
      versions[1].error)
  )
    return "";
  const { winner, positions = [], configChange } = row.guard ?? {};
  const failed = row.guard ? 1 - winner : 1;
  const assertion = {
    phase: "asr",
    method: "replay",
    ...(positions.length ? { type: "terms-exact", positions } : { type: "text-equals", text: answer.text }),
  };
  const issue = positions.length
    ? `术语位置 ${positions.join(",")}`
    : answer.silent
      ? "无内容误输出"
      : row.echo[failed]
        ? "疑似有序词典复述"
        : "转写原文不符";
  const feedback = {
    dataset: data.dataset,
    id: row.id,
    problem: issue,
    said: answer.silent ? "（人工已确认无可输入内容）" : answer.text,
    wrong: versions[failed].text,
    symptom: row.guard
      ? `配对重放发现，${ids[failed]} 未通过，${ids[winner]} 通过。`
      : `配对重放 ${ids.join(" → ")} 发现${row.harms.join("、")}。需排查，尚无可归档的通过断言。`,
  };
  const name = `ohaa-${data.dataset.slice(0, 8)}-${row.id}`;
  const file = (kind, payload, title) =>
    `<a download="${name}-${kind}.json" href="data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(payload, null, 2))}">${title}</a>`;
  const base = `--dir ${shellPath(dir)} --private-dir /path/to/regression`;
  const build = (i) => {
    const id = runs[i].build ?? runs[i].codeHash;
    return /^[a-f0-9]{64}$/.test(id) ? `replay-${id}` : "REPLAY_ID";
  };
  const first = `npm run eval -- feedback ~/Downloads/${name}-feedback.json ${base}`;
  if (!row.guard) {
    const diagnose = `npm run eval -- incident-diagnose CASE_ID ${ids[failed]} ${base} --labels ${shellPath(labelsPath)} --expected-build ${build(failed)} --provenance replay`;
    return `<details><summary>转为待查问题 · ${h(issue)}</summary>
      <p>重放发现的差异尚无可归档的通过断言。先核实原话，确认后用下面的命令保存反馈并诊断。替换私有库路径，用第一步返回的编号替换 CASE_ID。</p>
      ${file("feedback", feedback, "下载待查问题")}<pre>${h([first, diagnose].join("\n"))}</pre></details>`;
  }
  const commands = [
    first,
    `npm run eval -- incident-archive CASE_ID ~/Downloads/${name}-assertion.json ${base} --labels ${shellPath(labelsPath)} --failure ${ids[1 - winner]} --fix ${ids[winner]} --failure-build ${build(1 - winner)} --fix-build ${build(winner)}${configChange ? ` --config-change ${configChange}` : ""}`,
  ];
  return `<details><summary>可固定为回归错例 · ${h(issue)}</summary>
    <p>已用同一条断言确认失败和通过。${h(ids[winner])} 是本例通过的一侧。此处仅提供草稿，没有写入回归库。</p>
    ${file("feedback", feedback, "下载问题记录")}　${file("assertion", assertion, "下载断言")}
    <p>核对后替换私有库路径，第一步返回的编号填入 CASE_ID。重放标识与打包应用的构建摘要分开记录。</p>
    <pre>${h(commands.join("\n"))}</pre></details>`;
}

function caseDetails(row, input, dir) {
  const file = fileLink(dir, join(input.dir, "audio", `${row.id}.webm`));
  const reference = input.labels.answers[row.id];
  const answer = input.runs[0].stage === "asr" ? reference : reference?.intended;
  const label = row.silent
    ? "（已确认无内容）"
    : !answer || answer.v2?.coverage === "unclear"
      ? "待确认"
      : answer.silent
        ? "（无内容）"
        : answer.text;
  const changes = [...row.harms, ...row.gains, ...row.pending, ...row.remaining];
  const versions = input.runs.map((run) => run.rows.find((r) => r.id === row.id));
  const trace = Object.entries(stages).filter(([name]) => versions.some((v) => v.evidence?.texts?.[name]));
  const issues = row.termChanges.map((t) => `${t.standard} @${t.start} · ${t.from} → ${t.to}`);
  return `<details id="case-${h(input.data.dataset)}-${h(row.id)}" ${row.harms.length || row.gains.length ? "open" : ""}><summary>#${h(row.id)}　${h([...new Set(changes)].join("、") || row.legacy)}　${h(pair(row.times, ms))}</summary>
    <p>${h(row.group)} · ${h(row.sources.join(" / "))} ${Number.isFinite(row.duration) ? `${row.duration.toFixed(1)} 秒` : "时长未知"}</p>
    <audio controls preload="none" src="${h(file)}"></audio>
    ${table(["依据", "文字"], [["参考", label], ...versions.map((r, i) => [input.ids[i], display(r)])])}
    ${row.echo.map((m, i) => (m ? `<p class="risk">${h(input.ids[i])} 按词典顺序连续出现 ${m.matched}/${m.total} 个词，覆盖 ${m.covered}/${m.length} 个规范化文本单元，前面有 ${m.offset} 个单元。请对照录音核实。</p>` : "")).join("")}
    ${versions.some((v) => v.candidate?.risk === "probe_vocabulary_echo") ? "<p>仅在评测中触发额外复听。请继续核对替换结果是否与原话一致。</p>" : ""}
    ${row.edits.every(Number.isFinite) ? `<p>字符编辑数　${pair(row.edits)}</p>` : ""}
    ${
      trace.length
        ? table(
            ["环节", "基线", "候选"],
            [
              ...trace.map(([phase, title]) => [
                title,
                ...versions.map((v) => {
                  const t = v.evidence?.texts?.[phase];
                  return t ? display(t) : "—";
                }),
              ]),
              ["实际粘贴次数", ...versions.map((v) => v.evidence?.pasteCount)],
            ],
          )
        : ""
    }
    ${guardDraft(row, input, versions)}
    ${issues.length ? `<p>${h(issues.join("、"))}</p>` : ""}
    ${row.firstErrors.length ? `<p>可定位术语首错环节　${h(row.firstErrors.map((k) => stages[k]).join("、"))}</p>` : ""}
  </details>`;
}

function burdenTable(data) {
  if (!data) return "";
  const { arms, edits, exposure, valid } = data;
  const { outcomes, reasons, notes } = blindRubric();
  const decimal = (v) => (Number.isFinite(v) ? v.toFixed(2) : "—");
  const per100 = (v) => (Number.isFinite(v) ? (v * 100).toFixed(1) : "—");
  const comparisons = [
    ["多得可用句", data.usable],
    ["少需改字", data.fewerEditsRequired],
    ["少需重说", data.fewerRetries],
  ];
  const tally = (obj, names) =>
    Object.entries(obj)
      .map(([k, n]) => `${names[k]} ${n}`)
      .join("、") || "—";
  return `<h3>真人判断与修改量</h3>
    <p>抽中 ${data.sampled}，排除 ${data.excluded}，双侧已评 ${data.complete}，有效 ${valid}，未评全 ${data.missing}（仅评一侧 ${data.oneSide}）。运行失败 ${data.failed} 条。备注　${h(tally(data.notes, notes))}</p>
    ${table(
      ["有效配对", "基线", "候选"],
      [
        ["单侧已评（含未配对）", ...arms.map((a) => a.rated)],
        ...Object.entries(outcomes).map(([k, label]) => [label, ...arms.map((a) => fraction(a.counts[k], valid))]),
        ["改字但未确认修订", ...arms.map((a) => a.unconfirmed)],
        ["错误原因（可多选）", ...arms.map((a) => tally(a.reasons, reasons))],
        ["可核验的总修改量", ...edits.totals],
        [
          "插入 / 删除 / 替换",
          ...edits.components.map((c) =>
            c.total === null ? "—" : [c.insertions, c.deletions, c.substitutions].join(" / "),
          ),
        ],
        ["平均每句修改量", ...edits.means.map(decimal)],
      ],
    )}
    ${table(
      ["每 100 句", "净变化", "保守 95% 区间", "改善 / 退步 / 持平"],
      comparisons.map(([name, d]) => [
        name,
        per100(d.netRate),
        d.interval95 ? `${per100(d.interval95.low)} 至 ${per100(d.interval95.high)}` : "—",
        valid ? [d.improved, d.worse, d.tie].join(" / ") : "—",
      ]),
    )}
    <p>正数表示该项改善。可用项的退步即原可用变为不可用。区间基于两个不一致方向的精确二项界并作 Bonferroni 校正。改字变成重说也会令改字比例下降，需合看。</p>
    ${
      valid && data.transitions
        ? table(
            ["基线 ↓　候选 →", ...Object.values(outcomes)],
            Object.entries(outcomes).map(([from, label]) => [
              label,
              ...Object.keys(outcomes).map((to) => data.transitions[from][to]),
            ]),
          )
        : ""
    }
    ${exposure ? `<p>真人明确说过学习词的有效配对 ${exposure.paired} 条。未标注不等于没说过。</p>` : ""}
    <p>两侧修改量均已知 ${edits.pairs} 对，占有效对 ${percent(edits.coverage)}。总计减少 ${edits.reduction ?? "—"}，每句减少 ${decimal(edits.meanReduction)}。含重说的 ${edits.omittedForRetry} 对和另有修订未确认的 ${edits.omittedForUnconfirmed} 对不计，困难句可能缺失，不能外推到全部听写。</p>
    <p>原样可用计零。按可见字符计算最少编辑次数，保留空格、大小写和标点。分项采用一条最短编辑路径，不能据此推算按键或用时。</p>`;
}

function cohort(set, input, dir, policy) {
  const { metric, strict } = policy;
  const s = set.summary;
  const rank = (r) =>
    r.harms.length
      ? 0
      : r.changed && r.pending.length
        ? 1
        : r.gains.length
          ? 2
          : r.changed
            ? 3
            : r.remaining.length
              ? 4
              : 5;
  const queue = set.rows.filter((r) => rank(r) < 5 || r.pending.length).sort((a, b) => rank(a) - rank(b));
  const first = queue
    .slice(0, 20)
    .map((r) => r.id)
    .join(",");
  const final = input.runs[0].stage === "final";
  const batch = input.blindPage;
  const command = batch
    ? task(input.dir, `blind-score --judgments ~/Downloads/ohaa-blind-${batch.binding.slice(0, 12)}.json`)
    : final
      ? task(input.dir, `pair-review ${input.ids.join(" ")}`)
      : task(input.dir, `workbench --blind${first ? ` --first ${first}` : ""}`);
  const usePairs = final && input.singleSet && !input.planPairs;
  const pairSource = input.pairsPath
    ? shellPath(input.pairsPath)
    : batch
      ? '"$LEDGER"'
      : "~/Downloads/pair-judgments.json";
  const replay = input.planPath
    ? `npm run eval -- decide --plan ${shellPath(input.planPath)}${usePairs ? ` --pairs ${pairSource}` : ""} --gate`
    : [
        task(input.dir, `decide ${input.ids.join(" ")}`),
        `--metric ${metric}`,
        strict ? "--strict" : "",
        input.labelsPath ? `--labels ${shellPath(input.labelsPath)}` : final ? "" : "--labels /path/to/answers.json",
        input.judgmentsPath ? `--judgments ${shellPath(input.judgmentsPath)}` : "",
        final ? `--pairs ${pairSource}` : "",
        "--gate",
      ]
        .filter(Boolean)
        .join(" ");
  const groups = Object.entries(set.slices);
  const format = (v) => numbers(v, metric);
  const audit = set.audio;
  const range = s.latency.gainRange;
  const source = set.sampling
    ? `随机 ${set.sampling.random} 条，问题 ${set.sampling.issue} 条，重合 ${set.sampling.overlap} 条。主表只取随机样本。`
    : "";
  return `<h2>${h(set.label)}　<small>${roles[set.role]} · ${h(set.ids.join(" → "))}</small></h2>
    <p>${h(source)}核验录音 ${audit.verified} / ${set.rows.length} 条，重复 ${audit.duplicates.length} 条。主表文本或运行状态变化 ${s.changed} 条。</p>
    ${burdenTable(s.burden)}
    ${range ? `<p>重放耗时 P95 降幅 ${ms(s.gain)}，按录音配对重抽 ${range.resamples} 次，95% 区间为 ${ms(range.low)} 至 ${ms(range.high)}。负值表示变慢。</p>` : ""}
    ${table(
      ["指标", "基线", "候选"],
      [
        ["整句匹配率", ...set.legacy.map((r) => percent(r.exact))],
        ["字符错误率", ...set.legacy.map((r) => percent(r.cer))],
        ["人工答案覆盖", ...set.legacy.map((r) => fraction(r.confirmed, r.count))],
        ["失败 / 成功空白", ...set.legacy.map((r) => `${r.failed} / ${r.blank}`)],
        ["无内容误输出", ...s.silence.outputs.map((n) => fraction(n, s.silence.confirmed))],
        ["疑似词典复述 / 可核验", ...s.echo.map(({ detected, checked }) => fraction(detected, checked))],
        ["严格拼写命中", ...set.strict.stats.map((t) => fraction(t.exact.numerator, t.exact.denominator))],
        ["实际复听次数", ...s.retried],
        ["复听累计耗时", ...s.retryMs.map(ms)],
        ["配对 P50", ms(s.latency.before.p50), ms(s.latency.after.p50)],
        ["配对 P95", ms(s.latency.before.p95), ms(s.latency.after.p95)],
        ...(input.runs[0].stage === "final" ? [["粘贴回读一致", ...s.readBack]] : []),
      ],
    )}
    <p>${set.trial ? `分 ${set.trial.rounds} 轮交替重放。成功的重复结果按每条录音的耗时中位数计一次，复听次数和开销累计所有轮次。` : ""}同一批 ${s.latency.count} 条配对计时，逐条候选减基线的中位数为 ${ms(s.latency.pairedDelta.p50)}。全组逐次术语待核 ${set.strict.pending} 条。</p>
    ${
      groups.length > 1
        ? table(
            ["分组", "配对 / 符合条件", "基线 → 候选", "改善", "退步", "需拦截"],
            groups.map(([label, r]) => [
              label,
              `${r.paired}/${r.eligible}`,
              pair([r.before, r.after], format),
              r.wins,
              r.losses,
              r.blocked,
            ]),
          )
        : ""
    }
    ${
      set.profile.length
        ? `<h3>哪些录音还有改进空间</h3>
    ${table(
      ["分组", "有字符差异 / 已确认", "编辑数 · 基线 → 候选", "编辑数最多的编号"],
      set.profile.map((g) => [
        g.label,
        fraction(g.affected, g.confirmed),
        pair(g.edits),
        g.ids.slice(0, 5).join("、") || "—",
      ]),
    )}
    <p>按时长和参考文本用字分别切分，两类分组有重合。字符差异按规范化文本计算，仅含有内容的已确认样本。</p>`
        : ""
    }
    <h3>排查队列</h3>
    ${table(
      ["类型", "原因", "条数", "录音编号（前 12 条）"],
      directions(set.rows).map((r) => [r.type, r.label, r.ids.length, r.ids.slice(0, 12).join("、")]),
    )}
    <p>一条录音可以有多个问题。按优先级回听，先确认原意，再归因。所有编号见同名 JSON。</p>
    ${
      queue.some((r) => r.guard)
        ? `<p>已验证可复现的断言草稿　${queue
            .filter((r) => r.guard)
            .map((r) => `#${h(r.id)}`)
            .join("、")}。展开对应录音即可下载。</p>`
        : ""
    }
    <details><summary>${final ? "成品盲评" : "原声复核"}与复算</summary>
    ${batch ? `<p><a href="${h(fileLink(dir, join(input.dir, "review/index.html")))}">打开合并盲评</a>　导出后先校验。请保留原始文件，分次导出时按实际文件名运行。</p>` : ""}
    <pre>${h(command)}</pre>
    <p>${batch ? (input.pairsPath ? "下方命令复算本次冻结评分。新增评分后，请将 --pairs 的路径改为最新校验结果最后一行。" : "将校验结果最后一行的冻结索引路径赋给 LEDGER，再运行下方命令。") : input.planPath ? (final ? (usePairs ? "导出后用 --pairs 指定本组盲评文件。" : "将导出的盲评文件路径填入实验文件中本组的 pairs 字段，路径相对样本目录。") : "已冻结的原始答案保留不变。若实验尚无答案，请先在本组 labels 字段填写导出路径。") : "导出后替换下方路径，再运行配对判断。"}</p>
    <pre>${h(replay)}</pre></details>
    ${queue.length ? `<details><summary>回听与逐条对照 · ${queue.length} 条</summary>${queue.map((r) => caseDetails(r, input, dir)).join("")}</details>` : ""}
    <details><summary>复现信息与证据摘要</summary><pre>${h(JSON.stringify({ dataset: set.dataset, runHashes: set.runHashes, labelsHash: set.labelsHash, reviewHash: set.reviewHash, judgmentsHash: set.judgmentsHash, configs: set.configs, audio: audit }, null, 2))}</pre></details>`;
}

export function renderDecision(report, inputs, dir) {
  const { sets, policy, decision, stage } = report;
  const { metric } = policy;
  const [title, description, tone] = outcomes[decision.status];
  const main = sets.find((s) => s.role === "validation")?.summary;
  const messages = [...decision.blockers, ...decision.evidence];
  const issues = sets.reduce((n, s) => n + s.rows.filter((r) => r.harms.length).length, 0);
  const format = (v) => numbers(v, metric);
  const focus = sets[0].changed.map((k) => factors[k]).join("、");
  const takeaway = `${description} ${stage === "asr" ? "本轮只比较本机转写，无法证明最终成品可直接用。" : "成品盲评和受控回读不能代替日常使用结果。"}`;
  return page({
    title,
    eyebrow: `${stages[stage]} · ${focus || "因素待核"} · ${[...new Set(sets.flatMap((s) => s.configs.map((c) => c.backend ?? "后端待核")))].join(" / ")}`,
    tone,
    takeaway,
    body: `<h2>${h(report.hypothesis)}</h2>
    ${report.vocabularySnapshot ? `<p>词典于 ${h(report.vocabularySnapshot.created)} 冻结，包含 ${report.vocabularySnapshot.total} 个词，其中 ${report.vocabularySnapshot.learned} 个标为自动学习。只有冻结后另录的独立验证样本可用于判断收益。</p>` : ""}
    ${cards([
      [metrics[metric], main ? pair([main.before, main.after], format) : "—", "主验证 · 基线 → 候选"],
      [
        "改善 / 退步",
        main?.paired ? `${main.wins} / ${main.losses}` : "—",
        main ? `持平 ${main.ties} 条 · 待评 ${main.pending} 条` : "缺主验证组",
      ],
      [
        "有效配对",
        main ? `${main.paired} / ${main.eligible}` : "—",
        main ? `双侧符号检验 p ${pValue(main.signP)}` : "缺主验证组",
      ],
      ["质量拦截", `${issues} 条`, "跨组检查 · 每组按录音计数"],
    ])}
    ${messages.length ? `<ul>${messages.map((s) => `<li>${h(s)}</li>`).join("")}</ul>` : ""}
    ${table(
      ["样本集", "用途", "配对 / 符合条件", "基线 → 候选", "改善", "退步", "持平", "待评"],
      sets.map(({ label, role, summary: s }) => [
        label,
        roles[role],
        `${s.paired}/${s.eligible}`,
        pair([s.before, s.after], format),
        s.paired ? s.wins : null,
        s.paired ? s.losses : null,
        s.paired ? s.ties : null,
        s.pending,
      ]),
    )}
    <p>开发和专项结果只作诊断和拦截。主验证组用于判断收益。拦截项同时检查术语、字符、失败、语义与交付证据，可与主指标的改善发生在同一句。</p>
    <details><summary>本轮判断规则</summary>
    <p>连续匹配不少于 5 个词，覆盖至少 70% 的有效词表和 85% 的输出文本单元时，提示疑似词典复述。参考中也有这种朗读时排除。缺少参考时提示回听，不自动断言录音内容。</p>
    ${metric === "latency" ? "<p>双侧符号检验只反映逐条快慢方向。P95 降幅另以配对自助法核对，区间下界须高于零。少量长录音仍可能让区间不稳定。</p>" : ""}
    <p>主指标为${h(metrics[metric])}。至少 ${policy.minPairs} 个有效配对，收益须为正且不低于 ${format(policy.minGain)}。双侧精确符号检验只计算非平局录音，要求改善多于退步且 p ≤ ${policy.alpha}。检验描述配对方向，不能排除选样偏差或反复调参的影响。</p>
    <p>${stage === "asr" ? "计时覆盖解码与转写。" : "计时使用 stopToDelivery，受控重放从开始处理音频算起。"}比较两组共同有计时的成功录音。${policy.maxP95IncreaseMs === null ? "本轮未指定 P95 回退上限。" : `P95 上升上限为 ${ms(policy.maxP95IncreaseMs)}。`}${policy.strict ? "要求严格术语全部确认。" : "逐次术语有证据的退步仍会拦截，缺少逐次标注时无法证明严格拼写通过。"} </p>
    <small>${h(report.rule)} · 实验摘要 ${h(report.planHash)}</small></details>
    ${sets.map((s, i) => cohort(s, inputs[i], dir, policy)).join("")}`,
  });
}
