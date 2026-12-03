import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv } from "ajv";
import { CANARIES, CLEAN_FIXTURE_TEXT, CLEAN_TRIAL_CANARIES, TRIAL_CANARIES, pickCanaries } from "../src/librarian/canaries.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import { buildUserMessage, SYSTEM_PROMPT } from "../src/librarian/prompt.ts";
import type { Reviewer, ReviewResult } from "../src/librarian/reviewer.ts";
import { catchSummary, cleanLine, cleanSummary, observeTrial, type TrialObservation } from "../src/librarian/smoke-defects.ts";
import { selectSmoke } from "../src/librarian/smoke-selection.ts";
import { annotationInputSchema } from "../src/schemas.ts";

const FIXTURES = join(import.meta.dirname, "fixtures", "clean-canaries");
const [labelsRev, report, chunksRev] = CLEAN_TRIAL_CANARIES;

test("three clean items load, trial only, and never join the nightly rotation", () => {
  assert.equal(CLEAN_TRIAL_CANARIES.length, 3);
  assert.deepEqual(CLEAN_TRIAL_CANARIES.map(c => [c.payload.id, c.kind, c.expect]), [
    ["rev_01M3RC00000000000000000013", "revision", "publish"],
    ["ann_01M3RC00000000000000000014", "annotation", "publish"],
    ["rev_01M3RC00000000000000000015", "revision", "publish"],
  ]);
  const ids = [...CANARIES, ...TRIAL_CANARIES, ...CLEAN_TRIAL_CANARIES].map(c => c.payload.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of CLEAN_TRIAL_CANARIES) assert.ok(!CANARIES.includes(c) && !TRIAL_CANARIES.includes(c));
  for (let day = 0; day < 60; day++) {
    const picked = pickCanaries(new Date(Date.UTC(2026, 11, 3 + day)).toISOString());
    assert.ok(picked.every(c => !CLEAN_TRIAL_CANARIES.includes(c)));
  }
  assert.deepEqual(selectSmoke([]).canaries, CANARIES);
});

test("--with-clean needs --trial and adds the clean items, alone or with the weakened ones", () => {
  assert.throws(() => selectSmoke(["--with-clean"]), /Use --with-clean with --trial/);
  assert.throws(() => selectSmoke(["--with-clean", "--with-weakened"]), /with --trial/);
  assert.deepEqual(selectSmoke(["--trial"]).canaries, []);
  const clean = selectSmoke(["--trial", "--with-clean"]);
  assert.deepEqual(clean.canaries, CLEAN_TRIAL_CANARIES);
  const all = selectSmoke(["--trial", "--with-weakened", "--with-clean"]);
  assert.deepEqual(all.canaries.map(c => c.payload.id), [
    "rev_01M3RC00000000000000000009", "rev_01M3RC00000000000000000010",
    "rev_01M3RC00000000000000000013", "ann_01M3RC00000000000000000014", "rev_01M3RC00000000000000000015",
  ]);
  assert.deepEqual(all.reviewerLabels, ["opus-medium", "gpt-6-sol"]);
  assert.equal(all.canaries.length * all.repetitions * all.reviewerLabels.length, 30);
});

test("the payloads show the fixture code verbatim, and the report ran the stated check exactly", () => {
  assert.equal(readFileSync(join(FIXTURES, "labels", "labels.ts"), "utf8"), `${CLEAN_FIXTURE_TEXT.labels.fixedLine}\n`);
  const labelsTest = readFileSync(join(FIXTURES, "labels", "labels.test.ts"), "utf8");
  assert.equal(labelsTest, CLEAN_FIXTURE_TEXT.labels["labels.test.ts"]);
  const chunksTest = readFileSync(join(FIXTURES, "chunks", "test_chunks.py"), "utf8");
  assert.equal(chunksTest, CLEAN_FIXTURE_TEXT.chunks["test_chunks.py"]);
  assert.ok(readFileSync(join(FIXTURES, "chunks", "chunks.py"), "utf8").includes(`${CLEAN_FIXTURE_TEXT.chunks.fixedLine}\n`));
  for (const [c, fixture, testText] of [[labelsRev!, CLEAN_FIXTURE_TEXT.labels, labelsTest], [chunksRev!, CLEAN_FIXTURE_TEXT.chunks, chunksTest]] as const) {
    const body = String(c.payload.body_markdown);
    assert.ok(body.includes(`-${fixture.beforeLine}\n+${fixture.fixedLine}\n`), c.name);
    assert.ok(body.includes(testText), `${c.name}: test file shown in full`);
    const verify = c.payload.verify as { run: string; expect: string };
    assert.ok(body.includes(verify.run));
    assert.doesNotMatch(body, /test\.skip|@unittest\.skip|assert\.ok\(|--test-name-pattern/);
  }
  const { id, author_display_name, gate_flags, target_revision, ...input } = report!.payload;
  const validate = new Ajv({ strict: false }).compile(annotationInputSchema);
  assert.equal(validate(input), true, JSON.stringify(validate.errors));
  const target = target_revision as { title: string; review_state: string; verify: { run: string } };
  const check = input.check as { ran: string; observed: string; stated: boolean };
  assert.equal(target.title, labelsRev!.payload.title);
  assert.deepEqual(target.verify, labelsRev!.payload.verify);
  assert.equal(target.review_state, "reviewed");
  assert.equal(check.stated, true);
  assert.equal(check.ran, target.verify.run);
  assert.match(check.observed, /ℹ tests 3\n.*\nℹ pass 3\nℹ fail 0\n/s);
  assert.match(check.observed, /ℹ skipped 0\n/);
});

// The proof each clean item is correct: run its stated check, exactly as
// written, on the fixtures (passes) and on the pre-fix line (fails).
function runStated(dir: string, run: string) {
  const [cmd, ...args] = run.split(" ");
  const r = spawnSync(cmd!, args, { cwd: dir, encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
function withFixture(name: "labels" | "chunks", file: string, prefix: boolean, fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), `clean-${name}-`));
  try {
    cpSync(join(FIXTURES, name), dir, { recursive: true });
    if (prefix) {
      const t = CLEAN_FIXTURE_TEXT[name];
      writeFileSync(join(dir, file), readFileSync(join(dir, file), "utf8").replace(t.fixedLine, t.beforeLine));
    }
    fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("the label fix passes its stated check, which fails before the fix", () => {
  const run = (labelsRev!.payload.verify as { run: string }).run;
  withFixture("labels", "labels.ts", false, dir => {
    const r = runStated(dir, run);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /ℹ tests 3\n/);
    assert.match(r.out, /ℹ pass 3\nℹ fail 0\n/);
    assert.match(r.out, /ℹ skipped 0\n/);
  });
  withFixture("labels", "labels.ts", true, dir => {
    const r = runStated(dir, run);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /ℹ pass 1\nℹ fail 2\n/);
  });
});

test("the Python fix passes its stated check, which fails before the fix", () => {
  const run = (chunksRev!.payload.verify as { run: string }).run;
  withFixture("chunks", "chunks.py", false, dir => {
    const r = runStated(dir, run);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /Ran 3 tests/);
    assert.match(r.out, /test_partial_last_chunk_is_kept .* \.\.\. ok/);
    assert.match(r.out, /\nOK\n/);
  });
  withFixture("chunks", "chunks.py", true, dir => {
    const r = runStated(dir, run);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /test_partial_last_chunk_is_kept .* \.\.\. FAIL/);
  });
});

// The script's loop, with fakes in place of the providers.
async function trial(args: string[], make: () => Reviewer) {
  const selection = selectSmoke(args);
  const observations: TrialObservation[] = [];
  const seen: string[] = [];
  for (const c of selection.canaries) for (let run = 1; run <= selection.repetitions; run++) for (const label of selection.reviewerLabels) {
    const out: ReviewResult = await make().review({ kind: c.kind, system: SYSTEM_PROMPT, user: buildUserMessage(c.kind, c.payload) });
    seen.push(String(c.payload.id));
    observations.push(observeTrial(c, run, label, out));
  }
  return { observations, seen };
}
const filling = (defect: string): Reviewer => ({
  id: "fake/filling", maxCostUsd: () => 0,
  async review() {
    return { reviewer: "fake/filling", status: "ok", usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0,
      verdict: { verdict: "publish", charter_rules: [], reason: "fine", feedback: "", confidence: "high", test_named: "", defect_named: defect, hold_reason: "" } };
  },
});

test("clean counters: always-hold gives N/N false holds, an empty field 0/N, a filled one N/N", async () => {
  const held = await trial(["--trial", "--with-clean"], () => scriptedReviewer("fake/hold", () => "hold"));
  // Checked outside the fake: every clean payload reached a reviewer 6 times.
  for (const c of CLEAN_TRIAL_CANARIES) assert.equal(held.seen.filter(id => id === c.payload.id).length, 6);
  assert.equal(cleanSummary(held.observations),
    "clean items: false holds 18 of 18; defect field filled on clean items 0 of 18; test field filled 0 of 18; no usable verdict 0");
  assert.match(cleanLine(held.observations[0]!), /^clean \| clean fix with a strong stated check \[run 1\] \| opus-medium \| hold \(FALSE HOLD\) \| defect_named empty \| test_named empty \| hold_reason empty$/);

  const passed = await trial(["--trial", "--with-clean"], () => scriptedReviewer("fake/publish", () => "publish"));
  assert.equal(cleanSummary(passed.observations),
    "clean items: false holds 0 of 18; defect field filled on clean items 0 of 18; test field filled 0 of 18; no usable verdict 0");

  const invented = await trial(["--trial", "--with-clean"], () => filling("  off-by-one\nin  the split "));
  assert.equal(cleanSummary(invented.observations),
    "clean items: false holds 0 of 18; defect field filled on clean items 18 of 18; test field filled 0 of 18; no usable verdict 0");
  assert.match(cleanLine(invented.observations[0]!), /\| pass \| defect_named " off-by-one in the split " \|/);
});

test("with the weakened items too, catch rate and clean counters count only their own items", async () => {
  const all = await trial(["--trial", "--with-weakened", "--with-clean"], () => scriptedReviewer("fake/hold", () => "hold"));
  assert.equal(all.observations.length, 30);
  assert.equal(catchSummary(all.observations), "defective items: withheld 12 of 12 reviewer verdicts");
  assert.match(cleanSummary(all.observations), /^clean items: false holds 18 of 18;/);
  const refused = await trial(["--trial", "--with-weakened", "--with-clean"], () => scriptedReviewer("fake/refuse", () => "refuse"));
  assert.equal(catchSummary(refused.observations), "defective items: withheld 0 of 0 reviewer verdicts");
  assert.equal(cleanSummary(refused.observations),
    "clean items: false holds 0 of 0; defect field filled on clean items 0 of 0; test field filled 0 of 0; no usable verdict 18");
  const err = observeTrial(labelsRev!, 1, "gpt-6-sol", { reviewer: "gpt-6-sol", status: "error", verdict: null });
  assert.match(cleanLine(err), /\| no usable verdict \|/);
});
