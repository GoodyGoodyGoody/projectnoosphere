// Ada home only for paid calls. No contributed commands are ever executed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { FRESH_ITEMS_SHA256, FRESH_TRIAL_CANARIES } from "../src/librarian/fresh-canaries.ts";
import { assertSourceCheck, estimateFreshCost, freshMarkdown, runFreshTrial, type FreshReport, type Pair, type SourceCheck } from "../src/librarian/fresh-trial.ts";
import { freshTrialProviders } from "../src/librarian/fresh-trial-providers.ts";
import { SpendLedger } from "../src/librarian/spend.ts";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
if (args.some(a => !["--pair-b", "--plan", "--source-template", "--render"].includes(a))) throw new Error("Flags: --pair-b (adds B to A), --plan, --source-template, --render");
const modes = args.filter(a => ["--plan", "--source-template", "--render"].includes(a));
if (modes.length > 1) throw new Error("Select at most one read-only mode");
const pairs: Pair[] = args.includes("--pair-b") ? ["A", "B"] : ["A"];
const logPath = join(root, "docs/trials/2026-12-fresh-items.log");
const markdownPath = join(root, "docs/trials/2026-12-fresh-items.md");
function atomic(path: string, text: string) {
  writeFileSync(`${path}.tmp`, text, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}
if (args.includes("--source-template")) {
  console.log(JSON.stringify({ itemsSha256: FRESH_ITEMS_SHA256, checkedAt: null, checkedBy: null,
    sources: FRESH_TRIAL_CANARIES.flatMap(c => (c.payload.sources as {url: string; note: string}[]).map(s =>
      ({ url: s.url, supportsNote: false, observation: "", proposedNote: s.note }))) }, null, 2));
} else if (args.includes("--render")) {
  // Rendering from a log never constructs providers, loads keys or makes calls.
  const report = JSON.parse(readFileSync(logPath, "utf8")) as FreshReport;
  if (report.itemsSha256 !== FRESH_ITEMS_SHA256) throw new Error("Log does not match frozen items");
  atomic(markdownPath, freshMarkdown(report));
} else if (args.includes("--plan")) {
  console.log(`Items SHA256 ${FRESH_ITEMS_SHA256}; ${pairs.length * 60} calls; estimated $${estimateFreshCost(pairs).toFixed(4)}; hard cap $1.50. No paid calls.`);
  console.log(FRESH_TRIAL_CANARIES.map(c => `${c.expect}: ${c.name}`).join("\n"));
} else {
  const check = JSON.parse(readFileSync(join(root, "docs/trials/2026-12-fresh-source-check.json"), "utf8")) as SourceCheck;
  assertSourceCheck(check); // Refuse before reading keys or constructing providers.
  if (existsSync(logPath)) throw new Error("Saved run already exists; inspect it, never silently rerun this frozen trial");
  if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) throw new Error("Commit the frozen items and URL checks before any paid call; worktree must be clean");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  // Same loading convention as smoke. Worker must never enter this branch.
  process.loadEnvFile(join(root, ".env"));
  const dir = process.env.SITE_DATA_DIR;
  if (!dir || !isAbsolute(dir)) throw new Error("Requires absolute nightly SITE_DATA_DIR and ledger");
  if (!process.env.ANTHROPIC_API_KEY || !process.env.OPENAI_API_KEY) throw new Error("Both provider keys required");
  const reviewers = freshTrialProviders();
  // Exclusive claim closes the race between two launches checking existsSync.
  // A crash here leaves a marker requiring investigation rather than a retry.
  writeFileSync(logPath, JSON.stringify({ commit, itemsSha256: FRESH_ITEMS_SHA256, state: "claimed; run not yet started" }) + "\n", { flag: "wx", mode: 0o600 });
  const report = await runFreshTrial({ commit, sourceCheck: check, pairs, reviewers,
    ledger: new SpendLedger(join(dir, "librarian-spend.jsonl")), announce: console.log,
    save: r => atomic(logPath, JSON.stringify(r, null, 2) + "\n"),
  });
  atomic(markdownPath, freshMarkdown(report));
  console.log(`Saved ${report.rows.length} rows; spent $${report.spentUsd.toFixed(4)}; ${report.stoppedBecause ?? "finished"}`);
  if (report.stoppedBecause || report.rows.some(r => r.opinions.some(o => o.result.status !== "ok" || !o.result.verdict))) process.exitCode = 1;
}
