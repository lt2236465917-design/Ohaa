import { describeError, userProblem } from "../../../shared/setup-text.mjs";
import { t } from "./i18n.js";

/** 主进程交回来的 problem：有的是已经翻好的句子，有的是还没定语言的 msg */
export function problemText(problem) {
  if (problem == null || problem === "") return "";
  if (typeof problem === "string") return problem;
  return userProblem(problem, t);
}

/**
 * 调一次主进程。抛错和 { ok: false } 都收成同一种结果，调用方负责说给人听。
 * 失败写到控制台，不吞掉。
 */
export async function attempt(action) {
  try {
    const result = await action();
    if (result && result.ok === false) return { ok: false, problem: result.problem, result };
    return { ok: true, result };
  } catch (error) {
    console.error(error);
    return { ok: false, problem: describeError(error), result: null };
  }
}
