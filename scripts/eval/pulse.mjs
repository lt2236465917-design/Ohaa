import { createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { cards, distribution, escapeHtml, fraction, ms, page, saveDashboard, table } from "./dashboard.mjs";
import { validateSamplingOptions } from "./sampling.mjs";

const scopes = {
  stopToDeliveryMs: "请求停止到交付完成",
  micReadyMs: "接到开始指令至麦克风就绪",
  serverProcessingMs: "服务处理",
  decodeMs: "音频解码",
  transcribeMs: "转写",
  polishMs: "润色",
  afterProcessingMs: "处理完到交付回执",
  prepareDeliveryMs: "主进程交付准备",
  completeDeliveryMs: "保存与交付",
};
const notices = new Set(["delivery.pasteFailed", "delivery.noAccessibility", "delivery.elevated"]);
const blankReasons = {
  transcript_empty: "转写为空",
  transcript_quiet: "微弱语气音",
  transcript_suspect: "疑似词典复述",
  polisher_no_content: "润色判定无内容",
  polisher_empty: "润色回复为空",
  cleaned_empty: "整理收尾后为空",
  unknown: "缺少原因",
};
const validMs = (value) => (Number.isFinite(value) && value >= 0 ? value : undefined);
const logEvents = new Set([
  "refined",
  "delivered",
  "local_refined",
  "local_transcribed",
  "local_candidate_review",
  "paste_failed",
  "paste_not_permitted",
  "capture_timings",
  "field_verified",
  "field_edit_observed",
]);

// Only an unambiguous audio_id match contributes telemetry. Never ingest log text, paths or provider errors.
export async function observations(home, rows) {
  const file = join(home, "logs/main.log");
  const ids = new Set(rows.map((r) => r.id));
  const byId = new Map();
  const log = { available: existsSync(file), malformed: 0, ambiguous: 0 };
  if (log.available && rows.length) {
    const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
    for await (const line of lines) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        log.malformed++;
        continue;
      }
      if (!ids.has(row?.audio_id) || !logEvents.has(row.event)) continue;
      const events = byId.get(row.audio_id) ?? new Map();
      const event = row.event === "local_transcribed" ? "local_refined" : row.event;
      if (events.has(event)) {
        events.set(event, null);
        log.ambiguous++;
      } else events.set(event, row);
      byId.set(row.audio_id, events);
    }
  }
  const results = new Map();
  for (const { id, status } of rows) {
    const events = byId.get(id);
    if (!events || status !== "completed") continue;
    const refined = events.get("refined");
    if (refined && refined.task !== "dictate") continue;
    const local = events.get("local_refined");
    const delivered = events.get("delivered");
    const retry = events.get("local_candidate_review");
    const capture = events.get("capture_timings");
    const pasteIssue = Boolean(
      events.get("paste_failed") || events.get("paste_not_permitted") || notices.has(delivered?.notice?.key),
    );
    const verified =
      delivered && !pasteIssue && !delivered.notice && delivered.text_length > 0 && events.get("field_verified");
    const observation = {
      blankReason: Object.hasOwn(blankReasons, refined?.result_reason) ? refined.result_reason : undefined,
      fieldVerified: verified ? true : undefined,
      fieldEdit: verified && events.get("field_edit_observed") ? true : undefined,
      micReadyMs: validMs(capture?.micReady),
      stopToDeliveryMs:
        delivered && validMs(capture?.stopRequested) !== undefined && validMs(capture?.deliveryComplete) !== undefined
          ? validMs(capture.deliveryComplete - capture.stopRequested)
          : undefined,
      serverProcessingMs: validMs(refined?.refine_ms),
      decodeMs: validMs(local?.decode_ms),
      transcribeMs: validMs(local?.transcribe_ms),
      polishMs: validMs(local?.polish_ms),
      polishChanged:
        local?.event === "local_refined" &&
        typeof local.polish_changed === "boolean" &&
        validMs(local.polish_ms) !== undefined
          ? local.polish_changed
          : undefined,
      afterProcessingMs: validMs(Date.parse(delivered?.t) - Date.parse(refined?.t)),
      prepareDeliveryMs: validMs(delivered?.prepare_ms),
      completeDeliveryMs: validMs(delivered?.complete_ms),
      retried: typeof retry?.attempted === "boolean" ? retry.attempted : undefined,
      pasteIssue: pasteIssue || undefined,
      deliveryReceipt: delivered ? true : undefined,
    };
    results.set(id, Object.fromEntries(Object.entries(observation).filter(([, v]) => v !== undefined)));
  }
  return { results, log };
}

const buckets = ["≤ 3 秒", "3–15 秒", "≥ 15 秒", "时长未知"];
function bucket(seconds) {
  return !Number.isFinite(seconds) || seconds < 0
    ? buckets[3]
    : seconds <= 3
      ? buckets[0]
      : seconds < 15
        ? buckets[1]
        : buckets[2];
}

function callsForWindow(db, from, to) {
  const fields = [
    "audio_id",
    "provider",
    "purpose",
    "latency_ms",
    "input_tokens",
    "output_tokens",
    "cached_tokens",
    "cost_usd",
  ];
  const schema = new Set(
    db
      .prepare("PRAGMA table_info(model_calls)")
      .all()
      .map((r) => r.name),
  );
  if (!fields.every((k) => schema.has(k))) return null;
  const byId = new Map();
  for (const row of db
    .prepare(`SELECT m.audio_id, m.provider='local' AS local, m.latency_ms, m.input_tokens,
    m.output_tokens, m.cached_tokens, m.cost_usd
    FROM model_calls m JOIN history h ON h.id=m.audio_id
    WHERE h.kind='dictate' AND h.rerun_of IS NULL AND m.purpose='dictation'
    AND julianday(h.created_at)>=julianday(?) AND julianday(h.created_at)<julianday(?)`)
    .iterate(from, to)) {
    if (!byId.has(row.audio_id)) byId.set(row.audio_id, []);
    byId.get(row.audio_id).push(row);
  }
  return byId;
}

function callSummary(items, slowMs) {
  const observed = items.filter((r) => r.calls?.length);
  const all = observed.flatMap((r) => r.calls);
  const known = all.filter((r) => Number.isFinite(r.cost_usd) && r.cost_usd >= 0);
  const paired = observed.flatMap((r) => {
    const others = r.calls.filter((c) => !c.local);
    if (
      !Number.isFinite(r.polishMs) ||
      !Number.isFinite(r.serverProcessingMs) ||
      r.calls.length !== 2 ||
      others.length !== 1
    )
      return [];
    return [{ slow: r.serverProcessingMs >= slowMs, ...others[0] }];
  });
  const subset = (slow) => {
    const group = paired.filter((r) => r.slow === slow);
    const stat = (k) => distribution(group.map((r) => validMs(r[k])));
    return {
      count: group.length,
      latency: stat("latency_ms"),
      input: stat("input_tokens"),
      output: stat("output_tokens"),
      cached: stat("cached_tokens"),
    };
  };
  return {
    covered: observed.length,
    total: all.length,
    priced: known.length,
    costUsd: known.length ? Number(known.reduce((n, c) => n + c.cost_usd, 0).toFixed(9)) : null,
    slow: subset(true),
    regular: subset(false),
  };
}

export function summarizeWindow(rows, timings, slowMs) {
  const items = rows.map((row) => ({ ...row, ...timings.get(row.id) }));
  const summarize = (group) => {
    const count = (f) => group.filter(f).length;
    return {
      total: group.length,
      failed: count((r) => r.status === "failed"),
      blank: count((r) => r.status === "completed" && r.blank),
      rerun: count((r) => r.rerun),
      retried: count((r) => r.retried),
      deliveryReceipt: count((r) => r.deliveryReceipt),
      fieldVerified: count((r) => r.fieldVerified),
      fieldEdit: count((r) => r.fieldEdit),
      pasteIssue: count((r) => r.pasteIssue),
      slow: count((r) => r.serverProcessingMs >= slowMs),
      timings: Object.fromEntries(Object.keys(scopes).map((k) => [k, distribution(group.map((r) => r[k]))])),
    };
  };
  const slow = items.filter((r) => r.serverProcessingMs >= slowMs);
  const polishEffect = (group) => {
    const polishes = group.filter((r) => Number.isFinite(r.polishMs));
    const unchanged = polishes.filter((r) => r.polishChanged === false);
    const changed = polishes.filter((r) => r.polishChanged === true);
    return {
      total: polishes.length,
      compared: unchanged.length + changed.length,
      unchanged: unchanged.length,
      changed: changed.length,
      unchangedMs: unchanged.length ? unchanged.reduce((sum, r) => sum + r.polishMs, 0) : null,
    };
  };
  const heavy = { polish: 0, transcribe: 0, other: 0, unknown: 0 };
  for (const item of slow) {
    if (![item.polishMs, item.transcribeMs].every(Number.isFinite)) heavy.unknown++;
    else if (item.polishMs > item.serverProcessingMs / 2) heavy.polish++;
    else if (item.transcribeMs > item.serverProcessingMs / 2) heavy.transcribe++;
    else heavy.other++;
  }
  return {
    ...summarize(items),
    models: callSummary(items, slowMs),
    polishEffect: { all: polishEffect(items), slow: polishEffect(slow) },
    blankReasons: Object.fromEntries(
      Object.keys(blankReasons).map((reason) => [
        reason,
        items.filter((r) => r.status === "completed" && r.blank && (r.blankReason ?? "unknown") === reason).length,
      ]),
    ),
    slowMajority: heavy,
    byDuration: Object.fromEntries(
      buckets.map((b) => [b, summarize(items.filter((item) => bucket(item.duration) === b))]),
    ),
  };
}

function pulseHtml({ current: c, previous: p, window, log, next }) {
  const values = (s) => [
    s.total,
    fraction(s.failed, s.total),
    fraction(s.blank, s.total),
    s.rerun,
    s.retried,
    s.pasteIssue,
    fraction(s.slow, s.timings.serverProcessingMs.count),
  ];
  const { polish, transcribe, other, unknown } = c.slowMajority;
  const usage = [
    ["本期", c.models],
    ["上期", p.models],
  ];
  const facts = c.timings.serverProcessingMs.count
    ? `${c.slow} 次慢请求中，${polish} 次润色耗时过半，${transcribe} 次转写耗时过半，${other} 次两者均未过半，${unknown} 次缺分段计时。`
    : "缺少与历史编号对应的服务处理计时。";
  const focus =
    c.failed + c.pasteIssue
      ? "先复核失败和粘贴提示，避免文字交付中断。"
      : polish > c.slow / 2
        ? "先对比同一批慢请求的润色耗时和成品可用性。"
        : transcribe > c.slow / 2
          ? "先在相同模型和词典下复测转写耗时。"
          : "先盲听随机组抽查日常可用性，问题组单独复核。";
  return page({
    title: "日常听写观察",
    eyebrow: `${window.from} 至 ${window.to}`,
    tone: c.failed + c.pasteIssue ? "risk" : "review",
    takeaway: c.total ? `${facts} ${focus}` : "本期没有原始听写记录。请核对时间窗。",
    body: `${cards([
      ["原始听写", c.total, `上期 ${p.total} 次 · 不含重跑`],
      ["失败与成功空白", `${c.failed} / ${c.blank}`, "空白需回听确认"],
      [
        "服务处理 P95",
        ms(c.timings.serverProcessingMs.p95),
        `实测 ${c.timings.serverProcessingMs.count} 次 · 上期 ${ms(p.timings.serverProcessingMs.p95)}`,
      ],
      ["交付日志覆盖", fraction(c.deliveryReceipt, c.total), `选区与输入框回读吻合 ${c.fieldVerified} 次`],
    ])}
    <p>上期为 ${escapeHtml(window.previousFrom)} 至 ${escapeHtml(window.from)}。时间取左闭右开区间。两期录音、模型和使用场景可能不同，不能据此归因版本变化。</p>
    <h2>异常与覆盖</h2>${table(
      ["窗口", "总数", "运行失败", "成功空白", "有重跑", "复听事件", "粘贴异常", `服务 ≥ ${window.slowMs} ms`],
      [
        ["本期", ...values(c)],
        ["上期", ...values(p)],
      ],
    )}
    <p>失败、空白以全部原始听写为分母，慢请求以有计时的听写为分母。重跑指历史重新识别，复听指识别器自动复听。日志事件只统计明确记录，未记录不代表成功。</p>
    ${
      c.blank + p.blank
        ? table(
            ["空白原因", "本期", "上期"],
            Object.entries(blankReasons)
              .filter(([k]) => c.blankReasons[k] || p.blankReasons[k])
              .map(([k, label]) => [label, c.blankReasons[k], p.blankReasons[k]]),
          )
        : ""
    }
    <h2>真实输入框证据</h2>${table(
      ["窗口", "交付回执", "已核对选区和粘贴结果", "随后观察到短改字"],
      [
        ["本期", c.deliveryReceipt, c.fieldVerified, c.fieldEdit],
        ["上期", p.deliveryReceipt, p.fieldVerified, p.fieldEdit],
      ],
    )}
    <p>只有开启诊断，且现有词典观察能在同一输入框精确核对选区和粘贴内容时才计数。短改字供抽样回听，可能是主动改写。没有观测到改字不能算可直接用。</p>
    <h2>哪一步耗时最长</h2>${table(
      ["环节", "本期条数", "P50", "P95", "上期条数", "上期 P50", "上期 P95"],
      Object.entries(scopes).map(([k, label]) => [
        label,
        ...[c, p].flatMap((s) => [s.timings[k].count, ms(s.timings[k].p50), ms(s.timings[k].p95)]),
      ]),
    )}
    <p>请求停止到交付完成只取开启诊断且编号一致的实测事件。服务处理包含等待、解码、识别和可能的润色。回执时间为两条日志的时间差。各分位数不能相加，实际输入框内容需另外核对。</p>
    ${
      c.polishEffect.all.total || p.polishEffect.all.total
        ? `<h2>同一次听写中，润色是否改了文字</h2>
      ${table(
        ["分组", "可对比 / 有润色计时", "文字相同", "文字改变", "文字相同时润色总耗时"],
        [
          ["本期", c],
          ["上期", p],
        ].flatMap(([label, value]) =>
          [
            ["全部", value.polishEffect.all],
            ["慢请求", value.polishEffect.slow],
          ]
            .filter(([, x]) => x.total)
            .map(([group, x]) => [
              `${label} · ${group}`,
              fraction(x.compared, x.total),
              x.compared ? x.unchanged : null,
              x.compared ? x.changed : null,
              ms(x.unchangedMs),
            ]),
        ),
      )}
      <p>仅在开启诊断且客户端已请求听写原文时，由应用比较原始转写与个人纠错前的润色结果。只记录是否逐字相同，含标点和空格。历史记录不能补推。相同不代表可事先跳过润色，文字改变也可能有利或有害。</p>`
        : ""
    }
    ${
      c.models.covered + p.models.covered
        ? `<h2>模型调用与慢请求</h2>
    ${table(
      ["窗口", "有调用的听写", "调用次数", "有金额记录", "记录金额合计（美元）"],
      usage.map(([name, x]) => [name, x.covered, x.total, x.priced, x.costUsd?.toFixed(6)]),
    )}
    <p>按原始听写编号关联本机账目。一次听写可以有多次调用。金额只加总有记录的听写调用，不含密钥验证或缓存预热等独立开销。</p>
    ${table(
      ["分组", "已配对", "润色调用 P50", "润色调用 P95", "输入中位数", "缓存中位数", "输出中位数"],
      usage.flatMap(([name, x]) =>
        [
          ["慢请求", x.slow],
          ["其余请求", x.regular],
        ]
          .filter(([, v]) => v.count)
          .map(([label, v]) => [
            `${name} · ${label}`,
            v.count,
            ms(v.latency.p50),
            ms(v.latency.p95),
            v.input.p50,
            v.cached.p50,
            v.output.p50,
          ]),
      ),
    )}
    <p>只比较有服务及润色计时、且能匹配一次本机转写和一次其他模型调用的听写。输入、缓存与输出单位为 token。分组反映共现，不能据此断定慢请求的成因。</p>`
        : ""
    }
    <h2>按录音时长排查</h2>${table(
      ["录音时长", "本期条数", "慢请求 / 有计时", "服务 P95", "上期条数", "慢请求 / 有计时", "服务 P95"],
      buckets
        .filter((k) => c.byDuration[k].total + p.byDuration[k].total)
        .map((k) => [
          k,
          ...[c, p].flatMap((s) => {
            const b = s.byDuration[k];
            return [
              b.total,
              fraction(b.slow, b.timings.serverProcessingMs.count),
              ms(b.timings.serverProcessingMs.p95),
            ];
          }),
        ]),
    )}
    <h2>用原录音复核</h2><p>下面的抽样会在新目录中冻结本期部分录音和历史成品。随机组用于评估，问题组用于定位。保留历史及词典原件。</p>
    <pre>${escapeHtml(next.join("\n"))}</pre>
    <small>主日志${log.available ? "可用" : "缺失"} · 跳过 ${log.malformed} 条格式异常及 ${log.ambiguous} 条重复事件。报告不含听写原文、音频编号或录音。</small>`,
  });
}

export async function pulse({ home, opts, key }) {
  if (Boolean(opts.from) !== Boolean(opts.to)) throw Error("请同时指定 --from 和 --to，或均省略以查看最近 24 小时");
  const now = Date.now();
  const { from, to, slowMs } = validateSamplingOptions({
    from: opts.from ?? new Date(now - 86400000).toISOString(),
    to: opts.to ?? new Date(now).toISOString(),
    seed: "pulse",
    "slow-ms": opts["slow-ms"],
  });
  const previousFrom = new Date(2 * Date.parse(from) - Date.parse(to)).toISOString();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "data/history.db"), { readOnly: true });
  let rows;
  try {
    const calls = callsForWindow(db, previousFrom, to);
    rows = db
      .prepare(`WITH reruns AS (
        SELECT rerun_of, min(julianday(created_at)) AS first_rerun FROM history
        WHERE rerun_of IS NOT NULL GROUP BY rerun_of)
        SELECT h.id, h.status, h.duration, h.created_at, trim(h.refined_text, char(9,10,13,32,12288))='' AS blank,
        first_rerun < CASE WHEN julianday(h.created_at)<julianday(?) THEN julianday(?) ELSE julianday(?) END AS rerun
        FROM history h LEFT JOIN reruns r ON r.rerun_of=h.id WHERE h.kind='dictate' AND h.rerun_of IS NULL
        AND julianday(h.created_at)>=julianday(?) AND julianday(h.created_at)<julianday(?)`)
      .all(from, from, to, previousFrom, to);
    for (const row of rows) row.calls = calls?.get(row.id);
  } finally {
    db.close();
  }
  const { results, log } = await observations(home, rows);
  const current = summarizeWindow(
    rows.filter((r) => Date.parse(r.created_at) >= Date.parse(from)),
    results,
    slowMs,
  );
  const previous = summarizeWindow(
    rows.filter((r) => Date.parse(r.created_at) < Date.parse(from)),
    results,
    slowMs,
  );
  const stamp = key([from, to, slowMs]).slice(0, 10);
  const dir = `.ohaa-eval/sample-${stamp}`;
  const scope = resolve(home) === join(homedir(), ".ohaa") ? "" : " --home '替换为本次数据目录'";
  const next = [
    `npm run eval -- sample --with-logs --from ${from} --to ${to} --slow-ms ${slowMs} --seed ${stamp} --dir ${dir}${scope}`,
    `npm run eval -- daily-review --dir ${dir}`,
    `npm run eval -- review --blind --dir ${dir}`,
  ];
  const report = { rule: "pulse-v1", window: { previousFrom, from, to, slowMs }, log, current, previous, next };
  saveDashboard(opts["report-dir"] ?? ".ohaa-eval/pulse", "pulse", report, pulseHtml(report), key);
  console.log(
    `共 ${current.total} 次，失败 ${current.failed}，成功空白 ${current.blank}，服务处理 P95 ${ms(current.timings.serverProcessingMs.p95)}，慢请求 ${current.slow} 次`,
  );
}
