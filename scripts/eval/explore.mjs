import { join, resolve } from "node:path";
import { cards, fileLink, fraction, escapeHtml as h, ms, page, saveDashboard, shellPath, table } from "./dashboard.mjs";
import { tokens } from "./labels.mjs";
import { decodePairs, pairReview } from "./pair-review.mjs";
import { verifySelection } from "./sampling.mjs";

const difference = (a, b) => {
  if (a.error || b.error) return "运行异常";
  if (a.text === b.text) return "原文相同";
  return tokens(a.text).join(" ") === tokens(b.text).join(" ") ? "规范化后相同" : "文字不同";
};

function summarize(rows) {
  const n = (fn) => rows.filter(fn).length;
  const reviewed = rows.filter((r) => r.ratings.every((rating) => rating && rating !== "unknown"));
  const using = (i) => reviewed.filter((r) => r.ratings[i] === "usable");
  return {
    total: rows.length,
    same: n((r) => r.diff === "原文相同"),
    normalized: n((r) => r.diff === "规范化后相同"),
    different: n((r) => r.diff === "文字不同"),
    failed: n((r) => r.diff === "运行异常"),
    reviewed: reviewed.length,
    historyOnly: using(0).filter((r) => r.ratings[1] !== "usable").length,
    replayOnly: using(1).filter((r) => r.ratings[0] !== "usable").length,
    both: using(0).filter((r) => r.ratings[1] === "usable").length,
    neither: reviewed.filter((r) => r.ratings.every((s) => s === "needs-edit")).length,
  };
}

function render({ groups, rows, name }, blind, dir) {
  const { random, slow } = groups;
  const labels = { random: "随机组", issue: "问题组", slow: "其中服务处理慢", polish: "其中润色过半" };
  const entries = Object.entries(groups).filter(([, g]) => g.total);
  const ordered = rows.toSorted((a, b) => (b.serverProcessingMs ?? -1) - (a.serverProcessingMs ?? -1));
  return page({
    title: "历史成品与本机重放",
    eyebrow: "探索性盲听 · 不参与版本准入",
    takeaway:
      "先回听并盲评两份文字，再看哪一份可直接使用。两份结果可能受模型、词典、整理和使用环境共同影响，无法单独证明润色的作用。",
    body: `${cards([
      ["随机组成对盲评", fraction(random.reviewed, random.total), "只计两边均已判断的录音"],
      ["随机组文字不同", fraction(random.different, random.total), "按规范化文本对比"],
      ["慢请求", slow.total, "只统计抽中且有服务计时的录音"],
      ["慢请求文字不同", fraction(slow.different, slow.total), "仍需判断原意和格式"],
    ])}
    <p><a href="${h(blind)}">打开成品盲评</a>　逐条随机展示，完全相同只评一次。首次听评前建议跳过下方明细。</p>
    <h2>成品比较</h2>${table(
      ["范围", "录音", "原文相同", "仅规范化后相同", "文字不同", "异常"],
      entries.map(([k, g]) => [labels[k], g.total, g.same, g.normalized, g.different, g.failed]),
    )}
    <p>规范化忽略大小写、标点等差异，这些差异也可能改变金额、语气或格式。各组有重合，请勿相加。</p>
    <h2>盲评解码</h2>${table(
      ["范围", "已评 / 总数", "仅历史可用", "仅重放可用", "均可用", "均需改"],
      entries.map(([k, g]) => [
        labels[k],
        `${g.reviewed}/${g.total}`,
        ...[g.historyOnly, g.replayOnly, g.both, g.neither].map((v) => (g.reviewed ? v : null)),
      ]),
    )}
    <details><summary>按历史服务耗时排查 · ${rows.length} 条</summary>${table(
      ["编号", "服务处理", "转写", "润色", "成品差异", "已盲评"],
      ordered.map((r) => [
        r.id,
        ms(r.serverProcessingMs),
        ms(r.transcribeMs),
        ms(r.polishMs),
        r.diff,
        r.ratings.every((x) => x && x !== "unknown") ? "是" : "待评",
      ]),
    )}</details>
    <h2>导出后复算</h2><pre>${h(`npm run eval -- explore ${name} --dir ${shellPath(dir)} --pairs /path/to/pair-judgments.json`)}</pre>
    <p>计时为同编号历史日志。重放使用冻结录音和本机策略，两者不作耗时配对。此项没有通过或发布结论。</p>`,
  });
}

export function explore({ dir, data, name, runPath, read, key, hash, opts }) {
  if (!data.sampling) throw Error("历史探索需要 sample 冻结的日常样本");
  const runs = ["history", name].map((id) => read(join(dir, runPath(id))));
  const selected = verifySelection(data, read(join(dir, "sampling-selection.json")), key, runs[0]);
  if (
    runs[1].stage !== "final" ||
    runs[1].route !== "private" ||
    runs[1].field !== "chrome" ||
    runs[1].rows.some((r) => !r.error && r.evidence?.verifiedBy !== "test-field")
  )
    throw Error("请先用 run 名称 --test-field 生成同一批录音的本机成品");
  const review = opts.pairs ? read(opts.pairs) : null;
  const ratings = review ? decodePairs({ dir, data, runs, review, key }) : null;
  const { study, file } = pairReview({ dir, data, runs, key, hash, exploratory: true });
  const versions = runs.map((run) => new Map(run.rows.map((r) => [r.id, r])));
  const rows = data.cases.map(({ id, sources }) => {
    const { serverProcessingMs = null, transcribeMs = null, polishMs = null } = selected.get(id).events ?? {};
    return {
      id,
      sources,
      serverProcessingMs,
      transcribeMs,
      polishMs,
      diff: difference(...versions.map((v) => v.get(id))),
      ratings: ratings?.map((arm) => arm[id].status) ?? [null, null],
    };
  });
  const slow = rows.filter(
    (r) => Number.isFinite(r.serverProcessingMs) && r.serverProcessingMs >= data.sampling.slowMs,
  );
  const groups = {
    random: summarize(rows.filter((r) => r.sources.includes("random"))),
    issue: summarize(rows.filter((r) => r.sources.includes("issue"))),
    slow: summarize(slow),
    polish: summarize(slow.filter((r) => r.polishMs > r.serverProcessingMs / 2)),
  };
  const report = {
    rule: "explore-v1",
    dataset: data.dataset,
    name,
    study,
    rows,
    groups,
    reviewHash: review ? key(review) : null,
  };
  const output = resolve(opts["report-dir"] ?? dir);
  saveDashboard(output, "explore", report, render(report, fileLink(output, file), dir), key);
  console.table(groups);
}
