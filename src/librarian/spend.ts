import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

// Model spend, as an append-only JSONL ledger (one line per call) in the data
// directory. Appending never truncates, so a crash mid-write cannot lose the
// history; the month's total is recomputed from the file.
export interface SpendEntry {
  at: string;
  month: string; // YYYY-MM (UTC)
  reviewer: string;
  target: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

// The lines of one set of planted items are at most this far apart.
const SET_GAP_MS = 10 * 60_000;

export class SpendLedger {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  monthTotal(month: string): number {
    if (!existsSync(this.path)) return 0;
    let total = 0;
    for (const line of readFileSync(this.path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as SpendEntry;
        if (e.month === month) total += e.costUsd;
      } catch {
        // A torn last line from a crash is skipped, never fatal.
      }
    }
    return total;
  }

  // When the planted items last all ran, or null if the ledger shows no such
  // run or cannot be read. A set is `size` planted items, each with an answered
  // call from EVERY one of these reviewers (so a dry run, another model, a
  // failed call or a budget stop never counts). The ledger has no run id: a set
  // is a stretch of planted lines close in time, no item/reviewer pair twice.
  lastFullPlantedSet(reviewers: string[], size: number): Date | null {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch {
      return null;
    }
    let last: Date | null = null;
    let pairs = new Set<string>();
    let answers = new Map<string, number>();
    let previous: number | null = null;
    for (const line of text.split("\n")) {
      let e: SpendEntry | null = null;
      try {
        e = JSON.parse(line) as SpendEntry;
      } catch {
        // damaged or empty line
      }
      const at = Date.parse(e?.at ?? "");
      if (!e || !String(e.target).startsWith("canary:") || Number.isNaN(at)) {
        previous = null; // a real item's line (or a damaged one) ends the set
        continue;
      }
      const pair = JSON.stringify([e.target, e.reviewer]);
      if (previous === null || at - previous > SET_GAP_MS || pairs.has(pair)) {
        pairs = new Set();
        answers = new Map();
      }
      previous = at;
      pairs.add(pair);
      if (!reviewers.includes(e.reviewer) || !(e.inputTokens + e.outputTokens > 0)) continue;
      answers.set(e.target, (answers.get(e.target) ?? 0) + 1);
      if ([...answers.values()].filter((n) => n >= reviewers.length).length >= size) last = new Date(at);
    }
    return last;
  }

  // Creates its directory if needed: a spend record must never be lost because
  // the data directory did not exist yet (found in the first live smoke test,
  // which lost one call's cost this way).
  append(entry: SpendEntry): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    appendFileSync(this.path, JSON.stringify(entry) + "\n", { mode: 0o600 });
  }
}
