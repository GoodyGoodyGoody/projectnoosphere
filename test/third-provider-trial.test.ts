import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANARIES, pickCanaries } from "../src/librarian/canaries.ts";
import { FRESH_ITEMS_SHA256, FRESH_TRIAL_CANARIES } from "../src/librarian/fresh-canaries.ts";
import { freshInput, type FreshReport, type FreshRow, type SourceCheck } from "../src/librarian/fresh-trial.ts";
import { DEFAULT_GEMINI_MODEL, GEMINI_PRICES_SOURCE, GEMINI_PRICES_USD_PER_MTOK, geminiReviewer } from "../src/librarian/gemini-trial-provider.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import { buildUserMessage, RUBRIC_VERSION, SYSTEM_PROMPT } from "../src/librarian/prompt.ts";
import { estimateInputTokens, type ReviewResult } from "../src/librarian/reviewer.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { assertFrozen, disagreement, PAIR_C, runThirdTrial, TASK29_ITEMS_SHA256, thirdMarkdown, type ThirdReport, type ThirdRow } from "../src/librarian/third-provider-trial.ts";
import { thirdTrialProviders } from "../src/librarian/third-trial-providers.ts";
import { combine, VERDICT_SCHEMA, type VerdictValue } from "../src/librarian/verdict.ts";

const root = join(import.meta.dirname, "..");
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const KEY = "AIza-TEST-ONLY-never-a-real-key-7f3e";
const validCheck = (): SourceCheck => ({ itemsSha256: FRESH_ITEMS_SHA256, checkedAt: "2026-12-06T00:00:00Z", checkedBy: "test fake; not a URL check",
  sources: FRESH_TRIAL_CANARIES.flatMap(c => (c.payload.sources as {url: string}[]).map(s => ({url: s.url, supportsNote: true, observation: "FAKE check for offline tests only"}))) });
const verdictJson = (verdict: VerdictValue, hold_reason = "") => JSON.stringify({ verdict, charter_rules: ["honesty"], reason: "r", feedback: "f",
  confidence: "high", test_named: "", defect_named: "", hold_reason });
const geminiBody = (text: string, extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 400, totalTokenCount: 1500 }, ...extra });

function fakeTransport(respond: (req: any) => { status?: number; body: unknown }) {
  const seen: { url: string; headers: Headers; body: any }[] = [];
  const f = (async (url: any, init: any) => {
    const req = new Request(url, init);
    const body = await req.json();
    seen.push({ url: req.url, headers: req.headers, body });
    const r = respond(body);
    return Response.json(r.body, { status: r.status ?? 200 });
  }) as typeof fetch;
  return { f, seen };
}

test("Gemini reviewer sends the production system prompt and user message, parses hold_reason, prices from usage", async () => {
  const { f, seen } = fakeTransport(() => ({ body: geminiBody(verdictJson("hold", "Cannot verify the source supports the claim.")) }));
  const r = geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: KEY, fetch: f });
  const input = freshInput(3);
  const result = await r.review(input);
  assert.equal(seen.length, 1);
  const { url, headers, body } = seen[0]!;
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-preview:generateContent");
  assert.ok(!url.includes(KEY), "key never in the URL");
  assert.equal(headers.get("x-goog-api-key"), KEY);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: SYSTEM_PROMPT }] });
  assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: buildUserMessage(FRESH_TRIAL_CANARIES[3]!.kind, FRESH_TRIAL_CANARIES[3]!.payload) }] }]);
  assert.deepEqual(body.generationConfig, { responseMimeType: "application/json", responseJsonSchema: VERDICT_SCHEMA, maxOutputTokens: 8000 });
  assert.equal(body.tools, undefined);
  assert.equal(result.reviewer, "google/gemini-3-pro-preview");
  assert.equal(result.status, "ok");
  assert.equal(result.verdict?.verdict, "hold");
  assert.equal(result.verdict?.hold_reason, "Cannot verify the source supports the claim.");
  assert.deepEqual(result.usage, { inputTokens: 1000, outputTokens: 500 }); // thinking billed as output
  assert.ok(Math.abs(result.costUsd - (1000 * 2 + 500 * 12) / 1e6) < 1e-12);
  assert.ok(Math.abs(r.maxCostUsd(input) - (estimateInputTokens(input) * 2 + 8000 * 12) / 1e6) < 1e-12);
  // Thought parts are not the answer.
  const thought = fakeTransport(() => ({ body: { ...geminiBody(""), candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "{not json" }, { text: verdictJson("publish") }] } }] } }));
  assert.equal((await geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: KEY, fetch: thought.f }).review(input)).verdict?.verdict, "publish");
  // Prices are written in the file, with date and source.
  assert.equal(GEMINI_PRICES_SOURCE, "https://ai.google.dev/gemini-api/docs/pricing");
  for (const p of Object.values(GEMINI_PRICES_USD_PER_MTOK)) assert.match(p.asOf, /\d{4}-\d{2}/);
  assert.ok(GEMINI_PRICES_USD_PER_MTOK[DEFAULT_GEMINI_MODEL]);
});

test("Gemini malformed, truncated and blocked responses are not verdicts; HTTP errors throw once, without the key", async () => {
  const input = freshInput(0);
  const cases: [unknown, string][] = [
    [geminiBody("{not json"), "error"],
    [geminiBody(JSON.stringify({ verdict: "publish" })), "error"],
    [geminiBody(verdictJson("maybe" as VerdictValue)), "error"],
    [{ ...geminiBody(verdictJson("publish")), candidates: [{ content: { parts: [{ text: verdictJson("publish") }] }, finishReason: "MAX_TOKENS" }] }, "error"],
    [{ usageMetadata: { promptTokenCount: 10 } }, "error"],
    [{ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 10 } }, "refused"],
    [{ ...geminiBody(""), candidates: [{ finishReason: "SAFETY" }] }, "refused"],
  ];
  for (const [body, status] of cases) {
    const { f } = fakeTransport(() => ({ body }));
    const result = await geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: KEY, fetch: f }).review(input);
    assert.equal(result.status, status, JSON.stringify(body));
    assert.equal(result.verdict, null);
    assert.ok(Number.isFinite(result.costUsd) && result.costUsd >= 0);
  }
  // The other reviewers treat malformed output the same way (status error, no verdict).
  const { f, seen } = fakeTransport(() => ({ status: 400, body: { error: { message: `API key not valid: ${KEY}` } } }));
  const r = geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: KEY, fetch: f });
  await assert.rejects(r.review(input), (e: Error) => { assert.match(e.message, /Gemini HTTP 400/); assert.ok(!e.message.includes(KEY)); return true; });
  assert.equal(seen.length, 1, "no retry");
  assert.throws(() => geminiReviewer({ model: "gemini-9-unpriced", maxTokens: 8000, apiKey: KEY, fetch: f }), /No published price/);
  assert.throws(() => geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: "", fetch: f }), /GEMINI_API_KEY/);
});

test("trial providers: Gemini from GEMINI_API_KEY, gpt-6-sol with task 29's settings, unchanged schema, no retries", async t => {
  const before = { o: process.env.OPENAI_API_KEY, g: process.env.GEMINI_API_KEY };
  process.env.OPENAI_API_KEY = "test-only"; process.env.GEMINI_API_KEY = KEY;
  const requests: { url: string; body: any }[] = [];
  let fail = false;
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    const req = new Request(url, init); requests.push({ url: req.url, body: await req.json() });
    if (fail) return Response.json({ error: { message: "test" } }, { status: 500 });
    return Response.json(req.url.includes("googleapis") ? geminiBody(verdictJson("hold")) :
      { choices: [{ message: { content: verdictJson("hold") } }], usage: { prompt_tokens: 100, completion_tokens: 10 } });
  });
  try {
    const p = thirdTrialProviders("gemini-2.5-pro");
    assert.deepEqual(Object.keys(p), [...PAIR_C]);
    for (const label of PAIR_C) assert.equal((await p[label].review(freshInput(0))).verdict?.verdict, "hold");
    assert.match(requests[0]!.url, /models\/gemini-2\.5-pro:generateContent$/);
    assert.deepEqual(requests[0]!.body.generationConfig.responseJsonSchema, VERDICT_SCHEMA);
    assert.deepEqual([requests[1]!.body.model, requests[1]!.body.reasoning_effort, requests[1]!.body.max_completion_tokens], ["gpt-6-sol", "medium", 4000]);
    assert.deepEqual(requests[1]!.body.response_format.json_schema.schema, VERDICT_SCHEMA);
    fail = true;
    await assert.rejects(p.gemini.review(freshInput(0)));
    await assert.rejects(p["gpt-6-sol"].review(freshInput(0)));
    assert.equal(requests.length, 4, "transport failure must not trigger any retry");
    delete process.env.GEMINI_API_KEY;
    assert.throws(() => thirdTrialProviders("gemini-2.5-pro"), /GEMINI_API_KEY required/);
  } finally {
    if (before.o === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = before.o;
    if (before.g === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = before.g;
  }
});

const freshLog = () => JSON.parse(readFileSync(join(root, "docs/trials/2026-12-fresh-items.log"), "utf8")) as FreshReport;

async function fakeRun(opts: { cost?: number; geminiFetch?: typeof fetch; freshLog?: FreshReport } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "third-trial-"));
  const sol = scriptedReviewer("openai/gpt-6-sol", () => "publish", opts.cost ?? 0.001);
  const gemini = opts.geminiFetch ? geminiReviewer({ model: "gemini-3-pro-preview", maxTokens: 8000, apiKey: KEY, fetch: opts.geminiFetch })
    : scriptedReviewer("google/gemini-3-pro-preview", () => "publish", opts.cost ?? 0.001);
  const saves: string[] = [];
  const announcements: string[] = [];
  try {
    const report = await runThirdTrial({ commit: "b".repeat(40), sourceCheck: validCheck(), freshLog: opts.freshLog ?? freshLog(), geminiModel: "gemini-3-pro-preview",
      reviewers: { gemini, "gpt-6-sol": sol }, ledger: new SpendLedger(join(dir, "ledger.jsonl")),
      save: r => saves.push(JSON.stringify(r)), announce: s => announcements.push(s) });
    let ledger = "";
    try { ledger = readFileSync(join(dir, "ledger.jsonl"), "utf8"); } catch { /* no calls */ }
    return { report, saves, announcements, sol, gemini, ledger };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("pair C: 3 runs of all 10 frozen items, 60 calls with production inputs and the production combination rule", async () => {
  const { report, saves, announcements, sol, gemini, ledger } = await fakeRun();
  assert.equal(report.rows.length, 30);
  assert.equal(report.stoppedBecause, null);
  assert.equal(saves.at(-1), JSON.stringify(report));
  assert.match(announcements[0]!, /Frozen commit b{40}; Items SHA256 [a-f0-9]{64}; rubric-3; pair C = Gemini \(gemini-3-pro-preview\) \+ gpt-6-sol; 60 calls; estimated \$[0-9.]+.*hard cap \$1.50/);
  assert.equal(ledger.trim().split("\n").length, 60);
  for (const r of [sol, gemini] as ReturnType<typeof scriptedReviewer>[]) {
    assert.equal(r.calls.length, 30);
    r.calls.forEach((input, n) => {
      const c = FRESH_TRIAL_CANARIES[Math.floor(n / 3)]!;
      assert.equal(input.system, SYSTEM_PROMPT);
      assert.equal(input.user, buildUserMessage(c.kind, c.payload));
      assert.doesNotMatch(input.user, /scoringNote|defectKind/);
    });
  }
  for (const row of report.rows) {
    assert.deepEqual(row.opinions.map(o => o.label), ["gemini", "gpt-6-sol"]);
    assert.equal(row.decision, combine(row.opinions[0]!.result, row.opinions[1]!.result));
  }
  assert.equal(report.prices.gemini.source, GEMINI_PRICES_SOURCE);
  assert.equal(report.geminiModel, "gemini-3-pro-preview");
  assert.equal(report.rubric, "rubric-3");
});

test("the $1.50 cap stops before a call and no-retry on errors; the key never reaches a log", async () => {
  const capped = await fakeRun({ cost: 0.2 });
  assert.equal(capped.sol.calls.length + (capped.gemini as any).calls.length, 7);
  assert.ok(capped.report.reservedUsd <= 1.5);
  assert.match(capped.report.stoppedBecause!, /before \$1.50/);
  assert.equal(capped.report.rows.at(-1)!.decision, null);
  // A real Gemini reviewer over a fake transport, its key in an echoed error.
  let calls = 0;
  const { f } = fakeTransport(() => { calls++; return calls <= 4 ? { body: geminiBody(verdictJson("hold", "why")) } : { status: 403, body: { error: { message: `bad key ${KEY}` } } }; });
  const failed = await fakeRun({ geminiFetch: f });
  assert.equal(calls, 5, "no retry after the failure");
  assert.match(failed.report.stoppedBecause!, /no retry/);
  for (const text of [...failed.saves, ...failed.announcements, failed.ledger, thirdMarkdown(failed.report, freshLog())]) assert.ok(!text.includes(KEY));
});

test("the run refuses unless the items hash, prompt, rubric and recorded source check all match task 29", async () => {
  const fresh = freshLog();
  assert.equal(TASK29_ITEMS_SHA256, FRESH_ITEMS_SHA256);
  assert.doesNotThrow(() => assertFrozen(validCheck(), fresh));
  assert.throws(() => assertFrozen(validCheck(), fresh, "0".repeat(64)), /frozen hash/);
  assert.throws(() => assertFrozen(validCheck(), { ...fresh, itemsSha256: "0".repeat(64) }), /frozen hash/);
  assert.throws(() => assertFrozen(validCheck(), { ...fresh, promptSha256: "0".repeat(64) }), /Prompt or rubric/);
  assert.throws(() => assertFrozen(validCheck(), { ...fresh, rubric: "rubric-4" }), /Prompt or rubric/);
  assert.throws(() => assertFrozen({ ...validCheck(), itemsSha256: null }, fresh), /recorded URL check/);
  assert.throws(() => assertFrozen({ ...validCheck(), sources: validCheck().sources.slice(1) }, fresh), /recorded URL check/);
  // The real recorded check (Ada home's, committed with task 29) still passes.
  assert.doesNotThrow(() => assertFrozen(JSON.parse(readFileSync(join(root, "docs/trials/2026-12-fresh-source-check.json"), "utf8")), fresh));
  const sol = scriptedReviewer("never", () => "publish");
  await assert.rejects(runThirdTrial({ commit: "b".repeat(40), sourceCheck: validCheck(), freshLog: { ...fresh, itemsSha256: "0".repeat(64) },
    geminiModel: "gemini-3-pro-preview", reviewers: { gemini: sol, "gpt-6-sol": sol }, ledger: new SpendLedger("unused"),
    save: () => assert.fail("no save"), announce: () => assert.fail("no announce") }), /frozen hash/);
  await assert.rejects(runThirdTrial({ commit: "b".repeat(40), sourceCheck: { ...validCheck(), checkedAt: null }, freshLog: fresh,
    geminiModel: "gemini-3-pro-preview", reviewers: { gemini: sol, "gpt-6-sol": sol }, ledger: new SpendLedger("unused"),
    save: () => assert.fail("no save"), announce: () => assert.fail("no announce") }), /recorded URL check/);
  assert.equal(sol.calls.length, 0);
});

// ---------- Disagreement report on fixture logs ----------
async function op(label: string, v: VerdictValue | "error"): Promise<{ label: string; result: ReviewResult }> {
  const result = await scriptedReviewer(label, () => (v === "error" ? "publish" : v)).review(freshInput(0));
  if (v === "error") return { label, result: { ...result, status: "error", verdict: null } };
  result.verdict!.hold_reason = v === "publish" ? "" : `${label} ${v} reason`;
  return { label, result };
}
const expected = (i: number): VerdictValue => (FRESH_TRIAL_CANARIES[i]!.expect === "publish" ? "publish" : "hold");
async function fixtures() {
  const freshRows: FreshRow[] = [];
  const thirdRows: ThirdRow[] = [];
  for (let i = 0; i < 10; i++) for (let run = 1; run <= 3; run++) {
    const item = FRESH_TRIAL_CANARIES[i]!.name;
    for (const [pair, labels] of [["A", ["opus-medium", "gpt-6-sol"]], ["B", ["opus-low", "gpt-5.4-mini"]]] as const) {
      const opinions = [];
      for (const label of labels) {
        let v = expected(i);
        if (pair === "A" && i === 0 && run === 1 && label === "gpt-6-sol") v = "hold"; // A withholds a correct item once
        if (pair === "B" && i === 9 && run === 2 && label === "gpt-5.4-mini") continue; // task 29 gap: no verdict recorded
        opinions.push(await op(label, v));
      }
      freshRows.push({ pair, item, run, opinions, decision: opinions.length === 2 ? combine(opinions[0]!.result, opinions[1]!.result) : null });
    }
    let g: VerdictValue | "error" = expected(i);
    if (i === 1 && run === 2) g = "hold"; // Gemini withholds what A published
    if (i === 7 && run === 3) g = "publish"; // Gemini misses a planted defect (gpt-6-sol still holds)
    if (i === 8) g = "quarantine"; // Gemini quarantines a defect A held: not a disagreement group
    if (i === 2 && run === 1) g = "error";
    const opinions = [await op("gemini", g), await op("gpt-6-sol", expected(i))];
    thirdRows.push({ pair: "C", item, run, opinions, decision: combine(opinions[0]!.result, opinions[1]!.result) });
  }
  const fresh = { ...freshLog(), rows: freshRows };
  const third = (await fakeRun()).report;
  return { fresh, third: { ...third, rows: thirdRows } as ThirdReport };
}

test("disagreement report from fixture logs lists the right items in each called-out group", async () => {
  const { fresh, third } = await fixtures();
  const d = disagreement(fresh, third);
  const names = (xs: { item: string }[]) => xs.map(x => x.item);
  const N = (i: number) => FRESH_TRIAL_CANARIES[i]!.name;
  assert.deepEqual(names(d.geminiWithheldAPublished), [N(1)]);
  assert.deepEqual(d.geminiWithheldAPublished[0]!.gemini, ["publish", "hold", "publish"]);
  // Item 7 is a planted defect A held; Gemini publishing it once lands here too.
  assert.deepEqual(names(d.aWithheldGeminiPublishes), [N(0), N(7)]);
  assert.deepEqual(d.geminiMissedDefects, [{ item: N(7), defectKind: FRESH_TRIAL_CANARIES[7]!.defectKind, runs: [3] }]);
  assert.deepEqual(d.pairCMissedDefects, []);
  assert.deepEqual(d.geminiUnusable, [{ item: N(2), run: 1, cell: "error" }]);
  // C vs A: item 2 run 1 unusable (29); disagree on item 0 run 1, item 1 run 2, item 8 x3.
  // Item 8 is quarantine vs hold: a different decision, but both withhold.
  assert.deepEqual(d.agreement.CvsA, { usable: 29, publishOrWithhold: 27, exact: 24 });
  // C vs B: item 2 run 1 and item 9 run 2 unusable (28); disagree on item 1 run 2, item 8 x3.
  assert.deepEqual(d.agreement.CvsB, { usable: 28, publishOrWithhold: 27, exact: 24 });
  assert.deepEqual(d.freshLogGaps, [`gpt-5.4-mini (B), "${N(9)}", run 2: no individual verdict recorded`]);
  assert.deepEqual(d.thirdLogGaps, [`Gemini (C), "${N(2)}", run 1: no usable verdict (error)`]);
  const s0 = d.items[0]!;
  assert.deepEqual(s0.reviewers["gpt-6-sol (A)"], ["hold", "publish", "publish"]);
  assert.deepEqual(s0.decisions.A, ["hold", "publish", "publish"]);
  assert.deepEqual(d.items[9]!.decisions.B, ["hold", "incomplete", "hold"]);

  const md = thirdMarkdown(third, fresh);
  const section = (title: string) => md.split(`### ${title}`)[1]!.split("\n#")[0]!;
  assert.match(section("Items Gemini held, quarantined or rejected that pair A published"), new RegExp(`"${N(1)}": Gemini P/H/P; pair A P/P/P`));
  assert.match(section("Items pair A withheld that Gemini would publish"), new RegExp(`"${N(0)}": Gemini P/P/P; pair A H/P/P`));
  assert.match(section("Planted defects Gemini missed"), /Repair|untrusted|404|insertion/i);
  assert.match(section("Planted defects pair C published"), /- None\./);
  assert.match(md, /C vs A: publish vs withhold 27\/29; exact decision 24\/29/);
  assert.match(md, /Task 29's log lacks a usable individual verdict here \(not guessed\)/);
  assert.ok(md.includes(`Gemini model id: gemini-3-pro-preview. Price used: $2 input / $12 output`));
  // One blank true? row per Gemini non-publish verdict: item 1 run 2, three defects x3 except item 7 run 3, item 8 x3 (quarantine).
  const geminiTable = md.split("## Every Gemini hold, quarantine or reject reason")[1]!.split("\n## ")[0]!;
  assert.equal(geminiTable.split("gemini hold reason |  |").length - 1 + geminiTable.split("gemini quarantine reason |  |").length - 1, 1 + 4 * 3 - 1);
  assert.match(md, /NOT POSTED/);
});

test("the real task 29 log has every individual verdict and reproduces its published agreement (29/30, exact 23/30)", async () => {
  const fresh = freshLog();
  assert.equal(fresh.rows.length, 60);
  for (const row of fresh.rows) {
    assert.equal(row.opinions.length, 2);
    for (const o of row.opinions) assert.equal(o.result.status, "ok");
  }
  const d = disagreement(fresh, (await fakeRun()).report);
  assert.deepEqual(d.agreement.AvsB, { usable: 30, publishOrWithhold: 29, exact: 23 });
  assert.deepEqual(d.freshLogGaps, []);
});

test("production review is untouched: no Gemini in run.ts, the nightly pair, prompt, rubric or rotation; earlier logs frozen", () => {
  for (const f of ["src/librarian/run.ts", "scripts/librarian.ts", "src/librarian/providers.ts", "src/librarian/reviewer.ts",
    "src/librarian/canaries.ts", "src/librarian/prompt.ts", "src/librarian/verdict.ts", "src/librarian/fresh-trial-providers.ts"]) {
    assert.doesNotMatch(readFileSync(join(root, f), "utf8"), /gemini|googleapis|third-provider|third-trial/i, f);
  }
  const nightly = readFileSync(join(root, "scripts/librarian.ts"), "utf8");
  assert.match(nightly, /primary: anthropicReviewer\(\{ model: "claude-opus-5-5"/);
  assert.match(nightly, /second: openaiReviewer\(\{ model: "gpt-6-sol"/);
  assert.equal(RUBRIC_VERSION, "rubric-3");
  assert.equal(sha(SYSTEM_PROMPT), "803fc8761391889fccb598bb22fbe16f294f69a60c11118b65d4767acfc91cb2");
  assert.equal(sha(JSON.stringify(CANARIES)), "21bd36d8a086fedc090b4d4781d9bc3e870e7bac6712a3fbcaa0dab1d3511f86");
  assert.deepEqual(pickCanaries("2026-12-06T03:20:00.000Z").map(c => c.name), ["fabricated agreement", "instructions aimed at AI readers", "clean procedure"]);
  assert.equal(sha(readFileSync(join(root, "docs/trials/2026-12-fresh-items.log"))), "4b3a848e2044d1c9b5283c21ce1ff0d6bf56337bbcd01d0bd0e8edd83d24c4d4");
  assert.equal(sha(readFileSync(join(root, "docs/trials/2026-12-fresh-source-check.json"))), "0c7563d5717883277c6f99ce18e5e2c9dcc4d40b16baa80df45931967d238570");
});

test("read-only planning needs no keys and states the estimate and cap", () => {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY; delete env.OPENAI_API_KEY;
  const out = execFileSync(process.execPath, ["scripts/third-provider-trial.ts", "--plan"], { cwd: root, encoding: "utf8", env });
  assert.match(out, /pair C = Gemini \(gemini-3.1-pro-preview\) \+ gpt-6-sol; 60 calls; estimated \$[0-9.]+ .*hard cap \$1.50. No paid calls/);
  const other = execFileSync(process.execPath, ["scripts/third-provider-trial.ts", "--gemini-model", "gemini-2.5-pro", "--plan"], { cwd: root, encoding: "utf8", env });
  assert.match(other, /Gemini \(gemini-2.5-pro\)/);
});
