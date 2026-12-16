// 悬浮条上的语音输入：开口就能说，没有要选的，成品只有一段字；字形按设置（通用 › 输出字形）。接口见 index.mjs
export const dictate = Object.freeze({
  id: "dictate",
  mode: "voice_transcript",
  configMode: "transcript",
  /** @param {{ outputScript?: string, dictationDigits?: boolean }} config 开口时主进程现读的设置 */
  open: ({ outputScript = "simplified", dictationDigits = false } = {}) =>
    Object.freeze({ outputScript, dictationDigits }),
  // 默认设置不发 set_mode_config，避免额外预热。
  parameters: ({ outputScript, dictationDigits }) => {
    if (outputScript === "simplified" && !dictationDigits) return null;
    return { output_script: outputScript, ...(dictationDigits ? { dictation_digits: true } : {}) };
  },
  chip: () => null,
  pick: (state) => state,
  finishing: null,
  delivered: () => ({}),
});
