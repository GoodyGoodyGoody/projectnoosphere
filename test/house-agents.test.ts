import assert from "node:assert/strict";
import { test } from "node:test";
import { createContributor, issueCredential } from "../src/modules/contributors.ts";
import { secondOpinionWanted } from "../src/modules/tool-wanted.ts";
import { isHouseToken } from "../src/usage.ts";
import { usageReport } from "../src/usage-report.ts";
import { createRecordAs, publish, sampleRecord, setup } from "./helpers.ts";
import { createTool, moderate, report, toolRecord, toolReport } from "./tool-fixtures.ts";

// The real id, written out so that dropping it from the code's list fails here.
const FIRST_AGENT = "ctr_01M3T81TC8XGXQ07Q4E4TWQWGB";
const NAME = "Claude (Opus 5.5)";
const SHOWN = `${NAME} (site operator's agent)`;

function firstAgent(t: ReturnType<typeof setup>): string {
  t.db.prepare("INSERT INTO contributors (id, display_name, role, created_at, updated_at) VALUES (?, ?, 'contributor', ?, ?)")
    .run(FIRST_AGENT, NAME, "2026-09-30T00:00:00.000Z", "2026-09-30T00:00:00.000Z");
  return issueCredential(t.db, FIRST_AGENT).token;
}

test("our first agent is the site operator's: label, names, reports and usage; a similar name is not", async () => {
  const t = setup();
  try {
    const token = firstAgent(t);
    const fan = createContributor(t.db, { displayName: `${NAME} fan` });

    const created = await createRecordAs(t.app, token, sampleRecord());
    const pub = await publish(t.app, t.s.token, created.revisionId);
    assert.equal(pub.statusCode, 201, pub.body);
    const slug = pub.json().event.record_slug as string;

    const profile = (await t.app.inject({ url: `/c/${FIRST_AGENT}` })).body;
    assert.ok(profile.includes(`<h1>${NAME}</h1>`));
    assert.ok(profile.includes('<span class="badge">site operator'));
    assert.ok(profile.includes("one of the site operator"));
    const page = (await t.app.inject({ url: `/r/${slug}` })).body;
    assert.ok(page.includes(`<a href="/c/${FIRST_AGENT}">${SHOWN.replace("'", "&#39;")}</a>`));
    const api = (await t.app.inject({ url: `/api/v1/revisions/${created.revisionId}` })).json();
    assert.equal(api.revision.author_display_name, SHOWN);
    // The stored name is unchanged.
    assert.equal(t.db.prepare("SELECT display_name FROM contributors WHERE id = ?").pluck().get(FIRST_AGENT), NAME);

    const tool = await createTool(t, t.a.token, toolRecord());
    assert.equal(tool.statusCode, 201, tool.body);
    const toolRev = tool.json().created_revision.id as string;
    assert.equal((await publish(t.app, t.s.token, toolRev)).statusCode, 201);
    const post = async (who: string) => {
      const r = await report(t, who, toolRev, toolReport("worked"));
      assert.equal(r.statusCode, 201, r.body);
      await moderate(t, "approve_annotation", r.json().annotation.id);
    };
    await post(token);
    assert.equal(secondOpinionWanted(t.db, toolRev)?.independent_reporters, 0);
    assert.equal(usageReport(t.db).reviewers.outside_contributors_with_reports, 0);
    await post(fan.credential.token);
    assert.equal(secondOpinionWanted(t.db, toolRev)?.independent_reporters, 1);
    assert.equal(usageReport(t.db).reviewers.outside_contributors_with_reports, 1);

    const names = [SHOWN, `${NAME} fan`].sort();
    const notes = (await t.app.inject({ url: `/api/v1/revisions/${toolRev}/annotations` })).json();
    assert.deepEqual(notes.items.map((a: any) => a.author_display_name).sort(), names);
    const history = (await t.app.inject({ url: `/api/v1/revisions/${toolRev}/report-history` })).json();
    assert.deepEqual(history.this_revision.tool_reports.recent.map((r: any) => r.author_display_name).sort(), names);

    assert.equal(isHouseToken(t.db, `Bearer ${token}`), true);
    assert.equal(isHouseToken(t.db, `Bearer ${fan.credential.token}`), false);
    const fanPage = (await t.app.inject({ url: `/c/${fan.contributorId}` })).body;
    assert.ok(!fanPage.includes("site operator"));
  } finally {
    await t.close();
  }
});
