import { createHash } from "node:crypto";
import { buildReview } from "../review.mjs";
import { validateReferences } from "./quality.mjs";

// Keep these drafts separate from "eval review" and from older revisions of the
// reference set. The page contains no model hypotheses, previous runs or audio data.
export function referencePage({ data, labels = { dataset: data.dataset, answers: {} } }) {
  validateReferences(data, labels);
  const answers = labels.answers;
  const key = createHash("sha256")
    .update(JSON.stringify([data.cases, answers]))
    .digest("hex");
  return buildReview({
    data,
    blind: true,
    references: { key, answers },
  });
}
