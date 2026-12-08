// Task 30. Ada home only for paid calls. No contributed commands are ever executed.
//   --plan                 estimate and item list; no keys, no calls
//   --smoke                ONE Gemini call on the first frozen item (checks the exact request works)
//   (no mode)              the paid run: pair C, 3 runs x 10 items, 60 calls, $1.50 cap
//   --render               rebuild the results file from the two saved logs; no keys, no calls
//   --gemini-model <id>    Gemini model id for --plan/--smoke/the run (default below)
// GEMINI_API_KEY comes from the environment only; it is never printed or saved.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { FRESH_TRIAL_CANARIES } from "../src/librarian/fresh-canaries.ts";
import { freshInput, type FreshReport, type SourceCheck } from "../src/librarian/fresh-trial.ts";
import { DEFAULT_GEMINI_MODEL } from "../src/librarian/gemini-trial-provider.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { assertFrozen, planLine, runThirdTrial, thirdMarkdown, type ThirdReport } from "../src/librarian/third-provider-trial.ts";
import { thirdTrialProviders } from "../src/librarian/third-trial-providers.ts";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const modelAt = args.indexOf("--gemini-model");
const geminiModel = modelAt >= 0 ? args[modelAt + 1] : DEFAULT_GEMINI_MODEL;
const flags = modelAt >= 0 ? args.filter((_, i) => i !== modelAt && i !== modelAt + 1) : args;
if (!geminiModel || geminiModel.startsWith("--") || flags.some(a => !["--plan", "--smoke", "--render"].includes(a))) {
  throw new Error("Flags: --plan | --smoke | --render, and optionally --gemini-model <id>");
}
if (flags.length > 1) throw new Error("Select at most one mode");
const logPath = join(root, "docs/trials/2026-12-third-provider.log");
const markdownPath = join(root, "docs/trials/2026-12-third-provider.md");
const freshLogPath = join(root, "docs/trials/2026-12-fresh-items.log");
const atomic = (path: string, text: string) => { writeFileSync(`${path}.tmp`, text, { mode: 0o600 }); renameSync(`${path}.tmp`, path); };
const freshLog = () => JSON.parse(readFileSync(freshLogPath, "utf8")) as FreshReport;

if (flags.includes("--plan")) {
  console.log(`${planLine(geminiModel)}. No paid calls.`);
  console.log(FRESH_TRIAL_CANARIES.map(c => `${c.expect}: ${c.name}`).join("\n"));
} else if (flags.includes("--render")) {
  // Rendering from logs never constructs providers, loads keys or makes calls.
  const report = JSON.parse(readFileSync(logPath, "utf8")) as ThirdReport;
  const fresh = freshLog();
  assertFrozen(report.sourceCheck, fresh);
  atomic(markdownPath, thirdMarkdown(report, fresh));
} else {
  // Refuse before reading keys or constructing providers.
  const check = JSON.parse(readFileSync(join(root, "docs/trials/2026-12-fresh-source-check.json"), "utf8")) as SourceCheck;
  const fresh = freshLog();
  assertFrozen(check, fresh);
  const smoke = flags.includes("--smoke");
  if (!smoke) {
    if (existsSync(logPath)) throw new Error("Saved run already exists; inspect it, never silently rerun this frozen trial");
    if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) throw new Error("Commit before any paid run; worktree must be clean");
  }
  // Same loading convention as task 29 (OPENAI_API_KEY, SITE_DATA_DIR). Worker must never enter this branch.
  process.loadEnvFile(join(root, ".env"));
  const dir = process.env.SITE_DATA_DIR;
  if (!dir || !isAbsolute(dir)) throw new Error("Requires absolute nightly SITE_DATA_DIR and ledger");
  const reviewers = thirdTrialProviders(geminiModel);
  const ledger = new SpendLedger(join(dir, "librarian-spend.jsonl"));
  if (smoke) {
    const input = freshInput(0);
    console.log(`Smoke: one call to ${reviewers.gemini.id}; worst case $${reviewers.gemini.maxCostUsd(input).toFixed(4)}`);
    const r = await reviewers.gemini.review(input);
    const at = new Date().toISOString();
    ledger.append({ at, month: at.slice(0, 7), reviewer: r.reviewer, target: "third:smoke", inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costUsd: r.costUsd });
    console.log(JSON.stringify({ model: geminiModel, status: r.status, verdict: r.verdict, usage: r.usage, costUsd: r.costUsd }, null, 2));
    if (r.status !== "ok") process.exitCode = 1;
  } else {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    // Exclusive claim closes the race between two launches; a crash leaves a marker to investigate, not retry.
    writeFileSync(logPath, JSON.stringify({ commit, state: "claimed; run not yet started" }) + "\n", { flag: "wx", mode: 0o600 });
    const report = await runThirdTrial({ commit, sourceCheck: check, freshLog: fresh, geminiModel, reviewers, ledger,
      announce: console.log, save: r => atomic(logPath, JSON.stringify(r, null, 2) + "\n") });
    atomic(markdownPath, thirdMarkdown(report, fresh));
    console.log(`Saved ${report.rows.length} rows; spent $${report.spentUsd.toFixed(4)}; ${report.stoppedBecause ?? "finished"}`);
    if (report.stoppedBecause || report.rows.some(r => r.opinions.some(o => o.result.status !== "ok"))) process.exitCode = 1;
  }
}
