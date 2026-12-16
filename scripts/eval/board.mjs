import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cards,
  fileLink,
  fraction,
  escapeHtml as h,
  ms,
  page,
  percent,
  saveDashboard,
  shellPath,
  table,
} from "./dashboard.mjs";
import { metrics } from "./decision-score.mjs";
import { outcomes } from "./decision-view.mjs";
import { caseAudio, listIncidents } from "./incidents.mjs";
import { reviewStudy } from "./pair-review.mjs";

const link = (href, title) => (href ? `<a href="${h(href)}">${h(title)}</a>` : "");
const entries = (dir) =>
  existsSync(dir) && lstatSync(dir).isDirectory() ? readdirSync(dir, { withFileTypes: true }) : [];
const plain = (f) => existsSync(f) && lstatSync(f).isFile();
const order = ["stop", "incomplete", "flat", "advance"];
const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
const suite = (r, key) =>
  key(r.rows.map(({ id, version, audioHash }) => [id, version, audioHash]).sort(([a], [b]) => a.localeCompare(b)));

function summarizeDecision({ report: r, href }, blind) {
  const sets = r.sets;
  const primary = sets.find((s) => s.role === "validation");
  const source = primary ?? sets[0];
  const { summary: s } = source;
  const metric = r.policy.metric;
  const score = metric === "latency" ? ms : percent;
  const problems = new Map();
  for (const set of sets)
    for (const row of set.rows) for (const tag of row.harms) problems.set(tag, (problems.get(tag) ?? 0) + 1);
  const blocked = sum(sets, (s) => s.rows.filter((row) => row.harms.length).length);
  const retryDiff = sum(sets, (s) => sum(s.rows, (row) => row.retried[1] - row.retried[0]));
  const changed = sum(sets, (s) => s.rows.filter((row) => row.changed).length);
  const total = sum(sets, (s) => s.rows.length);
  const sample = `${source.label} · ${primary ? "主验证" : "仅诊断"}`;
  const detail = s.paired
    ? [
        `${sample} · ${metrics[metric]} ${score(s.before)} → ${score(s.after)}`,
        `已配对 ${s.paired} / ${s.eligible} 条，改善 ${s.wins} 条，退步 ${s.losses} 条`,
      ]
    : [`${sample} · ${metrics[metric]}尚无有效配对，${s.pending} 条待评`];
  if (primary && s.eligible < r.policy.minPairs)
    detail.push(`即使全部评完，仍比预设的 ${r.policy.minPairs} 对少 ${r.policy.minPairs - s.eligible} 对`);
  if (s.latency.gainRange) {
    const { low, high } = s.latency.gainRange;
    detail.push(`P95 降幅的 95% 重抽区间为 ${ms(low)} 至 ${ms(high)}`);
  }
  const full = [`全部 ${total} 条中，${changed} 条文字或运行状态变化`];
  const backends = [...new Set(sets.flatMap((set) => set.configs.map((c) => c.backend).filter(Boolean)))];
  if (retryDiff) full.push(`复听${retryDiff > 0 ? "增加" : "减少"} ${Math.abs(retryDiff)} 次`);
  if (blocked) full.push(`拦截 ${blocked} 条`);
  if (r.stage === "final") {
    const readbacks = sum(sets, (s) =>
      sum(s.rows, (row) => row.paste.filter((k, i) => row.emitted?.[i] && k === "verified").length),
    );
    const emitted = sum(sets, (s) => sum(s.rows, (row) => row.emitted?.filter(Boolean).length ?? 0));
    if (emitted) full.push(`两版有输出时回读一致 ${readbacks}/${emitted} 次（仅验证交付文字）`);
  }
  const reasons = [...problems.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} ${v} 条`);
  return {
    href,
    title: r.hypothesis,
    stage: r.stage,
    status: r.decision.status,
    ids: source.ids,
    backends,
    primary: primary?.dataset ?? null,
    blocked,
    total,
    changed,
    detail: `${detail.join("。")}。`,
    overview: `${full.join("，")}。`,
    focus: reasons.join(" · ") || r.decision.blockers[0] || r.decision.evidence[0] || outcomes[r.decision.status][1],
    worst:
      sets
        .flatMap((set) =>
          set.rows
            .filter((row) => row.harms.length && row.edits.every(Number.isFinite) && row.edits[1] > row.edits[0])
            .map((row) => ({
              href: `${href}#case-${set.dataset}-${row.id}`,
              label: set.label,
              id: row.id,
              edits: row.edits,
              delta: row.edits[1] - row.edits[0],
            })),
        )
        .sort((a, b) => b.delta - a.delta)[0] ?? null,
    blind: r.stage === "final" ? sets.map(blind).filter(Boolean) : [],
  };
}

// An extra term can repair every archived case while regressing unrelated utterances.
// Match the actual word lists and replay settings, never just the display names.
function relatedTrials(check, reports) {
  if (!check.addTerms?.length || !check.rows.length) return [];
  return reports.flatMap(({ report: r, href }) => {
    if (
      r.stage !== "asr" ||
      r.vocabularySnapshot?.digest !== check.snapshot.digest ||
      !r.sets.every(
        (set) =>
          set.changed.length === 1 &&
          set.changed[0] === "vocabulary" &&
          check.rows.every((row) =>
            ["current", "proposal"].every((phase, index) => {
              const config = set.configs[index];
              const saved = row.frozenConfig;
              return (
                saved &&
                row[phase]?.vocabularyHash === config.vocabulary &&
                saved.model === config.model &&
                saved.strategy?.retry === config.retry &&
                saved.strategy?.dynamic === config.dynamic &&
                (saved.strategy?.dictationDigits ?? false) === (config.dictationDigits ?? false) &&
                !config.echoProbe &&
                !config.aliases &&
                (saved.outputScript ?? "simplified") === config.outputScript &&
                row[phase].attempts?.every((a) => a.backend === config.backend && a.threads === config.threads)
              );
            }),
          ),
      )
    )
      return [];
    return [
      {
        href,
        total: sum(r.sets, (s) => s.rows.length),
        blocked: sum(r.sets, (s) => s.rows.filter((row) => row.harms.length).length),
        status: r.decision.status,
      },
    ];
  });
}

function readFeedback(root, reports, key) {
  const file = join(root, "incidents.sqlite");
  if (!plain(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const items = listIncidents(db).filter((i) => !i.clip.synthetic);
    const archived = items.filter((i) => i.archived);
    for (const item of archived) caseAudio(db, item);
    const rows = archived.map((i) => ({ id: i.id, version: i.versions[0].version, audioHash: i.clip.digest }));
    const open = items
      .filter((i) => !i.archived && !i.retired?.length)
      .map((item) => {
        caseAudio(db, item);
        const { dataset, sampleId } = item.clip;
        const evidence = reports
          .flatMap(({ report: r, href }) => {
            const set = r.sets.find((s) => s.dataset === dataset);
            const row = set?.rows.find((x) => x.id === sampleId);
            if (!row || (!row.gains.length && !row.harms.length)) return [];
            const action = row.harms.length ? "拦截" : "改善";
            const edits = row.edits.every(Number.isFinite) ? ` · 编辑数 ${row.edits.join(" → ")}` : "";
            return [
              {
                href: `${href}#case-${dataset}-${sampleId}`,
                title: `${set.ids.join(" → ")} · ${action}${edits}`,
                change: Math.abs(row.edits[0] - row.edits[1]),
              },
            ];
          })
          .sort((a, b) => b.change - a.change);
        return { id: item.id, sampleId, label: item.problem, records: item.feedback.length, evidence };
      });
    return { suite: suite({ rows }, key), total: rows.length, open };
  } finally {
    db.close();
  }
}

function collect({ dir, output, read, key }) {
  const roots = [
    dir,
    ...entries(dir)
      .filter((e) => e.isDirectory() && plain(join(dir, e.name, "dataset.json")))
      .map((e) => join(dir, e.name)),
  ];
  const src = new Map();
  for (const root of roots) {
    if (!plain(join(root, "dataset.json"))) continue;
    const data = read(join(root, "dataset.json"));
    if (!Array.isArray(data.cases) || data.dataset !== key(data.cases)) throw Error("样本清单已改变，请重新核验后汇总");
    const locations = src.get(data.dataset) ?? [];
    locations.push(root);
    src.set(data.dataset, locations);
  }
  const locate = (dataset, path) => {
    for (const root of src.get(dataset) ?? []) {
      const file = join(root, path);
      if (plain(file)) return fileLink(output, file);
    }
    return null;
  };
  const blind = (dataset, study) =>
    /^[0-9a-f]{64}$/.test(study) && locate(dataset, `paired-${study.slice(0, 16)}/key.json`)
      ? locate(dataset, `paired-${study.slice(0, 16)}/blind.html`)
      : null;
  const linksFor = (s) => {
    if (s.blindPage) {
      for (const root of src.get(s.dataset) ?? []) {
        const file = join(root, "review", "index.html");
        if (plain(file) && key(readFileSync(file, "utf8")) === s.blindPage.digest)
          return { label: "合并", href: fileLink(output, file) };
      }
      return null;
    }
    const href = blind(
      s.dataset,
      reviewStudy(
        s.dataset,
        s.ids.map((id) => s.runHashes[id]),
        key,
      ),
    );
    return href ? { label: s.label, href } : null;
  };
  const reports = new Map();
  const rejected = [];
  const privateDir = plain(join(dir, "incidents.sqlite")) ? dir : join(dir, "regression");
  const regression = join(privateDir, "reports");
  // Discover only evaluation artifacts in the chosen workspace. Do not recurse into backups or experiment fixtures.
  for (const root of [...roots, ...roots.map((root) => join(root, "decisions")), join(dir, "pulse"), regression]) {
    for (const entry of entries(root)) {
      const match = /^(decision|pulse|daily-report|explore|vocabulary-regression)-([a-f0-9]{16})\.json$/.exec(
        entry.name,
      );
      if (!entry.isFile() || !match) continue;
      const [, kind, id] = match;
      const json = join(root, entry.name);
      const html = json.replace(/\.json$/, ".html");
      try {
        const r = read(json);
        if (!plain(html) || key([r, readFileSync(html, "utf8")]).slice(0, 16) !== id) throw Error();
        if (r.rule !== (kind === "daily-report" ? "daily-v1" : `${kind}-v1`)) throw Error();
        const identity = key([
          kind,
          kind === "decision"
            ? [r.policy, r.sets.map((s) => [s.role, s.dataset, s.runHashes])]
            : kind === "pulse"
              ? r.window
              : kind === "vocabulary-regression"
                ? [r.build.id, r.snapshot.digest, suite(r, key), Boolean(r.deviceDefaults)]
                : kind === "explore"
                  ? r.study
                  : r.binding,
        ]);
        const updated = lstatSync(json).mtimeMs;
        if ((reports.get(identity)?.updated ?? -1) < updated)
          reports.set(identity, { kind, report: r, updated, href: fileLink(output, html) });
      } catch {
        rejected.push(entry.name);
      }
    }
  }
  const list = (kind) => [...reports.values()].filter((r) => r.kind === kind).sort((a, b) => b.updated - a.updated);
  const trials = list("decision");
  const feedback = readFeedback(privateDir, trials, key);
  const decisions = trials
    .map((item) => summarizeDecision(item, linksFor))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const pulse = list("pulse").sort((a, b) => Date.parse(b.report.window.to) - Date.parse(a.report.window.to))[0];
  const daily = list("daily-report")
    .map(({ href, report: r }) => ({
      href,
      dataset: r.dataset,
      window: r.window,
      total: r.total,
      reviewed: r.reviewed,
      ready: r.readyRate,
      bounds: r.readyBounds,
      counts: r.counts,
      blind: locate(r.dataset, "daily-review.html"),
      issues: Object.entries(r.problems)
        .map(([label, ids]) => [label, ids.length])
        .sort((a, b) => b[1] - a[1]),
    }))
    .sort((a, b) => (Date.parse(b.window?.to) || 0) - (Date.parse(a.window?.to) || 0));
  const explore = list("explore").map(({ href, report: r }) => ({
    href,
    name: r.name,
    groups: r.groups,
    blind: blind(r.dataset, r.study),
  }));
  let fixed = null;
  for (const e of entries(regression)
    .filter((e) => e.isFile() && /^regression-[0-9TZ-]+\.json$/.test(e.name))
    .sort((a, b) => b.name.localeCompare(a.name))) {
    const file = join(regression, e.name);
    const r = read(file);
    if (r.synthetic) continue;
    const current = !feedback || feedback.suite === suite(r, key);
    const pass =
      current &&
      r.exitCode === 0 &&
      r.total > 0 &&
      r.total === r.counts.pass &&
      r.rows.length === r.total &&
      r.rows.every((row) => row.outcome.status === "pass" && row.candidate?.build === r.build.id);
    fixed = {
      href: fileLink(output, file),
      version: r.build?.version,
      build: r.build?.id,
      suite: suite(r, key),
      current,
      pass,
      total: r.total,
      counts: r.counts,
      exitCode: r.exitCode,
    };
    break;
  }
  const checks = list("vocabulary-regression");
  const latest = checks[0]?.report;
  const devices = checks
    .filter(
      ({ report: r }) =>
        r.build.id === latest.build.id &&
        r.snapshot.digest === latest.snapshot.digest &&
        suite(r, key) === suite(latest, key),
    )
    .map(({ report: r, href }) => ({
      href,
      version: r.build.version,
      build: r.build.id,
      backend: `${r.deviceDefaults ? "应用默认" : "归档配置"} · ${r.backends?.join(" / ") || "后端未记录"}`,
      counts: r.counts,
      total: r.rows.length,
      sameSuite:
        (!fixed || (fixed.build === r.build.id && fixed.suite === suite(r, key))) &&
        (!feedback || feedback.suite === suite(r, key)),
      snapshot: r.snapshot,
      exitCode: r.exitCode,
      extra: r.addTerms?.length ?? 0,
      related: relatedTrials(r, trials),
      recurred: r.rows
        .filter((x) => x.frozen.status === "pass" && x.current.status === "recurred")
        .map((x) => x.sampleId),
    }))
    .sort(
      (a, b) =>
        b.exitCode - a.exitCode ||
        b.counts.lost - a.counts.lost ||
        Math.max(0, ...b.related.map((t) => t.blocked)) - Math.max(0, ...a.related.map((t) => t.blocked)),
    );
  const drift = devices[0] ?? null;
  if (!pulse && !daily.length && !decisions.length && !explore.length && !fixed && !drift && !feedback?.open.length)
    throw Error("未找到可核验的评测快照，请指定包含 pulse、decisions 或日常评测的目录");
  return {
    rule: "board-v1",
    decisions,
    daily,
    explore,
    fixed,
    drift,
    devices,
    feedback,
    rejected,
    pulse: pulse ? { href: pulse.href, ...pulse.report } : null,
  };
}

const period = (window) =>
  window ? `${window.from.slice(0, 16).replace("T", " ")} 至 ${window.to.slice(0, 16).replace("T", " ")} UTC` : "";
function render({ daily, decisions, pulse, explore, fixed, rejected, drift, devices, feedback }, dir) {
  const today = daily[0];
  const sample = pulse?.current;
  const counts = Object.fromEntries(order.map((k) => [k, decisions.filter((d) => d.status === k).length]));
  const validation = decisions.map((d) => d.primary).filter(Boolean);
  const priority = [];
  if (drift && !drift.sameSuite) priority.push("最新词典验证与固定回归使用了不同的构建或错例集，请用同一批证据重测。");
  if (drift?.counts.lost)
    priority.push(
      `${drift.backend} 的 #${drift.recurred.join("、#")} 在归档词典下通过，换成 ${drift.snapshot.total} 词快照后复发。先查词表变化对识别的影响。`,
    );
  else if (drift?.exitCode) priority.push("完整词典快照下的回归未全部通过，请核对复发和未验证的录音。");
  const blockedProposal = devices.find((d) => d.related.some((t) => t.blocked));
  if (blockedProposal) {
    const trial = blockedProposal.related.find((t) => t.blocked);
    priority.push(
      `暂不采用追加词方案。它在 ${blockedProposal.backend} 通过 ${blockedProposal.counts.proposal}/${blockedProposal.total} 条固定错例，但相同词表的 ${trial.total} 条重放拦下了 ${trial.blocked} 条。`,
    );
  }
  if (fixed && !fixed.current) priority.push("固定错例或断言版本已经改变，之前的验收报告不能覆盖当前回归库。");
  else if (fixed && !fixed.pass) priority.push("固定错例未全部通过，先核对候选包指纹、执行结果与缺失证据。");
  if (feedback?.open.length)
    priority.push(`还有 ${feedback.open.length} 个待查问题。重放有改善时，先确认是否满足原始要求，再固定回归断言。`);
  if (sample?.failed || sample?.pasteIssue)
    priority.push(`先排查 ${sample.failed} 次失败和 ${sample.pasteIssue} 次粘贴异常。`);
  if (sample?.slow) {
    const { polish, transcribe } = sample.slowMajority;
    const focus = polish > sample.slow / 2 ? "润色" : transcribe > sample.slow / 2 ? "转写" : null;
    const n = focus === "润色" ? polish : transcribe;
    priority.push(
      focus
        ? `先查${focus}。${sample.slow} 次服务处理达到 ${pulse.window.slowMs} ms，其中 ${n} 次${focus}耗时过半。用同批录音同时核对速度与成品可用性。`
        : `按耗时拆分 ${sample.slow} 次慢请求，再决定优化哪一步。`,
    );
  }
  if (today?.issues.length)
    priority.push(`随机组已确认的问题里，最多的是${today.issues[0][0]}（${today.issues[0][1]} 条）。先回听这些录音。`);
  if (today && today.reviewed < today.total)
    priority.push(
      `日常随机组还有 ${today.total - today.reviewed} 条待评。优先确认是否要改字或重说，记不清的保留待评。`,
    );
  if (counts.stop) priority.push(`先保留基线。${counts.stop} 项对照出现拦截项，详情页可回听原录音并核对退步。`);
  if (counts.incomplete && !priority.length)
    priority.push(`${counts.incomplete} 项对照尚缺证据。先完成可用的盲评，再核对样本量和独立性。`);
  if (counts.flat && !priority.length) priority.push("方案未达到预设收益。保留基线，核对两版共同出错的录音。");
  if (counts.advance) priority.push("达到目标的方案只进入下一轮验证。保留可复现的错例，用新一批录音验证。");
  if (!priority.length) priority.push("核对当前基线的错误分布，再选一个因素做配对重放。");
  const next = priority.shift();
  const latest = sample?.timings.serverProcessingMs;
  const timeRows = sample
    ? [
        ["本期", sample],
        ["上期", pulse.previous],
      ].map(([label, x]) => [
        label,
        x.total,
        x.failed,
        x.blank,
        fraction(x.slow, x.timings.serverProcessingMs.count),
        ...["serverProcessingMs", "transcribeMs", "polishMs", "stopToDeliveryMs"].map((k) => ms(x.timings[k].p95)),
      ])
    : [];
  return page({
    title: "听写质量与迭代判断",
    eyebrow: period(pulse?.window ?? today?.window) || "本机评测总览",
    tone:
      (fixed && !fixed.pass) || drift?.exitCode || sample?.failed || sample?.pasteIssue || counts.stop
        ? "risk"
        : "review",
    takeaway: next,
    body: `${cards([
      [
        "日常可直接用（已评）",
        today ? percent(today.ready) : "—",
        today
          ? `随机组已评 ${today.reviewed}/${today.total} 条${today.bounds && today.reviewed > 0 && today.reviewed < today.total ? ` · 整组可能为 ${today.bounds.map(percent).join(" 至 ")}` : ""}`
          : "缺日常评分",
      ],
      [
        "服务处理 P95",
        ms(latest?.p95),
        latest
          ? `计时 ${latest.count}/${sample.total} 条 · 上期 ${ms(pulse.previous.timings.serverProcessingMs.p95)}`
          : "缺日常计时",
      ],
      [
        "继续验证 / 实验数",
        decisions.length ? `${counts.advance} / ${decisions.length}` : "—",
        `拦截 ${counts.stop} · 未达标 ${counts.flat} · 待核 ${counts.incomplete}`,
      ],
      drift
        ? [
            "完整快照通过",
            `${drift.counts.current} / ${drift.total}`,
            `${drift.backend} · 归档词典 ${drift.counts.frozen}/${drift.total}`,
          ]
        : [
            "固定错例",
            fixed?.total ? `${fixed.counts.pass} / ${fixed.total}` : "—",
            fixed ? `${fixed.version ?? "版本待核"} · ${fixed.pass ? "已通过" : "未通过"}` : "缺候选包验收",
          ],
    ])}
      ${priority.length ? `<ul>${priority.map((p) => `<li>${h(p)}</li>`).join("")}</ul>` : ""}
      ${
        feedback?.open.length
          ? `<h2>待查问题与复测</h2>${feedback.open
              .map(
                (c) => `<article>
        <h3>#${h(c.sampleId)}　${h(c.label)}</h3><small>${h(c.id)} · ${c.records} 条反馈 · 尚未归入固定错例</small>
        ${c.evidence.map((e) => `<p>${link(e.href, e.title)}</p>`).join("")}
      </article>`,
              )
              .join(
                "",
              )}<p>按同一评测集和录音编号关联，列出有明确变化的实验。每行使用各自的基线和候选，编辑数下降不能证明整句恢复正确。</p>`
          : ""
      }
      ${
        drift
          ? `<h2>词典变化与固定错例　<small>${h(drift.version)}</small></h2>
      ${table(
        ["后端", "归档词典", "不含已学习词", "完整快照", ...(devices.some((d) => d.extra) ? ["追加实验词"] : [])],
        devices.map((d) => [
          d.backend,
          ...["frozen", "withoutLearned", "current", ...(devices.some((d) => d.extra) ? ["proposal"] : [])].map((k) =>
            d.counts[k] === undefined ? "—" : `${d.counts[k]}/${d.total}`,
          ),
        ]),
      )}
      ${devices.map((d) => `<p>${link(d.href, `${d.backend} 的输出和复听记录`)}　${d.related.map((t) => link(t.href, `同词表重放 ${t.total} 条 · ${t.blocked ? `拦截 ${t.blocked} 条` : outcomes[t.status][0]}`)).join("　")}</p>`).join("")}
      ${devices.some((d) => d.related.length) ? "<small>同词表重放按快照、词表、后端、模型与复听策略匹配。它使用工作区代码，和安装包复测分别统计。</small>" : ""}
      <p>表中为固定错例通过数。词典冻结于 ${h(drift.snapshot.created)}。实验结果只用于选方案，不会替换完整快照下的结果。</p>`
          : ""
      }
      ${
        sample
          ? `<h2>日常听写　<small>${link(pulse.href, "查看分段计时与覆盖")}</small></h2>
      ${table(["窗口", "原始听写", "失败", "成功空白", "慢请求 / 计时", "服务 P95", "转写 P95", "润色 P95", "停止至交付 P95"], timeRows)}
      <p>上一等长窗口供排查趋势，无法单独归因版本变化。服务处理不含录音收尾与实机粘贴。</p>`
          : ""
      }
      ${daily
        .map(
          (d) => `<article><b>${link(d.blind, "日常回听评分")}　${link(d.href, "查看评分报告")}</b>
        <p>${h(period(d.window))}　随机组已评 ${d.reviewed}/${d.total} 条。${d.reviewed ? `可直接用 ${d.counts.可直接用} 条，需要改字 ${d.counts.需要改字} 条，需要重说 ${d.counts.需要重说} 条。` : "尚无实际使用判断。"}</p></article>`,
        )
        .join("")}
      ${explore
        .map(
          (e) => `<article><b>${link(e.blind, "盲听历史成品与本机重放")}　${link(e.href, "查看差异与盲评结果")}</b>
        <p>随机 ${e.groups.random.total} 条中，${e.groups.random.different} 条规范化后文字仍有差异，已盲评 ${e.groups.random.reviewed} 条。抽中的慢请求里有 ${e.groups.slow.different}/${e.groups.slow.total} 条文字不同。只作探索，不能把差异算成收益。</p></article>`,
        )
        .join("")}
      ${
        decisions.length
          ? `<h2>方案对照</h2>
      <p>成品盲评请先听录音，完成后再看分组与文字。${new Set(validation).size < validation.length ? "多项实验复用了同一主验证集。样本数不可相加，选定方案后应换新录音复验。" : ""}</p>
      ${decisions
        .map((d) => {
          const [label, , tone] = outcomes[d.status];
          return `<article><small class="${tone}">${label}　/　${d.stage === "asr" ? "转写" : "成品"}　/　${h(d.ids.join(" → "))}　${h(d.backends.join(" / "))}</small>
        <h3>${h(d.title)}</h3><p>${h(d.detail)}<br>${h(d.overview)}</p>
        <p class="${tone}">${h(d.focus)}</p>
        ${d.worst ? `<p>${link(d.worst.href, `编辑数增加最多　${d.worst.label} #${d.worst.id} · ${d.worst.edits.join(" → ")}`)}</p>` : ""}
        ${d.blind.map((b) => link(b.href, `${b.label}盲评`)).join("　")}　${link(d.href, "查看指标和逐条证据 →")}</article>`;
        })
        .join("")}`
          : ""
      }
      ${
        fixed
          ? `<h2>固定错例　<small>${link(fixed.href, "查看候选包原始记录")}</small></h2>
      <p>${h(fixed.version)} · 通过 ${fixed.counts.pass}，复发 ${fixed.counts.recurred}，执行失败 ${fixed.counts.executionFailed}，未核验 ${fixed.counts.unverified}。只覆盖已归档的问题。<br>构建 SHA-256　${h(fixed.build)}</p>`
          : ""
      }
      <details><summary>更新总览与证据范围</summary>
      <p>完成答卷后先在对应报告中按提示复算，再在项目根目录运行以下命令。只汇总当前目录及下一级评测集中的本地报告，每项对照保留最近写出的快照。总览不会自行启动复测或批准发布。</p>
      <pre>${h(`npm run eval -- board --dir ${shellPath(dir)}`)}</pre>
      <small>明细含私人听写内容，保留在本机。</small></details>
      ${rejected.length ? `<p class="risk">${rejected.length} 份报告缺页或内容摘要不符，已排除。请复算后再用。${h(rejected.join("、"))}</p>` : ""}`,
  });
}

export function board({ dir, opts, read, key }) {
  const output = resolve(opts["report-dir"] ?? dir);
  const report = collect({ dir, output, read, key });
  saveDashboard(output, "board", report, render(report, dir), key);
  console.log(
    `${report.decisions.length} 项对照 · ${report.daily.length} 组日常评分 · ${report.explore.length} 组历史探索`,
  );
  if (report.rejected.length) console.warn(`已跳过 ${report.rejected.length} 份无法核验的报告`);
}
