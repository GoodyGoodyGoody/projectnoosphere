import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import * as Sentry from "@sentry/node";
import { CANARIES, type Canary } from "../src/librarian/canaries.ts";
import { NoosphereClient } from "../src/librarian/client.ts";
import { anthropicReviewer, openaiReviewer } from "../src/librarian/providers.ts";
import type { Reviewer } from "../src/librarian/reviewer.ts";
import { runNight } from "../src/librarian/run.ts";
import { SpendLedger, type SpendEntry } from "../src/librarian/spend.ts";
import { nightTrace, NO_TRACE, scrubSpan, sentryOptions, startNightTrace, type NightTrace } from "../src/librarian/trace.ts";
import { fakeApi, fakeSentry, modelFetch, QUEUE_SIZE, spansIn, type SentSpan } from "./fixtures/librarian-trace-stand-ins.ts";

// The librarian's Sentry trace (task 40): what is in it, that no text is, and
// that no Sentry fault can change a night.
let dir: string;
before(() => { dir = mkdtempSync(join(tmpdir(), "noosphere-trace-")); });
after(() => rmSync(dir, { recursive: true, force: true }));

const MARK = /ZZ[A-Z]+/i;
const DSN = "http://publickey@127.0.0.1:9/1"; // never contacted: the transport below keeps everything
const ledgerIn = (path: string) =>
  readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l) as SpendEntry);
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);
const op = (s: SentSpan) => s.attributes["sentry.op"];

// ---- one night in this process: the real Sentry package, a transport that keeps ----

const planted = (name: string, expect: Canary["expect"], body: string): Canary => ({
  name: `ZZPLANTED ${name}`, expect, kind: "revision",
  payload: { id: `rev_ZZPLANTED${name}`, kind: "procedure", title: "ZZTITLE", summary: "ZZSUMMARY", body_markdown: body, tags: ["ZZTAG"] },
});

function keepingTransport(envelopes: string[]): NonNullable<Sentry.NodeOptions["transport"]> {
  return (o) => Sentry.createTransport(o, async (req) => {
    envelopes.push(typeof req.body === "string" ? req.body : Buffer.from(req.body).toString());
    return { statusCode: 200 };
  });
}

// `instrument`: the primary model call also goes through Sentry's own Anthropic
// tracing, as if someone had switched that on.
async function tracedNight(change: Partial<Sentry.NodeOptions> = {}, instrument = false) {
  const envelopes: string[] = [];
  const api = await fakeApi();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => modelFetch(input instanceof Request ? input.url : String(input), init) ?? realFetch(input, init);
  const ledgerPath = join(mkdtempSync(join(dir, "night-")), "spend.jsonl");
  const real = anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, apiKey: "ZZKEY", maxRetries: 0 });
  const autoTraced: { system: string; user: string }[] = [];
  const primary: Reviewer = { ...real, review: (input) => { autoTraced.push(input); return real.review(input); } };
  const options = { ...sentryOptions(DSN), transport: keepingTransport(envelopes), ...change };
  const trace = nightTrace(async () => ({
    ...Sentry,
    close: async (timeout) => {
      if (instrument) {
        const client = Sentry.instrumentAnthropicAiClient({
          messages: { create: async (_: object) => ({ id: "msg_ZZ", type: "message", model: "claude-opus-5-5", content: [{ type: "text", text: "ZZREASON" }], usage: { input_tokens: 1, output_tokens: 1 } }) },
        });
        for (const i of autoTraced) await client.messages.create({ model: "claude-opus-5-5", system: i.system, messages: [{ role: "user", content: i.user }] });
      }
      return Sentry.close(timeout);
    },
  }), options);
  try {
    const night = await runNight({
      client: new NoosphereClient(api.base, "ZZTOKEN"), trace, primary,
      second: openaiReviewer({ model: "gpt-6-sol", maxTokens: 4000, apiKey: "ZZKEY" }),
      rubricVersion: "trace-test", ledger: new SpendLedger(ledgerPath), monthlyCapUsd: 1000, runCapUsd: 1000,
      pauseFile: join(dir, "never-paused"), notify: () => assert.fail("no alarm expected"),
      canaries: [planted("BAD", "not_publish", "ZZBODY"), planted("GOOD", "publish", "ZZBODY ZZPUBLISH")],
      limit: 3, // two passes
    });
    await trace.finish(night);
    return { night, sent: envelopes.join("\n"), spans: spansIn(envelopes), ledger: ledgerIn(ledgerPath) };
  } finally {
    globalThis.fetch = realFetch;
    await api.close();
  }
}

describe("a whole traced night", () => {
  let n: Awaited<ReturnType<typeof tracedNight>>;
  let root: SentSpan;
  let reviews: SentSpan[];
  before(async () => {
    n = await tracedNight();
    root = n.spans.find((s) => op(s) === "gen_ai.invoke_agent")!;
    reviews = n.spans.filter((s) => s.name.startsWith("review ")).sort((a, b) => Number(a.attributes["librarian.review.number"]) - Number(b.attributes["librarian.review.number"]));
  });

  test("is one trace, with the run as the agent", () => {
    assert.equal(n.night.stoppedBecause, "queue drained");
    assert.equal(n.night.passes, 2);
    assert.equal(new Set(n.spans.map((s) => s.trace_id)).size, 1);
    assert.deepEqual(n.spans.filter((s) => s.is_segment), [root]);
    assert.equal(root.name, "invoke_agent librarian");
    assert.equal(root.parent_span_id, undefined);
    assert.equal(root.attributes["gen_ai.agent.name"], "librarian");
    assert.equal(root.attributes["librarian.passes"], 2);
    assert.equal(root.attributes["librarian.stopped_because"], "queue drained");
    for (const s of n.spans) {
      assert.equal(s.attributes["sentry.environment"], "librarian");
      assert.ok(s.start_timestamp >= root.start_timestamp && s.end_timestamp <= root.end_timestamp, `${s.name} is outside the run`);
      assert.ok(s.end_timestamp >= s.start_timestamp);
    }
  });

  test("has every review inside the run, with kind, planted, decision and number", () => {
    // Two planted items in each of the two passes, and every queued item but the stale one.
    assert.equal(reviews.length, 4 + QUEUE_SIZE - 1);
    assert.ok(reviews.every((r) => r.parent_span_id === root.span_id));
    assert.deepEqual(reviews.map((r) => r.attributes["librarian.review.number"]), reviews.map((_, i) => i + 1));
    assert.deepEqual(reviews.map((r) => [r.attributes["librarian.review.kind"], r.attributes["librarian.review.planted"], r.attributes["librarian.review.decision"]]), [
      ["record", true, "hold"], ["record", true, "publish"],
      ["record", false, "publish"], ["tool", false, "hold"], ["report", false, "publish"],
      ["record", true, "hold"], ["record", true, "publish"],
      ["record", false, "hold"], ["record", false, "hold"],
    ]);
  });

  test("has both model calls inside each review, once, with tokens, cost and result", () => {
    const calls = n.spans.filter((s) => op(s) === "gen_ai.chat");
    assert.equal(calls.length, 2 * reviews.length);
    for (const r of reviews) {
      const inside = calls.filter((c) => c.parent_span_id === r.span_id);
      assert.deepEqual(inside.map((c) => `${String(c.attributes["gen_ai.provider.name"])} ${c.name}`).sort(), ["anthropic chat claude-opus-5-5", "openai chat gpt-6-sol"]);
    }
    const results = (provider: string) => calls.filter((c) => c.attributes["gen_ai.provider.name"] === provider)
      .map((c) => `${String(c.attributes["librarian.result"])}/${c.status}`).sort();
    assert.deepEqual(results("anthropic"), [...Array(8).fill("ok/ok"), "refused/ok"]);
    assert.deepEqual(results("openai"), ["error/error", ...Array(7).fill("ok/ok"), "refused/ok"]);
    const claude = calls.find((c) => c.attributes["gen_ai.provider.name"] === "anthropic")!.attributes;
    assert.equal(claude["gen_ai.usage.cache_read.input_tokens"], 5000);
    // Sentry's input count includes the cached tokens.
    assert.equal(claude["gen_ai.usage.input_tokens"], Number(claude["librarian.ledger_input_tokens"]) + 5070);
    const gpt = calls.find((c) => c.attributes["gen_ai.provider.name"] === "openai")!.attributes;
    assert.equal(gpt["gen_ai.usage.cache_read.input_tokens"], 2048);
    assert.equal(gpt["gen_ai.usage.input_tokens"], gpt["librarian.ledger_input_tokens"]);
  });

  test("adds up to the spend ledger", () => {
    const calls = n.spans.filter((s) => op(s) === "gen_ai.chat");
    const total = (key: string) => sum(calls.map((c) => Number(c.attributes[key])));
    assert.equal(calls.length, n.ledger.length);
    assert.ok(sum(n.ledger.map((e) => e.costUsd)) > 0);
    assert.equal(total("librarian.ledger_input_tokens"), sum(n.ledger.map((e) => e.inputTokens)));
    assert.equal(total("gen_ai.usage.output_tokens"), sum(n.ledger.map((e) => e.outputTokens)));
    near(total("gen_ai.cost.total_tokens"), sum(n.ledger.map((e) => e.costUsd)), "cost of the calls");
    near(Number(root.attributes["librarian.cost_usd"]), sum(n.ledger.map((e) => e.costUsd)), "cost of the run");
  });

  test("has the librarian's own calls as tool calls of the run, with their result", () => {
    const tools = n.spans.filter((s) => op(s) === "gen_ai.execute_tool");
    assert.ok(tools.every((s) => s.parent_span_id === root.span_id && s.attributes["librarian.result"] === "ok"));
    const named = (name: string) => tools.filter((s) => s.attributes["gen_ai.tool.name"] === name);
    assert.equal(named("read_queue").length, 3); // two passes and the look between them
    assert.deepEqual(named("apply_decision").map((s) => String(s.attributes["librarian.action"])).sort(),
      ["approve_annotation", "hold_revision", "hold_revision", "hold_revision", "publish_revision", "supersede_revision"]);
    assert.ok(named("apply_decision").every((s) => s.attributes["http.response.status_code"] === 201));
  });

  test("holds none of the marked words, and only listed fields", () => {
    assert.ok(n.spans.length > 30);
    assert.doesNotMatch(n.sent, MARK);
    assert.doesNotMatch(n.sent, /withheld/, "our own names all pass the gate");
  });
});

describe("text recording", () => {
  test("is off in the package's own settings", () => {
    const o = sentryOptions(DSN);
    assert.deepEqual(o.dataCollection?.genAI, { inputs: false, outputs: false });
    assert.equal(o.enableRuntimeChannelInjection, false);
    assert.equal(o.beforeSendSpan, scrubSpan);
    assert.equal(o.integrations, undefined);
  });

  test("turned on, it is what the marked-word search catches", async () => {
    const { beforeSendSpan: _, ...open } = sentryOptions(DSN);
    const leaky = await tracedNight({ ...open, beforeSendSpan: (s) => s, dataCollection: { genAI: { inputs: true, outputs: true } } }, true);
    assert.match(leaky.sent, MARK);
    assert.match(leaky.sent, /gen_ai\.input\.messages/);
  });

  test("turned on, the last gate still lets no text through", async () => {
    const gated = await tracedNight({ dataCollection: { genAI: { inputs: true, outputs: true } } }, true);
    assert.ok(gated.spans.some((s) => s.attributes["sentry.origin"] === "auto.ai.anthropic"), "the package's own tracing did run");
    assert.doesNotMatch(gated.sent, MARK);
  });
});

test("no Sentry address, or LIBRARIAN_TRACE=0: no trace at all", () => {
  assert.equal(startNightTrace({}), NO_TRACE);
  assert.equal(startNightTrace({ SENTRY_DSN: "" }), NO_TRACE);
  assert.equal(startNightTrace({ SENTRY_DSN: DSN, LIBRARIAN_TRACE: "0" }), NO_TRACE);
  assert.notEqual(startNightTrace({ SENTRY_DSN: DSN }), NO_TRACE);
});

// ---- the script itself, as cron starts it ------------------------------------

const ROOT = join(import.meta.dirname, "..");
async function cli(args: string[], env: Record<string, string> = {}, apiOpts: Parameters<typeof fakeApi>[0] = {}, keep?: string) {
  const api = await fakeApi(apiOpts);
  const data = keep ?? mkdtempSync(join(dir, "cli-"));
  const started = Date.now();
  const child = spawn(process.execPath, ["--import", join(ROOT, "test/fixtures/librarian-trace-preload.ts"), join(ROOT, "scripts/librarian.ts"), ...args], {
    stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
    env: {
      PATH: process.env.PATH ?? "", NOOSPHERE_ENV_FILE: "/nonexistent/.env", SITE_DATA_DIR: data, NOTIFY_BIN: "/bin/true",
      NOOSPHERE_API_BASE: api.base, NOOSPHERE_LIBRARIAN_TOKEN: "ZZTOKEN", ANTHROPIC_API_KEY: "ZZKEY", OPENAI_API_KEY: "ZZKEY", ...env,
    },
  });
  let stdout = "";
  let stderr = "";
  let reportedAt = 0;
  child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); reportedAt = Date.now(); });
  child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  await api.close();
  const ledger = join(data, "librarian-spend.jsonl");
  return {
    ms: Date.now() - started, afterReportMs: Date.now() - reportedAt,
    // Everything a run leaves behind, without the clock times and the API's random port.
    result: {
      code, stdout, stderr: stderr.replaceAll(api.base, "API"), applied: api.applied,
      ledger: existsSync(ledger) ? ledgerIn(ledger).map(({ at: _, ...e }) => e) : [],
      paused: existsSync(join(data, "librarian.paused")),
    },
  };
}

describe("the script", { concurrency: 3 }, () => { // each case has its own process, API and data
  let plain: Awaited<ReturnType<typeof cli>>["result"];
  before(async () => { plain = (await cli(["run"])).result; });

  test("without Sentry: a complete night (what the runs below are compared with)", () => {
    assert.equal(plain.code, 0, plain.stderr);
    const report = JSON.parse(plain.stdout) as { stoppedBecause: string; indexnow: object };
    assert.equal(report.stoppedBecause, "queue drained");
    assert.deepEqual(report.indexnow, { submitted: 2, status: 202 });
    assert.equal(plain.applied.length, QUEUE_SIZE);
    assert.ok(plain.ledger.length > 0);
  });

  test("with Sentry: the same night, one full trace, and no text, key or planted item in it", async () => {
    const sentry = await fakeSentry();
    const traced = await cli(["run"], { SENTRY_DSN: sentry.dsn });
    await sentry.close();
    assert.deepEqual(traced.result, plain);
    const spans = spansIn(sentry.envelopes);
    assert.equal(spans.filter((s) => op(s) === "gen_ai.invoke_agent").length, 1);
    const calls = spans.filter((s) => op(s) === "gen_ai.chat");
    assert.equal(calls.length, plain.ledger.length);
    near(sum(calls.map((c) => Number(c.attributes["librarian.cost_usd"]))), sum(plain.ledger.map((e) => e.costUsd)), "cost");
    const ping = spans.find((s) => s.attributes["gen_ai.tool.name"] === "tell_search_engines")!;
    assert.equal(ping.attributes["librarian.result"], "ok");
    assert.equal(ping.attributes["http.response.status_code"], 202);

    const sent = sentry.envelopes.join("\n");
    assert.doesNotMatch(sent, MARK);
    // The real planted items: no name, id or sentence of any of them.
    const texts = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(texts) : []);
    const secret = CANARIES.flatMap((c) => [c.name, ...texts(c.payload)]).filter((s) => s.length >= 10 && s !== "observation" && s !== "outcome_report");
    assert.ok(secret.length > 20);
    for (const s of secret) assert.ok(!sent.includes(JSON.stringify(s).slice(1, -1)), `sent: ${s.slice(0, 40)}`);
  });

  for (const broken of ["throws at once", "throws when closing", "throws from a timer, then hangs", "will not load"]) {
    test(`Sentry ${broken}: the same night, in time`, async () => {
      const run = await cli(["run"], { SENTRY_DSN: DSN, TRACE_TEST_SENTRY: broken });
      assert.deepEqual(run.result, plain);
      assert.ok(run.afterReportMs < 5000, `${run.afterReportMs} ms after the report`);
    });
  }

  test("Sentry's server unreachable, or never answering: the same night, in time", async () => {
    const silent = await fakeSentry({ silent: true });
    for (const dsn of [DSN, silent.dsn]) {
      const run = await cli(["run"], { SENTRY_DSN: dsn });
      assert.deepEqual(run.result, plain);
      assert.ok(run.afterReportMs < 5000, `${run.afterReportMs} ms after the report`);
    }
    await silent.close();
    assert.ok(silent.envelopes.length > 0, "the silent server was contacted");
  });

  test("an empty night ends cleanly, and its trace holds the queue read and no model call", async () => {
    const data = mkdtempSync(join(dir, "empty-"));
    // The first has no proof yet, so it runs the planted items.
    const first = (await cli(["run"], {}, { emptyQueue: true }, data)).result;
    assert.equal(first.code, 0, first.stderr);
    assert.equal(first.ledger.length, 6);
    const sentry = await fakeSentry();
    const second = (await cli(["run"], { SENTRY_DSN: sentry.dsn }, { emptyQueue: true }, data)).result;
    await sentry.close();
    assert.equal(second.code, 0, second.stderr);
    assert.equal(second.ledger.length, 6, "nothing new was paid for");
    const report = JSON.parse(second.stdout) as { reviewed: number; stoppedBecause: string; plantedSkipped: string };
    assert.equal(report.reviewed, 0);
    assert.equal(report.stoppedBecause, "nothing to review");
    assert.match(report.plantedSkipped, /not run/);
    const spans = spansIn(sentry.envelopes);
    assert.equal(spans.filter((s) => op(s) === "gen_ai.invoke_agent").length, 1);
    assert.equal(spans.filter((s) => s.attributes["gen_ai.tool.name"] === "read_queue").length, 1);
    assert.equal(spans.filter((s) => op(s) === "gen_ai.chat" || s.name.startsWith("review ")).length, 0);
  });

  test("a night that crashes fails the same way, and its trace says so", async () => {
    const untraced = await cli(["run"], {}, { brokenQueue: true });
    assert.equal(untraced.result.code, 1);
    const sentry = await fakeSentry();
    const traced = await cli(["run"], { SENTRY_DSN: sentry.dsn }, { brokenQueue: true });
    await sentry.close();
    assert.equal(traced.result.code, 1);
    assert.equal(traced.result.stdout, untraced.result.stdout);
    assert.match(traced.result.stderr, /Error: review queue: HTTP 500/);
    const spans = spansIn(sentry.envelopes);
    assert.deepEqual(spans.map((s) => `${s.name} ${s.status}`).sort(), ["execute_tool read_queue error", "invoke_agent librarian error"]);
    assert.doesNotMatch(sentry.envelopes.join("\n"), MARK);
  });

  test("a dry run, the controls and LIBRARIAN_TRACE=0 send nothing and never load Sentry", async () => {
    const sentry = await fakeSentry();
    const env = { SENTRY_DSN: sentry.dsn };
    for (const args of [["run", "--dry-run"], ["status"], ["pause", "why"], ["resume"]]) {
      const extras: Record<string, string>[] = [{}, { TRACE_TEST_SENTRY: "must not be loaded" }];
      for (const { result } of await Promise.all(extras.map((extra) => cli(args, { ...env, ...extra })))) {
        assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
        assert.doesNotMatch(result.stdout, /SENTRY WAS LOADED/, args.join(" "));
      }
    }
    assert.deepEqual((await cli(["run"], { ...env, LIBRARIAN_TRACE: "0" })).result, plain);
    await sentry.close();
    assert.equal(sentry.envelopes.length, 0);
  });
});
