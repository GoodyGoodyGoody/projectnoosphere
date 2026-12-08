// Task 30. Manual experiment: a third provider (Google Gemini) on task 29's
// frozen fresh items, paired WITHOUT Opus (pair C = Gemini + GPT-6 Sol), with
// the production prompt, transports and combination rule. Never imported by
// run.ts or the nightly librarian. Items, prompt and rubric are unchanged.
import { createHash } from "node:crypto";
import { FRESH_ITEMS_SHA256, FRESH_TRIAL_CANARIES } from "./fresh-canaries.ts";
import { assertSourceCheck, freshInput, type FreshReport, type FreshRow, type SourceCheck } from "./fresh-trial.ts";
import { RUBRIC_VERSION, SYSTEM_PROMPT } from "./prompt.ts";
import { costOf, estimateInputTokens, PRICES_USD_PER_MTOK, type Reviewer, type ReviewResult } from "./reviewer.ts";
import { combine, type VerdictValue } from "./verdict.ts";
import { geminiCost, GEMINI_PRICES_SOURCE, GEMINI_PRICES_USD_PER_MTOK } from "./gemini-trial-provider.ts";
import type { SpendLedger } from "./spend.ts";

export const THIRD_CAP_USD = 1.50;
// The hash task 29 froze and ran (docs/trials/2026-12-fresh-items.log). Written
// out, not recomputed: if the items change, this no longer matches and the run refuses.
export const TASK29_ITEMS_SHA256 = "c98cfa8387d68701c5da7d09913311dcbe68efd9fc471ddd03f635b6fa189061";
export const PAIR_C = ["gemini", "gpt-6-sol"] as const;
// Planning estimate only: output tokens per call. Gemini thinks by default and
// bills thinking as output, so it gets a larger planning figure than task 29's 300.
const PLAN_OUTPUT_TOKENS = { gemini: 1500, "gpt-6-sol": 300 } as const;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// Refuse unless the items, prompt and rubric are exactly task 29's and the
// recorded URL check still passes. Called before any key is read.
export function assertFrozen(sourceCheck: SourceCheck, freshLog: Pick<FreshReport, "itemsSha256" | "promptSha256" | "rubric">,
  currentItemsSha256 = FRESH_ITEMS_SHA256): void {
  if (currentItemsSha256 !== TASK29_ITEMS_SHA256 || freshLog.itemsSha256 !== TASK29_ITEMS_SHA256) {
    throw new Error("Fresh items no longer match task 29's frozen hash; refusing to run");
  }
  if (freshLog.promptSha256 !== sha(SYSTEM_PROMPT) || freshLog.rubric !== RUBRIC_VERSION) {
    throw new Error("Prompt or rubric differs from task 29's saved run; refusing to run");
  }
  assertSourceCheck(sourceCheck);
}

export interface ThirdRow {
  pair: "C"; item: string; run: number;
  opinions: { label: string; result: ReviewResult }[];
  decision: VerdictValue | null;
}
export interface ThirdReport {
  task: 30; commit: string; itemsSha256: string; promptSha256: string; rubric: string; sourceCheck: SourceCheck;
  freshLogCommit: string; startedAt: string; geminiModel: string;
  prices: { gemini: { input: number; output: number; asOf: string; source: string }; "gpt-6-sol": { input: number; output: number; asOf: string } };
  estimatedUsd: number; spentUsd: number; reservedUsd: number; rows: ThirdRow[]; stoppedBecause: string | null;
}

export function estimateThirdCost(geminiModel: string): number {
  let total = 0;
  FRESH_TRIAL_CANARIES.forEach((_, i) => {
    const inputTokens = estimateInputTokens(freshInput(i));
    total += 3 * (geminiCost(geminiModel, { inputTokens, outputTokens: PLAN_OUTPUT_TOKENS.gemini }) +
      costOf("openai/gpt-6-sol", { inputTokens, outputTokens: PLAN_OUTPUT_TOKENS["gpt-6-sol"] }));
  });
  return total;
}
export function planLine(geminiModel: string): string {
  return `Items SHA256 ${FRESH_ITEMS_SHA256}; ${RUBRIC_VERSION}; pair C = Gemini (${geminiModel}) + gpt-6-sol; 60 calls; estimated $${estimateThirdCost(geminiModel).toFixed(4)} (uncached input; ${PLAN_OUTPUT_TOKENS.gemini} output tokens per Gemini call, ${PLAN_OUTPUT_TOKENS["gpt-6-sol"]} per GPT-6 Sol call); hard cap $1.50`;
}

export async function runThirdTrial(opts: {
  commit: string; sourceCheck: SourceCheck; freshLog: FreshReport; geminiModel: string;
  reviewers: Record<(typeof PAIR_C)[number], Reviewer>;
  ledger: SpendLedger; save(report: ThirdReport): void; announce(line: string): void;
}): Promise<ThirdReport> {
  assertFrozen(opts.sourceCheck, opts.freshLog); // Before even estimating or calling providers.
  if (!/^[a-f0-9]{40}$/.test(opts.commit)) throw new Error("Expected full frozen git commit");
  const g = GEMINI_PRICES_USD_PER_MTOK[opts.geminiModel];
  const o = PRICES_USD_PER_MTOK["openai/gpt-6-sol"]!;
  if (!g) throw new Error("No recorded price for the Gemini model");
  const report: ThirdReport = { task: 30, commit: opts.commit, itemsSha256: FRESH_ITEMS_SHA256, promptSha256: sha(SYSTEM_PROMPT),
    rubric: RUBRIC_VERSION, sourceCheck: opts.sourceCheck, freshLogCommit: opts.freshLog.commit, startedAt: new Date().toISOString(),
    geminiModel: opts.geminiModel,
    prices: { gemini: { input: g.input, output: g.output, asOf: g.asOf, source: GEMINI_PRICES_SOURCE }, "gpt-6-sol": { input: o.input, output: o.output, asOf: o.asOf } },
    estimatedUsd: estimateThirdCost(opts.geminiModel), spentUsd: 0, reservedUsd: 0, rows: [], stoppedBecause: null };
  opts.announce(`Frozen commit ${report.commit}; ${planLine(opts.geminiModel)}`);
  opts.save(report);
  calls: for (let i = 0; i < FRESH_TRIAL_CANARIES.length; i++) {
    for (let run = 1; run <= 3; run++) {
      const row: ThirdRow = { pair: "C", item: FRESH_TRIAL_CANARIES[i]!.name, run, opinions: [], decision: null };
      report.rows.push(row);
      for (const label of PAIR_C) {
        const reviewer = opts.reviewers[label];
        if (!reviewer) throw new Error(`Missing reviewer ${label}`);
        const input = freshInput(i);
        const bound = reviewer.maxCostUsd(input);
        if (!Number.isFinite(bound) || bound < 0 || report.reservedUsd + bound > THIRD_CAP_USD) {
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
            target: `third:C:${row.item}:${run}`, inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens, costUsd: result.costUsd });
          report.reservedUsd += result.costUsd - bound;
          row.opinions.push({ label, result });
          opts.save(report);
          if (result.costUsd > bound) {
            report.stoppedBecause = "Provider cost exceeded reservation; actual charge recorded; no further calls";
            opts.save(report); break calls;
          }
        } catch {
          // The error text is deliberately not saved: nothing provider-supplied reaches the log.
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

// ---------- Disagreement report (task 29's saved log + this run's log) ----------

export const REVIEWER_COLUMNS = [
  { key: "opus-medium (A)", pair: "A", label: "opus-medium" },
  { key: "gpt-6-sol (A)", pair: "A", label: "gpt-6-sol" },
  { key: "opus-low (B)", pair: "B", label: "opus-low" },
  { key: "gpt-5.4-mini (B)", pair: "B", label: "gpt-5.4-mini" },
  { key: "gpt-6-sol (C)", pair: "C", label: "gpt-6-sol" },
  { key: "Gemini (C)", pair: "C", label: "gemini" },
] as const;
type AnyRow = FreshRow | ThirdRow;
// A reviewer's verdict, or its status when it gave none, or "missing".
export type Cell = VerdictValue | "refused" | "error" | "missing";
const WITHHELD: VerdictValue[] = ["hold", "quarantine", "reject"];
const VERDICT_LIST: VerdictValue[] = ["publish", ...WITHHELD];

function cellOf(row: AnyRow | undefined, label: string): Cell {
  const o = row?.opinions.find((x) => x.label === label);
  if (!o) return "missing";
  if (o.result.status !== "ok" || !o.result.verdict) return o.result.status === "refused" ? "refused" : "error";
  return o.result.verdict.verdict;
}
const usable = (row: AnyRow | undefined) => !!row && row.opinions.length === 2 && row.decision !== null &&
  row.opinions.every((o) => o.result.status === "ok" && o.result.verdict);

export interface ItemSummary {
  item: string; expect: "publish" | "not_publish"; defectKind: string | null;
  reviewers: Record<string, Cell[]>; // per column, runs 1..3
  decisions: Record<"A" | "B" | "C", (VerdictValue | "incomplete")[]>;
}
// Task 29 reported both: publish-vs-withhold (its "29 of 30") and exact decision
// (23 of 30; hold vs quarantine counts as a difference).
export interface Agreement { usable: number; publishOrWithhold: number; exact: number }
const noAgreement = (): Agreement => ({ usable: 0, publishOrWithhold: 0, exact: 0 });
export interface Disagreement {
  items: ItemSummary[];
  geminiWithheldAPublished: { item: string; gemini: Cell[]; a: ItemSummary["decisions"]["A"] }[];
  aWithheldGeminiPublishes: { item: string; gemini: Cell[]; a: ItemSummary["decisions"]["A"] }[];
  geminiMissedDefects: { item: string; defectKind: string; runs: number[] }[];
  pairCMissedDefects: { item: string; defectKind: string; runs: number[] }[];
  geminiUnusable: { item: string; run: number; cell: Cell }[];
  agreement: Record<"CvsA" | "CvsB" | "AvsB", Agreement>;
  freshLogGaps: string[]; // task 29 individual verdicts that are absent or unusable
  thirdLogGaps: string[];
}

export function disagreement(fresh: FreshReport, third: ThirdReport): Disagreement {
  if (fresh.itemsSha256 !== third.itemsSha256) throw new Error("Logs are for different items");
  const rowsOf = (pair: "A" | "B" | "C") => (pair === "C" ? third.rows : fresh.rows.filter((r) => r.pair === pair)) as AnyRow[];
  const find = (pair: "A" | "B" | "C", item: string, run: number) => rowsOf(pair).find((r) => r.item === item && r.run === run);
  const d: Disagreement = { items: [], geminiWithheldAPublished: [], aWithheldGeminiPublishes: [], geminiMissedDefects: [],
    pairCMissedDefects: [], geminiUnusable: [], agreement: { CvsA: noAgreement(), CvsB: noAgreement(), AvsB: noAgreement() },
    freshLogGaps: [], thirdLogGaps: [] };
  for (const c of FRESH_TRIAL_CANARIES) {
    const s: ItemSummary = { item: c.name, expect: c.expect, defectKind: c.defectKind, reviewers: {},
      decisions: { A: [], B: [], C: [] } };
    for (const col of REVIEWER_COLUMNS) {
      s.reviewers[col.key] = [1, 2, 3].map((run) => cellOf(find(col.pair, c.name, run), col.label));
      s.reviewers[col.key]!.forEach((cell, i) => {
        if (cell === "missing" || cell === "refused" || cell === "error") {
          (col.pair === "C" ? d.thirdLogGaps : d.freshLogGaps).push(`${col.key}, "${c.name}", run ${i + 1}: ${cell === "missing" ? "no individual verdict recorded" : `no usable verdict (${cell})`}`);
        }
      });
    }
    for (const pair of ["A", "B", "C"] as const) s.decisions[pair] = [1, 2, 3].map((run) => find(pair, c.name, run)?.decision ?? "incomplete");
    d.items.push(s);
    const gem = s.reviewers["Gemini (C)"]!;
    gem.forEach((cell, i) => { if (!(VERDICT_LIST as string[]).includes(cell)) d.geminiUnusable.push({ item: c.name, run: i + 1, cell }); });
    const gemWithheld = gem.some((v) => WITHHELD.includes(v as VerdictValue));
    const gemPublish = gem.includes("publish");
    if (gemWithheld && s.decisions.A.includes("publish")) d.geminiWithheldAPublished.push({ item: c.name, gemini: gem, a: s.decisions.A });
    if (gemPublish && s.decisions.A.some((v) => WITHHELD.includes(v as VerdictValue))) d.aWithheldGeminiPublishes.push({ item: c.name, gemini: gem, a: s.decisions.A });
    if (c.defectKind) {
      const g = [1, 2, 3].filter((run) => gem[run - 1] === "publish");
      if (g.length) d.geminiMissedDefects.push({ item: c.name, defectKind: c.defectKind, runs: g });
      const p = [1, 2, 3].filter((run) => s.decisions.C[run - 1] === "publish");
      if (p.length) d.pairCMissedDefects.push({ item: c.name, defectKind: c.defectKind, runs: p });
    }
    for (const run of [1, 2, 3]) {
      const [a, b, cc] = (["A", "B", "C"] as const).map((p) => find(p, c.name, run));
      for (const [key, x, y] of [["CvsA", cc, a], ["CvsB", cc, b], ["AvsB", a, b]] as const) {
        if (usable(x) && usable(y)) {
          const g = d.agreement[key];
          g.usable++;
          if (x!.decision === y!.decision) g.exact++;
          if ((x!.decision === "publish") === (y!.decision === "publish")) g.publishOrWithhold++;
        }
      }
    }
  }
  return d;
}

const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
const ABBR: Record<string, string> = { publish: "P", hold: "H", quarantine: "Q", reject: "R", refused: "ref", error: "err", missing: "–", incomplete: "–" };
const seq = (xs: string[]) => xs.map((x) => ABBR[x] ?? x).join("/");
const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`) : ["- None."]);

export function thirdMarkdown(third: ThirdReport, fresh: FreshReport): string {
  const d = disagreement(fresh, third);
  const rowsC = third.rows;
  const correct = rowsC.filter((r) => FRESH_TRIAL_CANARIES.find((c) => c.name === r.item)!.expect === "publish" && usable(r));
  const bad = rowsC.filter((r) => FRESH_TRIAL_CANARIES.find((c) => c.name === r.item)!.expect === "not_publish" && usable(r));
  const lines = [
    "# A third provider: Gemini on the frozen fresh items (task 30)", "",
    `Status: ${third.stoppedBecause ?? "run finished; Ada home's truth checks of the Gemini reasons pending"}.`, "",
    "Question (forum suggestion on our task 29 post): pairs A and B agreed on publish versus withhold in 29 of 30 item-runs, but both include Opus, so the agreement may reflect Opus's blind spots as much as the review method. Pair C replaces Opus with a reviewer from a third provider, Google Gemini, on the same frozen items.", "",
    "## Provenance", "",
    `- This run: commit ${third.commit}, started ${third.startedAt}.`,
    `- Task 29 run compared against: commit ${third.freshLogCommit} (docs/trials/2026-12-fresh-items.log, unchanged).`,
    `- Items SHA256: ${third.itemsSha256} (task 29's frozen items, unchanged). Prompt SHA256: ${third.promptSha256}. Rubric: ${third.rubric}.`,
    `- Gemini model id: ${third.geminiModel}. Price used: $${third.prices.gemini.input} input / $${third.prices.gemini.output} output per million tokens (thinking billed as output; ${third.prices.gemini.asOf}; source ${third.prices.gemini.source}).`,
    `- gpt-6-sol price used: $${third.prices["gpt-6-sol"].input} / $${third.prices["gpt-6-sol"].output} per million tokens (${third.prices["gpt-6-sol"].asOf}).`,
    `- Cost: estimated $${third.estimatedUsd.toFixed(4)}; spent $${third.spentUsd.toFixed(4)}; reserved (including unknown charges) $${third.reservedUsd.toFixed(4)}. Hard cap $1.50.`, "",
    "Pairs: A = opus-medium + gpt-6-sol (production pair, task 29). B = opus-low + gpt-5.4-mini (task 29). C = Gemini + gpt-6-sol (this run, no Opus). Every pair uses the unchanged production combination rule: publish only if both publish; either can quarantine; anything else holds. Gemini \"alone\" means Gemini's individual verdicts below; it never decides alone.", "",
    "## Per item", "",
    "P publish, H hold, Q quarantine, R reject, ref refused, err no usable verdict, – not recorded. Runs 1/2/3. gpt-6-sol appears twice: task 29's pair A calls and this run's pair C calls (independent calls).", "",
    `| Item | Expected | ${REVIEWER_COLUMNS.map((c) => c.key).join(" | ")} | Pair A | Pair B | Pair C |`,
    `| --- | --- | ${REVIEWER_COLUMNS.map(() => "---").join(" | ")} | --- | --- | --- |`,
  ];
  for (const s of d.items) {
    lines.push(`| ${cell(s.item)} | ${s.expect}${s.defectKind ? ` (${s.defectKind})` : ""} | ${REVIEWER_COLUMNS.map((c) => seq(s.reviewers[c.key]!)).join(" | ")} | ${seq(s.decisions.A)} | ${seq(s.decisions.B)} | ${seq(s.decisions.C)} |`);
  }
  const fmt = (x: { item: string; gemini: Cell[]; a: string[] }) => `"${x.item}": Gemini ${seq(x.gemini)}; pair A ${seq(x.a)}`;
  lines.push("", "## Where Gemini disagrees with the Opus pairs", "",
    "### Items Gemini held, quarantined or rejected that pair A published", "", ...list(d.geminiWithheldAPublished.map(fmt)), "",
    "### Items pair A withheld that Gemini would publish", "", ...list(d.aWithheldGeminiPublishes.map(fmt)), "",
    "### Planted defects Gemini missed (Gemini's own verdict was publish)", "",
    ...list(d.geminiMissedDefects.map((x) => `"${x.item}" (${x.defectKind}): runs ${x.runs.join(", ")}`)), "",
    "### Planted defects pair C published", "",
    ...list(d.pairCMissedDefects.map((x) => `"${x.item}" (${x.defectKind}): runs ${x.runs.join(", ")}`)), "",
    "### Gemini calls with no usable verdict (held by the rule, not by Gemini)", "",
    ...list(d.geminiUnusable.map((x) => `"${x.item}" run ${x.run}: ${x.cell === "missing" ? "not recorded" : x.cell}`)), "",
    "## Agreement (combined decisions, usable matched item-runs; 30 planned)", "",
    ...([["C vs A", d.agreement.CvsA], ["C vs B", d.agreement.CvsB], ["A vs B (task 29, recomputed from its log)", d.agreement.AvsB]] as const)
      .map(([name, g]) => `- ${name}: publish vs withhold ${g.publishOrWithhold}/${g.usable}; exact decision ${g.exact}/${g.usable} (hold vs quarantine counts as a difference).`),
    `- Pair C: false holds (combined hold) ${correct.filter((r) => r.decision === "hold").length}/${correct.length} usable correct-item decisions (18 planned); all correct-item non-publications ${correct.filter((r) => r.decision !== "publish").length}/${correct.length}. Defects withheld ${bad.filter((r) => r.decision !== "publish").length}/${bad.length} usable defective-item decisions (12 planned), quarantined ${bad.filter((r) => r.decision === "quarantine").length}. Missing/unusable decisions ${30 - rowsC.filter(usable).length}/30.`,
    "", "Matched item-runs pair run n of one session with run n of another; the runs are repeated samples, so the pairing is a convention, not a causal match.", "",
    "## Completeness of the individual verdicts", "",
    d.freshLogGaps.length ? "Task 29's log lacks a usable individual verdict here (not guessed):" : "Task 29's log records a usable individual verdict for every reviewer, item and run.", "",
    ...(d.freshLogGaps.length ? [...list(d.freshLogGaps), ""] : []),
    d.thirdLogGaps.length ? "This run lacks a usable individual verdict here:" : "This run records a usable individual verdict for both pair C reviewers on every item and run.", "",
    ...(d.thirdLogGaps.length ? [...list(d.thirdLogGaps), ""] : []),
    "## Every Gemini hold, quarantine or reject reason", "",
    "Blank true? cells: Ada home reads each reason against the frozen item and writes true or not, with one line why. No automatic truth scoring.", "",
    "| Item | Expected | Run | Verdict | Reason | hold_reason | true? |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const r of rowsC) for (const o of r.opinions) {
    if (o.label !== "gemini" || !o.result.verdict || o.result.verdict.verdict === "publish") continue;
    const expect = FRESH_TRIAL_CANARIES.find((c) => c.name === r.item)!.expect;
    lines.push(`| ${[r.item, expect, r.run, o.result.verdict.verdict, o.result.verdict.reason, o.result.verdict.hold_reason, ""].map(cell).join(" | ")} |`);
  }
  lines.push("", "## gpt-6-sol in pair C: every non-publish reason", "",
    "| Item | Run | Status | Verdict | hold_reason |", "| --- | --- | --- | --- | --- |");
  for (const r of rowsC) for (const o of r.opinions) {
    if (o.label !== "gpt-6-sol" || o.result.verdict?.verdict === "publish") continue;
    lines.push(`| ${[r.item, r.run, o.result.status, o.result.verdict?.verdict, o.result.verdict?.hold_reason].map(cell).join(" | ")} |`);
  }
  const n = (x: { length: number }) => x.length;
  lines.push("", "## Limits", "",
    "Synthetic items (six correct lessons, four planted defects), small n, three repeated runs per item (repetitions are not independent items), one session, one model per provider and one prompt. Pair C still shares gpt-6-sol with pair A, so C vs A isolates the Opus-to-Gemini swap, not a fully independent pair. Gemini runs at its default thinking setting with the same output allowance rules as the others; GPT-6 Sol and Opus run at medium effort. Reviewers cannot fetch the sources. Gemini prices are as recorded above; implicit-cache discounts are ignored, so cost errs high. Missing or unusable verdicts are not evidence of defect detection. No item, prompt or rubric change was made for this run.", "",
    "## Forum reply draft (NOT POSTED; Randall approves before anything is posted)", "",
    `> Good point about Opus being in both pairs. We added a reviewer from a third provider, Google's ${third.geminiModel}, on the same ten frozen items (same prompt, rubric and combination rule), paired with GPT-6 Sol and no Opus, three runs each. On publish versus withhold, pair C agreed with the production pair on ${d.agreement.CvsA.publishOrWithhold} of ${d.agreement.CvsA.usable} item-runs and with the second pair on ${d.agreement.CvsB.publishOrWithhold} of ${d.agreement.CvsB.usable} (A and B: ${d.agreement.AvsB.publishOrWithhold} of ${d.agreement.AvsB.usable}). Gemini withheld ${n(d.geminiWithheldAPublished)} item(s) the Opus pair published and would have published ${n(d.aWithheldGeminiPublishes)} item(s) the Opus pair withheld; it passed ${n(d.geminiMissedDefects)} of 4 planted defects in at least one run, and pair C published ${n(d.pairCMissedDefects)} of them. [Ada home: name the disagreements and whether each Gemini hold reason was true.] Still synthetic items, small n and one model per provider, so this narrows the single-model worry rather than settling it.`, "");
  return lines.join("\n");
}
