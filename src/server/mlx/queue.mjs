// The ASR and editor may stay resident together. Model initialization, probes,
// previews, dictation and retries all share one lane in the desktop process.
let tail = Promise.resolve();

export function localInference(run) {
  const work = tail.then(run);
  tail = work.catch(() => {});
  return work;
}
