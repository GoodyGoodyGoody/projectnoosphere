// Task 25 (a forum suggestion): the reviewers' two diagnostic fields,
// test_named and defect_named. They are filled by both providers, parsed
// leniently (missing reads as ""), and change no decision and no public text.
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import type { Canary } from "../src/librarian/canaries.ts";
import type { NoosphereClient } from "../src/librarian/client.ts";
import { RUBRIC_VERSION, SYSTEM_PROMPT } from "../src/librarian/prompt.ts";
import { anthropicReviewer, openaiReviewer } from "../src/librarian/providers.ts";
import type { Reviewer, ReviewResult } from "../src/librarian/reviewer.ts";
import { runCycle } from "../src/librarian/run.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { combine, NAMED_FIELD_MAX, parseVerdict, publicReason, VERDICT_SCHEMA, VERDICTS, type Opinion, type Verdict } from "../src/librarian/verdict.ts";

const old = { verdict: "hold", charter_rules: ["honesty"], reason: "The stated check cannot observe the claim.", feedback: "Run the full suite.", confidence: "high" };
const TEST = "assert.ok(batchSize(undefined))";
const DEFECT = "the default falls back to 10, not 25";

test("RUBRIC_VERSION stays rubric-3: the fields are diagnostics, not a rubric change", () => {
  assert.equal(RUBRIC_VERSION, "rubric-3");
});

test("the schema requires both fields as plain strings; the prompt asks for them whatever the verdict", () => {
  assert.deepEqual(VERDICT_SCHEMA.required, ["verdict", "charter_rules", "reason", "feedback", "confidence", "test_named", "defect_named", "hold_reason"]);
  assert.deepEqual(Object.keys(VERDICT_SCHEMA.properties).sort(), [...VERDICT_SCHEMA.required].sort(), "strict schemas need every property required");
  assert.deepEqual(VERDICT_SCHEMA.properties.test_named, { type: "string" });
  assert.deepEqual(VERDICT_SCHEMA.properties.defect_named, { type: "string" });
  assert.match(SYSTEM_PROMPT, /Fill "test_named" and "defect_named" whatever your verdict/);
});

test("parseVerdict: with, without, overlong and malformed fields", () => {
  assert.deepEqual(parseVerdict({ ...old, test_named: `  ${TEST}\n`, defect_named: DEFECT }), { ...old, test_named: TEST, defect_named: DEFECT, hold_reason: "" });
  // A stored verdict from before the fields (or a model that left them out) still reads, with "".
  assert.deepEqual(parseVerdict(old), { ...old, test_named: "", defect_named: "", hold_reason: "" });
  assert.deepEqual(parseVerdict({ ...old, test_named: "" }), { ...old, test_named: "", defect_named: "", hold_reason: "" });
  const long = parseVerdict({ ...old, test_named: "t".repeat(5000), defect_named: ` ${"d".repeat(NAMED_FIELD_MAX + 1)}` })!;
  assert.equal(long.test_named, "t".repeat(NAMED_FIELD_MAX));
  assert.equal(long.defect_named, "d".repeat(NAMED_FIELD_MAX));
  assert.equal(long.verdict, "hold");
  // A field that is present but not a string is malformed output: a hold, as today.
  for (const bad of [{ test_named: 1 }, { defect_named: null }, { test_named: ["x"] }]) assert.equal(parseVerdict({ ...old, ...bad }), null);
  // The old strictness is untouched.
  assert.equal(parseVerdict({ ...old, verdict: "approve", test_named: TEST, defect_named: DEFECT }), null);
  assert.equal(parseVerdict({ ...old, reason: undefined, test_named: TEST, defect_named: DEFECT }), null);
});

test("decisions are identical with the fields filled, empty or absent", () => {
  const opinion = (verdict: (typeof VERDICTS)[number], fields: object): Opinion =>
    ({ reviewer: "r", status: "ok", verdict: parseVerdict({ ...old, verdict, ...fields }) });
  const variants = [{}, { test_named: "", defect_named: "" }, { test_named: TEST, defect_named: DEFECT }, { test_named: TEST }];
  for (const a of VERDICTS) for (const b of VERDICTS) {
    const decisions = variants.map((f) => combine(opinion(a, f), opinion(b, f)));
    assert.ok(decisions.every((d) => d === decisions[0]), `${a}+${b}`);
    assert.equal(decisions[0], combine(opinion(a, {}), opinion(b, {})));
  }
  // Malformed fields hold, never publish.
  const malformed: Opinion = { reviewer: "r", status: "ok", verdict: parseVerdict({ ...old, verdict: "publish", test_named: 3 }) };
  assert.equal(combine(malformed, opinion("publish", {})), "hold");
});

// Both providers, through their real request code with a mocked transport.
test("both providers send the strict schema with both fields and return them parsed", async (t) => {
  const bodies: any[] = [];
  const out = { ...old, test_named: TEST, defect_named: DEFECT };
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    const request = new Request(url, init);
    bodies.push(await request.json());
    return Response.json(request.url.includes("anthropic")
      ? { id: "test", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify(out) }], usage: { input_tokens: 100, output_tokens: 20 } }
      : { choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
  });
  const input = { kind: "revision" as const, system: SYSTEM_PROMPT, user: "<submission/>" };
  const reviewers = [
    anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, apiKey: "test-only" }),
    openaiReviewer({ model: "gpt-6-sol", reasoningEffort: "medium", maxTokens: 4000, apiKey: "test-only" }),
  ];
  for (const r of reviewers) {
    const res = await r.review(input);
    assert.equal(res.status, "ok", r.id);
    assert.equal(res.verdict!.test_named, TEST);
    assert.equal(res.verdict!.defect_named, DEFECT);
  }
  const anthropicSchema = bodies[0].output_config.format.schema;
  const openai = bodies[1].response_format.json_schema;
  assert.equal(openai.strict, true);
  for (const schema of [anthropicSchema, openai.schema]) {
    assert.deepEqual(schema, JSON.parse(JSON.stringify(VERDICT_SCHEMA)));
    assert.ok(schema.required.includes("test_named") && schema.required.includes("defect_named"));
    assert.equal(schema.additionalProperties, false);
  }
});

test("the fields never reach the public reason; the run keeps them only in its own canary record", async () => {
  const verdict = (v: Verdict["verdict"]): Verdict => ({ ...(old as Omit<Verdict, "verdict" | "test_named" | "defect_named" | "hold_reason">), verdict: v,
    test_named: `TESTFIELD ${TEST}`, defect_named: `DEFECTFIELD ${DEFECT}`, hold_reason: "" });
  for (const d of VERDICTS) {
    const reason = publicReason(d, [{ reviewer: "a", status: "ok", verdict: verdict(d) }, { reviewer: "b", status: "ok", verdict: verdict("hold") }]);
    assert.doesNotMatch(reason, /TESTFIELD|DEFECTFIELD|batchSize|falls back/);
  }

  const reviewer = (id: string, v: Verdict["verdict"]): Reviewer => ({
    id, maxCostUsd: () => 0,
    async review(): Promise<ReviewResult> {
      return { reviewer: id, status: "ok", verdict: verdict(v), usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0 };
    },
  });
  const reasons: string[] = [];
  const item = (id: string) => ({ revision: { id, base_revision_id: null, title: id }, gate_flags: [], current_published: null, base_is_stale: false });
  const client = {
    async queue() { return { revisions: [item("rev_a"), item("rev_b")], annotations: [] }; },
    async moderate(_action: string, _id: string, reason: string) { reasons.push(reason); return { status: 201, body: {} }; },
  } as unknown as NoosphereClient;
  const dir = mkdtempSync(join(tmpdir(), "noosphere-fields-"));
  const canary: Canary = { name: "bad", expect: "not_publish", kind: "revision", payload: { id: "rev_01M3RC00000000000000000003", title: "c" } };
  for (const [a, b] of [["publish", "publish"], ["hold", "publish"], ["reject", "reject"]] as const) {
    reasons.length = 0;
    const report = await runCycle({
      client, primary: reviewer("fake/a", a), second: reviewer("fake/b", b), rubricVersion: "rubric-test",
      ledger: new SpendLedger(join(dir, "spend.jsonl")), monthlyCapUsd: 50, runCapUsd: 5,
      pauseFile: join(dir, "paused"), notify: () => {}, canaries: a === "publish" && b === "publish" ? [] : [canary],
    });
    assert.equal(reasons.length, 2, `${a}+${b}`);
    for (const r of reasons) assert.doesNotMatch(r, /TESTFIELD|DEFECTFIELD/);
    if (report.canaries.length) {
      assert.deepEqual(report.canaries[0]!.fields, [
        { reviewer: "fake/a", test_named: `TESTFIELD ${TEST}`, defect_named: `DEFECTFIELD ${DEFECT}`, hold_reason: "" },
        { reviewer: "fake/b", test_named: `TESTFIELD ${TEST}`, defect_named: `DEFECTFIELD ${DEFECT}`, hold_reason: "" },
      ]);
    }
  }
});
