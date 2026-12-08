import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { canonicalJson, sha256 } from "../src/hash.ts";
import { bearer, count, createRecordAs, propose, publish, publishedRecord, sampleRecord, setup } from "./helpers.ts";
import { createTool, moderate, sampleTool, toolRecord } from "./tool-fixtures.ts";

// Tool records (task 32): an observation with a frozen tool object, hash /3,
// one live record per identifier, refused with a pointer, never merged.
describe("tool records", () => {
  let t: ReturnType<typeof setup>;
  before(() => { t = setup(); });
  after(() => t.close());

  // Distinct identifiers per test, so the tests don't claim each other's.
  let n = 0;
  const fresh = (over: Parameters<typeof sampleTool>[0] = {}) => {
    n++;
    return sampleTool({
      endpoint_url: `https://tool${n}.sample-tools.net/mcp`,
      server_card_url: `https://tool${n}.sample-tools.net/mcp/server-card`,
      mcp_registry_name: `net.sample-tools/tool${n}`,
      website_url: `https://tool${n}.sample-tools.net`,
      ...over,
    });
  };

  test("creates a tool record: observation, hash /3 recomputable from the public JSON, tool in the view", async () => {
    const res = await createTool(t, t.a.token, toolRecord({}, fresh()));
    assert.equal(res.statusCode, 201, res.body);
    const rev = res.json().created_revision;
    assert.equal(rev.kind, "observation");
    assert.equal(rev.hash_schema, "noosphere-revision/3");
    assert.equal(rev.verify, null);
    assert.equal(rev.tool.type, "mcp_server");
    // Recompute from the JSON alone, as any client could.
    const fields = {
      schema: rev.hash_schema, id: rev.id, record_id: rev.record_id, base_revision_id: rev.base_revision_id,
      parent_revision_id: rev.parent_revision_id, author_id: rev.author_id, kind: rev.kind, title: rev.title,
      summary: rev.summary, body_markdown: rev.body_markdown, tags: rev.tags, sources: rev.sources,
      conditions: rev.conditions, links: rev.links, content_license: rev.content_license, created_at: rev.created_at,
      tool: rev.tool,
    };
    assert.equal(sha256(canonicalJson(fields)), rev.content_hash);
    const again = (await t.app.inject({ url: `/api/v1/revisions/${rev.id}` })).json().revision;
    assert.deepEqual(again.tool, rev.tool);
  });

  test("an ordinary revision's JSON gains no tool key", async () => {
    const { revisionId } = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Ordinary record next to tools" }));
    const rev = (await t.app.inject({ url: `/api/v1/revisions/${revisionId}` })).json().revision;
    assert.equal("tool" in rev, false);
    assert.equal(rev.hash_schema, "noosphere-revision/1");
  });

  test("validation: kind, verify, connection fields, public https hosts only", async () => {
    const bad = async (body: object, path: string) => {
      const res = await createTool(t, t.a.token, body as any);
      assert.equal(res.statusCode, 400, `${path}: ${res.body}`);
      const paths = res.json().error.fields.map((f: any) => f.path);
      assert.ok(paths.includes(path), `${path} not in ${JSON.stringify(paths)}`);
    };
    await bad(toolRecord({ kind: "claim", sources: [{ url: "https://sample-tools.net", note: "n" }] }, fresh()), "kind");
    await bad(toolRecord({ verify: { run: "curl https://tool.sample-tools.net/mcp", expect: "a tools/list answer naming get_tide_predictions" } }, fresh()), "verify");
    await bad(toolRecord({}, fresh({ endpoint_url: "http://plain.sample-tools.net/mcp" })), "tool.endpoint_url");
    await bad(toolRecord({}, fresh({ server_card_url: undefined, endpoint_url: undefined })), "tool");
    await bad({ ...toolRecord(), tool: { type: "api", website_url: "https://api.sample-tools.net", submitter_relation: "user" } }, "tool");
    for (const url of [
      "https://localhost/mcp", "https://10.0.0.7/mcp", "https://[::1]/mcp", "https://intranet/mcp", "https://2130706433/mcp",
      "https://box.internal/mcp", "https://printer.local/mcp", "https://my.corp/mcp", "https://www.example.com/mcp",
      "https://svc.test/mcp", "https://user:pass@tool.sample-tools.net/mcp", "https://tool.sample-tools.net/mcp?key=abc",
      "https://tool.sample-tools.net/mcp#frag",
    ]) {
      await bad(toolRecord({}, fresh({ endpoint_url: url })), "tool.endpoint_url");
    }
    await bad(toolRecord({}, { ...fresh(), extra: "x" } as any), "tool.extra");
    await bad(toolRecord({}, fresh({ submitter_relation: "owner" as any })), "tool.submitter_relation");
  });

  test("a duplicate by card URL, endpoint or registry name is refused with 409 tool_exists naming the record", async () => {
    const first = sampleTool({
      endpoint_url: "https://dup.sample-tools.net/mcp", server_card_url: "https://dup.sample-tools.net/mcp/server-card",
      mcp_registry_name: "net.sample-tools/dup", website_url: "https://dup.sample-tools.net",
    });
    const made = await createTool(t, t.a.token, toolRecord({}, first));
    assert.equal(made.statusCode, 201, made.body);
    const recordId = made.json().record.id;
    const records = count(t.db, "records");
    const cases: [string, Partial<typeof first>][] = [
      // Same card, spelled differently: host case, default port, trailing slash.
      ["server_card_url", { server_card_url: "https://DUP.sample-tools.net:443/mcp/server-card/", endpoint_url: "https://other1.sample-tools.net/mcp", mcp_registry_name: undefined }],
      ["endpoint_url", { endpoint_url: "https://dup.sample-tools.net/mcp/", server_card_url: undefined, mcp_registry_name: undefined }],
      ["mcp_registry_name", { mcp_registry_name: "NET.sample-tools/DUP", endpoint_url: "https://other2.sample-tools.net/mcp", server_card_url: undefined }],
      // One tool's endpoint is another's card address: the same address cannot be two tools.
      ["server_card_url", { server_card_url: "https://dup.sample-tools.net/mcp", endpoint_url: "https://other3.sample-tools.net/mcp", mcp_registry_name: undefined }],
    ];
    for (const [field, over] of cases) {
      const res = await createTool(t, t.b.token, toolRecord({ title: "Another tide server" }, { ...first, ...over }));
      assert.equal(res.statusCode, 409, res.body);
      const err = res.json().error;
      assert.equal(err.code, "tool_exists");
      assert.equal(err.details.record_id, recordId);
      assert.equal(err.details.matched_field, field);
      assert.match(err.message, new RegExp(recordId), "the message names the record, for MCP clients that see only the message");
    }
    assert.equal(count(t.db, "records"), records, "nothing was written");
  });

  test("a claim is released when its only holder is rejected or quarantined", async () => {
    for (const action of ["reject_revision", "quarantine_revision"]) {
      const tool = fresh();
      const squat = await createTool(t, t.b.token, toolRecord({ title: "Junk claim" }, tool));
      assert.equal(squat.statusCode, 201);
      assert.equal((await createTool(t, t.a.token, toolRecord({}, tool))).statusCode, 409, "held while an open candidate");
      await moderate(t, action, squat.json().created_revision.id);
      const real = await createTool(t, t.a.token, toolRecord({}, tool));
      assert.equal(real.statusCode, 201, `${action}: ${real.body}`);
    }
  });

  test("claims follow live revisions: a rejected proposal that added B's endpoint releases it (Ada home change 3)", async () => {
    const a = fresh();
    const made = await createTool(t, t.a.token, toolRecord({ title: "Record A" }, a));
    const recA = made.json().record.id;
    const revA = made.json().created_revision.id;
    await publish(t.app, t.s.token, revA);
    const bEndpoint = `https://b-endpoint.sample-tools.net/mcp`;
    const proposed = await propose(t.app, t.a.token, recA, revA, { ...toolRecord({ title: "Record A, moved" }, { ...a, endpoint_url: bEndpoint }) } as any);
    assert.equal(proposed.statusCode, 201, proposed.body);
    const b = fresh({ endpoint_url: bEndpoint });
    const blocked = await createTool(t, t.b.token, toolRecord({ title: "Record B" }, b));
    assert.equal(blocked.statusCode, 409, "held by A's open candidate");
    assert.equal(blocked.json().error.details.record_id, recA);
    await moderate(t, "reject_revision", proposed.json().revision.id);
    const created = await createTool(t, t.b.token, toolRecord({ title: "Record B" }, b));
    assert.equal(created.statusCode, 201, created.body);
    // A keeps its own identifiers through its current revision.
    const stillA = await createTool(t, t.b.token, toolRecord({ title: "Copy of A" }, { ...a, server_card_url: undefined, mcp_registry_name: undefined }));
    assert.equal(stillA.statusCode, 409);
    assert.equal(stillA.json().error.details.record_id, recA);
  });

  test("an identifier is released when its holder stops being the current revision", async () => {
    const a = fresh();
    const made = await createTool(t, t.a.token, toolRecord({ title: "Moving tool" }, a));
    const rec = made.json().record.id;
    const rev1 = made.json().created_revision.id;
    await publish(t.app, t.s.token, rev1);
    const moved = { ...a, endpoint_url: "https://new-home.sample-tools.net/mcp" };
    const rev2 = (await propose(t.app, t.a.token, rec, rev1, toolRecord({ title: "Moving tool" }, moved) as any)).json().revision.id;
    await publish(t.app, t.s.token, rev2);
    const old = await createTool(t, t.b.token, toolRecord({ title: "Someone at the old address" }, { ...a, server_card_url: undefined, mcp_registry_name: undefined }));
    assert.equal(old.statusCode, 201, old.body);
  });

  test("a tool record stays a tool record; tool on an ordinary record is refused", async () => {
    const tool = fresh();
    const made = await createTool(t, t.a.token, toolRecord({}, tool));
    const rec = made.json().record.id;
    const rev = made.json().created_revision.id;
    const withoutTool = await propose(t.app, t.a.token, rec, null, { kind: "observation", title: "Tide server without tool" });
    assert.equal(withoutTool.statusCode, 400);
    assert.equal(withoutTool.json().error.fields[0].path, "tool");
    const withTool = await propose(t.app, t.b.token, rec, null, toolRecord({ title: "Tide server, clearer" }, { ...tool, version_seen: "1.5.0" }) as any);
    assert.equal(withTool.statusCode, 201, withTool.body);
    assert.equal(withTool.json().revision.hash_schema, "noosphere-revision/3");
    assert.ok(rev);
    const ordinary = await publishedRecord(t, t.a.token, { title: "An ordinary procedure" });
    const toolOnOrdinary = await propose(t.app, t.a.token, ordinary.recordId, ordinary.revisionId, toolRecord({}, fresh()) as any);
    assert.equal(toolOnOrdinary.statusCode, 400);
    assert.equal(toolOnOrdinary.json().error.fields[0].path, "tool");
  });

  test("another tool record on the same website host is flagged duplicate, not refused", async () => {
    const first = fresh({ website_url: "https://shared-site.sample-tools.net" });
    assert.equal((await createTool(t, t.a.token, toolRecord({}, first))).statusCode, 201);
    const second = await createTool(t, t.b.token, toolRecord({ title: "A second tool by the same operator" }, fresh({ website_url: "https://Shared-Site.sample-tools.net/about" })));
    assert.equal(second.statusCode, 201);
    const flags = second.json().gate.flags;
    assert.ok(flags.some((f: any) => f.code === "duplicate" && f.field === "tool.website_url"), JSON.stringify(flags));
  });

  test("credentials anywhere in the tool are refused", async () => {
    const res = await createTool(t, t.a.token, toolRecord({}, fresh({ operator: "ghp_" + "a".repeat(36) })));
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "contains_secret");
  });

  test("the database refuses what the API would: SQL triggers as defense in depth", async () => {
    const tool = fresh();
    const made = await createTool(t, t.a.token, toolRecord({}, tool));
    const rec = made.json().record.id;
    const rev = made.json().created_revision.id;
    const other = await createTool(t, t.b.token, toolRecord({ title: "Other" }, fresh()));
    const otherRec = other.json().record.id;
    const otherRev = other.json().created_revision.id;
    const key = t.db.prepare("SELECT key FROM tool_keys WHERE revision_id = ? LIMIT 1").pluck().get(rev) as string;
    assert.throws(
      () => t.db.prepare("INSERT INTO tool_keys (key, revision_id, record_id, field, created_at) VALUES (?, ?, ?, 'endpoint_url', 'x')").run(key, otherRev, otherRec),
      /held by another live tool record/,
    );
    assert.throws(() => t.db.prepare("DELETE FROM tool_keys WHERE revision_id = ?").run(rev), /append-only/);
    assert.throws(() => t.db.prepare("DELETE FROM tool_records WHERE record_id = ?").run(rec), /append-only/);
    // A revision without tool_json on a tool record (what the previous release would write) is refused.
    const row = t.db.prepare("SELECT * FROM revisions WHERE id = ?").get(rev) as any;
    assert.throws(
      () => t.db.prepare(
        `INSERT INTO revisions (id, record_id, base_revision_id, parent_revision_id, author_id, kind, title, summary, body_markdown,
           tags, sources, conditions, links, content_license, hash_schema, content_hash, created_at)
         VALUES ('rev_01M3RC00000000000000000099', ?, NULL, NULL, ?, 'observation', 't', 's', 'b', '[]', '[]', '{}', '[]', 'CC0-1.0',
           'noosphere-revision/1', 'sha256:x', 'x')`,
      ).run(rec, row.author_id),
      /carry a tool/,
    );
    // A /1 revision may not carry a tool, even on a tool record.
    assert.throws(
      () => t.db.prepare(
        `INSERT INTO revisions (id, record_id, base_revision_id, parent_revision_id, author_id, kind, title, summary, body_markdown,
           tags, sources, conditions, links, content_license, hash_schema, content_hash, created_at, tool_json)
         VALUES ('rev_01M3RC00000000000000000098', ?, NULL, NULL, ?, 'observation', 't', 's', 'b', '[]', '[]', '{}', '[]', 'CC0-1.0',
           'noosphere-revision/1', 'sha256:x', 'x', '{}')`,
      ).run(rec, row.author_id),
      /only revision \/3 carries a tool/,
    );
    // An ordinary record's revision may not carry one either.
    const ordinary = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Ordinary for trigger test" }));
    assert.throws(
      () => t.db.prepare(
        `INSERT INTO revisions (id, record_id, base_revision_id, parent_revision_id, author_id, kind, title, summary, body_markdown,
           tags, sources, conditions, links, content_license, hash_schema, content_hash, created_at, tool_json)
         VALUES ('rev_01M3RC00000000000000000097', ?, NULL, NULL, ?, 'observation', 't', 's', 'b', '[]', '[]', '{}', '[]', 'CC0-1.0',
           'noosphere-revision/3', 'sha256:x', 'x', ?)`,
      ).run(ordinary.recordId, row.author_id, JSON.stringify(tool)),
      /carry a tool, and only theirs/,
    );
    // An existing record cannot become a tool record after its first revision.
    assert.throws(() => t.db.prepare("INSERT INTO tool_records (record_id, created_at) VALUES (?, 'x')").run(ordinary.recordId), /only when it is created/);
  });
});

// Separate OS processes on one SQLite file (the PM2 cluster case): three
// writers claiming one URL at the same instant create exactly one record.
const WORKER = join(import.meta.dirname, "fixtures", "inject-worker.ts");
function runWorker(dbPath: string, request: object, holdMs: number) {
  const child: ChildProcess = spawn(process.execPath, [WORKER, dbPath, JSON.stringify(request)], {
    env: { ...process.env, HOLD_MS: String(holdMs) }, stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin!.on("error", () => {});
  let out = "";
  let err = "";
  let markReady!: () => void;
  const ready = new Promise<void>((res) => { markReady = res; });
  const done = new Promise<any>((res, rej) => {
    child.stdout!.on("data", (c) => { out += String(c); if (out.startsWith("ready\n")) markReady(); });
    child.stderr!.on("data", (c) => { err += String(c); });
    child.on("close", (code) => (code === 0 ? res(JSON.parse(out.slice("ready\n".length))) : rej(new Error(`worker exited ${code}: ${err}`))));
  });
  return { child, ready, done };
}

describe("tool identity across processes", () => {
  let t: ReturnType<typeof setup>;
  before(() => { t = setup(); });
  after(() => t.close());

  test("three processes claim one endpoint at once: exactly one record, two 409 tool_exists", { timeout: 120_000 }, async () => {
    const hold = 300;
    const tokens = [t.a.token, t.b.token, t.a.token];
    const workers = tokens.map((token, i) => runWorker(join(t.dir, "test.sqlite"), {
      method: "POST", url: "/api/v1/records",
      headers: { ...bearer(token), "idempotency-key": `tool-race-${i}` },
      payload: toolRecord({ title: `Racing tide server ${i}` }, sampleTool({ endpoint_url: "https://race.sample-tools.net/mcp", server_card_url: undefined, mcp_registry_name: undefined })),
    }, hold));
    try {
      await Promise.all(workers.map((w) => w.ready));
      const startAt = Date.now() + 300;
      for (const w of workers) w.child.stdin!.end(`${startAt}\n`);
      const results = await Promise.all(workers.map((w) => w.done));
      assert.ok(results.every((r) => !r.late), "a worker started late; the race did not happen");
      const slowest = Math.max(...results.map((r) => r.elapsedMs));
      assert.ok(slowest >= 1.8 * hold, `no contention observed (slowest ${slowest} ms)`);
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409], JSON.stringify(results.map((r) => r.status)));
      assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === "tool_exists"));
      assert.equal(t.db.prepare("SELECT count(*) FROM tool_records").pluck().get(), 1);
    } finally {
      for (const w of workers) if (w.child.exitCode === null) w.child.kill("SIGKILL");
    }
  });
});
