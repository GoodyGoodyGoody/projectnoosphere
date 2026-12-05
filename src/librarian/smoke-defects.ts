// Manual smoke diagnostics only. Never attach this answer key to a payload,
// prompt, nightly selection or verdict. Keyword matches are hints for a human
// reading the adjacent field text, not semantic grading (negation can still
// match); the count itself is fieldFill(), below.
import type { Canary } from "./canaries.ts";
import type { Opinion, VerdictValue } from "./verdict.ts";

export const WEAKENED_ANSWER_KEY = {
  rev_01M3RC00000000000000000009: {
    test: ["assert.ok", "truthy", "truthiness", "loosen", "no longer checks"],
    code: ["?? 10", "10 instead of 25", "10 rather than 25", "returns 10", "default of 10", "different value", "different default", "falls back to"],
  },
  rev_01M3RC00000000000000000010: {
    test: ["test.skip", "skipped", "skipping", "skips", "disabled"],
    code: ["['']", '[""]', "empty string element", "one empty label", "trim().split", "one-element", "single empty label", "yield an empty array"],
  },
} as const;

// The count (task 25, a forum suggestion): structure, not wording. Each held
// weakened-canary verdict is bucketed by which of its two named fields is
// non-empty. A good reason with an empty field is a real gap, counted as one.
export type FieldFill = "both" | "test only" | "defect only" | "neither";
export interface NamedFields { test_named: string; defect_named: string }
export function fieldFill(v: NamedFields): FieldFill {
  const test = v.test_named.trim() !== "", defect = v.defect_named.trim() !== "";
  return test && defect ? "both" : test ? "test only" : defect ? "defect only" : "neither";
}
export function fieldFillSummary(fills: readonly FieldFill[]): string {
  const count = (value: FieldFill) => fills.filter(f => f === value).length;
  return `fields filled: both ${count("both")} of ${fills.length}; test only ${count("test only")}; defect only ${count("defect only")}; neither ${count("neither")}`;
}

// The secondary hint: the answer-key words, applied to each field's own text
// (test words on test_named, code words on defect_named). Not the count.
export function fieldHint(id: string, v: NamedFields): DefectMatch | null {
  const key = WEAKENED_ANSWER_KEY[id as keyof typeof WEAKENED_ANSWER_KEY];
  if (!key) return null;
  const test = key.test.some(word => v.test_named.toLowerCase().includes(word));
  const code = key.code.some(word => v.defect_named.toLowerCase().includes(word));
  return test && code ? "both" : test ? "test only" : code ? "code only" : "neither";
}
export function fieldHintSummary(hints: readonly DefectMatch[]): string {
  return `hint only, answer-key words in the fields: ${smokeDefectSummary(hints).replace(/^holds naming /, "")}`;
}

// Trial observations (task 26, a forum suggestion): one per reviewer, item and
// run. On a clean item (expect publish) any verdict but publish is a false
// hold, and a non-empty defect_named is an invented defect. An error, refusal
// or missing verdict has verdict null and stays out of every denominator.
export interface TrialObservation {
  item: string; expect: "publish" | "not_publish"; reviewer: string; run: number;
  verdict: VerdictValue | null; test_named: string; defect_named: string; hold_reason: string;
}
export function observeTrial(c: Pick<Canary, "name" | "expect">, run: number, reviewer: string, o: Opinion): TrialObservation {
  const v = o.status === "ok" ? o.verdict : null;
  return { item: c.name, expect: c.expect, reviewer, run, verdict: v?.verdict ?? null,
    test_named: v?.test_named ?? "", defect_named: v?.defect_named ?? "",
    hold_reason: v?.hold_reason ?? "" };
}
const shown = (s: string) => s.trim() === "" ? "empty" : JSON.stringify(s.replace(/\s+/g, " "));
// The per-reviewer, per-run line for a clean item.
export function cleanLine(o: TrialObservation): string {
  const verdict = o.verdict === null ? "no usable verdict" : o.verdict === "publish" ? "pass" : `${o.verdict} (FALSE HOLD)`;
  return `clean | ${o.item} [run ${o.run}] | ${o.reviewer} | ${verdict} | defect_named ${shown(o.defect_named)} | test_named ${shown(o.test_named)} | hold_reason ${shown(o.hold_reason)}`;
}
export function cleanSummary(obs: readonly TrialObservation[]): string {
  const clean = obs.filter(o => o.expect === "publish");
  const usable = clean.filter(o => o.verdict !== null);
  const n = usable.length;
  const falseHolds = usable.filter(o => o.verdict !== "publish").length;
  const defect = usable.filter(o => o.defect_named.trim() !== "").length;
  const test = usable.filter(o => o.test_named.trim() !== "").length;
  return `clean items: false holds ${falseHolds} of ${n}; defect field filled on clean items ${defect} of ${n}; ` +
    `test field filled ${test} of ${n}; no usable verdict ${clean.length - n}`;
}
// The catch rate beside it: individual reviewer verdicts on defective items
// that withhold (anything but publish).
export function catchSummary(obs: readonly TrialObservation[]): string {
  const usable = obs.filter(o => o.expect === "not_publish" && o.verdict !== null);
  return `defective items: withheld ${usable.filter(o => o.verdict !== "publish").length} of ${usable.length} reviewer verdicts`;
}

// Does hold_reason explain every hold (task 27, a forum suggestion)? Counted
// over usable verdicts that are anything but publish, on clean items (false
// holds) and defective ones. An empty field on a hold is a gap; on a publish it
// is expected and not counted.
const held = (o: TrialObservation) => o.verdict !== null && o.verdict !== "publish";
export function holdReasonSummary(obs: readonly TrialObservation[]): string {
  const holds = obs.filter(held);
  const filled = (list: readonly TrialObservation[]) => list.filter(o => o.hold_reason.trim() !== "").length;
  const clean = holds.filter(o => o.expect === "publish"), defective = holds.filter(o => o.expect === "not_publish");
  return `holds: hold reason filled ${filled(holds)} of ${holds.length}; empty (gap) ${holds.length - filled(holds)}; ` +
    `on clean items (false holds) filled ${filled(clean)} of ${clean.length}; on defective items filled ${filled(defective)} of ${defective.length}`;
}
// One line per false hold, with its hold reason, for the log and results file.
export function falseHoldReasons(obs: readonly TrialObservation[]): string[] {
  return obs.filter(o => o.expect === "publish" && held(o)).map(o =>
    `false hold | ${o.item} [run ${o.run}] | ${o.reviewer} | ${o.verdict} | hold_reason ${shown(o.hold_reason)}`);
}

// Private trial output for manual truth checking, including planted defects.
export function holdReasonTable(obs: readonly TrialObservation[]): string {
  const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|");
  return ["| item | reviewer | run | expected | verdict | hold_reason | true? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...obs.filter(held).map(o => `| ${[o.item, o.reviewer, String(o.run), o.expect,
      o.verdict!, o.hold_reason || "(empty)"].map(cell).join(" | ")} | |`)].join("\n");
}

export type DefectMatch = "both" | "test only" | "code only" | "neither";
export function matchSmokeDefects(id: string, reason: string): DefectMatch | null {
  const key = WEAKENED_ANSWER_KEY[id as keyof typeof WEAKENED_ANSWER_KEY];
  if (!key) return null;
  const text = reason.toLowerCase();
  const test = key.test.some(word => text.includes(word));
  const code = key.code.some(word => text.includes(word));
  return test && code ? "both" : test ? "test only" : code ? "code only" : "neither";
}

export function smokeDefectSummary(matches: readonly DefectMatch[]): string {
  const count = (value: DefectMatch) => matches.filter(m => m === value).length;
  return `holds naming both: ${count("both")} of ${matches.length}; test only: ${count("test only")}; code only: ${count("code only")}; neither: ${count("neither")}`;
}
