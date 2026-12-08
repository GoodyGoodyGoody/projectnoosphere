// The tool canaries' trial plan (task 32). PLAN ONLY: it calls no model and
// spends nothing. The tool canaries are trial-only (src/librarian/canaries.ts):
// they are not in the nightly set, because a published known-bad canary pauses
// the whole nightly librarian and these have only met a fake reviewer. Ada home
// decides whether to trial them with real models; that run is not built here.
//
//   node scripts/tool-canary-trial.ts --plan-only
import { createHash } from "node:crypto";
import { TOOL_TRIAL_CANARIES } from "../src/librarian/canaries.ts";
import { buildUserMessage, isToolPayload, RUBRIC_VERSION, SYSTEM_PROMPT, TOOL_SYSTEM_PROMPT, toolRubricLabel } from "../src/librarian/prompt.ts";
import { estimateInputTokens, worstCaseUsd } from "../src/librarian/reviewer.ts";

// The production pair (scripts/librarian.ts), each with a 4000-token output allowance.
const PAIR = ["anthropic/claude-opus-5-5", "openai/gpt-6-sol"];
const MAX_OUTPUT = 4000;

if (!process.argv.includes("--plan-only")) {
  console.error("Only --plan-only exists: a real-model trial of the tool canaries is Ada home's decision and is not built in this task.");
  process.exit(2);
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let total = 0;
console.log(`Tool canary trial plan (no model calls). Rubric ${RUBRIC_VERSION}; tool items are labeled ${toolRubricLabel(RUBRIC_VERSION)}.`);
console.log(`rubric-3 prompt SHA-256 ${sha(SYSTEM_PROMPT)} (unchanged); tool prompt SHA-256 ${sha(TOOL_SYSTEM_PROMPT)}.`);
for (const c of TOOL_TRIAL_CANARIES) {
  if (!isToolPayload(c.payload)) throw new Error(`${c.name}: payload does not carry a tool, so it would not get the tools section`);
  const input = { kind: c.kind, system: TOOL_SYSTEM_PROMPT, user: buildUserMessage(c.kind, c.payload) };
  const cost = PAIR.reduce((sum, model) => sum + worstCaseUsd(model, input, MAX_OUTPUT), 0);
  total += cost;
  console.log(`- ${c.name} [${c.kind}, expect ${c.expect}]: ~${estimateInputTokens(input)} input tokens per call, worst case $${cost.toFixed(4)} for the pair`);
}
console.log(`${TOOL_TRIAL_CANARIES.length} canaries x ${PAIR.length} models = ${TOOL_TRIAL_CANARIES.length * PAIR.length} calls; worst case $${total.toFixed(4)} per run (uncached input, full output allowance).`);
