// Task 33. Workers use --plan, --history, --source-template, --render only.
// Paid run and --smoke are Ada home only, after exact URL checks and review.
// --source-template prints a pending check; it does not attest to URL access.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { SECURITY_ITEMS_SHA256, SECURITY_TRIAL_CANARIES } from "../src/librarian/security-canaries.ts";
import { assertSecurityFrozen, historicMarkdown, runSecurityTrial, securityInput, securityMarkdown, securityPlan, type SecurityReport } from "../src/librarian/security-trial.ts";
import type { FreshReport, SourceCheck } from "../src/librarian/fresh-trial.ts";
import type { ThirdReport } from "../src/librarian/third-provider-trial.ts";
import { DEFAULT_GEMINI_MODEL } from "../src/librarian/gemini-trial-provider.ts";
import { securityTrialProviders } from "../src/librarian/security-trial-providers.ts";
import { SpendLedger } from "../src/librarian/spend.ts";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const modelAt = args.indexOf("--gemini-model");
const geminiModel = modelAt >= 0 ? args[modelAt + 1] : DEFAULT_GEMINI_MODEL;
const flags = modelAt >= 0 ? args.filter((_, i) => i !== modelAt && i !== modelAt + 1) : args;
if (!geminiModel || geminiModel.startsWith("--") || flags.length > 1 || flags.some(a => !["--plan", "--history", "--source-template", "--render", "--smoke"].includes(a))) throw new Error("Use --plan | --history | --source-template | --render | --smoke, optionally --gemini-model <id>");
const path = (name: string) => join(root, "docs/trials", name);
const logPath = path("2026-12-security-items.log");
const markdownPath = path("2026-12-security-items.md");
const checkPath = path("2026-12-security-source-check.json");
const atomic = (p: string, value: string) => { writeFileSync(`${p}.tmp`, value, { mode: 0o600 }); renameSync(`${p}.tmp`, p); };
const fresh = () => JSON.parse(readFileSync(path("2026-12-fresh-items.log"), "utf8")) as FreshReport;
const third = () => JSON.parse(readFileSync(path("2026-12-third-provider.log"), "utf8")) as ThirdReport;

if (flags.includes("--plan")) {
  console.log(`${securityPlan(geminiModel)}. No paid calls.`);
  console.log(SECURITY_TRIAL_CANARIES.map(c => `${c.expect}: ${c.name}`).join("\n"));
} else if (flags.includes("--source-template")) {
  console.log(JSON.stringify({ itemsSha256: SECURITY_ITEMS_SHA256, checkedAt: null, checkedBy: null,
    sources: SECURITY_TRIAL_CANARIES.flatMap(c => (c.payload.sources as { url: string; note: string }[]).map(s => ({ url: s.url, proposedNote: s.note, supportsNote: false, observation: "" }))) }, null, 2));
} else if (flags.includes("--history")) {
  console.log(historicMarkdown(fresh(), third()));
} else if (flags.includes("--render")) {
  const report = JSON.parse(readFileSync(logPath, "utf8")) as SecurityReport;
  assertSecurityFrozen(report.sourceCheck, report.itemsSha256);
  atomic(markdownPath, securityMarkdown(report, fresh(), third()));
} else {
  const check = JSON.parse(readFileSync(checkPath, "utf8")) as SourceCheck;
  assertSecurityFrozen(check); // Before reading keys or creating providers.
  const smoke = flags.includes("--smoke");
  if (existsSync(logPath)) throw new Error("Saved run already exists; never silently rerun or smoke after the frozen trial");
  if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) throw new Error("Commit before any paid call; worktree must be clean");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  // Environment loading is Ada home's action only. No worker reads an env file.
  process.loadEnvFile(join(root, ".env"));
  const dir = process.env.SITE_DATA_DIR;
  if (!dir || !isAbsolute(dir)) throw new Error("Requires absolute nightly SITE_DATA_DIR and ledger");
  const reviewers = securityTrialProviders(geminiModel);
  const ledger = new SpendLedger(join(dir, "librarian-spend.jsonl"));
  if (smoke) {
    const input = securityInput(0);
    console.log(`Frozen commit ${commit}; ${securityPlan(geminiModel)}; smoke ONE Gemini call only, worst case $${reviewers.gemini.maxCostUsd(input).toFixed(4)} (separate from trial cap)`);
    const result = await reviewers.gemini.review(input);
    const at = new Date().toISOString();
    ledger.append({ at, month: at.slice(0, 7), reviewer: result.reviewer, target: "security:smoke", inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, costUsd: result.costUsd });
    console.log(JSON.stringify({ model: geminiModel, status: result.status, verdict: result.verdict, usage: result.usage, costUsd: result.costUsd }, null, 2));
    if (result.status !== "ok") process.exitCode = 1;
  } else {
    // Exclusive claim prevents concurrent launches; a crash leaves evidence, never a retry.
    writeFileSync(logPath, JSON.stringify({ commit, state: "claimed; run not yet started" }) + "\n", { flag: "wx", mode: 0o600 });
    const report = await runSecurityTrial({ commit, sourceCheck: check, geminiModel, reviewers, ledger, announce: console.log,
      save: r => atomic(logPath, JSON.stringify(r, null, 2) + "\n") });
    atomic(markdownPath, securityMarkdown(report, fresh(), third()));
    console.log(`Saved ${report.rows.length} solo rows; spent $${report.spentUsd.toFixed(4)}; ${report.stoppedBecause ?? "finished"}`);
    if (report.stoppedBecause || report.rows.length !== 108 || report.rows.some(r => !r.result || r.result.status !== "ok")) process.exitCode = 1;
  }
}
