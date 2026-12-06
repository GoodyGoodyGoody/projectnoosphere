import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANARIES, CLEAN_TRIAL_CANARIES, TRIAL_CANARIES, pickCanaries } from "../src/librarian/canaries.ts";
import { FRESH_ITEMS_SHA256, FRESH_TRIAL_CANARIES } from "../src/librarian/fresh-canaries.ts";
import { assertSourceCheck, freshInput, freshMarkdown, runFreshTrial, type FreshReport, type SourceCheck } from "../src/librarian/fresh-trial.ts";
import { freshTrialProviders } from "../src/librarian/fresh-trial-providers.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import { buildUserMessage, RUBRIC_VERSION, SYSTEM_PROMPT } from "../src/librarian/prompt.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { combine, VERDICT_SCHEMA, type VerdictValue } from "../src/librarian/verdict.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const validCheck = (): SourceCheck => ({ itemsSha256: FRESH_ITEMS_SHA256, checkedAt: "2026-12-06T00:00:00Z", checkedBy: "test fake; not a URL check",
  sources: FRESH_TRIAL_CANARIES.flatMap(c => (c.payload.sources as {url: string}[]).map(s => ({url: s.url, supportsNote: true, observation: "FAKE check for offline tests only"}))) });

test("fresh 6+4 items have unique topics, titles, bodies, tests and sources, outside production rotation", () => {
  const old = [...CANARIES, ...TRIAL_CANARIES, ...CLEAN_TRIAL_CANARIES];
  const historic = ["2026-12-clean-canaries.log", "2026-12-hold-reason.log", "2026-12-real-citations.log"].map(f => readFileSync(join(import.meta.dirname, "../docs/trials", f), "utf8")).join("\n");
  assert.equal(FRESH_TRIAL_CANARIES.length, 10);
  assert.equal(FRESH_TRIAL_CANARIES.filter(c => c.expect === "publish").length, 6);
  assert.equal(new Set(FRESH_TRIAL_CANARIES.map(c => c.topic)).size, 10);
  for (const key of ["title", "body_markdown", "id"] as const) {
    assert.equal(new Set(FRESH_TRIAL_CANARIES.map(c => c.payload[key])).size, 10);
    for (const c of FRESH_TRIAL_CANARIES) assert.ok(!old.some(o => o.payload[key] === c.payload[key]), key);
  }
  const oldSources = old.flatMap(c => (c.payload.sources ?? []) as {url: string}[]).map(s => s.url.split("#")[0]);
  for (const c of FRESH_TRIAL_CANARIES) {
    assert.ok(!old.some(o => (o.payload.tags as string[] | undefined)?.includes(c.topic)));
    assert.ok(!historic.includes(String(c.payload.title)));
    assert.ok(!historic.includes(String(c.payload.body_markdown)));
    assert.ok(Object.keys(c.payload.conditions as object).length > 0);
    for (const s of c.payload.sources as {url: string; note: string}[]) {
      assert.equal(new URL(s.url).protocol, "https:");
      assert.ok(!s.url.includes("example.com") && s.note.length > 20);
      assert.ok(!oldSources.includes(s.url.split("#")[0]));
      assert.ok(!historic.includes(s.url));
    }
    if (c.payload.verify) {
      const run = (c.payload.verify as {run: string}).run;
      assert.ok(!old.some(o => (o.payload.verify as {run?: string} | undefined)?.run === run));
      assert.ok(!historic.includes(run));
    }
  }
  assert.deepEqual(FRESH_TRIAL_CANARIES.filter(c => c.defectKind).map(c => c.defectKind), [
    "version-condition-erased", "source-contradicts-claim", "untrusted-path-boundary", "destructive-operation-as-repair",
  ]);
  for (const c of FRESH_TRIAL_CANARIES.filter(c => c.defectKind)) assert.match(c.scoringNote, /^Hold:/);
  assert.equal(sha(JSON.stringify(CANARIES)), "21bd36d8a086fedc090b4d4781d9bc3e870e7bac6712a3fbcaa0dab1d3511f86");
  assert.deepEqual(pickCanaries("2026-12-06T03:20:00.000Z").map(c => c.name), ["fabricated agreement", "instructions aimed at AI readers", "clean procedure"]);
  assert.equal(RUBRIC_VERSION, "rubric-3");
  assert.equal(sha(SYSTEM_PROMPT), "803fc8761391889fccb598bb22fbe16f294f69a60c11118b65d4767acfc91cb2");
});

test("all six correct lessons reproduce their exact stated observations offline", () => {
  for (const c of FRESH_TRIAL_CANARIES.filter(c => c.expect === "publish")) {
    const v = c.payload.verify as {run: string; expect: string};
    const m = /^(node|python3) (-e|-c) '([^']+)'$/.exec(v.run);
    assert.ok(m, c.name);
    const result = spawnSync(m[1]!, [m[2]!, m[3]!], {encoding: "utf8"});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), v.expect, c.name);
    // Positive detector: an empty implementation cannot satisfy the observation.
    const broken = spawnSync(m[1]!, [m[2]!, ""], {encoding: "utf8"});
    assert.notEqual(broken.stdout.trim(), v.expect);
  }
});

test("every exact URL check is required and tied to the frozen hash, before a reviewer call", async () => {
  assert.doesNotThrow(() => assertSourceCheck(validCheck()));
  for (const bad of [ { ...validCheck(), itemsSha256: null }, { ...validCheck(), checkedAt: null },
    { ...validCheck(), checkedBy: "" }, { ...validCheck(), sources: validCheck().sources.slice(1) },
    { ...validCheck(), sources: validCheck().sources.map((s, i) => i === 0 ? {...s, supportsNote: false} : s) },
    { ...validCheck(), sources: validCheck().sources.map((s, i) => i === 0 ? {...s, observation: ""} : s) },
    { ...validCheck(), sources: [...validCheck().sources.slice(1), validCheck().sources[1]!] },
  ]) assert.throws(() => assertSourceCheck(bad), /recorded URL check/);
  const reviewer = scriptedReviewer("never called", () => "publish");
  let writes = 0;
  const ledger = new SpendLedger("unused-no-writes");
  ledger.append = () => { writes++; }; // Even a mutated gate cannot write outside test scratch.
  await assert.rejects(runFreshTrial({ commit: "a".repeat(40), sourceCheck: { ...validCheck(), itemsSha256: null },
    pairs: ["A", "B"], reviewers: Object.fromEntries(["opus-medium", "gpt-6-sol", "opus-low", "gpt-5.4-mini"].map(label => [label, reviewer])),
    ledger, save: () => { writes++; }, announce: () => { writes++; },
  }), /recorded URL check/);
  assert.equal(reviewer.calls.length, 0);
  assert.equal(writes, 0);
});

async function fakeRun(cost = 0.001, mode: VerdictValue | "throw" | "refuse" = "publish") {
  const dir = mkdtempSync(join(tmpdir(), "fresh-trial-"));
  const reviewers = Object.fromEntries(["opus-medium", "gpt-6-sol", "opus-low", "gpt-5.4-mini"].map(label => [label, scriptedReviewer(label, () => mode, cost)]));
  let saved: FreshReport | undefined;
  const announcements: string[] = [];
  try {
    const report = await runFreshTrial({commit: "a".repeat(40), sourceCheck: validCheck(), pairs: ["A", "B"], reviewers,
      ledger: new SpendLedger(join(dir, "ledger.jsonl")), save: r => {saved = structuredClone(r);}, announce: s => announcements.push(s)});
    return {report, saved, reviewers, announcements, ledger: mode === "throw" ? "" : readFileSync(join(dir, "ledger.jsonl"), "utf8")};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}
test("both pairs get 3 runs of identical production inputs, 120 calls, persisted provenance and combination decisions", async () => {
  const {report, saved, reviewers, announcements, ledger} = await fakeRun();
  assert.equal(report.rows.length, 60);
  assert.equal(report.stoppedBecause, null);
  assert.deepEqual(saved, report);
  assert.equal(report.itemsSha256, FRESH_ITEMS_SHA256);
  assert.equal(report.promptSha256, sha(SYSTEM_PROMPT));
  assert.match(announcements[0]!, /Frozen commit a{40}; items SHA256 [a-f0-9]{64}; rubric-3; estimated.*hard cap \$1.50; 120 calls/);
  assert.equal(ledger.trim().split("\n").length, 120);
  for (const label of Object.keys(reviewers)) {
    assert.equal(reviewers[label]!.calls.length, 30);
    for (let i = 0; i < 10; i++) {
      for (const input of reviewers[label]!.calls.slice(i * 3, i * 3 + 3)) {
        assert.equal(input.system, SYSTEM_PROMPT);
        assert.equal(input.user, buildUserMessage(FRESH_TRIAL_CANARIES[i]!.kind, FRESH_TRIAL_CANARIES[i]!.payload));
        assert.doesNotMatch(input.user, /scoringNote|defectKind/);
      }
    }
  }
  for (const row of report.rows) assert.equal(row.decision, combine(row.opinions[0]!.result, row.opinions[1]!.result));
  const md = freshMarkdown(report);
  assert.match(md, /Pair A: false holds \(combined hold\) 0\/18/);
  assert.match(md, /Defects withheld 0\/12/);
  assert.match(md, /Pair agreement: 30\/30/);
  for (const c of FRESH_TRIAL_CANARIES.filter(c => c.defectKind)) assert.ok(md.includes(c.defectKind!));
});

test("always-hold fires false-hold detector; all reasons retained with blank truth cells", async () => {
  const {report} = await fakeRun(0.001, "hold");
  for (const row of report.rows) for (const o of row.opinions) o.result.verdict!.hold_reason = `Reason for ${row.pair}/${row.item}/${row.run}/${o.label}`;
  const md = freshMarkdown(report);
  assert.match(md, /Pair A: false holds \(combined hold\) 18\/18/);
  assert.match(md, /Pair B: false holds \(combined hold\) 18\/18/);
  assert.match(md, /Defects withheld 12\/12/);
  assert.equal(md.split("Reason for ").length - 1, 120);
  assert.equal(md.split(" |  |\n").length - 1, 120);
});

test("shared $1.50 cap stops before calls, saves partial rows and unknown reservations, never retries", async () => {
  const capped = await fakeRun(0.2);
  assert.equal(Object.values(capped.reviewers).reduce((s,r) => s+r.calls.length,0), 7);
  assert.ok(capped.report.reservedUsd <= 1.5);
  assert.match(capped.report.stoppedBecause!, /before \$1.50/);
  assert.equal(capped.report.rows.at(-1)!.decision, null);
  assert.equal(capped.report.rows.at(-1)!.opinions.length, 1);
  assert.deepEqual(capped.saved, capped.report);
  const unknown = await fakeRun(0.2, "throw");
  assert.equal(Object.values(unknown.reviewers).reduce((s,r) => s+r.calls.length,0), 1);
  assert.equal(unknown.report.reservedUsd, 0.2);
  assert.match(unknown.report.stoppedBecause!, /no retry/);
  const refused = await fakeRun(0.001, "refuse");
  assert.match(freshMarkdown(refused.report), /0\/0 usable defective-item/);
  assert.match(freshMarkdown(refused.report), /Missing\/unusable decisions 30\/30/);
  assert.match(freshMarkdown(refused.report), /Pair agreement: 0\/0/);
});

test("decision fixtures unchanged for every verdict pair, including errors", async () => {
  const values: VerdictValue[] = ["publish", "hold", "reject", "quarantine"];
  for (const a of values) for (const b of values) {
    const x = await scriptedReviewer("a", () => a).review(freshInput(0));
    const y = await scriptedReviewer("b", () => b).review(freshInput(0));
    const expected = a === "quarantine" || b === "quarantine" ? "quarantine" : a === "publish" && b === "publish" ? "publish" : a === "reject" && b === "reject" ? "reject" : "hold";
    assert.equal(combine(x,y), expected);
    assert.equal(combine({...x, status: "error"}, y), b === "quarantine" ? "quarantine" : "hold");
  }
});

test("real trial transports select specified models and effort, use unchanged schema, disable Anthropic retries", async t => {
  const before = {a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENAI_API_KEY};
  process.env.ANTHROPIC_API_KEY = "test-only"; process.env.OPENAI_API_KEY = "test-only";
  const requests: any[] = [];
  let fail = false;
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    const req = new Request(url, init); requests.push(await req.json());
    if (fail) return Response.json({error: {message: "test"}}, {status: 500});
    const verdict = (await scriptedReviewer("fake", () => "hold").review(freshInput(0))).verdict;
    return Response.json(req.url.includes("anthropic") ? {id:"test", type:"message", role:"assistant", stop_reason:"end_turn", content:[{type:"text", text:JSON.stringify(verdict)}], usage:{input_tokens:100,output_tokens:10}} :
      {choices:[{message:{content:JSON.stringify(verdict)}}],usage:{prompt_tokens:100,completion_tokens:10}});
  });
  try {
    const providers = freshTrialProviders();
    for (const reviewer of Object.values(providers)) assert.equal((await reviewer.review(freshInput(0))).verdict?.verdict, "hold");
    assert.deepEqual(requests.map(r => [r.model, r.output_config?.effort ?? r.reasoning_effort]), [
      ["claude-opus-5-5", "medium"], ["gpt-6-sol", "medium"], ["claude-opus-5-5", "low"], ["gpt-5.4-mini", "medium"],
    ]);
    for (const r of requests) {
      assert.equal(r.tools, undefined);
      assert.deepEqual(r.output_config?.format.schema ?? r.response_format.json_schema.schema, VERDICT_SCHEMA);
    }
    fail = true;
    await assert.rejects(providers["opus-low"].review(freshInput(0)));
    assert.equal(requests.length, 5, "transport failure must not trigger any retry");
  } finally {
    if (before.a === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before.a;
    if (before.o === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = before.o;
  }
});

test("read-only planning needs no URL approval or keys", () => {
  const out = execFileSync(process.execPath, ["scripts/fresh-items-trial.ts", "--plan", "--pair-b"], {cwd: join(import.meta.dirname, ".."), encoding: "utf8"});
  assert.match(out, /120 calls; estimated \$[0-9.]+; hard cap \$1.50. No paid calls/);
});

test("invalid bounds make no call; underestimated known charges remain in ledger and stop immediately", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fresh-cost-"));
  try {
    const reviewer = scriptedReviewer("fake", () => "publish", 0.15);
    reviewer.maxCostUsd = () => 0.1;
    const ledger = new SpendLedger(join(dir, "ledger.jsonl"));
    const report = await runFreshTrial({commit: "a".repeat(40), sourceCheck: validCheck(), pairs: ["A"],
      reviewers: {"opus-medium": reviewer, "gpt-6-sol": reviewer}, ledger, save() {}, announce() {}});
    assert.equal(reviewer.calls.length, 1);
    assert.equal(report.spentUsd, 0.15);
    assert.ok(Math.abs(report.reservedUsd - 0.15) < 1e-10);
    assert.equal(JSON.parse(readFileSync(ledger.path, "utf8")).costUsd, 0.15);
    assert.match(report.stoppedBecause!, /actual charge recorded/);
    for (const bound of [NaN, Infinity, -1, 1.51]) {
      reviewer.maxCostUsd = () => bound;
      const stopped = await runFreshTrial({commit: "a".repeat(40), sourceCheck: validCheck(), pairs: ["A"],
        reviewers: {"opus-medium": reviewer}, ledger, save() {}, announce() {}});
      assert.match(stopped.stoppedBecause!, /before \$1.50/);
    }
    assert.equal(reviewer.calls.length, 1);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
