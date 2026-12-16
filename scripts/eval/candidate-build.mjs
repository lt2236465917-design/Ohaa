import { createHash } from "node:crypto";
import { createReadStream, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { betaVersionOf } from "../../src/app/release-channel.mjs";
import { configOf, fingerprint } from "./incidents.mjs";

async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function identifyBuild(app) {
  const root = realpathSync(app);
  const contents = join(root, "Contents");
  const executable = join(contents, "MacOS", "Ohaa");
  const runtime = join(contents, "Resources", "app");
  const manifest = JSON.parse(readFileSync(join(runtime, "package.json"), "utf8"));
  if (manifest.name !== "ohaa" || typeof manifest.version !== "string" || !statSync(executable).isFile())
    throw Error("需指定已构建的 macOS Ohaa.app");
  const files = [];
  async function tree(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await tree(path);
      else if (entry.isSymbolicLink()) {
        const target = realpathSync(path);
        if (!target.startsWith(`${root}/`)) throw Error("候选包含指向包外的文件");
        files.push([relative(root, path), "link", readlinkSync(path)]);
      } else if (entry.isFile()) files.push([relative(root, path), "file", await fileHash(path)]);
    }
  }
  await tree(contents);
  const beta = betaVersionOf(runtime);
  if (manifest.ohaaBetaVersion !== undefined && !beta) throw Error("包内 Beta 版本号无效");
  return {
    id: fingerprint(files),
    version: beta ?? manifest.version,
    baseVersion: manifest.version,
    channel: beta ? "beta" : "release",
    runtime,
    root,
    executable,
    files: files.length,
  };
}

export async function candidateRunner(build, modelHome, { deviceDefaults = false } = {}) {
  const load = (file) => import(pathToFileURL(join(build.runtime, file)));
  const [{ findModel }, { loadTranscriber }, { toSpeech }, { recognizeCandidates }, { dictate }] = await Promise.all([
    load("src/models/catalog.mjs"),
    load("src/server/asr/engines/index.mjs"),
    load("src/server/audio/transcode.mjs"),
    load("src/server/asr/candidates.mjs"),
    load("src/server/tasks/dictate/index.mjs"),
  ]);
  const models = new Map();
  return {
    async replay(bytes, version, id) {
      const cfg = version.expectedConfig;
      const strategy = cfg.strategy ?? {};
      const vocabulary = version.configSnapshot?.vocabulary;
      if (
        !Array.isArray(vocabulary) ||
        fingerprint(vocabulary) !== cfg.vocabularyHash ||
        strategy.aliasHash ||
        (!deviceDefaults && (cfg.backend?.toLowerCase() !== "cpu" || !Number.isInteger(cfg.threads)))
      )
        throw Error("缺少可恢复的词典或当前 ASR 执行器不能复现该配置");
      const model = findModel(cfg.model);
      if (!model) throw Error("候选构建缺少冻结模型");
      const cache = fingerprint([cfg.model, cfg.backend, cfg.threads]);
      if (!models.has(cache)) {
        const dir = resolve(modelHome, cfg.model);
        for (const { path, sha256 } of Object.values(model.files))
          if ((await fileHash(join(dir, path))) !== sha256) throw Error("本机模型文件无法通过候选目录校验");
        const engine = await loadTranscriber({
          model,
          dir,
          options: deviceDefaults ? {} : { backend: cfg.backend.toLowerCase(), threads: cfg.threads },
        });
        if (!deviceDefaults && engine.backend?.toLowerCase() !== cfg.backend.toLowerCase()) {
          engine.dispose();
          throw Error("实际转写后端与冻结配置不同");
        }
        models.set(cache, engine);
      }
      const engine = models.get(cache);
      const candidates = [];
      const observer = {
        async transcribe(...args) {
          const result = await engine.transcribe(...args);
          candidates.push(result.text);
          return result;
        },
      };
      const stop = performance.now();
      const samples = await toSpeech(bytes, "audio/webm");
      const result = await recognizeCandidates(observer, samples, {
        ...strategy,
        vocabulary,
        support: model.vocabulary,
      });
      const step = dictate.bind({ output_script: cfg.outputScript ?? "simplified" }).transcribe;
      const text = step.finish(result.text).text;
      return {
        build: build.id,
        config: configOf({ ...cfg, stage: "asr", ...(deviceDefaults ? { backend: engine.backend, threads: 0 } : {}) }),
        stage: "asr",
        provenance: "replay",
        row: {
          id,
          text,
          error: false,
          ms: Math.round(performance.now() - stop),
          candidates,
          candidate: result.diagnostic,
        },
      };
    },
    dispose() {
      for (const engine of models.values()) engine.dispose();
    },
  };
}
