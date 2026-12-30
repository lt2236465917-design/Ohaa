import { msg } from "../i18n/index.mjs";
import { miniComponents } from "../models/minicpm.mjs";
import { ModelError } from "./providers/errors.mjs";

// Only the application process owns the on-demand native helper. Standalone
// CLI clients and explicit local service configurations retain their transport.
let localEngine = null;
export function useMiniCPM(engine) {
  localEngine = engine;
}

export const managedMiniCPM = (id) => localEngine?.manages(id) ?? false;
export const warmMiniCPMAudio = () => localEngine?.warmAudio?.();
export const releaseMLXEditors = (keep) => localEngine?.releaseEditors?.(keep);

// The desktop may receive up to nine minutes of audio. Allow a slower
// on-device decoder to finish without changing timeouts for hosted services.
export function miniCPMTimeout(route) {
  const id =
    route.model?.provider === "minicpm-o"
      ? route.model.model
      : route.polish?.vendor === "minicpm"
        ? route.polish.model
        : null;
  return id && miniComponents(id).every(managedMiniCPM) ? 180_000 : undefined;
}

export function stripThoughts(text) {
  return typeof text === "string" ? text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").trim() : "";
}

function managedRequest(url, init) {
  if (!localEngine || init.method !== "POST" || !url.endsWith("/chat/completions")) return null;
  const body = JSON.parse(init.body);
  const reply = localEngine.complete(body, init.signal);
  return reply && Promise.resolve(reply).then((value) => Response.json({ model: body.model, ...value }));
}

// 自动接管只允许内置进程。检查后模型被移除时也不能改投本机 HTTP 服务。
export function managedOnlyFetch(url, init) {
  const reply = managedRequest(url, init);
  if (!reply) throw new Error("Managed MiniCPM is unavailable");
  return reply;
}

// 禁止跟随重定向，避免本机服务把选中文字或录音转发到外部地址。
export function localFetch(provider, fetch) {
  return async (url, init) => {
    try {
      const managed = !fetch && managedRequest(url, init);
      if (managed) return await managed;
      const response = await (fetch ?? globalThis.fetch)(url, { ...init, redirect: "error" });
      if (response.ok) return response;
      await response.body?.cancel();
      throw new ModelError({
        provider,
        kind: response.status >= 500 ? "unavailable" : "other",
        detail: `HTTP ${response.status}`,
        problem: msg("minicpm.rejected", { status: response.status, provider }),
      });
    } catch (error) {
      if (error instanceof ModelError || init.signal?.aborted) throw error;
      throw new ModelError({
        provider,
        kind: "unavailable",
        detail: `${provider} unavailable`,
        problem: msg(provider === "minicpm-o" ? "minicpm.audioOffline" : "minicpm.textOffline", {
          url: new URL(url).origin,
        }),
      });
    }
  };
}
