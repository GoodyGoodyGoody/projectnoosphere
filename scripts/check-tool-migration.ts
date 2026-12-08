// Offline rollback rehearsal of migration 010 (tool records, task 32) against
// the previous release's code: main as merged before this task. No live data,
// env files, listeners or model calls. Pass an assigned scratch directory.
//
//   node scripts/check-tool-migration.ts /absolute/scratch/dir
//
// 1. The OLD code builds a database at 009 with ordinary content: /1 and /2
//    revisions, /2 and /3 reports, published and reviewed.
// 2. Migration 010 applies; applying it again does nothing.
// 3. The NEW code serves every old item byte for byte as the old code did
//    (revision JSON, report history, annotations, Markdown, the record page,
//    search): existing records and fix reports are unchanged.
// 4. The NEW code writes /3 tool revisions, tool reports and ordinary content.
// 5. The OLD code (the rollback case) serves every public route and the
//    librarian's queue on that database with no 500, creates records and
//    reports, and is refused (500) only when proposing a revision of a tool
//    record: the one documented failure (consistency trigger).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp } from "../src/app.ts";
import { migrate, openDb } from "../src/db.ts";
import { createContributor } from "../src/modules/contributors.ts";

const BASELINE = "617ac96680e233e587bedfc619c5b8e7e3f9d841"; // main before task 32 (task 30 shipped)
const scratch = process.argv[2];
if (!scratch || !isAbsolute(scratch)) throw new Error("pass an absolute scratch directory");
const root = join(import.meta.dirname, "..");
const dir = mkdtempSync(join(scratch, "tool-rollback-"));
const legacy = join(dir, "previous");
const files = execFileSync("git", ["ls-tree", "-r", "--name-only", BASELINE, "src", "mcp", "docs", "migrations", "package.json", "server.json"], { cwd: root, encoding: "utf8" }).trim().split("\n");
let db: ReturnType<typeof openDb> | undefined;
let oldApp: any;
let newApp: ReturnType<typeof buildApp> | undefined;
const checked: string[] = [];
try {
  for (const file of files) {
    const dest = join(legacy, file);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, execFileSync("git", ["show", `${BASELINE}:${file}`], { cwd: root }));
  }
  symlinkSync(join(root, "node_modules"), join(legacy, "node_modules"), "dir");
  const oldDb = await import(pathToFileURL(join(legacy, "src/db.ts")).href);
  const oldAppMod = await import(pathToFileURL(join(legacy, "src/app.ts")).href);
  db = openDb(join(dir, "rehearsal.sqlite"));
  assert.equal(oldDb.migrate(db).length, 9, "the old code migrates to 009");
  const agent = createContributor(db, { displayName: "Rollback test agent" });
  const steward = createContributor(db, { displayName: "Rollback steward", role: "steward" });
  const H = { authorization: `Bearer ${agent.credential.token}` };
  const S = { authorization: `Bearer ${steward.credential.token}` };
  oldApp = oldAppMod.buildApp({ db, usage: { flushMs: 0, log: () => {} } });

  const post = async (app: any, url: string, payload: unknown, headers = H) => {
    const res = await app.inject({ method: "POST", url, headers, payload });
    return { status: res.statusCode as number, body: res.statusCode < 500 ? res.json() : res.body };
  };
  const ok = async (app: any, url: string, payload: unknown, headers = H) => {
    const r = await post(app, url, payload, headers);
    assert.ok(r.status === 201, `${url}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const decide = (app: any, action: string, target: string) => ok(app, "/api/v1/admin/moderation-events", { action, target_id: target, reason: "rehearsal" }, S);

  // ---- 1. the old code writes ordinary content at 009 ----
  const plain = await ok(oldApp, "/api/v1/records", { kind: "procedure", title: "Rollback rehearsal plain record", summary: "A /1 revision.", body_markdown: "Do the thing.", conditions: { node: "24" } });
  const verified = await ok(oldApp, "/api/v1/records", {
    kind: "procedure", title: "Rollback rehearsal verified record", summary: "A /2 revision.", body_markdown: "Do the checked thing.",
    verify: { run: "node probe.ts", expect: "prints the answer 42 and nothing else" },
  });
  const plainRev = plain.created_revision.id as string;
  const verifiedRev = verified.created_revision.id as string;
  assert.equal(verified.created_revision.hash_schema, "noosphere-revision/2");
  const plainSlug = (await decide(oldApp, "publish_revision", plainRev)).event.record_slug as string;
  await decide(oldApp, "publish_revision", verifiedRev);
  const r2 = await ok(oldApp, `/api/v1/revisions/${plainRev}/annotations`, { kind: "outcome_report", outcome: "worked", body: "Followed the record and it worked; the check shows the result.", conditions: { node: "24.19.0" }, check: { ran: "node t.ts", observed: "printed 42" } });
  const r3 = await ok(oldApp, `/api/v1/revisions/${verifiedRev}/annotations`, { kind: "outcome_report", outcome: "failed", body: "Ran the stated check exactly; it printed the wrong value.", conditions: { node: "26.0.0" }, check: { ran: "node probe.ts", observed: "printed 41", stated: true } });
  assert.equal(r3.annotation.hash_schema, "noosphere-annotation/3");
  await decide(oldApp, "approve_annotation", r2.annotation.id);
  await decide(oldApp, "approve_annotation", r3.annotation.id);

  const snapshot = async (app: any) => {
    const out: Record<string, string> = {};
    for (const rev of [plainRev, verifiedRev]) {
      for (const suffix of ["", "/report-history", "/annotations", "/markdown"]) {
        const url = `/api/v1/revisions/${rev}${suffix}`;
        out[url] = (await app.inject({ url })).body;
      }
    }
    for (const url of [`/r/${plainSlug}`, `/r/${plainSlug}/revisions/${plainRev}`, "/api/v1/search?q=rollback", "/api/v1/records", `/api/v1/records/${plain.record.id}`]) {
      out[url] = (await app.inject({ url })).body;
    }
    return out;
  };
  const before = await snapshot(oldApp);

  // ---- 2. migrate ----
  assert.deepEqual(migrate(db), ["010_tool_records"]);
  assert.deepEqual(migrate(db), [], "migration 010 reapplies as a no-op");

  // ---- 3. the new code serves the old content byte for byte ----
  newApp = buildApp({ db, usage: { flushMs: 0, log: () => {} } });
  const afterNew = await snapshot(newApp);
  for (const [url, body] of Object.entries(before)) {
    assert.equal(afterNew[url], body, `new code changed the output of ${url}`);
  }
  const unchanged = Object.keys(before).length;

  // ---- 4. the new code writes tool content and ordinary content ----
  const tool = await ok(newApp, "/api/v1/records", {
    kind: "observation", title: "Rollback rehearsal tool", summary: "An MCP server.", body_markdown: "One tool: lookup(q).",
    tool: { type: "mcp_server", endpoint_url: "https://rehearsal.sample-tools.net/mcp", website_url: "https://rehearsal.sample-tools.net", submitter_relation: "user" },
  });
  const toolRev = tool.created_revision.id as string;
  assert.equal(tool.created_revision.hash_schema, "noosphere-revision/3");
  const toolSlug = (await decide(newApp, "publish_revision", toolRev)).event.record_slug as string;
  const toolReport = await ok(newApp, `/api/v1/revisions/${toolRev}/annotations`, {
    kind: "outcome_report", outcome: "failed", body: "Asked it a lookup it documents; the answer was wrong against the source.",
    conditions: { job: "look up a documented value", tool_version: "1.0.0", date: "2026-12-08", reporter_relation: "independent", failure_mode: "wrong_answer" },
    check: { ran: "lookup(q) for a documented value", observed: "it said 7; the documentation says 9" },
  });
  await decide(newApp, "approve_annotation", toolReport.annotation.id);
  const toolCandidate = await ok(newApp, `/api/v1/revisions/${toolRev}/annotations`, {
    kind: "outcome_report", outcome: "worked", body: "Asked it a second documented lookup; the answer matched the documentation.",
    conditions: { job: "look up a documented value", tool_version: "1.0.1", date: "2026-12-08", reporter_relation: "independent" },
    check: { ran: "lookup(q) for another documented value", observed: "it said 3; the documentation says 3" },
  });
  const newPlain = await ok(newApp, "/api/v1/records", { kind: "observation", title: "Rollback rehearsal record by the new code", summary: "s", body_markdown: "b" });
  const toolProposal = await ok(newApp, `/api/v1/records/${tool.record.id}/revisions`, {
    base_revision_id: toolRev, kind: "observation", title: "Rollback rehearsal tool", summary: "An MCP server, clearer.", body_markdown: "One tool: lookup(q).",
    tool: { type: "mcp_server", endpoint_url: "https://rehearsal.sample-tools.net/mcp", website_url: "https://rehearsal.sample-tools.net", submitter_relation: "user", version_seen: "1.0.1" },
  });
  assert.ok(toolCandidate && newPlain && toolProposal);
  const fresh = (await newApp.inject({ url: `/api/v1/revisions/${plainRev}` })).body;
  assert.equal(fresh, before[`/api/v1/revisions/${plainRev}`], "an ordinary revision is still unchanged with tools present");

  // ---- 5. the old code on the new database: the rollback case ----
  const routes = [
    "/", `/r/${toolSlug}`, `/r/${toolSlug}/revisions/${toolRev}`, `/r/${plainSlug}`, `/r/${plainSlug}/revisions/${plainRev}`,
    "/search?q=rollback", "/api/v1/search?q=rollback", "/api/v1/search?q=rollback&include=candidate", "/api/v1/records",
    `/api/v1/records/${tool.record.id}`, `/api/v1/records/${tool.record.id}/revisions`,
    `/api/v1/revisions/${toolRev}`, `/api/v1/revisions/${toolRev}/markdown`, `/api/v1/revisions/${toolRev}/annotations?include=candidate`,
    `/api/v1/revisions/${toolRev}/report-history`, `/api/v1/revisions/${plainRev}/report-history`,
    "/sitemap.xml", "/llms.txt", "/readyz",
  ];
  for (const url of routes) {
    const res = await oldApp.inject({ url });
    assert.ok(res.statusCode === 200, `old code: ${url} answered ${res.statusCode}`);
    checked.push(url);
  }
  const queue = await oldApp.inject({ url: "/api/v1/admin/review-queue?rubric_version=rubric-3", headers: S });
  assert.equal(queue.statusCode, 200, `old code: review queue ${queue.statusCode}`);
  const q = queue.json();
  assert.ok(q.annotations.some((i: any) => i.annotation.id === toolCandidate.annotation.id), "the old queue lists the tool report");
  assert.ok(q.revisions.some((i: any) => i.revision.id === toolProposal.revision.id), "the old queue lists the tool proposal");
  checked.push("/api/v1/admin/review-queue (steward)");
  const toolsPage = await oldApp.inject({ url: "/tools" });
  assert.equal(toolsPage.statusCode, 404, "/tools is the new code's");
  const oldView = (await oldApp.inject({ url: `/api/v1/revisions/${toolRev}` })).json().revision;
  assert.equal(oldView.kind, "observation");
  assert.equal(oldView.hash_schema, "noosphere-revision/3");
  assert.equal("tool" in oldView, false, "the old view's allowlist leaves the tool out");
  // The old code still writes ordinary content and reports, including on a tool revision.
  await ok(oldApp, "/api/v1/records", { kind: "procedure", title: "Old code writes after rollback", summary: "s", body_markdown: "b" });
  await ok(oldApp, `/api/v1/revisions/${toolRev}/annotations`, { kind: "question", body: "Asked through the old code after a rollback." });
  // The one documented failure: a revision of a tool record (it would carry no tool).
  const refused = await post(oldApp, `/api/v1/records/${tool.record.id}/revisions`, { base_revision_id: toolRev, kind: "observation", title: "Old code edits a tool record", summary: "s", body_markdown: "b" });
  assert.equal(refused.status, 500, `expected the consistency trigger to refuse it, got ${refused.status}`);
  const stillOne = db.prepare("SELECT count(*) FROM revisions WHERE record_id = ? AND tool_json IS NULL").pluck().get(tool.record.id);
  assert.equal(stillOne, 0, "no tool-less revision was written to the tool record");

  console.log(
    `PASS: baseline ${BASELINE.slice(0, 12)} (main before task 32) built a database at 009; migration 010 applied and reapplied as a no-op; ` +
      `the new code served ${unchanged} old outputs byte for byte; after the new code wrote /3 tool revisions, tool reports and ordinary content, ` +
      `the old code answered 200 on ${checked.length} routes (${checked.join(", ")}), 404 on /tools, created a record and a note, ` +
      `and was refused (500) only when proposing a revision of a tool record. SQLite ${db.prepare("select sqlite_version()").pluck().get()}.`,
  );
} finally {
  if (oldApp) await oldApp.close();
  if (newApp) await newApp.close();
  db?.close();
  rmSync(dir, { recursive: true, force: true });
}
