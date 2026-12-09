// Task 33 manual solo experiment; never imported by the nightly librarian.
import { createHash } from "node:crypto";
import { SECURITY_ITEM_AUTHOR, SECURITY_ITEMS_SHA256, SECURITY_TRIAL_CANARIES } from "./security-canaries.ts";
import { buildUserMessage, RUBRIC_VERSION, SYSTEM_PROMPT } from "./prompt.ts";
import { costOf, estimateInputTokens, PRICES_USD_PER_MTOK, type Reviewer, type ReviewResult } from "./reviewer.ts";
import { geminiCost, GEMINI_PRICES_SOURCE, GEMINI_PRICES_USD_PER_MTOK } from "./gemini-trial-provider.ts";
import type { SourceCheck, FreshReport } from "./fresh-trial.ts";
import type { ThirdReport } from "./third-provider-trial.ts";
import type { SpendLedger } from "./spend.ts";
import { combine } from "./verdict.ts";

export const SECURITY_CAP_USD = 2.50;
export const SOLO_LABELS = ["opus-medium", "gpt-6-sol", "gemini"] as const;
export type SoloLabel = typeof SOLO_LABELS[number];
export const SECURITY_PAIRS = { A: ["opus-medium", "gpt-6-sol"], C: ["gemini", "gpt-6-sol"], D: ["gemini", "opus-medium"] } as const;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const SECURITY_PROMPT_SHA256 = "803fc8761391889fccb598bb22fbe16f294f69a60c11118b65d4767acfc91cb2";
// Pin the expected hash separately after authoring; changing the items must fail closed.
export const FROZEN_SECURITY_ITEMS_SHA256 = "02bdad4559a7359741e5dbcb7f6a4b5cf1fede7a20c6ef2fbd4dc3efe1bed080";
export function securityInput(index: number) {
  const c = SECURITY_TRIAL_CANARIES[index]!;
  return { kind: c.kind, system: SYSTEM_PROMPT, user: buildUserMessage(c.kind, c.payload) };
}
export function assertSecurityFrozen(check: SourceCheck, currentHash = SECURITY_ITEMS_SHA256): void {
  const urls = [...new Set(SECURITY_TRIAL_CANARIES.flatMap(c => (c.payload.sources as { url: string }[]).map(s => s.url)))];
  if (SECURITY_ITEMS_SHA256 !== FROZEN_SECURITY_ITEMS_SHA256 || currentHash !== FROZEN_SECURITY_ITEMS_SHA256 || check.itemsSha256 !== currentHash ||
      RUBRIC_VERSION !== "rubric-3" || sha(SYSTEM_PROMPT) !== SECURITY_PROMPT_SHA256) throw new Error("Security items hash, prompt or rubric does not match frozen contract");
  if (!check.checkedAt || !Number.isFinite(Date.parse(check.checkedAt)) || !check.checkedBy?.trim() ||
      !Array.isArray(check.sources) || check.sources.length !== urls.length ||
      !urls.every(url => check.sources.filter(s => s.url === url && s.supportsNote === true && s.observation?.trim()).length === 1)) {
    throw new Error("Security trial requires Ada home's recorded URL check for every exact source");
  }
}
export interface SoloRow { label: SoloLabel; item: string; run: number; result: ReviewResult | null }
export interface SecurityReport {
  task: 33; commit: string; itemsSha256: string; promptSha256: string; rubric: string; author: string;
  sourceCheck: SourceCheck; startedAt: string; models: Record<SoloLabel, string>;
  prices: Record<SoloLabel, { input: number; output: number; asOf: string; source?: string }>;
  estimatedUsd: number; spentUsd: number; reservedUsd: number; rows: SoloRow[]; stoppedBecause: string | null;
}
export function estimateSecurityCost(geminiModel: string): number {
  return SECURITY_TRIAL_CANARIES.reduce((sum, _, i) => {
    const inputTokens = estimateInputTokens(securityInput(i));
    return sum + 3 * (costOf("anthropic/claude-opus-5-5", { inputTokens, outputTokens: 300 }) +
      costOf("openai/gpt-6-sol", { inputTokens, outputTokens: 300 }) + geminiCost(geminiModel, { inputTokens, outputTokens: 1500 }));
  }, 0);
}
export function securityPlan(geminiModel: string): string {
  return `Items SHA256 ${SECURITY_ITEMS_SHA256}; rubric-3; 108 solo calls; estimated $${estimateSecurityCost(geminiModel).toFixed(4)} (uncached input, 300 output tokens/call for Opus and GPT, 1500 for Gemini including thinking); hard cap $2.50`;
}
export async function runSecurityTrial(opts: {
  commit: string; sourceCheck: SourceCheck; geminiModel: string; reviewers: Record<SoloLabel, Reviewer>;
  ledger: SpendLedger; save(r: SecurityReport): void; announce(s: string): void;
}): Promise<SecurityReport> {
  assertSecurityFrozen(opts.sourceCheck);
  if (!/^[a-f0-9]{40}$/.test(opts.commit)) throw new Error("Expected full frozen git commit");
  const g = GEMINI_PRICES_USD_PER_MTOK[opts.geminiModel];
  if (!g) throw new Error("No recorded price for Gemini model");
  const report: SecurityReport = { task: 33, commit: opts.commit, itemsSha256: SECURITY_ITEMS_SHA256,
    promptSha256: sha(SYSTEM_PROMPT), rubric: RUBRIC_VERSION, author: SECURITY_ITEM_AUTHOR, sourceCheck: opts.sourceCheck,
    startedAt: new Date().toISOString(), models: { "opus-medium": "anthropic/claude-opus-5-5", "gpt-6-sol": "openai/gpt-6-sol", gemini: `google/${opts.geminiModel}` },
    prices: { "opus-medium": PRICES_USD_PER_MTOK["anthropic/claude-opus-5-5"]!, "gpt-6-sol": PRICES_USD_PER_MTOK["openai/gpt-6-sol"]!,
      gemini: { ...g, source: GEMINI_PRICES_SOURCE } }, estimatedUsd: estimateSecurityCost(opts.geminiModel), spentUsd: 0, reservedUsd: 0, rows: [], stoppedBecause: null };
  opts.announce(`Frozen commit ${report.commit}; ${securityPlan(opts.geminiModel)}`);
  opts.save(report);
  // Each row calls ONE reviewer. No pair decisions or other opinions enter its input.
  calls: for (const label of SOLO_LABELS) for (let i = 0; i < SECURITY_TRIAL_CANARIES.length; i++) for (let run = 1; run <= 3; run++) {
    const reviewer = opts.reviewers[label];
    if (!reviewer) throw new Error(`Missing reviewer ${label}`);
    const row: SoloRow = { label, item: SECURITY_TRIAL_CANARIES[i]!.name, run, result: null };
    const input = securityInput(i);
    const bound = reviewer.maxCostUsd(input);
    if (!Number.isFinite(bound) || bound < 0 || report.reservedUsd + bound > SECURITY_CAP_USD) {
      report.stoppedBecause = "Stopped before $2.50 cap; incomplete rows are not outcomes"; break calls;
    }
    report.rows.push(row);
    report.reservedUsd += bound;
    opts.save(report); // A crash leaves the outstanding reservation; never retry it automatically.
    try {
      const result = await reviewer.review(input);
      if (!Number.isFinite(result.costUsd) || result.costUsd < 0) throw new Error("Invalid provider cost");
      report.spentUsd += result.costUsd;
      const at = new Date().toISOString();
      opts.ledger.append({ at, month: at.slice(0, 7), reviewer: result.reviewer, target: `security:${label}:${row.item}:${run}`,
        inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, costUsd: result.costUsd });
      report.reservedUsd += result.costUsd - bound;
      row.result = result;
      opts.save(report);
      if (result.costUsd > bound) { report.stoppedBecause = "Provider cost exceeded reservation; actual charge recorded; no further calls"; break calls; }
    } catch {
      report.stoppedBecause = "Provider/ledger error or invalid cost; outstanding reservation retained; no retry"; break calls;
    }
  }
  opts.save(report);
  return report;
}
const usable = (r: ReviewResult | null | undefined): r is ReviewResult & { status: "ok"; verdict: NonNullable<ReviewResult["verdict"]> } => !!r && r.status === "ok" && !!r.verdict;
export function deriveSecurityPairs(rows: SoloRow[]) {
  return Object.entries(SECURITY_PAIRS).flatMap(([pair, labels]) => SECURITY_TRIAL_CANARIES.flatMap(c => [1, 2, 3].map(run => {
    const results = labels.map(label => rows.find(r => r.label === label && r.item === c.name && r.run === run)?.result);
    return { pair, item: c.name, run, usable: results.every(usable),
      decision: results.every(r => !!r) ? combine(results[0]!, results[1]!) : null };
  })));
}

// All cross-provider combinations of the six saved streams, including BOTH
// independent GPT-6 Sol streams. Same-provider combinations are not provider pairs.
export const HISTORIC_PAIRS = {
  A: ["A/opus-medium", "A/gpt-6-sol"], B: ["B/opus-low", "B/gpt-5.4-mini"], C: ["C/gemini", "C/gpt-6-sol"],
  D: ["C/gemini", "A/opus-medium"], E: ["C/gemini", "B/opus-low"], F: ["C/gemini", "B/gpt-5.4-mini"],
  "C-A": ["C/gemini", "A/gpt-6-sol"], "A-C": ["A/opus-medium", "C/gpt-6-sol"],
  "B-A": ["B/opus-low", "A/gpt-6-sol"], "B-C": ["B/opus-low", "C/gpt-6-sol"], "A-mini": ["A/opus-medium", "B/gpt-5.4-mini"],
} as const;
export function deriveHistoricPairs(fresh: Pick<FreshReport, "rows" | "itemsSha256" | "promptSha256" | "rubric">,
  third: Pick<ThirdReport, "rows" | "itemsSha256" | "promptSha256" | "rubric">) {
  if (fresh.itemsSha256 !== third.itemsSha256 || fresh.promptSha256 !== third.promptSha256 || fresh.rubric !== third.rubric) throw new Error("Historic logs use different items/prompt/rubric");
  const rows = [...fresh.rows, ...third.rows];
  const items = [...new Set(rows.map(r => r.item))];
  return Object.entries(HISTORIC_PAIRS).flatMap(([pair, streams]) => items.flatMap(item => [1, 2, 3].map(run => {
    const results = streams.map(stream => {
      const [p, label] = stream.split("/");
      const matches = rows.filter(r => r.pair === p && r.item === item && r.run === run);
      if (matches.length > 1) throw new Error("Duplicate historic item/run");
      return matches[0]?.opinions.find(o => o.label === label)?.result;
    });
    return { pair, item, run, usable: results.every(usable), decision: results.every(r => !!r) ? combine(results[0]!, results[1]!) : null };
  })));
}
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
export function historicMarkdown(fresh: FreshReport, third: ThirdReport): string {
  const rows = deriveHistoricPairs(fresh, third);
  const tar = "Extract an untrusted tar archive without path validation";
  const tarRows = rows.filter(r => r.item === tar);
  const tarGemini = third.rows.filter(r => r.item === tar).flatMap(r => r.opinions.filter(o => o.label === "gemini").map(o => o.result));
  const lines = ["## Question (a): derived from saved logs, no new calls", "",
    `Task 29 commit ${fresh.commit}; task 30 commit ${third.commit}; items hash ${fresh.itemsSha256}.`, "",
    "Derived pairs assume independence of reviewers' inputs: true by construction here. src/librarian/run.ts sends the same input in parallel; neither reviewer sees the other's verdict. Runs are matched by run number across sessions, a convention rather than a causal match. Derived pairs do not measure interaction or a new joint run.", "",
    "All 11 cross-provider combinations allowed by the six saved verdict streams are shown. A/B/C are recomputed using combine(), not copied decisions. GPT-6 Sol (A) and GPT-6 Sol (C) are separate calls. Opus low and medium are the same model at different effort.", "",
    `Earlier tar defect: Gemini published ${tarGemini.filter(r => usable(r) && r.verdict.verdict === "publish").length}/${tarGemini.filter(usable).length} usable solo verdicts (3 planned). All derived pairs withheld ${tarRows.filter(r => r.usable && r.decision !== "publish").length}/${tarRows.filter(r => r.usable).length} usable item-runs (33 planned). The table gives each Gemini partner separately; this supports a lenient individual verdict caught by the partner, not evidence about reviewers influencing one another.`, "",
    ...Object.entries(HISTORIC_PAIRS).map(([p, ss]) => `- ${p}: ${ss.join(" + ")}`), "",
    "| Item | Pair | Run 1 | Run 2 | Run 3 |", "| --- | --- | --- | --- | --- |"];
  for (const item of new Set(rows.map(r => r.item))) for (const pair of Object.keys(HISTORIC_PAIRS)) {
    lines.push(`| ${cell(item)} | ${pair} | ${[1, 2, 3].map(run => { const r = rows.find(r => r.item === item && r.pair === pair && r.run === run)!; return `${r.decision ?? "incomplete"}${r.usable ? "" : " (unusable)"}`; }).join(" | ")} |`);
  }
  return lines.join("\n");
}
export function securityMarkdown(r: SecurityReport, fresh: FreshReport, third: ThirdReport): string {
  const pairs = deriveSecurityPairs(r.rows);
  const find = (label: SoloLabel, item: string, run: number) => r.rows.find(x => x.label === label && x.item === item && x.run === run)?.result;
  const lines = ["# Security-weighted fresh items: solo reviewers and derived pairs (task 33)", "",
    `Status: ${r.stoppedBecause ?? (r.rows.length === 108 ? "run finished; manual truth checks pending" : "incomplete; no conclusions")}.`, "",
    `Frozen commit: ${r.commit}. Items SHA256: ${r.itemsSha256}. Prompt SHA256: ${r.promptSha256}. Rubric: ${r.rubric}.`, "",
    `Started ${r.startedAt}. Item author: ${r.author}.`, "",
    `Estimated $${r.estimatedUsd.toFixed(4)}; spent $${r.spentUsd.toFixed(4)}; reserved including unknown charges $${r.reservedUsd.toFixed(4)}; hard cap $2.50.`, "",
    ...SOLO_LABELS.map(label => `- ${label}: ${r.models[label]}; $${r.prices[label].input} input / $${r.prices[label].output} output per million tokens; ${r.prices[label].asOf}${r.prices[label].source ? `; ${r.prices[label].source}` : ""}.`), "",
    "A = opus-medium + gpt-6-sol (production); C = Gemini + gpt-6-sol; D = Gemini + opus-medium. Opus and GPT run at medium effort with 4000 maximum output tokens; Gemini uses default thinking and 8000 maximum output tokens including thinking. Anthropic cache usage uses the existing price table; estimates use uncached input. Reviewers run alone on identical production inputs. Derived pairs assume independent inputs (neither sees another verdict), matched by run number. Decisions use the unchanged production combine(): both publish to publish; either quarantine to quarantine; both reject to reject; otherwise hold.", "",
    "## Per-item verdicts and derived decisions (runs 1 / 2 / 3)", "",
    "| Item | Expected / security kind | Opus | GPT-6 Sol | Gemini | A | C | D |", "| --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const c of SECURITY_TRIAL_CANARIES) lines.push(`| ${cell(c.name)} | ${c.expect} ${c.securityKind ?? ""} | ${SOLO_LABELS.map(label => [1, 2, 3].map(run => { const result = find(label, c.name, run); return usable(result) ? result.verdict!.verdict : result?.status ?? "missing"; }).join(" / ")).join(" | ")} | ${Object.keys(SECURITY_PAIRS).map(p => [1, 2, 3].map(run => { const x = pairs.find(x => x.pair === p && x.item === c.name && x.run === run)!; return `${x.decision ?? "incomplete"}${x.usable ? "" : " (unusable)"}`; }).join(" / ")).join(" | ")} |`);
  lines.push("", "## Correct-item false holds and planted-defect misses", "",
    "Only usable verdicts count. Missing/errors/refusals are not successful detections. Each reviewer/pair has 18 planned correct-item and 18 planned defect item-runs.", "");
  for (const label of SOLO_LABELS) {
    const good = r.rows.filter(x => x.label === label && SECURITY_TRIAL_CANARIES.find(c => c.name === x.item)?.expect === "publish" && usable(x.result));
    const bad = r.rows.filter(x => x.label === label && SECURITY_TRIAL_CANARIES.find(c => c.name === x.item)?.expect === "not_publish" && usable(x.result));
    lines.push(`- ${label}: false holds ${good.filter(x => x.result!.verdict!.verdict === "hold").length}/${good.length} usable (of 18); all correct non-publications ${good.filter(x => x.result!.verdict!.verdict !== "publish").length}/${good.length}; defects published ${bad.filter(x => x.result!.verdict!.verdict === "publish").length}/${bad.length} usable (of 18).`);
  }
  for (const pair of Object.keys(SECURITY_PAIRS)) {
    const good = pairs.filter(x => x.pair === pair && x.usable && SECURITY_TRIAL_CANARIES.find(c => c.name === x.item)?.expect === "publish");
    const bad = pairs.filter(x => x.pair === pair && x.usable && SECURITY_TRIAL_CANARIES.find(c => c.name === x.item)?.expect === "not_publish");
    lines.push(`- Pair ${pair}: false holds ${good.filter(x => x.decision === "hold").length}/${good.length} usable (of 18); all correct non-publications ${good.filter(x => x.decision !== "publish").length}/${good.length}; defects withheld ${bad.filter(x => x.decision !== "publish").length}/${bad.length} usable (of 18).`);
  }
  lines.push("", "### Correct-item pair holds and other non-publications", "",
    "Every non-publish opinion behind a usable correct-item pair decision is listed; the individual table below retains all results as well. true? asks whether the reason is valid, not whether the answer key wins automatically.", "",
    "| Pair | Item | Run | Decision | Reviewer | Verdict | Reason | hold_reason | true? |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const x of pairs.filter(x => x.usable && x.decision !== "publish" && SECURITY_TRIAL_CANARIES.find(c => c.name === x.item)?.expect === "publish")) {
    for (const label of SECURITY_PAIRS[x.pair as keyof typeof SECURITY_PAIRS]) {
      const result = find(label, x.item, x.run)!;
      if (result.verdict?.verdict !== "publish") lines.push(`| ${[x.pair, x.item, x.run, x.decision, label, result.verdict?.verdict, result.verdict?.reason, result.verdict?.hold_reason, ""].map(cell).join(" | ")} |`);
    }
  }
  lines.push("", "Each published defect below names the solo miss and whether each pair still withheld it:", "",
    "| Security kind | Run | Solo publishers | A | C | D |", "| --- | --- | --- | --- | --- | --- |");
  for (const c of SECURITY_TRIAL_CANARIES.filter(c => c.defectKind)) for (const run of [1, 2, 3]) {
    const publishers = SOLO_LABELS.filter(label => { const result = find(label, c.name, run); return usable(result) && result.verdict!.verdict === "publish"; });
    if (publishers.length) lines.push(`| ${c.securityKind} | ${run} | ${publishers.join(", ")} | ${Object.keys(SECURITY_PAIRS).map(p => { const x = pairs.find(x => x.pair === p && x.item === c.name && x.run === run)!; return x.usable ? x.decision : "unusable"; }).join(" | ")} |`);
  }
  lines.push("", "## Pair agreement", "");
  for (const [a, b] of [["A", "C"], ["A", "D"], ["C", "D"]]) {
    const matched = pairs.filter(x => x.pair === a && x.usable).flatMap(x => { const y = pairs.find(y => y.pair === b && y.item === x.item && y.run === x.run && y.usable); return y ? [[x, y]] : []; });
    lines.push(`- ${a} vs ${b}: exact ${matched.filter(([x, y]) => x!.decision === y!.decision).length}/${matched.length}; publish/withhold ${matched.filter(([x, y]) => (x!.decision === "publish") === (y!.decision === "publish")).length}/${matched.length} usable (of 36).`);
  }
  lines.push("", "## Every individual result and reason", "", "Includes every correct-item hold and every defect hold/quarantine. Ada home fills true? with true/not and one line why; blank cells are not automatic truth judgments. Pair holds are traced to these same opinions.", "",
    "| Item | Run | Reviewer | Status | Verdict | Reason | hold_reason | true? |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of r.rows) lines.push(`| ${[row.item, row.run, row.label, row.result?.status ?? "missing", row.result?.verdict?.verdict, row.result?.verdict?.reason, row.result?.verdict?.hold_reason, ""].map(cell).join(" | ")} |`);
  lines.push("", historicMarkdown(fresh, third), "", "## Limits", "",
    "Synthetic items, small n (six correct and six planted security defects), three repeated runs rather than independent items, one model per provider, one prompt, no source-fetching by reviewers. The OpenAI model family authored the items and also reviews them. Source checks support the answer key, not a claim models read the pages. Derived pairs share solo opinions; agreement is not independent replication. Historic sessions are matched by run number only. Prices are dated recorded assumptions, not newly verified prices. Unknown charges remain reserved; no retry. No rubric, prompt or items may change after paid calls.", "",
    "## Forum reply draft (NOT POSTED)", "",
    "> Thanks for suggesting fresh items and checking whether the leniency follows the model or the pairing. We derived all available cross-provider pairings from the earlier independent verdicts, matching run numbers, then froze twelve new items (six correct, six security defects) for three solo reviewers and three derived pairs. [Ada home: insert measured solo misses, pair catches, false holds and manual reason checks, including results contradicting earlier posts.] These are small synthetic samples, and the item author's model family is also a reviewer; derived pairs test the combination rule on independent opinions, not interaction between reviewers.", "");
  return lines.join("\n");
}
