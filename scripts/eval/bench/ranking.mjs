const GiB = 2 ** 30;
const tiers = ["light", "pro"];
const modes = ["asr", "hybrid", "offline"];
const criteria = ["asr", "final", "speed", "memory", "stability"];

// Suggested experiment budgets. They do not change which models the app offers.
const base = {
  minCount: 10,
  minRounds: 3,
  maxSwapBytes: GiB / 4,
  maxMemoryFraction: 2 / 3,
};
const defaults = {
  light: {
    ...base,
    weights: { asr: 20, final: 25, speed: 25, memory: 20, stability: 10 },
    maxRssBytes: 6 * GiB,
    maxP95Ms: 2500,
    minMemoryBytes: 16 * GiB,
    maxMemoryBytes: 16 * GiB,
  },
  pro: {
    ...base,
    weights: { asr: 25, final: 35, speed: 20, memory: 10, stability: 10 },
    maxRssBytes: 20 * GiB,
    maxP95Ms: 3500,
    minMemoryBytes: 24 * GiB,
    maxMemoryBytes: null,
  },
};

const positive = (n) => Number.isFinite(n) && n > 0;
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const score = (n) => (Number.isFinite(n) && n >= 0 && n <= 100 ? n : null);
const rounded = (n) => (n == null ? null : Math.round(n * 100) / 100);
const budgetScore = (value, limit) => 100 * Math.max(0, 1 - value / limit);

function checkKeys(input, names) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !names.includes(k))
  ) {
    throw Error("硬件档位评分配置含有无效字段");
  }
}

export function benchmarkPolicy(policy = {}) {
  checkKeys(policy, tiers);
  const result = {};
  for (const tier of tiers) {
    const changes = policy[tier] === undefined ? {} : policy[tier];
    checkKeys(changes, Object.keys(defaults[tier]));
    const rule = { ...defaults[tier], ...changes };
    checkKeys(rule.weights, criteria);
    const weights = criteria.map((name) => rule.weights[name]);
    if (
      weights.some((weight) => score(weight) == null) ||
      Math.abs(weights.reduce((a, b) => a + b, 0) - 100) > 1e-6 ||
      !criteria.some((key) => key !== "final" && rule.weights[key] > 0)
    ) {
      throw Error(`${tier} 需给出五项非负权重，合计 100，原始转写初筛也需有权重`);
    }
    if (
      ![rule.minCount, rule.minRounds, rule.maxRssBytes, rule.minMemoryBytes].every((n) => integer(n) && n > 0) ||
      !(rule.maxMemoryBytes === null || (integer(rule.maxMemoryBytes) && rule.maxMemoryBytes >= rule.minMemoryBytes)) ||
      !positive(rule.maxMemoryFraction) ||
      rule.maxMemoryFraction > 1 ||
      !integer(rule.maxSwapBytes) ||
      !positive(rule.maxP95Ms)
    ) {
      throw Error(`${tier} 样本、轮次、延迟或内存预算无效`);
    }
    result[tier] = { ...rule, weights: { ...rule.weights } };
  }
  return result;
}

function hardwareGaps(host, tier, rule) {
  const chip = /^Apple M(\d+)(?: (Pro|Max|Ultra))?$/i.exec(host.chip);
  if (host.platform !== "darwin" || host.arch !== "arm64" || !chip || !positive(host.memoryBytes)) {
    return ["缺少 Apple Silicon 原生实机记录"];
  }
  const gaps = [];
  if (tier === "light" && (Number(chip[1]) < 2 || chip[2])) gaps.push("需在 M2 或更新的基础芯片上复测轻量版");
  if (tier === "pro" && !chip[2]) gaps.push("需在 Pro、Max 或 Ultra 芯片上复测高性能版");
  if (host.memoryBytes < rule.minMemoryBytes || (rule.maxMemoryBytes && host.memoryBytes > rule.maxMemoryBytes)) {
    gaps.push("本机统一内存不在该档位的验证范围内");
  }
  return gaps;
}

function assess(entry, rule, host, gaps) {
  const { id, count, failures, coldFailures, attempts, unstable } = entry;
  const asrOnly = entry.mode === "asr";
  const reasons = [...gaps, ...(entry.evidenceGaps ?? [])];
  const quality = entry.quality ?? {};
  const { p50, p95 } = entry.latency ?? {};
  const { peakRssBytes, peakPressure, swapDeltaBytes, peakSwapDeltaBytes, incompleteSamples } = entry.resources ?? {};
  const mlxBytes = Math.max(entry.resources?.pairedMlxActiveBytes ?? 0, entry.resources?.mlxPeakBytes ?? 0);
  const measuredBytes = Math.max(peakRssBytes ?? 0, mlxBytes);
  const counts = integer(count) && count > 0 && integer(attempts) && attempts >= count;
  if (!counts || count < rule.minCount || attempts < count * rule.minRounds) reasons.push("独立样本数或热跑轮次不足");
  const valid = counts && integer(failures) && failures <= attempts && integer(unstable) && unstable <= count;
  if (!valid || !integer(coldFailures)) reasons.push("缺少完整的冷热启动及稳定性记录");
  if (failures > 0 || coldFailures > 0) reasons.push("冷启动或热跑存在失败");
  const asr = score(quality.asrScore);
  const final = asrOnly ? null : score(quality.finalScore);
  if (asr == null || quality.asrCount !== count) reasons.push("原声参考答案或原始转写分数不全");
  if (!asrOnly && (final == null || quality.finalCount !== count)) reasons.push("成品参考答案或成品分数不全");
  if (asrOnly) reasons.push("单独转写只用于初筛");
  const timed = positive(p95) && Number.isFinite(p50) && p50 >= 0 && p50 <= p95;
  if (!timed) reasons.push("缺少有效的 P50 和 P95");
  else if (p95 > rule.maxP95Ms) reasons.push("P95 超出建议预算");
  if (!positive(peakRssBytes) || incompleteSamples > 0) reasons.push("进程内存采样不完整");
  else if (
    measuredBytes > rule.maxRssBytes ||
    (positive(host.memoryBytes) && measuredBytes > host.memoryBytes * rule.maxMemoryFraction)
  ) {
    reasons.push(mlxBytes > peakRssBytes ? "MLX 分配量超出建议预算" : "进程合计峰值 RSS 超出建议预算");
  }
  if (!Number.isFinite(swapDeltaBytes)) reasons.push("缺少系统交换区读数");
  else if (Math.max(swapDeltaBytes, peakSwapDeltaBytes ?? 0) > rule.maxSwapBytes) {
    reasons.push("系统交换区增长超出建议预算");
  }
  if (peakPressure === "warning" || peakPressure === "critical") reasons.push("出现系统内存压力告警");
  else if (peakPressure !== "normal") reasons.push("缺少系统内存压力读数");

  // Normalize against fixed budgets. Adding or removing competitors must not change another entry's score.
  const components = {
    asr,
    final,
    speed: timed ? budgetScore((p50 + p95) / 2, rule.maxP95Ms) : null,
    memory: positive(peakRssBytes) ? budgetScore(measuredBytes, rule.maxRssBytes) : null,
    stability: valid ? 100 * (1 - failures / attempts) * (1 - unstable / count) : null,
  };
  const active = criteria.filter((key) => !asrOnly || key !== "final");
  const weighted = active.every((key) => components[key] != null)
    ? active.reduce((total, key) => total + components[key] * rule.weights[key], 0) /
      active.reduce((total, key) => total + rule.weights[key], 0)
    : null;
  return {
    id,
    score: rounded(weighted),
    components: Object.fromEntries(criteria.map((key) => [key, rounded(components[key])])),
    eligible: !reasons.length && weighted != null,
    reasons,
  };
}

export function rankBenchmarks(entries, hardware, policy = {}) {
  const rules = benchmarkPolicy(policy);
  const host = hardware ?? {};
  const ids = new Set();
  for (const { id, mode, tier } of entries) {
    if (!id || ids.has(id) || !modes.includes(mode) || !(tiers.includes(tier) || tier === "both")) {
      throw Error("候选方案编号重复、缺失或评测档位无效");
    }
    ids.add(id);
  }
  const groups = [];
  for (const mode of modes) {
    for (const tier of tiers) {
      const gaps = hardwareGaps(host, tier, rules[tier]);
      const rows = entries
        .filter((e) => e.mode === mode && (e.tier === "both" || e.tier === tier))
        .map((e) => assess(e, rules[tier], host, gaps))
        .sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.score ?? -1) - (a.score ?? -1));
      if (!rows.length) continue;
      for (const [i, row] of rows.entries()) {
        const prev = rows[i - 1];
        const tied = prev && prev.eligible === row.eligible && prev.score === row.score;
        row.rank = row.score == null ? null : tied ? prev.rank : i + 1;
      }
      const reasons = [];
      if (!rows[0].eligible) reasons.push(mode === "asr" ? "单独转写只用于初筛" : "没有通过全部检查的组合");
      else if (!rows[1]?.eligible) reasons.push("缺少通过检查的对照组合");
      else if (rows[1].rank === 1) reasons.push("首名并列，需继续验证");
      groups.push({ mode, tier, rows, recommendedId: reasons.length ? null : rows[0].id, reasons });
    }
  }
  return {
    policy: rules,
    groups,
    scope: "建议预算仅适用于本轮实验。推荐限于本机及同批样本，待补证据的分数仅供探索。",
    method:
      "速度和内存按剩余预算比例计分。速度取 P50 与 P95 均值，内存取合计 RSS 峰值、单进程 MLX 峰值和双模型 MLX 活跃量的最大值。稳定性取热跑成功率乘以输出一致率。单测转写按其余四项归一。",
  };
}
