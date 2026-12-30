import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { catalog, locate, modelPaths } from "./models.mjs";
import { dataset, experiment, verifyAudio } from "./plan.mjs";
import { referencePage } from "./reference.mjs";
import { hardware } from "./resources.mjs";
import { execute, probe, reviewPair, scoreSession } from "./session.mjs";

const location = ["models", "home"];
const input = ["dir", "labels"];
const design = [
  "asr",
  "editors",
  "modes",
  "vocab",
  "snapshot",
  "rounds",
  "cold-rounds",
  "idle-ms",
  "seed",
  "timeout-ms",
  "max-tokens",
  "recipe",
  "digits",
  "test-field",
  "role",
  "handoff",
  "deepseek",
  "plan",
  "holdout-from",
];
const actions = {
  check: [1, [...location, ...input, "probe"]],
  plan: [1, [...location, ...input, ...design]],
  references: [1, input],
  run: [2, [...location, ...input, ...design, "allow-cloud", "max-cloud-calls", "resume"]],
  score: [2, input],
  pair: [2, [...input, "pairs", "judgments"]],
};

function help() {
  console.log(`Ohaa 模型选型 · npm run eval -- bench <命令>
  check [--probe]      只核对本地目录、分片、架构、精度、标注覆盖。probe 另导入运行库并检查 Metal，不加载权重。
  plan                 只预览组合、运行次数与云端请求上限。未指定型号和模式时预览完整矩阵。
  references           在评测集目录生成原声及成品双阶段盲听页。导出 JSON 后用 --labels 指定。
  run 实验名           每次只加载一组。相同系统用户、同一临时目录下的并发 run 会被拒绝。
                       --resume 仅续跑相同实验，结果不明的云端请求不重发。
  score 实验名         从已完成的组合复算本地 HTML / JSON，可补充 --labels，不重新推理。未跑完时只出临时报告。
  pair 实验名 --pairs c001,c002 [--judgments 文件]    生成两组盲评或统计导出答卷的直接可用率。

  --dir 评测集          默认 .ohaa-eval/v1，自动识别唯一 labels.json 或 人工答案-*.json。
  --models 路径         MLX 默认使用 Ohaa 模型库。可显式指定其他候选模型目录。
  --home 路径           默认沿用 Ohaa 当前数据目录。转写模型在 models，文本模型在 models/openbmb。评测不会下载模型。
  --asr 型号列表        用 check 的编号，逗号分隔。mlx 选 15 个主要 MLX，all 再含已有 GGUF。
  --modes 模式列表      run 默认 asr。可选 asr,offline,hybrid。offline 另需 --editors 型号列表或 mlx、all。
  --vocab 词表列表      默认 none。none,ohaa 对比无词表和仅含 Ohaa 的模拟词表。也可用 dataset 或配合 --snapshot 选择 snapshot、without-learned。
  --recipe 策略         product 复用听写的受保护复听与整理，single 关闭复听。纯 asr 始终单次转写。
  --rounds N            每条热跑次数，默认 3。--cold-rounds N 默认 1。--idle-ms N 可加空闲后重测。
  --digits             启用听写数字格式化。--test-field 另测成品在隔离 Chrome 输入框的粘贴和回读。
  --role 用途           development 默认只探索，challenge 专项，validation 独立验证。用 --holdout-from 排除已用集才可推荐，可多次指定。
  --seed 种子           固定打乱顺序。--timeout-ms 单次上限，默认 180000。--max-tokens MLX 整理上限，默认 4096。
  --deepseek 型号       默认 deepseek-flash。--handoff mini2-4 可另测 2 秒后由本机 2B 接管的产品策略。
  --plan JSON           可将设计保存为对象，命令行优先。字段 modes/asr/editors/vocab 可用数组，另支持
                        rounds/coldRounds/idleMs/seed/timeoutMs/maxTokens/recipe/digits/testField/role/deepseek/handoff，
                        policy.light 和 policy.pro 可覆盖评分权重和预算。plan 只预览，文件不能授权联网。

  混合评测会将原始转写及提示词中的词条交给 DeepSeek，可能计费。需要 OHAA_EVAL_POLISH_KEY、
  --allow-cloud 和 --max-cloud-calls N。纯本地不读取云端凭据。原始记录和人工参考仅保存在本地评测集目录。
  示例预览
    npm run eval -- bench plan --asr qwen3-asr-0.6b-q8,q06-8,q17-6 --modes asr,offline --editors mini2-4,mini15-4
  评分说明
    最终成品分是参考文字相似度。直接可用率由 pair 人工盲评单列。缺标、实机档位不符、失败、交付缺证等不推荐。
    冷启动为新进程，不清空操作系统缓存。热跑时延不含加载，未开测试输入框时只统计到服务端完成。`);
}

function parse(args) {
  const bool = new Set(["allow-cloud", "test-field", "digits", "help", "probe", "resume"]);
  const keys = new Set([...Object.values(actions).flatMap(([, options]) => options), "help"]);
  const { positionals, values: opts } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      [...keys].map((k) => [
        k,
        {
          type: bool.has(k) ? "boolean" : "string",
          multiple: k === "holdout-from",
          ...(k === "help" ? { short: "h" } : {}),
        },
      ]),
    ),
  });
  const [command, name] = positionals;
  if (opts.help || !command || command === "help") return null;
  if (!Object.hasOwn(actions, command)) throw Error("请用 bench --help 查看可用命令");
  const [arity, fields] = actions[command];
  if (positionals.length !== arity) throw Error(`bench ${command} 需要 ${arity - 1} 个实验名`);
  for (const key of Object.keys(opts)) if (!fields.includes(key)) throw Error(`${command} 不接受 --${key}`);
  return { command, name, opts };
}

function inventory(entries) {
  console.table(
    entries.map((m) => ({
      编号: m.id,
      类型: m.kind === "asr" ? "转写" : m.tier === "light" ? "轻量整理" : "高性能整理",
      来源: m.format === "gguf" ? "已有基线" : m.optional ? "备选" : "主选",
      运行库: m.runtime,
      本地检查: m.error ?? "文件齐全",
      模型: m.repo,
    })),
  );
}

export async function benchmark(args, helpers) {
  const parsed = parse(args);
  if (!parsed) return help();
  const { command, opts } = parsed;
  const dir = resolve(opts.dir ?? ".ohaa-eval/v1");
  const paths = actions[command][1].includes("models") ? modelPaths(opts) : null;
  if (command === "check") {
    const host = hardware();
    console.log(`${host.chip ?? "未知设备"} · ${(host.memoryBytes / 2 ** 30).toFixed(1)} GiB · MLX ${paths.models}`);
    inventory(catalog.map((entry) => locate(entry, paths)));
    if (opts.probe) {
      const checks = await probe(catalog);
      console.table(checks);
      if (Object.values(checks).some((item) => !item.ok)) process.exitCode = 1;
    }
    if (!opts.dir && !opts.labels && !existsSync(join(dir, "dataset.json"))) return;
  }
  const sample = dataset(dir, helpers.key, opts.labels);
  const ctx = { ...parsed, ...helpers, ...sample, dir };
  const { total, asrCount, finalCount } = ctx.coverage;
  console.log(`样本 ${total} 条 · 已确认原声 ${asrCount} 条 · 已确认成品 ${finalCount} 条`);
  if (command === "check") return;
  if (command === "references") {
    await verifyAudio({ ...ctx, decode: false });
    const html = referencePage(sample);
    const path = join(dir, `references-${ctx.hash(html).slice(0, 12)}.html`);
    if (!existsSync(path)) writeFileSync(path, html, { mode: 0o600, flag: "wx" });
    if (readFileSync(path, "utf8") !== html) throw Error("现有盲听页已变化");
    console.log(path);
    return;
  }
  if (command === "score") return scoreSession(ctx);
  if (command === "pair") return reviewPair(ctx, opts.pairs);
  const plan = experiment(opts, sample, helpers.key, command === "plan");
  const selected = plan.selected.map((id) =>
    locate(
      catalog.find((m) => m.id === id),
      paths,
    ),
  );
  console.log(`${plan.entries.length} 个组合 · 每组 ${plan.attemptsPerEntry} 次 · DeepSeek 最多 ${plan.cloudLimit} 次`);
  if (command === "plan") {
    inventory(selected);
    console.table(plan.entries);
    console.log("建议预算（ms、字节）", JSON.stringify(plan.settings.policy));
    console.log("仅预览，未加载权重或发送请求");
    return;
  }
  return execute(ctx, plan, selected);
}
