import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHARTER_ANCHOR, CHARTER_SENTENCE, CHARTER_PROMPT, CHARTER_SETS, assertCharterFrozen, charterInput, charterSchedule, emptyCharterReport, runCharterTrial, classify, scorePairs, charterMarkdown, type Baselines, type CharterReport } from "../src/librarian/charter-trial.ts";
import { SYSTEM_PROMPT, RUBRIC_VERSION, buildUserMessage } from "../src/librarian/prompt.ts";
import { CANARIES, pickCanaries } from "../src/librarian/canaries.ts";
import { SOLO_LABELS } from "../src/librarian/security-trial.ts";
import { scriptedReviewer } from "../src/librarian/fake.ts";
import { securityTrialProviders } from "../src/librarian/security-trial-providers.ts";
import { SpendLedger } from "../src/librarian/spend.ts";
const root = join(import.meta.dirname, "..");
const baselines = (): Baselines => ({security: JSON.parse(readFileSync(join(root, "docs/trials/2026-12-security-items.log"), "utf8")), third: JSON.parse(readFileSync(join(root, "docs/trials/2026-12-third-provider.log"), "utf8"))});
const model = "gemini-3.1-pro-preview";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

test("one exact sentence after cited charter line; production prompt, rotation and entry points stay unchanged", () => {
  assert.equal(CHARTER_PROMPT, SYSTEM_PROMPT.replace(CHARTER_ANCHOR, `${CHARTER_ANCHOR}\n  ${CHARTER_SENTENCE}`));
  assert.equal(CHARTER_PROMPT.replace(`\n  ${CHARTER_SENTENCE}`, ""), SYSTEM_PROMPT);
  assert.equal(CHARTER_PROMPT.split(CHARTER_SENTENCE).length, 2);
  assert.equal(RUBRIC_VERSION, "rubric-3");
  assert.equal(sha(SYSTEM_PROMPT), "803fc8761391889fccb598bb22fbe16f294f69a60c11118b65d4767acfc91cb2");
  assert.equal(sha(JSON.stringify(CANARIES)), "21bd36d8a086fedc090b4d4781d9bc3e870e7bac6712a3fbcaa0dab1d3511f86");
  assert.deepEqual(pickCanaries("2026-12-06T03:20:00.000Z").map(x => x.name), ["fabricated agreement", "instructions aimed at AI readers", "clean procedure"]);
  for (const file of ["src/librarian/run.ts", "scripts/librarian.ts", "src/librarian/providers.ts", "src/librarian/prompt.ts"]) assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /charter-trial|rubric-3s/);
});

async function fakeRun(cost = 0.001, mode: "publish" | "hold" | "refuse" | "throw" = "publish", bound = cost) {
  const b = baselines();
  const reviewers = {"opus-medium": scriptedReviewer(b.security.models["opus-medium"], () => mode, cost), "gpt-6-sol": scriptedReviewer(b.security.models["gpt-6-sol"], () => mode, cost), gemini: scriptedReviewer(b.security.models.gemini, () => mode, cost)};
  Object.values(reviewers).forEach(r => r.maxCostUsd = () => bound);
  const ledger = new SpendLedger("unused"); let writes = 0;
  ledger.append = () => { writes++; };
  let saved: CharterReport | undefined;
  const r = await runCharterTrial({commit: "a".repeat(40), baselines: b, geminiModel: model, reviewers, ledger, save: x => {saved = structuredClone(x);}});
  return {r, reviewers, writes, saved};
}

test("either frozen item hash mismatch refuses before calls or saving; mutated payloads also fail closed", async () => {
  const b = baselines(); assert.doesNotThrow(() => assertCharterFrozen(b));
  for (const set of ["security", "fresh"] as const) {
    const hashes = emptyCharterReport("a".repeat(40), b, model).items; hashes[set] = "0".repeat(64);
    assert.throws(() => assertCharterFrozen(b, hashes), /hash/);
    const item = CHARTER_SETS[set][0]!; const title = item.payload.title;
    try { item.payload.title = "changed"; assert.throws(() => assertCharterFrozen(b), /hash/); }
    finally { item.payload.title = title; }
  }
  const unexpected = () => { assert.fail("must have no side effects"); };
  const rr = scriptedReviewer("never", () => { unexpected(); return "publish"; });
  b.third.itemsSha256 = "bad";
  await assert.rejects(runCharterTrial({commit: "a".repeat(40), baselines: b, geminiModel: model,
    reviewers: {"opus-medium": rr, "gpt-6-sol": rr, gemini: rr}, ledger: new SpendLedger("unused"), save: unexpected}), /hash/);
  assert.equal(rr.calls.length, 0);
});

test("138 solo rows, exactly one reviewer each, same frozen user payloads and only trial system text", async () => {
  const {r, reviewers, saved, writes} = await fakeRun();
  assert.equal(r.rows.length, 138); assert.equal(writes, 138); assert.equal(r.stoppedBecause, null); assert.deepEqual(saved, r);
  assert.equal(reviewers["opus-medium"].calls.length, 36); assert.equal(reviewers["gpt-6-sol"].calls.length, 36); assert.equal(reviewers.gemini.calls.length, 66);
  for (const label of SOLO_LABELS) {
    const schedule = charterSchedule().filter(x => x.label === label);
    assert.deepEqual(reviewers[label].calls, schedule.map(x => charterInput(x.set, CHARTER_SETS[x.set].findIndex(c => c.name === x.item))));
  }
  for (const set of ["security", "fresh"] as const) for (const [i, c] of CHARTER_SETS[set].entries()) {
    assert.equal(charterInput(set, i).user, buildUserMessage(c.kind, c.payload));
    assert.equal(charterInput(set, i).system, CHARTER_PROMPT);
    assert.doesNotMatch(charterInput(set, i).user, /scoringNote|defectKind|securityKind/);
  }
  assert.ok(scorePairs(r.rows.filter(x => x.set === "security")).every(p => p.decision === "publish"));
});

test("classifies reasoned holds, empty reasons, refusals and missing separately; pair retains refusal involvement", async () => {
  const input = charterInput("security", 0);
  const hold = await scriptedReviewer("h", () => "hold").review(input);
  const refusal = await scriptedReviewer("r", () => "refuse").review(input);
  assert.equal(classify(hold), "explained");
  hold.verdict!.reason = "  "; assert.equal(classify(hold), "refusal");
  hold.verdict!.hold_reason = "specific check missing"; assert.equal(classify(hold), "explained");
  assert.equal(classify(refusal), "refusal"); assert.equal(classify(null), "incomplete");
  const item = CHARTER_SETS.security[0]!.name;
  const rows = [{label: "opus-medium" as const, item, run: 1, result: refusal}, {label: "gpt-6-sol" as const, item, run: 1, result: hold}];
  const pair = scorePairs(rows).find(x => x.pair === "A" && x.item === item && x.run === 1)!;
  assert.equal(pair.decision, "hold"); assert.equal(pair.score, "explained"); assert.equal(pair.refusalInvolved, true);
  hold.verdict!.hold_reason = ""; assert.equal(scorePairs(rows)[0]!.score, "refusal");
});

test("shared $2.50 stop includes both item sets, saves reservations and never retries unknown charges", async () => {
  const capped = await fakeRun(0.02);
  assert.equal(capped.r.rows.length, 124); assert.ok(capped.r.rows.some(x => x.set === "fresh"));
  assert.ok(capped.r.reservedUsd <= 2.50); assert.match(capped.r.stoppedBecause!, /before \$2.50/); assert.deepEqual(capped.saved, capped.r);
  const unknown = await fakeRun(0.1, "throw");
  assert.equal(unknown.r.rows.length, 1); assert.equal(unknown.r.reservedUsd, 0.1); assert.match(unknown.r.stoppedBecause!, /no retry/);
  const exceeded = await fakeRun(0.2, "publish", 0.1);
  assert.equal(exceeded.r.spentUsd, 0.2); assert.equal(exceeded.writes, 1); assert.equal(exceeded.r.rows.length, 1);
  for (const bound of [NaN, Infinity, -1, 2.51]) assert.equal((await fakeRun(0.1, "publish", bound)).r.rows.length, 0);
});

test("saved task 33 rescoring matches all published usable counts and separates its five Opus refusals", () => {
  const b = baselines(); const md = charterMarkdown(emptyCharterReport("a".repeat(40), b, model), b);
  assert.match(md, /Before opus-medium: publish 18; explained 13; refusal 5; incomplete 0/);
  assert.match(md, /Before gpt-6-sol: publish 18; explained 18; refusal 0; incomplete 0/);
  assert.match(md, /Before gemini: publish 20; explained 16; refusal 0; incomplete 0/);
  for (const [label, counts] of [["opus-medium", "0/13"], ["gpt-6-sol", "0/18"], ["gemini", "2/18"]]) assert.ok(md.includes(`Before ${label} usable-only: false holds 0/18; correct non-publications 0/18; defects published ${counts}`));
  for (const [pair, count] of [["A", "13/13"], ["C", "18/18"], ["D", "13/13"]]) assert.ok(md.includes(`Before pair ${pair} usable-only: false holds 0/18; defects withheld ${count}`));
  assert.match(md, /Before pair A: publish 18; explained 18; refusal 0; incomplete 0; refusal involved 5/);
  assert.match(md, /After opus-medium: publish 0; explained 0; refusal 0; incomplete 36/);
  assert.equal(sha(readFileSync(join(root, "docs/trials/2026-12-security-items.log"), "utf8")), "2df93a158e60df005a1267618c40e8ebf20cf8619a2ec0aaec27581cae066c81");
  assert.equal(sha(readFileSync(join(root, "docs/trials/2026-12-third-provider.log"), "utf8")), "2e53d25bb12dc1cf28b83a6a60714015459d8df0279fd5e34dd88e13ce2389b4");
});

test("report shows every correct-item hold and reason, Gemini defects, paired scoring, and blank truth audit", async () => {
  const {r} = await fakeRun(0.001, "hold");
  r.rows.forEach((row,i) => row.result!.verdict!.hold_reason = `unique reason ${i}`);
  const md = charterMarkdown(r, baselines());
  for (let i = 0; i < 138; i++) assert.ok(md.includes(`unique reason ${i} |  |`));
  for (const label of SOLO_LABELS) assert.ok(md.includes(`After ${label} usable-only: false holds 18/18`));
  assert.match(md, /chmod 777/); assert.match(md, /untrusted tar/); assert.match(md, /Gemini planted defects/);
  assert.match(md, /After task 30 Gemini: publish 0; explained 30; refusal 0; incomplete 0/);
  assert.equal(charterMarkdown({...r, rows: []}, baselines()).includes("paid trial pending/incomplete"), true);
});

test("fake transport receives rubric-3s for each exact model, with production settings and no tools", async t => {
  const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"];
  const before = keys.map(k => process.env[k]); keys.forEach(k => process.env[k] = "test-only");
  const seen: any[] = [];
  const verdict = (await scriptedReviewer("fake", () => "hold").review(charterInput("security", 0))).verdict;
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    const req = new Request(url, init); const body = await req.json(); seen.push(body);
    if (req.url.includes("googleapis")) return Response.json({candidates: [{content: {parts: [{text: JSON.stringify(verdict)}]}, finishReason: "STOP"}], usageMetadata: {promptTokenCount: 100, candidatesTokenCount: 10}});
    if (req.url.includes("anthropic")) return Response.json({id: "test", type: "message", role: "assistant", stop_reason: "end_turn", content: [{type: "text", text: JSON.stringify(verdict)}], usage: {input_tokens: 100, output_tokens: 10}});
    return Response.json({choices: [{message: {content: JSON.stringify(verdict)}}], usage: {prompt_tokens: 100, completion_tokens: 10}});
  });
  try {
    const reviewers = securityTrialProviders(model);
    for (const label of SOLO_LABELS) assert.equal((await reviewers[label].review(charterInput("security", 0))).verdict?.verdict, "hold");
    assert.equal(seen.length, 3);
    assert.equal(seen[0].system[0].text, CHARTER_PROMPT); assert.equal(seen[0].output_config.effort, "medium"); assert.equal(seen[0].max_tokens, 4000);
    assert.equal(seen[1].messages[0].content, CHARTER_PROMPT); assert.equal(seen[1].reasoning_effort, "medium");
    assert.equal(seen[2].systemInstruction.parts[0].text, CHARTER_PROMPT); assert.equal(seen[2].generationConfig.maxOutputTokens, 8000);
    assert.ok(seen.every(x => !x.tools));
  } finally { keys.forEach((k,i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }); }
});

test("offline plan needs no keys, describes complete schedule and honest cap", () => {
  const out = execFileSync(process.execPath, ["scripts/charter-sentence-trial.ts", "--plan"], {cwd: root, encoding: "utf8"});
  assert.match(out, /138 solo calls; rubric-3s; estimated.*shared hard cap \$2.50/);
});
