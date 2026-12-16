// One private key maps shuffled, distinct final texts back to the signed-off pair-review sheets.
// The separate export checksum protects file transfer, not reviewer identity or a compromised device.
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { blindRubric } from "./blind-rubric.mjs";
import { renderBlind } from "./blind-ui.mjs";
import { digestSpeech } from "./holdout.mjs";
import { decodePairs, pairSheet, reviewStudy } from "./pair-review.mjs";
import { writeProductReview } from "./product-review.mjs";
import { prepareReviewAudio } from "./review-audio.mjs";
import { verifySelection } from "./sampling.mjs";
import { validate } from "./score.mjs";

const rubric = blindRubric();
const rule = "ohaa-dictate-final-v1";
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const write = (file, bytes) => writeFileSync(file, bytes, { mode: 0o600, flag: "wx" });
const secretPath = (dir) => join(dir, "blind-key.json");
const htmlPath = (dir) => join(dir, "review", "index.html");
const archive = (dir) => join(dir, "review-receipts");
const signature = (secret, body) => createHmac("sha256", secret.transfer).update(JSON.stringify(body)).digest("hex");

function inputs({ dir, read, key, hash, runPath }, plans) {
  if (!Array.isArray(plans) || plans.length < 1 || new Set(plans).size !== plans.length)
    throw Error("请选择同一批次的独立实验计划");
  const data = read(join(dir, "dataset.json"));
  if (!data.cases?.length || key(data.cases) !== data.dataset) throw Error("样本清单不符");
  const selection = data.sampling ? read(join(dir, "sampling-selection.json")) : null;
  if (selection) verifySelection(data, selection, key, read(join(dir, runPath("history"))));
  for (const c of data.cases) {
    if (!/^\d{3,}$/.test(c.id) || hash(readFileSync(join(dir, "audio", `${c.id}.webm`))) !== c.digest)
      throw Error("原始录音已改变");
  }
  const studies = plans.map((file) => {
    if (typeof file !== "string" || file !== basename(file) || !file.endsWith(".json"))
      throw Error("计划须为评测集内的文件名");
    const plan = read(join(dir, file)),
      set = plan.sets?.[0];
    if (
      plan.metric !== "usable" ||
      plan.sets?.length !== 1 ||
      set?.dir !== "." ||
      set.dataset !== data.dataset ||
      set.pairs ||
      set.baseline ||
      set.candidate
    )
      throw Error("只接受当前听写集已绑定、未评分的单组 usable 计划");
    const runs = [plan.baseline, plan.candidate].map((name) => read(join(dir, runPath(name))));
    for (const run of runs) {
      if (
        run.stage !== "final" ||
        run.useReview ||
        (run.task && run.task !== "dictate") ||
        run.rows.some((r) => r.task && r.task !== "dictate")
      )
        throw Error("合评只接受未评的听写成品");
      validate(data, run, { dataset: data.dataset, answers: {} });
    }
    const study = reviewStudy(data.dataset, runs.map(key), key);
    const mask = read(join(dir, `paired-${study.slice(0, 16)}`, "key.json"));
    const sheet = pairSheet(data, runs, mask, key);
    return { file, planHash: key(plan), study, binding: sheet.binding, sheet, runs, mask };
  });
  if (new Set(studies.map((s) => s.study)).size !== studies.length) throw Error("重复的实验");
  const source = key([
    rule,
    data,
    selection,
    studies.map(({ file, planHash, study, binding }) => [file, planHash, study, binding]),
  ]);
  const candidates = data.cases.map(({ id, digest, pcmDigest }) => {
    const values = new Map();
    for (const { sheet } of studies) {
      const row = sheet.rows.find((r) => r.id === id);
      for (const { text, error } of [row.A, row.B]) {
        const ref = key([rule, digest, pcmDigest, id, text, error]);
        values.set(ref, { ref, text, error });
      }
    }
    return [...values.values()];
  });
  return { data, source, studies, candidates };
}

function shuffled(items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function publicSheet({ dir, key, hash }, { data, source, candidates }, secret) {
  if (
    secret.source !== source ||
    secret.order.length !== data.cases.length ||
    secret.media.length !== data.cases.length
  )
    throw Error("批次来源或版本顺序改变");
  const rows = data.cases.map(({ id }, i) => {
    const { file, digest } = secret.media[i];
    if (
      !file.startsWith(`review/preview-audio/${id}-`) ||
      basename(file) !== file.slice("review/preview-audio/".length) ||
      hash(readFileSync(join(dir, file))) !== digest
    )
      throw Error(`试听副本摘要不符 #${id}`);
    const refs = secret.order[i];
    if (key([...refs].sort()) !== key(candidates[i].map((c) => c.ref).sort())) throw Error(`匿名候选不符 #${id}`);
    return { id, audio: file, choices: refs.map((ref) => candidates[i].find((c) => c.ref === ref)) };
  });
  const parent = secret.parent;
  const binding = key([source, secret.transfer, secret.media, rows, ...(parent ? [parent] : [])]);
  return { kind: rule, binding, rows, transfer: secret.transfer, ...(parent ? { parent } : {}) };
}

async function checkDecoded({ dir, hash }, data) {
  const seen = new Set();
  for (const c of data.cases) {
    const actual = await digestSpeech(readFileSync(join(dir, "audio", `${c.id}.webm`)), hash);
    if ((c.pcmDigest && c.pcmDigest !== actual) || seen.has(actual)) throw Error(`解码摘要不符或音频重复 #${c.id}`);
    seen.add(actual);
  }
}

function loadBatch(args) {
  const { dir, read, key, hash } = args;
  const secret = read(secretPath(dir));
  const state = inputs(args, secret.plans);
  const sheet = publicSheet(args, state, secret);
  if (
    secret.binding !== sheet.binding ||
    secret.pageHash !== hash(readFileSync(htmlPath(dir))) ||
    key(secret.plans) !== key(state.studies.map((s) => s.file))
  )
    throw Error("评分页或盲评绑定已变更");
  return { ...state, secret, sheet };
}

export async function blindReview(args, plans, restore = null) {
  const { dir, hash, key } = args;
  if (existsSync(secretPath(dir))) {
    const state = loadBatch(args);
    if (
      key(state.secret.plans) !== key(plans) ||
      (restore && loadBatch({ ...args, dir: restore }).sheet.binding !== state.sheet.parent?.binding)
    )
      throw Error("本批次已锁定，不得改变实验或顺序");
    await checkDecoded(args, state.data);
    console.log(htmlPath(dir));
    return;
  }
  const state = inputs(args, plans);
  await checkDecoded(args, state.data);
  let parent;
  if (restore) {
    const prior = loadBatch({ ...args, dir: restore });
    if (
      key(state.data) !== key(prior.data) ||
      !prior.studies.every((s) => state.studies.some((t) => t.binding === s.binding && t.planHash === s.planHash)) ||
      !prior.sheet.rows.every((row, i) => row.choices.every((c) => state.candidates[i].some((x) => x.ref === c.ref)))
    )
      throw Error("仅可承接相同录音、任务、实验和评分口径的原批次");
    parent = {
      binding: prior.sheet.binding,
      transfer: prior.sheet.transfer,
      refs: prior.sheet.rows.map((row) => row.choices.map((c) => c.ref)),
    };
  }
  mkdirSync(join(dir, "review"), { mode: 0o700 });
  const audio = await prepareReviewAudio(
    state.data,
    (f) => (f.startsWith("audio/") ? join(dir, f) : join(dir, "review", f)),
    { level: true },
  );
  const media = state.data.cases.map(({ id }) => {
    if (!audio.has(id)) throw Error(`试听副本生成失败 #${id}`);
    const file = `review/${audio.get(id)}`;
    return { file, digest: hash(readFileSync(join(dir, file))) };
  });
  const secret = {
    plans,
    source: state.source,
    media,
    transfer: randomBytes(32).toString("hex"),
    ...(parent ? { parent } : {}),
    order: state.candidates.map((values) => shuffled(values.map((v) => v.ref))),
  };
  const sheet = publicSheet(args, state, secret);
  const script = `(${renderBlind.toString()})((${blindRubric.toString()})());`;
  writeProductReview(htmlPath(dir), sheet, dir, script);
  write(secretPath(dir), json({ ...secret, binding: sheet.binding, pageHash: hash(readFileSync(htmlPath(dir))) }));
  loadBatch(args);
  console.log(htmlPath(dir));
  console.log(
    `本机盲评 · 批次 ${sheet.binding.slice(0, 12)} · ${sheet.rows.length} 段录音，导出一次后使用 blind-score 校验。`,
  );
}

function verifyExport({ sheet, secret }, bytes, allowParent = false) {
  const { mac, ...body } = JSON.parse(bytes);
  const parent = allowParent && sheet.parent && body.binding === sheet.parent.binding ? sheet.parent : null;
  if (
    body.kind !== rule ||
    (!parent && body.binding !== sheet.binding) ||
    Object.keys(body).sort().join() !== "binding,kind,rows"
  )
    throw Error(`评分不属于当前批次或版本，请选择批次 ${sheet.binding.slice(0, 12)} 的导出文件`);
  if (signature(parent ?? secret, body) !== mac) throw Error("评分校验失败，请使用本页未经编辑的原始导出");
  if (parent) return rubric.expand(sheet, body.rows);
  rubric.validate(sheet, body.rows);
  return body.rows;
}

function rebuild(args, state, files, addition = null) {
  let rows = rubric.blank(state.sheet);
  if (!Array.isArray(files) || new Set(files).size !== files.length) throw Error("重复的评分文件");
  for (const id of files) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error("评分编号无效");
    const bytes = id === addition?.id ? addition.bytes : readFileSync(join(archive(args.dir), `${id}.json`));
    if (args.hash(bytes) !== id) throw Error("已冻结的原始评分已改变");
    rows = rubric.merge(state.sheet, rows, verifyExport(state, bytes, true));
  }
  return rows;
}

export async function blindScore(args, source, restore = null) {
  if (!source) throw Error("请用 --judgments 指定原始导出");
  const { dir, hash, key } = args;
  const state = loadBatch(args);
  await checkDecoded(args, state.data);
  const bytes = readFileSync(source);
  if (restore && loadBatch({ ...args, dir: restore }).sheet.binding !== state.sheet.parent?.binding)
    throw Error("原批次与本次允许承接的评分不符");
  const pending = verifyExport(state, bytes, Boolean(restore));
  const store = archive(dir);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const files = readdirSync(store)
    .filter((n) => /^[a-f0-9]{64}\.json$/.test(n))
    .map((n) => n.slice(0, -5))
    .sort();
  const old = rebuild(args, state, files);
  const rows = rubric.merge(state.sheet, old, pending);
  const id = hash(bytes);
  if (!files.includes(id)) {
    files.push(id);
    files.sort();
    if (key(rows) !== key(rebuild(args, state, files, { id, bytes }))) throw Error("合并评分依赖导入顺序，请检查冲突");
    write(join(store, `${id}.json`), bytes);
  } else console.log("重复导入，原始评分仅计一次。");
  if (key(rows) !== key(rebuild(args, state, files))) throw Error("合并评分依赖导入顺序，请检查冲突");
  const body = { kind: "blind-ledger-v1", binding: state.sheet.binding, files, rowsHash: key(rows) };
  const ledger = { ...body, mac: signature(state.secret, body) };
  const file = join(store, `frozen-${key(ledger).slice(0, 16)}.json`);
  if (!existsSync(file)) write(file, json(ledger));
  if (key(args.read(file)) !== key(ledger)) throw Error("已有冻结索引与原始答卷不符");
  console.log(
    "已核验 " +
      rows.filter((r) => r.choices.every((c) => c.outcome)).length +
      " / " +
      rows.length +
      " 段全部成品。请将以下文件用于各原计划的 decide --pairs",
  );
  console.log(file);
  return file;
}

// Only link a combined page when this exact plan and both runs are bound to it.
export function batchStudy(args, file, runs, plan) {
  if (!file || !existsSync(secretPath(args.dir)) || !args.read(secretPath(args.dir)).plans.includes(basename(file)))
    return null;
  const state = loadBatch(args);
  const id = reviewStudy(state.data.dataset, runs.map(args.key), args.key);
  const study = state.studies.find((s) => s.study === id && s.planHash === args.key(plan));
  if (!study) throw Error("答卷与计划或运行顺序不符");
  const page = { binding: state.sheet.binding, digest: args.key(readFileSync(htmlPath(args.dir), "utf8")) };
  return { state, study, page };
}

// Called only after archival. Rebuild from immutable originals before decoding the votes.
export function batchRatings(args, ledger, runs, batch) {
  const { dir, key } = args;
  if (!batch) throw Error("答卷与计划或运行顺序不符");
  const { state, study } = batch;
  const { mac, ...body } = ledger;
  if (body.binding !== state.sheet.binding || mac !== signature(state.secret, body) || !body.files?.length)
    throw Error("冻结答卷批次或完整性校验不通过");
  const rows = rebuild(args, state, body.files);
  if (key(rows) !== body.rowsHash) throw Error("冻结评分内容已变化");
  const review = structuredClone(study.sheet);
  const byId = new Map();
  for (const [i, r] of rows.entries()) {
    const get = ({ text, error }) => {
      const j = state.sheet.rows[i].choices.findIndex((c) => c.text === text && c.error === error);
      if (j < 0) throw Error("候选摘要不符");
      return { ...r.choices[j], note: r.note, terms: r.terms, heard: r.heard };
    };
    byId.set(r.id, get);
  }
  for (const row of review.rows) {
    const get = byId.get(row.id);
    row.ratingA = get(row.A).outcome;
    if (!row.same) row.ratingB = get(row.B).outcome;
  }
  const ratings = decodePairs({ dir, data: state.data, runs, review, key });
  for (const [arm, run] of runs.entries())
    for (const row of run.rows) {
      const info = byId.get(row.id)(row);
      const rating = ratings[arm][row.id];
      rating.blind = info;
      for (const reason of ["meaning", "negation", "numbers"])
        if (info.reasons.includes(reason)) rating[reason] = "changed";
    }
  return ratings;
}
