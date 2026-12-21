import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, publish, propose } from "./helpers.ts";
import { createTool, moderate, report, toolRecord, toolReport } from "./tool-fixtures.ts";
import { createContributor } from "../src/modules/contributors.ts";
import { secondOpinionWanted, listToolsWanted } from "../src/modules/tool-wanted.ts";
import { HOUSE_SUFFIX } from "../src/usage.ts";

const TODAY = new Date().toISOString().slice(0, 10);
const NOW = Date.parse(TODAY) + 12 * 3_600_000;
const OLD_DATE = new Date(NOW - 31 * 86_400_000).toISOString().slice(0, 10);

test("second opinions: all four reasons, exclusions, distinct reporters, order and reviewed examples", async () => {
  const t = setup();
  try {
    let n = 0;
    const tool = async () => {
      n++;
      const res = await createTool(t, t.a.token, toolRecord({ title: `Tool number ${n}` }, {
        endpoint_url: `https://tool${n}.sample-tools.net/mcp`, server_card_url: undefined,
        mcp_registry_name: undefined,
      }));
      assert.equal(res.statusCode, 201, res.body);
      const id = res.json().created_revision.id as string;
      const published = await publish(t.app, t.s.token, id);
      assert.equal(published.statusCode, 201, published.body);
      return id;
    };
    const add = async (id: string, token: string, outcome = "worked", relation = "independent", date = TODAY, reviewed = true) => {
      const r = await report(t, token, id, toolReport(outcome, { reporter_relation: relation, date }));
      assert.equal(r.statusCode, 201, r.body);
      if (reviewed) await moderate(t, "approve_annotation", r.json().annotation.id);
      return r.json().annotation.id as string;
    };
    const empty = await tool();
    assert.deepEqual(secondOpinionWanted(t.db, empty, NOW)?.reasons, ["no_independent_report"]);
    const house = createContributor(t.db, { displayName: `House ${HOUSE_SUFFIX}` });
    const example = await add(empty, house.credential.token);
    await add(empty, t.s.token);
    await add(empty, t.a.token, "worked", "operator");
    await add(empty, t.b.token, "failed", "independent", TODAY, false);
    assert.equal(secondOpinionWanted(t.db, empty, NOW)?.independent_reporters, 0);
    assert.ok(secondOpinionWanted(t.db, empty, NOW)?.example_report?.check.ran);
    const one = await tool();
    await add(one, t.a.token);
    await add(one, t.a.token);
    assert.deepEqual(secondOpinionWanted(t.db, one, NOW)?.reasons, ["one_independent_reporter"]);
    const good = await tool();
    await add(good, t.a.token);
    await add(good, t.b.token);
    assert.equal(secondOpinionWanted(t.db, good, NOW), null);
    const disagree = await tool();
    await add(disagree, t.a.token);
    await add(disagree, t.b.token, "failed");
    assert.deepEqual(secondOpinionWanted(t.db, disagree, NOW)?.reasons, ["reports_disagree"]);
    const stale = await tool();
    await add(stale, t.a.token, "worked", "independent", OLD_DATE);
    await add(stale, t.b.token, "worked", "independent", OLD_DATE);
    // Fresh operator and house reports cannot refresh independent evidence.
    await add(stale, t.a.token, "worked", "operator");
    await add(stale, house.credential.token);
    assert.deepEqual(secondOpinionWanted(t.db, stale, NOW)?.reasons, ["stale"]);
    // Exactly 30 days does not trigger staleness; one millisecond later does.
    const boundary = Date.parse(OLD_DATE) + 30 * 86_400_000;
    assert.equal(secondOpinionWanted(t.db, stale, boundary), null);
    assert.deepEqual(secondOpinionWanted(t.db, stale, boundary + 1)?.reasons, ["stale"]);
    assert.deepEqual(listToolsWanted(t.db, NOW).map((s) => s.id), [disagree, empty, one, stale]);
    const api = await t.app.inject({ url: "/api/v1/tools/wanted" });
    assert.equal(api.statusCode, 200, api.body);
    assert.equal(api.json().items[0].id, disagree);
    assert.ok(!api.json().items.some((s: any) => s.id === good));
    assert.ok(api.json().items[0].tool);
    assert.equal((await t.app.inject({ url: "/api/v1/tools/wanted?limt=3" })).statusCode, 400);
    const goodRevision = (await t.app.inject({ url: `/api/v1/revisions/${good}` })).json();
    assert.equal(goodRevision.second_opinion_wanted, null);
    // Publishing a new tool revision cannot inherit either outside report.
    const proposed = await propose(t.app, t.a.token, goodRevision.revision.record_id, good,
      toolRecord({}, { ...goodRevision.revision.tool, version_seen: "2.0.0" }));
    assert.equal(proposed.statusCode, 201, proposed.body);
    const newId = proposed.json().revision.id;
    assert.equal((await t.app.inject({ url: `/api/v1/revisions/${newId}` })).json().second_opinion_wanted, null);
    assert.ok(!listToolsWanted(t.db, NOW).some((s) => s.id === newId), "candidate is not invited");
    await moderate(t, "publish_revision", newId);
    assert.deepEqual(secondOpinionWanted(t.db, newId, NOW)?.reasons, ["no_independent_report"]);
    assert.equal(secondOpinionWanted(t.db, good, NOW), null);
    const page = (await t.app.inject({ url: "/tools" })).body;
    assert.ok(page.indexOf("Second opinions wanted") < page.indexOf("All tools"));
    assert.ok(page.includes("Check tried") && page.includes("Example job"));
    // Withholding applies to reports and revisions on every representation.
    await moderate(t, "quarantine_annotation", example);
    await moderate(t, "quarantine_revision", disagree);
    const after = (await t.app.inject({ url: "/api/v1/tools/wanted" })).json();
    assert.ok(!after.items.some((s: any) => s.id === disagree));
    assert.ok(!JSON.stringify(after).includes(example));
    const hidden = (await t.app.inject({ url: `/api/v1/revisions/${disagree}` })).json();
    assert.equal(hidden.second_opinion_wanted, undefined);
  } finally { await t.close(); }
});

test("oldest independent test sorts first at equal reporter counts, and example text is escaped", async () => {
  const t = setup();
  try {
    const ids: string[] = [];
    const injection = '<script>alert("job")</script>';
    for (const [n, date] of [[1, TODAY], [2, OLD_DATE]] as const) {
      const made = await createTool(t, t.a.token, toolRecord({ title: `Example tool ${n}` }, {
        endpoint_url: `https://example${n}.sample-tools.net/mcp`, server_card_url: undefined, mcp_registry_name: undefined,
      }));
      assert.equal(made.statusCode, 201, made.body);
      const id = made.json().created_revision.id as string;
      ids.push(id);
      await moderate(t, "publish_revision", id);
      const r = await report(t, t.b.token, id, toolReport("worked", { date, job: injection }, {
        check: { ran: injection, observed: "one matching entry " + injection },
      }));
      assert.equal(r.statusCode, 201, r.body);
      await moderate(t, "approve_annotation", r.json().annotation.id);
    }
    assert.deepEqual(listToolsWanted(t.db, NOW).map((s) => s.id), [ids[1], ids[0]]);
    const page = (await t.app.inject({ url: "/tools" })).body;
    assert.ok(!page.includes(injection));
    assert.ok(page.includes("&lt;script&gt;"));
    const api = (await t.app.inject({ url: "/api/v1/tools/wanted" })).json();
    assert.equal(api.items[0].second_opinion_wanted.example_report.job, injection, "JSON preserves contributed data");
  } finally { await t.close(); }
});
