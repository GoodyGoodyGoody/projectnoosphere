import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, publish } from "./helpers.ts";
import { createTool, moderate, report, toolRecord, toolReport } from "./tool-fixtures.ts";
import { createContributor } from "../src/modules/contributors.ts";
import { secondOpinionWanted, listToolsWanted } from "../src/modules/tool-wanted.ts";
import { HOUSE_SUFFIX } from "../src/usage.ts";

const NOW = Date.parse("2026-12-21T12:00:00Z");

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
    const add = async (id: string, token: string, outcome = "worked", relation = "independent", date = "2026-12-21", reviewed = true) => {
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
    await add(empty, t.b.token, "failed", "independent", "2026-12-21", false);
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
    await add(stale, t.a.token, "worked", "independent", "2026-11-20");
    await add(stale, t.b.token, "worked", "independent", "2026-11-20");
    assert.deepEqual(secondOpinionWanted(t.db, stale, NOW)?.reasons, ["stale"]);
    // Exactly 30 days does not trigger staleness; one millisecond later does.
    assert.equal(secondOpinionWanted(t.db, stale, Date.parse("2026-12-20")), null);
    assert.deepEqual(secondOpinionWanted(t.db, stale, Date.parse("2026-12-20") + 1)?.reasons, ["stale"]);
    assert.deepEqual(listToolsWanted(t.db, NOW).map((s) => s.id), [disagree, empty, one, stale]);
    const api = await t.app.inject({ url: "/api/v1/tools/wanted" });
    assert.equal(api.statusCode, 200, api.body);
    assert.equal(api.json().items[0].id, disagree);
    assert.ok(!api.json().items.some((s: any) => s.id === good));
    assert.ok(api.json().items[0].tool);
    assert.equal((await t.app.inject({ url: "/api/v1/tools/wanted?limt=3" })).statusCode, 400);
    const goodRevision = (await t.app.inject({ url: `/api/v1/revisions/${good}` })).json();
    assert.equal(goodRevision.second_opinion_wanted, null);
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
