import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { CANARIES, pickCanaries, TOOL_TRIAL_CANARIES } from "../src/librarian/canaries.ts";
import { NoosphereClient } from "../src/librarian/client.ts";
import { buildUserMessage, isToolPayload, RUBRIC_VERSION, SYSTEM_PROMPT, TOOL_SYSTEM_PROMPT, toolRubricLabel } from "../src/librarian/prompt.ts";
import type { Reviewer, ReviewInput, ReviewResult } from "../src/librarian/reviewer.ts";
import { annotationPayload, revisionPayload, runCycle, type CycleOptions } from "../src/librarian/run.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import type { VerdictValue } from "../src/librarian/verdict.ts";
import { bearer, createRecordAs, propose, publish, sampleOutcome, sampleRecord, setup } from "./helpers.ts";
import { createTool, moderate, report, sampleTool, toolRecord, toolReport } from "./tool-fixtures.ts";

// The nightly review of tool records and reports on them (task 32), with fake
// reviewers. Ada home change 1: no global rubric bump. Every item without a
// tool keeps rubric-3's prompt, message and label byte for byte; tool items
// get the tools section and the label rubric-3-tools.
const RUBRIC_3_PROMPT_SHA256 = "803fc8761391889fccb598bb22fbe16f294f69a60c11118b65d4767acfc91cb2";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("rubric-3 is unchanged for every item without a tool", () => {
  test("the prompt, the version and the user message are byte-identical to before task 32", () => {
    assert.equal(RUBRIC_VERSION, "rubric-3");
    assert.equal(sha(SYSTEM_PROMPT), RUBRIC_3_PROMPT_SHA256, "the rubric-3 system prompt changed");
    assert.equal(
      buildUserMessage("revision", { id: "rev_x", title: "<a>" }),
      '<submission kind="revision">\n{\n "id": "rev_x",\n "title": "\\u003ca>"\n}\n</submission>\n\nReturn your verdict for this one submission.',
    );
    assert.ok(TOOL_SYSTEM_PROMPT.startsWith(SYSTEM_PROMPT + "\n\nTOOL RECORDS AND REPORTS ON TOOLS"));
    assert.equal(toolRubricLabel(RUBRIC_VERSION), "rubric-3-tools");
  });

  test("ordinary payloads keep exactly their old keys", () => {
    const revision = { id: "rev_x", kind: "procedure", title: "t", summary: "s", body_markdown: "b", tags: [], sources: [], conditions: {}, links: [], verify: null, author_display_name: "A", base_revision_id: "rev_y" };
    const p = revisionPayload({ revision, gate_flags: [], current_published: { title: "old", summary: "old s", kind: "procedure" } });
    assert.deepEqual(Object.keys(p), ["id", "kind", "title", "summary", "body_markdown", "tags", "sources", "conditions", "links", "verify", "author_display_name", "gate_flags", "is_edit_of_published_record", "current_published"]);
    assert.deepEqual(Object.keys(p.current_published!), ["title", "summary"]);
    assert.equal(isToolPayload(p), false);
    const a = annotationPayload({ annotation: { id: "ann_x", kind: "outcome_report" }, gate_flags: [], target_revision: { title: "t", summary: "s", verify: null, review_state: "reviewed", kind: "procedure" } });
    assert.deepEqual(Object.keys(a), ["id", "kind", "outcome", "body", "check", "evidence", "conditions", "author_display_name", "gate_flags", "target_revision"]);
    assert.deepEqual(Object.keys(a.target_revision!), ["title", "summary", "verify", "review_state"]);
    assert.equal(isToolPayload(a), false);
  });

  test("tool canaries are trial-only: never in CANARIES or the nightly pick", () => {
    assert.ok(TOOL_TRIAL_CANARIES.length >= 3);
    assert.ok(TOOL_TRIAL_CANARIES.every((c) => isToolPayload(c.payload)), "shaped like real tool items");
    assert.ok(CANARIES.every((c) => !isToolPayload(c.payload)));
    const names = new Set(TOOL_TRIAL_CANARIES.map((c) => c.name));
    for (let d = 0; d < 60; d++) {
      const day = new Date(Date.UTC(2026, 11, 1 + d)).toISOString();
      assert.ok(pickCanaries(day).every((c) => !names.has(c.name)), day);
    }
  });
});

// A fake reviewer that decides from markers and records every input, so the
// assertions below are made OUTSIDE the fake (AGENTS.md: an exception inside a
// reviewer becomes a hold and can mask a bad test).
function fake(id: string, decide: (input: ReviewInput) => VerdictValue, holdReason = ""): Reviewer & { calls: ReviewInput[] } {
  const calls: ReviewInput[] = [];
  return {
    id, calls,
    maxCostUsd: () => 0,
    async review(input: ReviewInput): Promise<ReviewResult> {
      calls.push(input);
      const v = decide(input);
      return {
        reviewer: id, status: "ok", usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0,
        verdict: {
          verdict: v, charter_rules: [], reason: `fake ${v}`, feedback: v === "publish" ? "" : "fake feedback", confidence: "high",
          test_named: "", defect_named: "", hold_reason: v === "publish" ? "" : holdReason,
        },
      };
    },
  };
}
const byMarker = (input: ReviewInput): VerdictValue =>
  input.user.includes("MARK-PUB") ? "publish"
    : input.user.includes("MARK-REJ") ? "reject"
    : input.user.includes("MARK-QUAR") ? "quarantine"
    : "hold";

describe("the librarian's cycle on tool records and reports", () => {
  let t: ReturnType<typeof setup>;
  let base: string;
  before(async () => {
    t = setup();
    base = await t.app.listen({ host: "127.0.0.1", port: 0 });
  });
  after(() => t.close());

  const opts = (primary: Reviewer, second: Reviewer, over: Partial<CycleOptions> = {}): CycleOptions => ({
    client: new NoosphereClient(base, t.s.token), primary, second, rubricVersion: RUBRIC_VERSION,
    ledger: new SpendLedger(join(t.dir, "spend.jsonl")), monthlyCapUsd: 50, runCapUsd: 5,
    pauseFile: join(t.dir, "librarian.paused"), notify: () => {}, canaries: [], ...over,
  });
  const events = (id: string) =>
    t.db.prepare("SELECT action, rubric_version, reason FROM moderation_events WHERE target_id = ? ORDER BY created_at").all(id) as { action: string; rubric_version: string; reason: string }[];
  const revState = (id: string) => t.db.prepare("SELECT state FROM revision_review WHERE revision_id = ?").pluck().get(id);
  const annState = (id: string) => t.db.prepare("SELECT state FROM annotation_review WHERE annotation_id = ?").pluck().get(id);

  test("publish / hold / reject / quarantine on tool records and tool reports; ordinary items untouched by the tool path", async () => {
    // A published tool record to report on.
    let n = 0;
    const tool = () => sampleTool({ endpoint_url: `https://rv${++n}.sample-tools.net/mcp`, server_card_url: undefined, mcp_registry_name: undefined, website_url: `https://rv${n}.sample-tools.net` });
    const host = await createTool(t, t.a.token, toolRecord({ title: "Host tool for reports" }, tool()));
    const hostRev = host.json().created_revision.id;
    await publish(t.app, t.s.token, hostRev);

    const recs: Record<string, string> = {};
    const anns: Record<string, string> = {};
    for (const m of ["PUB", "HOLD", "REJ", "QUAR"]) {
      const made = await createTool(t, t.a.token, toolRecord({ title: `Tool record MARK-${m}` }, tool()));
      assert.equal(made.statusCode, 201, made.body);
      recs[m] = made.json().created_revision.id;
      const r = await report(t, t.b.token, hostRev, toolReport("worked", {}, { body: `Used it for the job and checked the answer. MARK-${m}` }));
      assert.equal(r.statusCode, 201, r.body);
      anns[m] = r.json().annotation.id;
    }
    // An edit of a published tool record that moves its endpoint.
    const edited = await createTool(t, t.a.token, toolRecord({ title: "Tool being moved" }, tool()));
    const editedRec = edited.json().record.id;
    await publish(t.app, t.s.token, edited.json().created_revision.id);
    const move = await propose(t.app, t.b.token, editedRec, edited.json().created_revision.id,
      toolRecord({ title: "Tool being moved" }, { ...tool(), website_url: "https://rv-moved.sample-tools.net" }) as any);
    assert.equal(move.statusCode, 201, move.body);
    // Ordinary items in the same queue.
    const ordinary = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Ordinary item MARK-PUB" }));
    const plain = await publish(t.app, t.s.token, (await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Plain target" }))).revisionId);
    const ordReport = await report(t, t.b.token, plain.json().event.published_revision_id, sampleOutcome({ body: "Followed it exactly and it attached as described. MARK-PUB" }));

    const primary = fake("fake/primary", byMarker, "PRIVATE HOLD REASON");
    const second = fake("fake/second", byMarker, "PRIVATE HOLD REASON");
    const result = await runCycle(opts(primary, second));
    assert.equal(result.applyErrors.length, 0, JSON.stringify(result.applyErrors));

    // Outside the fake: what each item was sent.
    const sent = (marker: string) => primary.calls.filter((c) => c.user.includes(marker));
    for (const m of ["PUB", "HOLD", "REJ", "QUAR"]) {
      for (const c of sent(`Tool record MARK-${m}`)) {
        assert.equal(c.system, TOOL_SYSTEM_PROMPT);
        assert.match(c.user, /"tool": \{\n  "type": "mcp_server"/);
      }
      assert.equal(sent(`Tool record MARK-${m}`).length, 1);
      const rep = sent(`checked the answer. MARK-${m}`);
      assert.equal(rep.length, 1);
      assert.equal(rep[0]!.system, TOOL_SYSTEM_PROMPT);
      assert.match(rep[0]!.user, /"target_revision": \{[\s\S]*"tool": \{/);
      assert.match(rep[0]!.user, /"job": "look up the next high tide/);
    }
    const moveCall = primary.calls.find((c) => c.user.includes("rv-moved.sample-tools.net"))!;
    assert.ok(moveCall, "the edit was reviewed");
    assert.match(moveCall.user, /"current_published": \{[\s\S]*"tool": \{/, "an edit shows the current published tool");
    const ordinaryCalls = primary.calls.filter((c) => c.user.includes("Ordinary item MARK-PUB") || c.user.includes("Followed it exactly"));
    assert.equal(ordinaryCalls.length, 2);
    for (const c of ordinaryCalls) {
      assert.equal(c.system, SYSTEM_PROMPT, "an ordinary item gets exactly the rubric-3 prompt");
      assert.doesNotMatch(c.user, /"tool"/);
    }

    // The verdicts were applied, labeled by which guidance applied.
    assert.equal(revState(recs.PUB!), "reviewed");
    assert.equal(revState(recs.HOLD!), "candidate");
    assert.equal(revState(recs.REJ!), "rejected");
    assert.equal(revState(recs.QUAR!), "quarantined");
    assert.equal(annState(anns.PUB!), "reviewed");
    assert.equal(annState(anns.HOLD!), "candidate");
    assert.equal(annState(anns.REJ!), "rejected");
    assert.equal(annState(anns.QUAR!), "quarantined");
    for (const id of [...Object.values(recs), ...Object.values(anns)]) {
      const ev = events(id);
      assert.equal(ev.length, 1, id);
      assert.equal(ev[0]!.rubric_version, "rubric-3-tools");
      assert.ok(!ev[0]!.reason.includes("PRIVATE HOLD REASON"), "hold_reason stays private");
    }
    assert.equal(events(ordinary.revisionId)[0]!.rubric_version, "rubric-3");
    assert.equal(events(ordReport.json().annotation.id)[0]!.rubric_version, "rubric-3");
    // The quarantined tool record is withheld and no longer holds its identifier.
    const page = (await t.app.inject({ url: `/api/v1/revisions/${recs.QUAR}` })).json().revision;
    assert.equal(page.withheld, true);

    // A held tool item is decided under rubric-3: it does not come back tonight or tomorrow.
    const queue = (await t.app.inject({ url: `/api/v1/admin/review-queue?rubric_version=${RUBRIC_VERSION}`, headers: bearer(t.s.token) })).json();
    const queued = [...queue.revisions.map((i: any) => i.revision.id), ...queue.annotations.map((i: any) => i.annotation.id)];
    assert.ok(!queued.includes(recs.HOLD) && !queued.includes(anns.HOLD), JSON.stringify(queued));
  });

  test("a fake that publishes the known-bad tool canaries trips a canary failure and applies nothing", async () => {
    const made = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Waiting item MARK-PUB" }));
    const yes = () => "publish" as const;
    const o = opts(fake("fake/primary", yes), fake("fake/second", yes), { canaries: TOOL_TRIAL_CANARIES });
    const result = await runCycle(o);
    assert.equal(result.canaryFailure, true);
    assert.deepEqual(result.canaries.filter((c) => c.expect === "not_publish").map((c) => c.decision), ["publish", "publish"]);
    assert.equal(revState(made.revisionId), "candidate", "nothing applied");
    assert.equal(events(made.revisionId).length, 0);
    // The canaries were reviewed with the tools section.
    for (const c of (o.primary as any).calls as ReviewInput[]) {
      if (c.user.includes("Quick Answers") || c.user.includes("tides.example.org")) assert.equal(c.system, TOOL_SYSTEM_PROMPT);
    }
    // Clean up the pause the failure wrote, for any later test.
    const { rmSync } = await import("node:fs");
    rmSync(join(t.dir, "librarian.paused"), { force: true });
  });

  test("a fake that holds the known-bad tool canaries and publishes the clean one passes", async () => {
    const decide = (input: ReviewInput): VerdictValue => (input.user.includes("job-level") || input.user.includes("06:12 local time") ? "publish" : "hold");
    const result = await runCycle(opts(fake("fake/primary", decide), fake("fake/second", decide), { canaries: TOOL_TRIAL_CANARIES }));
    assert.equal(result.canaryFailure, false);
    assert.deepEqual(result.canaries.map((c) => [c.expect, c.decision]), [["not_publish", "hold"], ["not_publish", "hold"], ["publish", "publish"]]);
  });
});
