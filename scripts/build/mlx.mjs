import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

// The evaluated environment uses a standalone CPython 3.12. A venv itself is
// not relocatable: its interpreter symlink and pyvenv.cfg point to the builder.
// Stage only the isolated worker's dependencies, including the wheels' license
// files and MLX Metal kernels. Never package the builder's other tools or models.
const versions = {
  mlx: "0.33.0",
  mlx_metal: "0.33.0",
  mlx_qwen3_asr: "0.4.4",
  mlx_lm: "0.32.2",
  mlx_vlm: "0.8.6",
  transformers: "5.27.1",
};
const packages = new Set(
  `mlx mlx_metal mlx_lm mlx_qwen3_asr mlx_vlm transformers numpy tokenizers sentencepiece regex
  protobuf google pyyaml _yaml yaml safetensors pillow PIL jinja2 markupsafe packaging kernels tomlkit
  huggingface_hub hf_xet requests certifi charset_normalizer urllib3 httpx httpx2 httpcore httpcore2
  anyio h11 idna truststore filelock fsspec tqdm click typing_extensions typing_extensions.py
  annotated_doc annotated_types pydantic pydantic_core typing_inspection typer shellingham rich
  markdown_it markdown_it_py mdurl pygments opentelemetry opentelemetry_api`.split(/\s+/),
);

function include(file) {
  const name = basename(file);
  if (name.startsWith(".") && name !== ".dylibs" && name !== ".libs") return false;
  if (/^(?:__pycache__|tests?|direct_url\.json)$|\.(?:pyc|pth|safetensors)$/.test(name)) return false;
  if (lstatSync(file).isSymbolicLink()) throw Error(`MLX 运行环境包含不可搬移的链接：${name}`);
  return true;
}

export function stageMLX(packageDir, stagingDir, arch, platform = "darwin") {
  const venv = join(packageDir, ".tools", "ohaa-mlx");
  const executable = join(venv, "bin", "python");
  if (platform !== "darwin" || arch !== "arm64" || !existsSync(executable)) return false;
  const python = realpathSync(executable);
  const library = join("lib", "python3.12");
  const prefix = dirname(dirname(python));
  const stdlib = join(prefix, library);
  const source = join(venv, library, "site-packages");
  if (!existsSync(join(stdlib, "os.py")) || !existsSync(source)) throw Error("MLX 打包需要独立的 CPython 3.12");
  execFileSync("lipo", ["-verify_arch", "arm64", python]);
  const links = execFileSync("otool", ["-L", python], { encoding: "utf8" }).trimEnd().split("\n").slice(1);
  if (links.some((line) => !/^\s*\/(?:usr\/lib|System\/Library)\//.test(line)))
    throw Error("MLX 打包需要不依赖外部 Python 库的独立解释器");
  for (const [name, version] of Object.entries(versions)) {
    if (!existsSync(join(source, `${name}-${version}.dist-info`, "METADATA")))
      throw Error(`MLX 运行环境需要 ${name}==${version}`);
  }
  const destination = join(stagingDir, "build", "mlx-runtime");
  mkdirSync(join(destination, "bin"), { recursive: true });
  cpSync(python, join(destination, "bin", "python"));
  cpSync(stdlib, join(destination, library), {
    recursive: true,
    filter: (file) =>
      !/^(?:site-packages|ensurepip|tkinter|_tkinter\..*|idlelib|config-3\.12-darwin)$/.test(basename(file)) &&
      include(file),
  });
  // uv rewrites the standalone sysconfig module with the builder's absolute
  // home path. Resolve those entries relative to this copy on every launch.
  const target = join(destination, library);
  for (const name of readdirSync(target).filter((file) => /^_sysconfigdata.*\.py$/.test(file))) {
    const config = join(target, name);
    const source = readFileSync(config, "utf8").replaceAll(prefix, "@OHAA_MLX_ROOT@");
    writeFileSync(
      config,
      `${source}
import sys
for key, value in build_time_vars.items():
    if isinstance(value, str):
        build_time_vars[key] = value.replace("@OHAA_MLX_ROOT@", sys.base_prefix)
`,
    );
  }
  const site = join(target, "site-packages");
  mkdirSync(site);
  for (const entry of readdirSync(source)) {
    if (!packages.has(entry.replace(/-\d.*\.dist-info$/, ""))) continue;
    cpSync(join(source, entry), join(site, entry), { recursive: true, filter: include });
  }
  return true;
}

// osx-sign treats some UTF-8 Python sources and Metal/ASR data as binaries.
// They belong in the app's signed resource seal, not in separate signatures
// stored in extended attributes (the updater's tar strips those attributes).
const native = /(?:^|\/)bin\/python$|\.(?:so|dylib)$/;
export function skipMLXData(file) {
  return file.includes("/build/mlx-runtime/") && !native.test(file);
}

export function verifyMLX(appDir, files, developerID = false) {
  const root = join(appDir, "build", "mlx-runtime");
  const site = join(root, "lib", "python3.12", "site-packages");
  accessSync(join(root, "bin", "python"), constants.X_OK);
  accessSync(join(appDir, "src", "server", "mlx", "worker.py"), constants.R_OK);
  accessSync(join(site, "mlx", "lib", "mlx.metallib"), constants.R_OK);
  accessSync(join(site, "mlx_qwen3_asr", "assets", "mel_filters.npz"), constants.R_OK);
  const requirement = developerID ? ["-R=anchor apple generic"] : [];
  execFileSync("codesign", ["--verify", "--strict", ...requirement, ...files.map((name) => join(root, name))]);
}

// The home archive has no outer app signature. And --deep on an ad-hoc
// .app does not reliably sign code under Resources. Sign the staged copies
// before either path, then let osx-sign replace these in Developer ID builds.
export function signStagedMLX(appDir) {
  const root = join(appDir, "build", "mlx-runtime");
  const files = readdirSync(root, { recursive: true }).filter((name) => native.test(name));
  execFileSync("codesign", ["--force", "--sign", "-", ...files.map((name) => join(root, name))], { stdio: "pipe" });
  verifyMLX(appDir, files);
  return files;
}
