import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const MINICPM_METAL_LIBRARIES = ["default.metallib", "ggml-tensor.metallib"];

// Each architecture gets a separate CMake cache. Models stay outside the bundle.
export function buildMiniCPM(packageDir, arch, destination) {
  const cached = join(packageDir, ".tools", "cmake", "bin", "cmake");
  const executable = process.env.CMAKE || (existsSync(cached) ? cached : "cmake");
  // ggml invokes xcrun directly. Its optional tensor kernels explicitly target
  // macOS 26, while the standard library must run on our oldest supported OS.
  const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: "13.0" };
  const cmake = (...args) => execFileSync(executable, args, { cwd: packageDir, env, stdio: "inherit" });
  const build = join(packageDir, ".tools", `minicpm-${arch}`);
  cmake(
    "-S",
    join(packageDir, "native", "minicpm"),
    "-B",
    build,
    "-DCMAKE_BUILD_TYPE=Release",
    `-DCMAKE_OSX_ARCHITECTURES=${arch === "x64" ? "x86_64" : arch}`,
    `-DCMAKE_OSX_DEPLOYMENT_TARGET=${env.MACOSX_DEPLOYMENT_TARGET}`,
  );
  cmake("--build", build, "--target", "minicpm-helper", "--config", "Release", "--parallel", "6");
  cmake("--install", build, "--config", "Release", "--component", "minicpm", "--prefix", destination);
}
