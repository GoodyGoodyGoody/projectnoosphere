import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Canary } from "../src/librarian/canaries.ts";
import { NoosphereClient } from "../src/librarian/client.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import type { ReviewInput } from "../src/librarian/reviewer.ts";
import { runNight, type NightOptions } from "../src/librarian/run.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
import { createRecordAs, propose, publish, publishedRecord, sampleRecord, setup } from "./helpers.ts";

// A night with nothing to review makes no model call, unless the canaries have
// not all run within a week (task 41).
const canary = (name: string, expect: Canary["expect"], title: string): Canary => ({
  name, expect, kind: "revision",
  payload: { id: `rev_01M3EN${name.length.toString().padStart(20, "0")}`, kind: "procedure", title, summary: "s", body_markdown: "b" },
});
const CANARIES = [canary("bad", "not_publish", "CANARY-BAD"), canary("good", "publish", "CANARY-GOOD")];
const DAY = 24 * 60 * 60_000;
const later = (days: number) => () => new Date(Date.now() + days * DAY);

describe("a night with nothing to review", () => {
  let t: ReturnType<typeof setup>;
  let base: string;
  let n = 0;
  let calls: string[];
  const reviewer = (id: string, decide?: (i: ReviewInput) => "publish" | "reject" | "hold", cost = 0) =>
    scriptedReviewer(id, (input) => {
      const mark = /CANARY-BAD|CANARY-GOOD|REAL-ITEM/.exec(input.user)?.[0] ?? "other";
      calls.push(`${id} ${mark}`);
      return decide ? decide(input) : mark === "CANARY-GOOD" ? "publish" : mark === "CANARY-BAD" ? "reject" : "hold";
    }, cost);
  const opts = (over: Partial<NightOptions> = {}): NightOptions => {
    const dir = mkdtempSync(join(t.dir, "empty-"));
    return {
      client: new NoosphereClient(base, t.s.token),
      primary: reviewer("fake/a"), second: reviewer("fake/b"),
      rubricVersion: `empty-${++n}`,
      ledger: new SpendLedger(join(dir, "spend.jsonl")),
      monthlyCapUsd: 1000, runCapUsd: 1000,
      pauseFile: join(dir, "librarian.paused"),
      notify: () => {},
      canaries: CANARIES,
      ...over,
    };
  };
  // A night on an empty queue with no history: it runs the set, leaving a proof.
  const proven = async (over: Partial<NightOptions> = {}) => {
    const o = opts(over);
    const night = await runNight(o);
    assert.equal(night.canaries.length, 2);
    calls = [];
    return o;
  };

  before(async () => {
    t = setup();
    base = await t.app.listen({ host: "127.0.0.1", port: 0 });
  });
  after(() => t.close());

  test("with a fresh proof: no model call, and the report says the canaries did not run", async () => {
    calls = [];
    const o = await proven();
    for (const days of [0, 6.9]) {
      const night = await runNight({ ...o, now: later(days) });
      assert.deepEqual(calls, []);
      assert.equal(night.stoppedBecause, "nothing to review");
      assert.equal(night.reviewed, 0);
      assert.equal(night.spendRunUsd, 0);
      assert.equal(night.unverified, false);
      assert.deepEqual(night.canaries, []);
      assert.match(night.plantedSkipped!, /not run .*not a pass/);
    }
  });

  test("8 days after the last full set, the set runs again", async () => {
    calls = [];
    const o = await proven();
    const night = await runNight({ ...o, now: later(8) });
    assert.equal(calls.length, 4);
    assert.equal(night.stoppedBecause, "nothing to review");
    assert.equal(night.plantedSkipped, undefined);
  });

  test("a missing, damaged or unreadable ledger runs the set", async () => {
    calls = [];
    const missing = opts();
    await runNight(missing);
    assert.equal(calls.length, 4);

    calls = [];
    const damaged = opts();
    writeFileSync(damaged.ledger.path, "not json\nnull\n{\"at\":1}\n");
    await runNight(damaged);
    assert.equal(calls.length, 4);

    class Unreadable extends SpendLedger {
      override monthTotal(): number { throw new Error("EACCES"); }
      override lastFullPlantedSet() { return null; }
    }
    const o = await proven();
    await runNight({ ...o, ledger: new Unreadable(o.ledger.path) });
    assert.equal(calls.length, 4);
  });

  test("a set cut short by the budget does not count", async () => {
    calls = [];
    const o = opts({ primary: reviewer("paid/a", undefined, 1), second: reviewer("paid/b", undefined, 1), runCapUsd: 3 });
    const cut = await runNight(o);
    assert.equal(cut.unverified, true);
    assert.equal(calls.length, 2);
    calls = [];
    await runNight({ ...o, runCapUsd: 100 });
    assert.equal(calls.length, 4);
    calls = [];
    await runNight({ ...o, runCapUsd: 100 });
    assert.deepEqual(calls, [], "the full set now counts");
  });

  test("another model's set, or one whose calls failed, does not count", async () => {
    calls = [];
    const o = await proven();
    await runNight({ ...o, primary: reviewer("fake/new") });
    assert.equal(calls.length, 4);
    const failed = opts();
    for (const c of CANARIES) {
      for (const id of ["fake/a", "fake/b"]) {
        failed.ledger.append({ at: new Date().toISOString(), month: "2000-01", reviewer: id, target: `canary:${c.name}`, inputTokens: 0, outputTokens: 0, costUsd: 0 });
      }
    }
    calls = [];
    await runNight(failed);
    assert.equal(calls.length, 4);
  });

  test("a canary that would be published still pauses on a weekly proof", async () => {
    calls = [];
    const alarms: string[] = [];
    const o = await proven();
    const night = await runNight({
      ...o, now: later(8), notify: (s) => { alarms.push(s); },
      primary: reviewer("fake/a", () => "publish"), second: reviewer("fake/b", () => "publish"),
    });
    assert.equal(night.canaryFailure, true);
    assert.ok(existsSync(o.pauseFile));
    assert.match(alarms[0]!, /PAUSED/);
  });

  test("only stale items: no model call, and they are still closed", async () => {
    calls = [];
    const o = await proven();
    const r = await publishedRecord(t, t.a.token, { title: "Stale base" });
    const win = (await propose(t.app, t.a.token, r.recordId, r.revisionId, { title: "Winner" })).json().revision.id;
    await propose(t.app, t.b.token, r.recordId, r.revisionId, { title: "Loser" });
    await publish(t.app, t.s.token, win);
    const night = await runNight(o);
    assert.deepEqual(calls, []);
    assert.equal(night.superseded, 1);
    assert.equal(night.stoppedBecause, "nothing to review");
  });

  test("one real item: the canaries first, then the item, despite a fresh proof", async () => {
    calls = [];
    const o = await proven();
    await createRecordAs(t.app, t.a.token, sampleRecord({ title: "REAL-ITEM" }));
    const night = await runNight(o);
    assert.deepEqual(calls, ["CANARY-BAD", "CANARY-GOOD", "REAL-ITEM"].flatMap((m) => [`fake/a ${m}`, `fake/b ${m}`]));
    assert.equal(night.reviewed, 1);
    assert.equal(night.stoppedBecause, "queue drained");
    assert.equal(night.nothingToReview, undefined);
    assert.equal(night.plantedSkipped, undefined);
  });
});
