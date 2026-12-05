// Task 27 (a forum suggestion): the reviewers' diagnostic hold_reason field and
// the trial's count of holds that leave it empty.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { NoosphereClient } from "../src/librarian/client.ts";
import { RUBRIC_VERSION, SYSTEM_PROMPT } from "../src/librarian/prompt.ts";
import { anthropicReviewer, openaiReviewer } from "../src/librarian/providers.ts";
import type { Reviewer } from "../src/librarian/reviewer.ts";
import { runCycle } from "../src/librarian/run.ts";
import { falseHoldReasons, holdReasonSummary, holdReasonTable, observeTrial } from "../src/librarian/smoke-defects.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { combine, HOLD_REASON_MAX, parseVerdict, publicReason, VERDICT_SCHEMA, VERDICTS, type Opinion, type VerdictValue } from "../src/librarian/verdict.ts";

const base = { verdict: "hold", charter_rules: [], reason: "Not shown.", feedback: "Show it.", confidence: "high", test_named: "", defect_named: "" };
const WHY = "HOLDFIELD I could not verify the cited source; a reachable one would make it publish.";
const opinion = (verdict: VerdictValue, extra: object = {}): Opinion =>
  ({ reviewer: "r", status: "ok", verdict: parseVerdict({ ...base, verdict, ...extra }) });
const fake = (id: string, o: Opinion): Reviewer => ({
  id, maxCostUsd: () => 0,
  async review() { return { ...o, reviewer: id, usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0 }; },
});

test("rubric stays rubric-3 and the prompt asks for the field only on non-publish verdicts", () => {
  assert.equal(RUBRIC_VERSION, "rubric-3");
  assert.match(SYSTEM_PROMPT, /Fill "hold_reason" when your verdict is anything but publish/);
  assert.match(SYSTEM_PROMPT, /verdict is publish, leave it as ""/);
});

test("parseVerdict: with, without, overlong and malformed hold_reason", () => {
  assert.equal(parseVerdict({ ...base, hold_reason: `  ${WHY}\n` })!.hold_reason, WHY);
  const missing = parseVerdict(base)!;
  assert.equal(missing.hold_reason, "");
  assert.equal(missing.verdict, "hold");
  assert.equal(parseVerdict({ ...base, verdict: "publish" })!.verdict, "publish", "a missing field never turns a publish into a hold");
  assert.equal(parseVerdict({ ...base, hold_reason: "h".repeat(5000) })!.hold_reason, "h".repeat(HOLD_REASON_MAX));
  assert.equal(parseVerdict({ ...base, hold_reason: 7 }), null);
});

test("decisions and the public reason ignore hold_reason", () => {
  for (const a of VERDICTS) for (const b of VERDICTS) {
    const filled = [opinion(a, { hold_reason: WHY }), opinion(b, { hold_reason: WHY })] as const;
    assert.equal(combine(...filled), combine(opinion(a), opinion(b)), `${a}+${b}`);
    assert.doesNotMatch(publicReason(combine(...filled), [...filled]), /HOLDFIELD/);
  }
});

test("moderate() never receives hold_reason; the private canary record keeps it", async () => {
  const reasons: string[] = [];
  const client = {
    async queue() { return { revisions: [{ revision: { id: "rev_a", base_revision_id: null, title: "a" }, gate_flags: [], current_published: null, base_is_stale: false }], annotations: [] }; },
    async moderate(_a: string, _i: string, reason: string) { reasons.push(reason); return { status: 201, body: {} }; },
  } as unknown as NoosphereClient;
  const dir = mkdtempSync(join(tmpdir(), "noosphere-hold-"));
  const report = await runCycle({
    client, primary: fake("fake/a", opinion("hold", { hold_reason: WHY })), second: fake("fake/b", opinion("publish")),
    rubricVersion: "rubric-test", ledger: new SpendLedger(join(dir, "spend.jsonl")), monthlyCapUsd: 50, runCapUsd: 5,
    pauseFile: join(dir, "paused"), notify: () => {},
    canaries: [{ name: "bad", expect: "not_publish", kind: "revision", payload: { id: "rev_c", title: "c" } }],
  });
  assert.equal(reasons.length, 1);
  assert.doesNotMatch(reasons[0]!, /HOLDFIELD/);
  assert.deepEqual(report.canaries[0]!.fields.map(f => f.hold_reason), [WHY, ""]);
});

test("both providers require hold_reason as a plain string and return it", async (t) => {
  const schemas: any[] = [];
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    const request = new Request(url, init);
    const body: any = await request.json();
    const content = JSON.stringify({ ...base, hold_reason: WHY });
    const isAnthropic = request.url.includes("anthropic");
    schemas.push(isAnthropic ? body.output_config.format.schema : body.response_format.json_schema.schema);
    return Response.json(isAnthropic
      ? { id: "test", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn",
        content: [{ type: "text", text: content }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  for (const r of [anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, apiKey: "test-only" }),
    openaiReviewer({ model: "gpt-6-sol", maxTokens: 4000, apiKey: "test-only" })]) {
    assert.equal((await r.review({ kind: "revision", system: SYSTEM_PROMPT, user: "x" })).verdict!.hold_reason, WHY);
  }
  assert.equal(schemas.length, 2);
  for (const s of schemas) {
    assert.ok(s.required.includes("hold_reason"));
    assert.deepEqual(s.properties.hold_reason, { type: "string" });
  }
  assert.ok(VERDICT_SCHEMA.required.includes("hold_reason"));
});

test("trial counters: an empty field on a hold is a gap, on a publish it is not; false holds print their text", () => {
  const clean = { name: "clean one", expect: "publish" as const };
  const bad = { name: "bad one", expect: "not_publish" as const };
  const obs = [
    observeTrial(clean, 1, "a", opinion("hold")),
    observeTrial(clean, 2, "a", opinion("hold", { hold_reason: "Placeholder\n URL." })),
    observeTrial(clean, 3, "a", opinion("publish")),
    observeTrial(bad, 1, "a", opinion("reject", { hold_reason: WHY })),
    observeTrial(bad, 2, "a", opinion("hold", { hold_reason: "  " })),
    observeTrial(bad, 3, "a", opinion("publish")),
    observeTrial(clean, 4, "a", { reviewer: "a", status: "error", verdict: null }),
  ];
  assert.equal(holdReasonSummary(obs),
    "holds: hold reason filled 2 of 4; empty (gap) 2; on clean items (false holds) filled 1 of 2; on defective items filled 1 of 2");
  assert.deepEqual(falseHoldReasons(obs), [
    "false hold | clean one [run 1] | a | hold | hold_reason empty",
    'false hold | clean one [run 2] | a | hold | hold_reason "Placeholder URL."',
  ]);
  assert.equal(holdReasonSummary([obs[2]!]),
    "holds: hold reason filled 0 of 0; empty (gap) 0; on clean items (false holds) filled 0 of 0; on defective items filled 0 of 0");
});

test("fake reviewer holds on correct and defective items both print with blank truth cells", async () => {
  const reviewer = fake("fake/holds", opinion("hold", { hold_reason: "Needs evidence | then publish.\nMore detail." }));
  const obs = await Promise.all(["publish", "not_publish"].map(async (expect, i) =>
    observeTrial({ name: `item ${i}`, expect: expect as "publish" | "not_publish" }, i + 1, reviewer.id,
      await reviewer.review({ kind: "revision", system: "", user: "" }))));
  const table = holdReasonTable(obs);
  assert.match(table, /hold_reason \| true\?/);
  for (const [i, o] of obs.entries()) {
    assert.ok(table.includes(`| item ${i} | fake/holds | ${i + 1} | ${o.expect} | hold | Needs evidence \\| then publish. More detail. | |`));
  }
  assert.equal(table.split("\n").length, 4);
});
