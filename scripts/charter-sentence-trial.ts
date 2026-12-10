// Offline --plan/--prepare/--render; paid --smoke and --run are Ada home only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import { assertCharterFrozen, charterInput, charterMarkdown, charterSchedule, emptyCharterReport, runCharterTrial, type Baselines, type CharterReport } from "../src/librarian/charter-trial.ts";
import { securityTrialProviders } from "../src/librarian/security-trial-providers.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
const root = join(import.meta.dirname, "..");
const path = (name: string) => join(root, "docs/trials", name);
const [flag, ...extra] = process.argv.slice(2);
if (extra.length || !["--plan", "--prepare", "--render", "--smoke", "--run"].includes(flag ?? "")) throw new Error("Use --plan | --prepare | --render | --smoke | --run");
const loadPinned = (name: string, hash: string) => {
  const text = readFileSync(path(name), "utf8");
  if (createHash("sha256").update(text).digest("hex") !== hash) throw new Error(`Saved baseline changed: ${name}`);
  return JSON.parse(text);
};
const baselines: Baselines = {
  security: loadPinned("2026-12-security-items.log", "2df93a158e60df005a1267618c40e8ebf20cf8619a2ec0aaec27581cae066c81"),
  third: loadPinned("2026-12-third-provider.log", "2e53d25bb12dc1cf28b83a6a60714015459d8df0279fd5e34dd88e13ce2389b4"),
};
assertCharterFrozen(baselines);
const model = baselines.security.models.gemini.replace(/^google\//, "");
if (model !== baselines.third.geminiModel) throw new Error("Baseline Gemini model mismatch");
const commit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const logPath = path("2026-12-charter-sentence.log");
const mdPath = path("2026-12-charter-sentence.md");
const atomic = (p: string, text: string) => { writeFileSync(`${p}.tmp`, text, {mode: 0o600}); renameSync(`${p}.tmp`, p); };
const pending = emptyCharterReport(commit, baselines, model);
if (flag === "--plan") {
  console.log(`${charterSchedule().length} solo calls; rubric-3s; estimated $${pending.estimatedUsd.toFixed(4)}; shared hard cap $2.50; Gemini ${model}. No paid calls.`);
  console.log(JSON.stringify(pending.items));
} else if (flag === "--prepare") {
  if (existsSync(logPath)) throw new Error("Saved run exists; use --render");
  atomic(mdPath, charterMarkdown(pending, baselines));
} else if (flag === "--render") {
  atomic(mdPath, charterMarkdown(JSON.parse(readFileSync(logPath, "utf8")), baselines));
} else {
  if (existsSync(logPath)) throw new Error("Saved run exists; never retry a paid trial");
  if (execFileSync("git", ["status", "--porcelain"], {cwd: root, encoding: "utf8"}).trim()) throw new Error("Checkpoint before paid calls; worktree must be clean");
  // Ada home only: workers must never execute this branch or read env files.
  process.loadEnvFile(join(root, ".env"));
  const dir = process.env.SITE_DATA_DIR;
  if (!dir || !isAbsolute(dir)) throw new Error("Requires absolute SITE_DATA_DIR for spend ledger");
  const ledger = new SpendLedger(join(dir, "librarian-spend.jsonl"));
  const reviewers = securityTrialProviders(model);
  if (flag === "--smoke") {
    const input = charterInput("security", 0);
    console.log(`One Gemini smoke call, separate from trial cap; worst case $${reviewers.gemini.maxCostUsd(input).toFixed(4)}`);
    const result = await reviewers.gemini.review(input);
    const at = new Date().toISOString();
    ledger.append({at, month: at.slice(0,7), reviewer: result.reviewer, target: "charter:smoke", ...result.usage, costUsd: result.costUsd});
    console.log(JSON.stringify({model, ...result}, null, 2));
    if (result.status !== "ok") process.exitCode = 1;
  } else {
    writeFileSync(logPath, JSON.stringify({commit, state: "claimed; do not retry"}), {flag: "wx", mode: 0o600});
    const report = await runCharterTrial({commit, baselines, geminiModel: model, reviewers, ledger,
      save: r => atomic(logPath, JSON.stringify(r, null, 2) + "\n")});
    atomic(mdPath, charterMarkdown(report, baselines));
    console.log(`Saved ${report.rows.length} solo rows; spent $${report.spentUsd.toFixed(4)}; ${report.stoppedBecause ?? "finished"}`);
    if (report.stoppedBecause || report.rows.length !== charterSchedule().length || report.rows.some(x => !x.result || x.result.status !== "ok")) process.exitCode = 1;
  }
}
