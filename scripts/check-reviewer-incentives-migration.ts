// Offline rollback rehearsal of migration 011 (reviewer incentives, task 36)
// against the previous release's code (main before task 36). No live data,
// env files, listeners or model calls. Pass an assigned scratch directory.
//
//   node scripts/check-reviewer-incentives-migration.ts /absolute/scratch/dir
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp } from "../src/app.ts";
import { migrate, openDb } from "../src/db.ts";
import { createContributor } from "../src/modules/contributors.ts";

const BASELINE = "e8e1c763cbb2ca2ccf9cea577537572c985993e1"; // main before task 36 (task 35)
const scratch = process.argv[2];
if (!scratch || !isAbsolute(scratch)) throw new Error("pass an absolute scratch directory");
const root = join(import.meta.dirname, "..");
const dir = mkdtempSync(join(scratch, "reviewer-incentives-rollback-"));
const legacy = join(dir, "previous");
const files = execFileSync(
  "git",
  ["ls-tree", "-r", "--name-only", BASELINE, "src", "mcp", "docs", "migrations", "package.json", "server.json"],
  { cwd: root, encoding: "utf8" },
).trim().split("\n");

let db: ReturnType<typeof openDb> | undefined;
let oldApp: any;
let newApp: ReturnType<typeof buildApp> | undefined;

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
  assert.equal(oldDb.migrate(db).length, 10, "old code migrates to 010");

  const opA = createContributor(db, { displayName: "Rollback Operator A" });
  const opB = createContributor(db, { displayName: "Rollback Operator B" });
  const steward = createContributor(db, { displayName: "Rollback Steward", role: "steward" });
  const A = { authorization: `Bearer ${opA.credential.token}` };
  const B = { authorization: `Bearer ${opB.credential.token}` };
  const S = { authorization: `Bearer ${steward.credential.token}` };

  oldApp = oldAppMod.buildApp({ db, usage: { flushMs: 0, log: () => {} } });
  const ok = async (app: any, method: string, url: string, payload: unknown, headers: Record<string, string>) => {
    const res = await app.inject({ method, url, headers, payload });
    assert.ok(res.statusCode === 200 || res.statusCode === 201, `${method} ${url}: ${res.statusCode} ${res.body}`);
    return res.json();
  };
  const decide = (app: any, action: string, target: string) =>
    ok(app, "POST", "/api/v1/admin/moderation-events", { action, target_id: target, reason: "rehearsal" }, S);

  // 1. Old code creates two published tools at schema 010
  const toolA = await ok(oldApp, "POST", "/api/v1/records", {
    kind: "observation", title: "Rollback Tool A", summary: "Tool A.", body_markdown: "Tool A details.",
    tool: { type: "mcp_server", endpoint_url: "https://tool-a.sample-tools.net/mcp", website_url: "https://tool-a.sample-tools.net", submitter_relation: "operator" },
  }, A);
  const toolB = await ok(oldApp, "POST", "/api/v1/records", {
    kind: "observation", title: "Rollback Tool B", summary: "Tool B.", body_markdown: "Tool B details.",
    tool: { type: "mcp_server", endpoint_url: "https://tool-b.sample-tools.net/mcp", website_url: "https://tool-b.sample-tools.net", submitter_relation: "operator" },
  }, B);
  await decide(oldApp, "publish_revision", toolA.created_revision.id);
  await decide(oldApp, "publish_revision", toolB.created_revision.id);

  // 2. Migrate to 011 (additive, idempotent)
  assert.deepEqual(migrate(db), ["011_reviewer_incentives"]);
  assert.deepEqual(migrate(db), []);

  // 3. New code writes link + test request
  newApp = buildApp({ db, usage: { flushMs: 0, log: () => {} } });
  await ok(newApp, "PUT", "/api/v1/contributors/me/link", { url: "https://tool-a.sample-tools.net" }, A);
  const rep = await ok(newApp, "POST", `/api/v1/revisions/${toolB.created_revision.id}/annotations`, {
    kind: "outcome_report", outcome: "worked",
    body: "Tested Tool B on a real job and confirmed the documented output.",
    conditions: { job: "lookup", tool_version: "1.0.0", date: "2026-12-21", reporter_relation: "independent" },
    check: { ran: "called lookup", observed: "returned expected record" },
  }, A);
  await decide(newApp, "approve_annotation", rep.annotation.id);
  await ok(newApp, "POST", `/api/v1/records/${toolA.record.id}/test-requests`, { accept_public_result: true }, A);

  // 4. Rollback: old code serves every route and writes new content against schema 011 with no 500
  const routes = [
    "/readyz",
    "/",
    "/tools",
    "/api/v1/tools",
    "/api/v1/tools/wanted",
    "/api/v1/records",
    "/api/v1/search?q=Rollback",
    `/api/v1/revisions/${toolA.created_revision.id}`,
    `/api/v1/revisions/${toolB.created_revision.id}/report-history`,
    "/sitemap.xml",
    "/llms.txt",
  ];
  for (const url of routes) {
    const res = await oldApp.inject({ url });
    assert.equal(res.statusCode, 200, `old code failed on ${url}: ${res.statusCode}`);
  }
  const extra = await ok(oldApp, "POST", "/api/v1/records", {
    kind: "procedure", title: "Post-rollback record", summary: "Written by old code.", body_markdown: "Works on 011.",
  }, A);
  assert.ok(extra.created_revision.id);

  console.log(`rollback rehearsal OK: migrated 010 -> 011, verified ${routes.length} routes + writes under previous release (${BASELINE.slice(0, 12)})`);
} finally {
  if (newApp) await newApp.close();
  if (oldApp) await oldApp.close();
  if (db) db.close();
  rmSync(dir, { recursive: true, force: true });
}
