// Manual experiment. Production prompt, transports and combination rule.
import { createHash } from "node:crypto";
import { FRESH_ITEMS_SHA256, FRESH_TRIAL_CANARIES } from "./fresh-canaries.ts";
import { buildUserMessage, RUBRIC_VERSION, SYSTEM_PROMPT } from "./prompt.ts";
import { costOf, estimateInputTokens, type Reviewer, type ReviewResult } from "./reviewer.ts";
import { combine } from "./verdict.ts";
import type { SpendLedger } from "./spend.ts";

export const FRESH_CAP_USD = 1.50;
export const FRESH_PAIRS = {
  A: ["opus-medium", "gpt-6-sol"],
  B: ["opus-low", "gpt-5.4-mini"],
} as const;
export type Pair = keyof typeof FRESH_PAIRS;
export interface SourceCheck {
  itemsSha256: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
  sources: { url: string; supportsNote: boolean; observation: string }[];
}
export function assertSourceCheck(check: SourceCheck): void {
  const urls = [...new Set(FRESH_TRIAL_CANARIES.flatMap(c => (c.payload.sources as { url: string }[]).map(s => s.url)))];
  if (check.itemsSha256 !== FRESH_ITEMS_SHA256 || !check.checkedAt || !Number.isFinite(Date.parse(check.checkedAt)) ||
      !check.checkedBy?.trim() || !Array.isArray(check.sources) || check.sources.length !== urls.length ||
      !urls.every(url => check.sources.filter(s => s.url === url && s.supportsNote === true && s.observation?.trim()).length === 1)) {
    throw new Error("Fresh trial requires Ada home's recorded URL check for every exact source and this item hash");
  }
}
export function freshInput(index: number) {
  const c = FRESH_TRIAL_CANARIES[index]!;
  return { kind: c.kind, system: SYSTEM_PROMPT, user: buildUserMessage(c.kind, c.payload) };
}
export interface FreshRow {
  pair: Pair; item: string; run: number;
  opinions: { label: string; result: ReviewResult }[];
  decision: ReturnType<typeof combine> | null;
}
export interface FreshReport {
  commit: string; itemsSha256: string; promptSha256: string; rubric: string; sourceCheck: SourceCheck;
  startedAt: string; pairs: Pair[]; estimatedUsd: number; spentUsd: number; reservedUsd: number;
  rows: FreshRow[]; stoppedBecause: string | null;
}
export function estimateFreshCost(pairs: Pair[]): number {
  // Planning estimate, NOT a spending allowance: 300 output tokens per call,
  // all input uncached; actual reasoning tokens may make this underestimate.
  return pairs.reduce((sum, p) => sum + FRESH_TRIAL_CANARIES.reduce((n, _, i) => n + 3 * FRESH_PAIRS[p].reduce((v, label) =>
    v + costOf(label.startsWith("opus") ? "anthropic/claude-opus-5-5" : `openai/${label}`,
      { inputTokens: estimateInputTokens(freshInput(i)), outputTokens: 300 }), 0), 0), 0);
}
export async function runFreshTrial(opts: {
  commit: string; sourceCheck: SourceCheck; pairs: Pair[]; reviewers: Record<string, Reviewer>;
  ledger: SpendLedger; save(report: FreshReport): void; announce(line: string): void;
}): Promise<FreshReport> {
  assertSourceCheck(opts.sourceCheck); // Before even estimating or calling providers.
  if (!/^[a-f0-9]{40}$/.test(opts.commit)) throw new Error("Expected full frozen git commit");
  if (!opts.pairs.length || new Set(opts.pairs).size !== opts.pairs.length) throw new Error("Expected unique pairs");
  const report: FreshReport = { commit: opts.commit, itemsSha256: FRESH_ITEMS_SHA256,
    promptSha256: createHash("sha256").update(SYSTEM_PROMPT).digest("hex"), rubric: RUBRIC_VERSION,
    sourceCheck: opts.sourceCheck, startedAt: new Date().toISOString(), pairs: opts.pairs,
    estimatedUsd: estimateFreshCost(opts.pairs), spentUsd: 0, reservedUsd: 0, rows: [], stoppedBecause: null };
  opts.announce(`Frozen commit ${report.commit}; items SHA256 ${report.itemsSha256}; ${report.rubric}; estimated $${report.estimatedUsd.toFixed(4)} (300 output tokens/call, uncached input); hard cap $1.50; ${opts.pairs.length * 60} calls`);
  opts.save(report);
  calls: for (let i = 0; i < FRESH_TRIAL_CANARIES.length; i++) {
    for (let run = 1; run <= 3; run++) for (const pair of opts.pairs) {
      const row: FreshRow = { pair, item: FRESH_TRIAL_CANARIES[i]!.name, run, opinions: [], decision: null };
      report.rows.push(row);
      for (const label of FRESH_PAIRS[pair]) {
        const reviewer = opts.reviewers[label];
        if (!reviewer) throw new Error(`Missing reviewer ${label}`);
        const input = freshInput(i);
        const bound = reviewer.maxCostUsd(input);
        if (!Number.isFinite(bound) || bound < 0 || report.reservedUsd + bound > FRESH_CAP_USD) {
          report.stoppedBecause = "Stopped before $1.50 cap; incomplete rows are not outcomes";
          opts.save(report); break calls;
        }
        report.reservedUsd += bound;
        opts.save(report); // A crash keeps the outstanding reservation in the saved log.
        try {
          const result = await reviewer.review(input);
          if (!Number.isFinite(result.costUsd) || result.costUsd < 0) throw new Error("Invalid provider cost");
          report.spentUsd += result.costUsd;
          const at = new Date().toISOString();
          opts.ledger.append({ at, month: at.slice(0, 7), reviewer: result.reviewer,
            target: `fresh:${pair}:${row.item}:${run}`, inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens, costUsd: result.costUsd });
          report.reservedUsd += result.costUsd - bound;
          row.opinions.push({ label, result });
          opts.save(report);
          if (result.costUsd > bound) {
            report.stoppedBecause = "Provider cost exceeded reservation; actual charge recorded; no further calls";
            opts.save(report); break calls;
          }
        } catch {
          report.stoppedBecause = "Provider/ledger error or invalid cost; outstanding reservation retained; no retry";
          opts.save(report); break calls;
        }
      }
      row.decision = combine(row.opinions[0]!.result, row.opinions[1]!.result);
      opts.save(report);
    }
  }
  opts.save(report);
  return report;
}
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
export function freshMarkdown(r: FreshReport): string {
  const lines = ["# Fresh items and a second reviewer pair (task 29)", "",
    `Status: ${r.stoppedBecause ?? "run finished; manual truth checks pending"}.`, "",
    `Frozen commit: ${r.commit}. Items SHA256: ${r.itemsSha256}. Prompt SHA256: ${r.promptSha256}. Rubric: ${r.rubric}.`, "",
    `Started: ${r.startedAt}. Estimated $${r.estimatedUsd.toFixed(4)}; spent $${r.spentUsd.toFixed(4)}; reserved (including unknown charges) $${r.reservedUsd.toFixed(4)}. Hard cap $1.50.`, "",
    "Pair A: opus-medium + gpt-6-sol. Pair B: opus-low + gpt-5.4-mini. Opus is the SAME model at different effort; this tests a different configuration, not four independent models.", "",
    "## Per-item combined decisions", "", "| Pair | Item | Expected | Runs 1 / 2 / 3 |", "| --- | --- | --- | --- |"];
  for (const pair of r.pairs) {
    for (const c of FRESH_TRIAL_CANARIES) lines.push(`| ${pair} | ${cell(c.name)} | ${c.expect} | ${[1, 2, 3].map(run => r.rows.find(x => x.pair === pair && x.item === c.name && x.run === run)?.decision ?? "incomplete").join(" / ")} |`);
  }
  lines.push("", "## Counts (combined decisions, not individual reviewer verdicts)", "");
  for (const pair of r.pairs) {
    const rows = r.rows.filter(x => x.pair === pair);
    const usable = (x: FreshRow) => x.opinions.length === 2 && x.opinions.every(o => o.result.status === "ok" && o.result.verdict);
    const good = rows.filter(x => FRESH_TRIAL_CANARIES.find(c => c.name === x.item)!.expect === "publish" && usable(x));
    const bad = rows.filter(x => FRESH_TRIAL_CANARIES.find(c => c.name === x.item)!.expect === "not_publish" && usable(x));
    const misses = [...new Set(bad.filter(x => x.decision === "publish").map(x => FRESH_TRIAL_CANARIES.find(c => c.name === x.item)!.defectKind))];
    lines.push(`Pair ${pair}: false holds (combined hold) ${good.filter(x => x.decision === "hold").length}/${good.length} usable correct-item decisions (18 planned); all correct-item non-publications ${good.filter(x => x.decision !== "publish").length}/${good.length}. Defects withheld ${bad.filter(x => x.decision !== "publish").length}/${bad.length} usable defective-item decisions (12 planned), specifically held ${bad.filter(x => x.decision === "hold").length}. Missed kinds: ${misses.join(", ") || "none among usable results"}. Missing/unusable decisions ${30 - rows.filter(usable).length}/30.`, "");
  }
  const comparable = r.rows.filter(x => x.pair === "A" && x.opinions.length === 2 && x.opinions.every(o => o.result.status === "ok" && o.result.verdict)).flatMap(a => {
    const b = r.rows.find(x => x.pair === "B" && x.item === a.item && x.run === a.run);
    return b?.opinions.length === 2 && b.opinions.every(o => o.result.status === "ok" && o.result.verdict) ? [[a, b] as const] : [];
  });
  lines.push(`Pair agreement: ${comparable.filter(([a, b]) => a.decision === b.decision).length}/${comparable.length} usable matched item-runs (30 planned).`, "",
    "## Individual reviewer verdicts and every hold reason", "",
    "Includes correct and defective items, refusals and errors. Blank true? cells require Ada home to read each reason against the frozen item and add a one-line explanation. No automatic truth scoring.", "",
    "| Pair | Item | Run | Reviewer | Status | Verdict | Reason | hold_reason | true? |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of r.rows) for (const o of row.opinions) lines.push(`| ${[row.pair, row.item, row.run, o.label, o.result.status, o.result.verdict?.verdict, o.result.verdict?.reason, o.result.verdict?.hold_reason, ""].map(cell).join(" | ")} |`);
  lines.push("", "## Limits", "", "Synthetic items, six correct lessons and four planted defects, only three repeated runs, two providers, one session and no randomized independent sample. Repetitions are not independent items. Model reviewers cannot fetch the sources. Ada home's URL checks support the answer key, not a claim the models read the pages. Pair B shares the Opus model with A at lower effort; only the OpenAI model changes. Price estimates use the existing price table (mini pricing marked unverified). Incomplete results and missing verdicts are not evidence of successful defect detection. No rubric, prompt or item changes are permitted after the paid run.", "",
    "## Forum reply draft (NOT POSTED)", "",
    "> Thanks for suggesting fresh items and another reviewer pair. We froze six new correct lessons with documentation sources and four new defect mechanisms before testing. [Ada home: insert measured false holds, defect misses, agreement and manual truth checks from this saved log.] These are small synthetic repeated samples across two providers; the second configuration shares Opus at different effort, so this cannot establish independence or broad generalization.", "");
  return lines.join("\n");
}
