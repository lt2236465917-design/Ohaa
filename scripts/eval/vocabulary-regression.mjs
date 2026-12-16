import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { candidateRunner, identifyBuild } from "./candidate-build.mjs";
import { cards, escapeHtml as h, page, saveDashboard, table } from "./dashboard.mjs";
import { caseAudio, checkAssertion, fingerprint, listIncidents } from "./incidents.mjs";
import { addTrialTerms, verifySnapshot } from "./vocabulary-snapshot.mjs";

const status = {
  pass: "通过",
  recurred: "复发",
  unverified: "未核验",
  executionFailed: "执行失败",
  unstable: "结果不稳定",
};
const rounds = 3;

// This is a read-only sensitivity check. Changed vocabulary must never create a first-verification record.
async function measureCase({ db, item, snapshot, runner, probe, proposal }) {
  const version = item.versions[0];
  const base = {
    id: item.id,
    sampleId: item.clip.sampleId,
    version: version.version,
    phase: version.assertion.phase,
    audioHash: item.clip.digest,
  };
  const skipped = (reason) => ({
    ...base,
    reason,
    frozen: { status: "unverified" },
    withoutLearned: { status: "unverified" },
    current: { status: "unverified" },
    ...(proposal ? { proposal: { status: "unverified" } } : {}),
    probes: [],
  });
  if (version.assertion.phase !== "asr" || version.assertion.method !== "replay")
    return skipped("需另行提供对应环节的证据");
  const terms = version.configSnapshot?.vocabulary;
  if (!Array.isArray(terms) || fingerprint(terms) !== version.expectedConfig.vocabularyHash)
    return skipped("无法校验冻结词典");
  const audio = caseAudio(db, item);
  const cache = new Map();
  const evaluate = async (vocabulary) => {
    const vocabularyHash = fingerprint(vocabulary);
    if (cache.has(vocabularyHash)) return cache.get(vocabularyHash);
    const config = {
      ...version,
      expectedConfig: { ...version.expectedConfig, vocabularyHash },
      configSnapshot: { ...version.configSnapshot, vocabulary },
    };
    const attempts = [];
    for (let i = 0; i < rounds; i++) {
      try {
        const evidence = await runner.replay(audio, config, item.clip.sampleId);
        const { status, text, checked } = checkAssertion(version.assertion, version.reference, evidence);
        attempts.push({
          status: checked && !checked.length ? "unverified" : status,
          backend: evidence.config.backend,
          threads: evidence.config.threads,
          text,
          retried: evidence.row.candidate?.attempted === true,
        });
      } catch (error) {
        attempts.push({ status: "executionFailed", error: error.name });
      }
    }
    const stable = attempts.every((a) => a.text === attempts[0].text && a.status === attempts[0].status);
    const result = {
      terms: vocabulary.length,
      vocabularyHash,
      attempts,
      status: stable ? attempts[0].status : "unstable",
    };
    cache.set(vocabularyHash, result);
    return result;
  };
  const frozen = await evaluate(terms);
  const current = await evaluate(snapshot.terms);
  const withoutLearned = await evaluate(snapshot.withoutLearned);
  const probes = [];
  if (probe && frozen.status === "pass" && current.status === "recurred") {
    const existing = new Set(terms),
      manual = new Set(snapshot.withoutLearned);
    for (const [index, term] of snapshot.terms.entries()) {
      if (existing.has(term)) continue;
      const check = await evaluate(snapshot.terms.filter((_, i) => i !== index));
      probes.push({
        position: index + 1,
        learned: !manual.has(term),
        status: check.status,
        vocabularyHash: check.vocabularyHash,
      });
    }
  }
  const target =
    version.assertion.type === "terms-exact"
      ? version.reference.v2.occurrences
          .filter((o) => !version.assertion.positions || version.assertion.positions.includes(o.start))
          .map((o) => o.standard)
          .join("、")
      : version.assertion.text;
  return {
    ...base,
    frozenConfig: version.expectedConfig,
    target,
    frozen,
    withoutLearned,
    current,
    probes,
    ...(proposal ? { proposal: await evaluate(proposal) } : {}),
  };
}

function render({ build, snapshot, rows, counts, exitCode, addTerms, deviceDefaults, backends }) {
  const text = (v) =>
    v.attempts?.length
      ? [...new Set(v.attempts.map((r) => (r.text == null ? "未核验" : r.text || "（空）")))].join(" / ")
      : "—";
  const card = (k, title) => [title, `${counts[k]}/${rows.length}`, "固定错例通过数"];
  return page({
    title: "候选包在不同词典下能否守住修复",
    eyebrow: `${build.version} · ${deviceDefaults ? "应用默认后端" : "冻结后端"} ${backends.join(" / ")} · 每个不同配置重放 ${rounds} 次`,
    tone: exitCode === 2 ? "risk" : exitCode === 1 ? "review" : "ok",
    takeaway: counts.lost
      ? `有 ${counts.lost} 条在归档词典下通过，换成完整快照后复发。保留原断言，优先检查这些录音。`
      : exitCode
        ? "存在复发、结果不稳定或覆盖不足，请查看逐条结果。"
        : "归档词典与完整快照下均通过。覆盖范围仅限这些固定错例。",
    body: `${cards([card("frozen", "归档词典"), card("withoutLearned", "不含已学习词"), card("current", "完整快照"), ["快照词数", snapshot.total, `已学习 ${snapshot.learned} 个`]])}
    ${table(
      [
        "录音",
        "断言目标",
        "归档词数",
        "归档词典",
        "不含已学习词",
        "完整快照",
        ...(addTerms.length ? ["追加实验词"] : []),
      ],
      rows.map((r) => [
        r.sampleId,
        r.target === "" ? "无内容应为空" : (r.target ?? r.reason ?? "—"),
        r.frozen.terms,
        status[r.frozen.status],
        status[r.withoutLearned.status],
        status[r.current.status],
        ...(r.proposal ? [status[r.proposal.status]] : []),
      ]),
    )}
    <p>沿用错例冻结的模型、字形和复听策略。${deviceDefaults ? "各词表均由运行库自动选择后端与线程，归档列只复用原词表。" : "后端与线程沿用原配置。"}只切换词表，未启动真实输入流程。两侧内容相同的词表复用同一份重放证据。排除学习词一列只作诊断。</p>
    ${addTerms.length ? `<p>额外对照仅在快照副本中追加 ${h(addTerms.join("、"))}，通过 ${counts.proposal}/${rows.length} 条。这一列用于筛选方案，不会覆盖原快照的失败结果。</p>` : ""}
    ${rows
      .map(
        (r) => `<details ${r.current.status === "pass" ? "" : "open"}><summary>#${h(r.sampleId)} · ${h(r.id)}</summary>
      ${table(
        ["配置", "词数", "转写结果", "触发复听"],
        [
          ["归档", r.frozen],
          ["不含已学习词", r.withoutLearned],
          ["完整快照", r.current],
          ...(r.proposal ? [["追加实验词", r.proposal]] : []),
        ].map(([title, v]) => [
          title,
          v.terms,
          text(v),
          v.attempts ? `${v.attempts.filter((a) => a.retried).length}/${rounds}` : "—",
        ]),
      )}
      ${
        r.probes.length
          ? `<h3>每次只去掉一个新增词</h3>${table(
              ["词典中的位置", "标记为自动学习", "本条结果"],
              r.probes.map((p) => [p.position, p.learned ? "是" : "否", status[p.status]]),
            )}
      <p>位置从 1 开始。去掉一个词也会改变总词数和后续位置。单例恢复不能证明某个词有错，仍需独立对照。</p>`
          : ""
      }
    </details>`,
      )
      .join("")}
    <p>构建 SHA-256　${h(build.id)}<br>词典冻结于 ${h(snapshot.created)}，摘要 ${h(snapshot.digest)}。仅从私有回归库读取，不写入首次通过记录。</p>`,
  });
}

export async function vocabularyRegression({ opts, home, privateDir }) {
  if (!opts.app || !opts["expected-build"] || !opts.snapshot)
    throw Error("请指定 --app、--expected-build 和 --snapshot");
  const snapshot = verifySnapshot(JSON.parse(readFileSync(opts.snapshot, "utf8")), fingerprint);
  const addTerms = opts["add-term"] ?? [];
  const proposal = addTerms.length ? addTrialTerms(snapshot.terms, addTerms) : null;
  const build = await identifyBuild(opts.app);
  if (build.id !== opts["expected-build"]) throw Error("候选包摘要与预期不符");
  const db = new DatabaseSync(join(privateDir, "incidents.sqlite"), { readOnly: true });
  const rows = [];
  let runner;
  try {
    const items = listIncidents(db, true);
    if (!items.length || items.some((i) => i.clip.synthetic)) throw Error("需要非空的真实固定回归集");
    runner = await candidateRunner(build, opts.models ?? join(home, "models"), { deviceDefaults: !!opts.device });
    for (const item of items) rows.push(await measureCase({ db, item, snapshot, runner, probe: opts.probe, proposal }));
  } finally {
    runner?.dispose();
    db.close();
  }
  if ((await identifyBuild(opts.app)).id !== build.id) throw Error("重放过程中应用包已改变");
  const counts = Object.fromEntries(
    ["frozen", "withoutLearned", "current"].map((k) => [k, rows.filter((r) => r[k].status === "pass").length]),
  );
  counts.lost = rows.filter((r) => r.frozen.status === "pass" && r.current.status === "recurred").length;
  if (proposal) counts.proposal = rows.filter((r) => r.proposal.status === "pass").length;
  const exitCode = rows.some((r) => [r.frozen, r.current].some((v) => v.status === "recurred"))
    ? 2
    : counts.frozen < rows.length || counts.current < rows.length
      ? 1
      : 0;
  const report = {
    rule: "vocabulary-regression-v1",
    build: { id: build.id, version: build.version },
    rounds,
    deviceDefaults: !!opts.device,
    backends: [...new Set(rows.flatMap((r) => r.current.attempts?.map((a) => a.backend).filter(Boolean) ?? []))],
    addTerms,
    rows,
    counts,
    exitCode,
    snapshot: {
      digest: snapshot.digest,
      created: snapshot.created,
      total: snapshot.terms.length,
      learned: snapshot.terms.length - snapshot.withoutLearned.length,
    },
  };
  saveDashboard(
    opts["report-dir"] ?? join(privateDir, "reports"),
    "vocabulary-regression",
    report,
    render(report),
    fingerprint,
  );
  console.table(
    rows.map((r) => ({
      编号: r.sampleId,
      归档: status[r.frozen.status],
      排除学习词: status[r.withoutLearned.status],
      完整快照: status[r.current.status],
      ...(r.proposal ? { 追加实验词: status[r.proposal.status] } : {}),
      单词复测: r.probes.length,
    })),
  );
  process.exitCode = exitCode;
}
