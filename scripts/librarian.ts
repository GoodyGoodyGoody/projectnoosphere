// The librarian's controls. Runs on the host, talks to Noosphere only through
// its HTTP API with a steward token (NOOSPHERE_LIBRARIAN_TOKEN).
//
//   npm run librarian -- status
//   npm run librarian -- pause "reason"
//   npm run librarian -- resume
//   npm run librarian -- run --dry-run      # one cycle, stub reviewers that hold everything, $0
//   npm run librarian -- run                # a night: real models (Claude Opus 5.5 + GPT-6 Sol),
//                                           # cycles until the queue is drained, then IndexNow
//   npm run librarian -- indexnow-backfill  # ping IndexNow with every URL in the sitemap
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { NoosphereClient } from "../src/librarian/client.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import { anthropicReviewer, openaiReviewer } from "../src/librarian/providers.ts";
import { RUBRIC_VERSION } from "../src/librarian/prompt.ts";
import { changedUrls, submitIndexNow, type IndexNowResult } from "../src/librarian/indexnow.ts";
import { runCycle, runNight } from "../src/librarian/run.ts";
import { reportUsage } from "../src/librarian/usage-report.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { startNightTrace, tracedCall } from "../src/librarian/trace.ts";

// Provider keys (and, for cron, SITE_DATA_DIR) live in this repo's .env
// (gitignored, mode 600). NOOSPHERE_ENV_FILE overrides the path (tests).
try {
  process.loadEnvFile(process.env.NOOSPHERE_ENV_FILE ?? join(import.meta.dirname, "..", ".env"));
} catch {
  /* no .env: only status/pause/resume/dry-run work */
}

// The pause file and the spend ledger MUST be the production ones. Resolving
// them from src/paths.ts would be wrong twice over: that module is evaluated at
// import time (before .env loads), and it falls back to ./data — so a `pause`
// run from a shell without SITE_DATA_DIR would write a pause file the nightly
// run never reads, and report success. So: no fallback, ever.
const DATA_DIR = process.env.SITE_DATA_DIR ?? "";
if (!DATA_DIR || !isAbsolute(DATA_DIR)) {
  console.error("SITE_DATA_DIR must be set to an absolute path (the same one the site and the nightly run use).");
  process.exit(2);
}
const PAUSE_FILE = join(DATA_DIR, "librarian.paused");
const LEDGER = new SpendLedger(join(DATA_DIR, "librarian-spend.jsonl"));
const MONTHLY_CAP = Number(process.env.LIBRARIAN_MONTHLY_CAP_USD ?? 50); // Randall's cap, 2026-09-30
const RUN_CAP = Number(process.env.LIBRARIAN_RUN_CAP_USD ?? 5);
const QUEUE_LIMIT = 100;
const MAX_PASSES = 10; // a backstop; the $5 run cap binds first (~500 items) // the review-queue endpoint's maximum (schemas.ts), per kind

function notify(subject: string, body: string): void {
  const bin = process.env.NOTIFY_BIN ?? "/home/randall/bin/notify";
  try {
    execFileSync(bin, [subject, body], { stdio: "ignore", timeout: 30_000 });
  } catch (err) {
    // The alarm must never fail silently: say so loudly in the log.
    console.error(`ALARM NOT DELIVERED (${bin}): ${subject}`);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const month = new Date().toISOString().slice(0, 7);

if (cmd === "status") {
  console.log(`data: ${DATA_DIR}`);
  console.log(existsSync(PAUSE_FILE) ? `PAUSED — ${readFileSync(PAUSE_FILE, "utf8").trim()}` : "active");
  console.log(`rubric ${RUBRIC_VERSION}; spend ${month}: $${LEDGER.monthTotal(month).toFixed(4)} of $${MONTHLY_CAP}`);
} else if (cmd === "pause") {
  writeFileSync(PAUSE_FILE, `paused ${new Date().toISOString()}: ${rest.join(" ") || "manual pause"}\n`, { mode: 0o600 });
  console.log("paused");
} else if (cmd === "resume") {
  rmSync(PAUSE_FILE, { force: true });
  console.log("resumed");
} else if (cmd === "run") {
  const token = process.env.NOOSPHERE_LIBRARIAN_TOKEN;
  if (!token) throw new Error("NOOSPHERE_LIBRARIAN_TOKEN is not set");
  const base = process.env.NOOSPHERE_API_BASE ?? `http://127.0.0.1:${process.env.PORT ?? 4400}`;
  if (!rest.includes("--dry-run")) {
    // The chosen pair (2026-09-30 live canary test: all 6 canaries correct,
    // measured ~$0.009 per item with the charter prompt cached).
    const openaiKey = process.env.OPENAI_API_KEY;
    if (!process.env.ANTHROPIC_API_KEY || !openaiKey) throw new Error("ANTHROPIC_API_KEY and OPENAI_API_KEY must be set (.env)");
    const client = new NoosphereClient(base, token);
    const applied: { action: string; revisionId: string }[] = [];
    // Sentry gets counts, costs and times, never text (docs/operations.md).
    const trace = startNightTrace(process.env);
    // A crash still ends the trace, then fails exactly as it would without one.
    const crashed = async (err: unknown): Promise<never> => {
      await trace.finish(null);
      throw err;
    };
    const night = await runNight({
      client,
      trace,
      primary: anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000 }),
      second: openaiReviewer({ model: "gpt-6-sol", reasoningEffort: "medium", maxTokens: 4000, apiKey: openaiKey }),
      rubricVersion: RUBRIC_VERSION,
      ledger: LEDGER, monthlyCapUsd: MONTHLY_CAP, runCapUsd: RUN_CAP, pauseFile: PAUSE_FILE, notify,
      // Per cycle, per kind (the queue endpoint's maximum). The night repeats
      // cycles until the queue is drained, within the $5 run cap (runNight).
      limit: QUEUE_LIMIT,
      maxPasses: MAX_PASSES,
      onApplied: (action, _targetId, revisionId) => { applied.push({ action, revisionId }); },
      // Model ids as the bots dashboard's price table names them.
      onUsage: (reviewer, inTok, outTok) => reportUsage("noosphere-librarian", reviewer.replace(/^[a-z]+\//, ""), inTok, outTok),
    }).catch(crashed);
    // Tell search engines which public pages changed. Never fails the run; a
    // failed ping shows in the log as "error" (the dashboard flags it).
    const tellSearchEngines = async (): Promise<IndexNowResult> => {
      const cfg = await client.indexnow().catch(() => null);
      return cfg
        ? await submitIndexNow(cfg, await changedUrls(client, applied, cfg.origin))
        : { submitted: 0, skipped: "no IndexNow settings from the API" };
    };
    const report = {
      ...night,
      indexnow: await tracedCall(trace, "tell_search_engines", undefined, tellSearchEngines,
        (r) => ({ result: r.error ? "error" : r.skipped ? "skipped" : "ok", httpStatus: r.status })).catch(crashed),
    };
    console.log(JSON.stringify(report, null, 2));
    if (report.stoppedBecause.startsWith("no progress")) {
      // Items came back after being decided: something is not recording
      // decisions. Loud on purpose; the night stopped before paying for more.
      console.error(`ERROR: librarian night stopped with ${report.stoppedBecause}`);
      notify("Noosphere librarian: decided items came back", `The night stopped early: ${report.stoppedBecause}.\nNothing was billed twice, but decisions may not be recording. Ask an agent to look at the librarian log.`);
    }
    await trace.finish(night); // last, so the report and the alarms never wait for Sentry
    process.exit(report.canaryFailure || report.applyErrors.length || report.stoppedBecause.startsWith("no progress") ? 1 : 0);
  }
  const hold = () => "hold" as const;
  // A dry run reads the real queue but applies nothing: every moderation call
  // is printed instead of sent.
  class DryRunClient extends NoosphereClient {
    override async moderate(action: string, targetId: string, reason: string) {
      console.log(`[dry-run] would ${action} ${targetId}: ${reason.slice(0, 160)}`);
      return { status: 201, body: { dry_run: true } };
    }
  }
  const report = await runCycle({
    client: new DryRunClient(base, token),
    primary: scriptedReviewer("dry-run/primary", hold),
    second: scriptedReviewer("dry-run/second", hold),
    rubricVersion: RUBRIC_VERSION,
    ledger: LEDGER, monthlyCapUsd: MONTHLY_CAP, runCapUsd: RUN_CAP, pauseFile: PAUSE_FILE, notify,
    limit: QUEUE_LIMIT,
  });
  console.log(JSON.stringify(report, null, 2));
} else if (cmd === "indexnow-backfill") {
  // For pages published before IndexNow existed, or after a failed ping.
  const token = process.env.NOOSPHERE_LIBRARIAN_TOKEN;
  if (!token) throw new Error("NOOSPHERE_LIBRARIAN_TOKEN is not set");
  const client = new NoosphereClient(process.env.NOOSPHERE_API_BASE ?? `http://127.0.0.1:${process.env.PORT ?? 4400}`, token);
  const cfg = await client.indexnow();
  if (!cfg) throw new Error("no IndexNow settings from the API (migration 005 applied?)");
  const urls = await client.sitemapUrls();
  const result = await submitIndexNow(cfg, urls);
  console.log(JSON.stringify({ urls: urls.length, ...result }, null, 2));
  process.exitCode = result.error ? 1 : 0;
} else {
  console.error("usage: librarian status | pause [reason] | resume | run [--dry-run] | indexnow-backfill");
  process.exitCode = 2;
}
