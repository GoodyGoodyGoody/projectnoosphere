import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildApp } from "../src/app.ts";
import { migrate, openDb } from "../src/db.ts";
import { annotationHash, revisionHash } from "../src/hash.ts";
import { createContributor } from "../src/modules/contributors.ts";
import { bearer } from "./helpers.ts";
import { toolRecord, toolReport } from "./tool-fixtures.ts";

// Migration 010 on a database at 009 holding content written the old way:
// it applies once, applying again does nothing, old content and hashes are
// untouched, and the new code then creates tool records. The full rollback
// rehearsal against the previous release's code is
// scripts/check-tool-migration.ts (run by hand; results in PROGRESS.md).
test("migration 010 applies to a database at 009, is idempotent, and changes no old content", async () => {
  const dir = mkdtempSync(join(tmpdir(), "noosphere-010-"));
  const db = openDb(join(dir, "at-009.sqlite"));
  try {
    // Bring the database to 009 exactly as the previous release would.
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
    const migrations = join(import.meta.dirname, "..", "migrations");
    for (const f of readdirSync(migrations).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
      const version = Number(f.slice(0, 3));
      if (version > 9) continue;
      db.exec(readFileSync(join(migrations, f), "utf8"));
      db.prepare("INSERT INTO schema_migrations VALUES (?, ?, '2026-12-01T00:00:00.000Z')").run(version, f.replace(/\.sql$/, ""));
    }
    assert.equal(db.prepare("SELECT max(version) FROM schema_migrations").pluck().get(), 9);
    const a = createContributor(db, { displayName: "Old writer" });
    // An ordinary /1 revision and a /2 report, written the way 009-era code writes them.
    const rev = {
      id: "rev_01M3RC00000000000000000001", record_id: "rec_01M3RC00000000000000000001", base_revision_id: null, parent_revision_id: null,
      author_id: a.contributorId, kind: "procedure", title: "Written before 010", summary: "s", body_markdown: "b",
      tags: [], sources: [], conditions: { node: "24" }, links: [], content_license: "CC0-1.0", created_at: "2026-12-01T00:00:00.000Z",
    };
    db.prepare("INSERT INTO records (id, slug, current_revision_id, created_by, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)")
      .run(rev.record_id, rev.record_id.toLowerCase(), a.contributorId, rev.created_at, rev.created_at);
    db.prepare(`INSERT INTO revisions (id, record_id, base_revision_id, parent_revision_id, author_id, kind, title, summary, body_markdown,
        tags, sources, conditions, links, content_license, hash_schema, content_hash, created_at)
      VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, '[]', '[]', ?, '[]', ?, 'noosphere-revision/1', ?, ?)`)
      .run(rev.id, rev.record_id, rev.author_id, rev.kind, rev.title, rev.summary, rev.body_markdown, JSON.stringify(rev.conditions), rev.content_license, revisionHash(rev), rev.created_at);
    db.prepare("INSERT INTO revision_review (revision_id, state, reason, updated_at, gate_flags) VALUES (?, 'candidate', NULL, ?, '[]')").run(rev.id, rev.created_at);
    const ann = {
      id: "ann_01M3RC00000000000000000001", revision_id: rev.id, author_id: a.contributorId, kind: "outcome_report", outcome: "worked",
      body: "Followed it and it worked; the check below shows the result.", evidence: [], conditions: { node: "24" },
      supersedes_annotation_id: null, created_at: "2026-12-01T00:00:01.000Z", check: { ran: "node t.ts", observed: "printed 42" },
    };
    db.prepare(`INSERT INTO annotations (id, revision_id, author_id, kind, outcome, body, evidence, conditions, check_json,
        supersedes_annotation_id, hash_schema, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, NULL, 'noosphere-annotation/2', ?, ?)`)
      .run(ann.id, ann.revision_id, ann.author_id, ann.kind, ann.outcome, ann.body, JSON.stringify(ann.conditions), JSON.stringify(ann.check), annotationHash(ann), ann.created_at);
    db.prepare("INSERT INTO annotation_review (annotation_id, state, reason, updated_at, gate_flags) VALUES (?, 'candidate', NULL, ?, '[]')").run(ann.id, ann.created_at);
    const before = db.prepare("SELECT * FROM revisions").all();
    const beforeAnn = db.prepare("SELECT * FROM annotations").all();

    const applied = migrate(db);
    assert.ok(applied.includes("010_tool_records"), `expected 010_tool_records in ${JSON.stringify(applied)}`);
    assert.deepEqual(migrate(db), [], "applying again does nothing");
    const after = db.prepare("SELECT * FROM revisions").all() as Record<string, unknown>[];
    assert.deepEqual(after.map(({ tool_json, ...rest }) => { assert.equal(tool_json, null); return rest; }), before);
    assert.deepEqual(db.prepare("SELECT * FROM annotations").all(), beforeAnn);

    const app = buildApp({ db });
    try {
      const read = (await app.inject({ url: `/api/v1/revisions/${rev.id}` })).json().revision;
      assert.equal(read.content_hash, revisionHash(rev));
      assert.equal("tool" in read, false);
      const made = await app.inject({ method: "POST", url: "/api/v1/records", headers: bearer(a.credential.token), payload: toolRecord() });
      assert.equal(made.statusCode, 201, made.body);
      const toolRev = made.json().created_revision.id;
      const rep = await app.inject({ method: "POST", url: `/api/v1/revisions/${toolRev}/annotations`, headers: bearer(a.credential.token), payload: toolReport("worked") });
      assert.equal(rep.statusCode, 201, rep.body);
      assert.ok((await app.inject({ url: "/readyz" })).json().schema_version >= 10);
    } finally {
      await app.close();
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
