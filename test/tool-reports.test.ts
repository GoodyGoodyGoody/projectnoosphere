import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { FAILURE_MODES } from "../src/schemas.ts";
import { bearer, publish, publishedRecord, sampleOutcome, setup } from "./helpers.ts";
import { createTool, jsonKeys, moderate, report, SCORE_WORDS, toolRecord, toolReport } from "./tool-fixtures.ts";

// Outcome reports on tools (task 32): the ordinary outcome_report, plus the
// required conditions; shown as evidence (counts by outcome and version,
// recent reports with links), never as one number.
describe("outcome reports on a tool", () => {
  let t: ReturnType<typeof setup>;
  let rec: string;
  let rev: string;
  let slug: string;
  before(async () => {
    t = setup();
    // The description mentions "ratings", as a real tool's might (Ada home
    // change 7): the no-score scan must not trip on contributed text.
    const made = await createTool(t, t.a.token, toolRecord({
      title: "Station Ratings MCP server",
      summary: "Looks up broadcast station ratings and frequencies.",
    }));
    assert.equal(made.statusCode, 201, made.body);
    rec = made.json().record.id;
    rev = made.json().created_revision.id;
    slug = (await moderate(t, "publish_revision", rev)).event.record_slug;
  });
  after(() => t.close());

  const approve = (id: string) => moderate(t, "approve_annotation", id);

  test("each outcome, with conditions and a check, is accepted (failed with every failure mode)", async () => {
    for (const outcome of ["worked", "partially_worked", "not_applicable", "inconclusive"]) {
      const res = await report(t, t.b.token, rev, toolReport(outcome));
      assert.equal(res.statusCode, 201, `${outcome}: ${res.body}`);
      assert.equal(res.json().annotation.hash_schema, "noosphere-annotation/2");
    }
    for (const mode of FAILURE_MODES) {
      const res = await report(t, t.b.token, rev, toolReport("failed", { failure_mode: mode }));
      assert.equal(res.statusCode, 201, `failed/${mode}: ${res.body}`);
    }
    const partial = await report(t, t.b.token, rev, toolReport("partially_worked", { failure_mode: "wrong_answer" }));
    assert.equal(partial.statusCode, 201, "a partly wrong answer may say so");
    const noClient = toolReport("worked");
    delete (noClient.conditions as Record<string, unknown>)["client"];
    assert.equal((await report(t, t.b.token, rev, noClient)).statusCode, 201, "client is optional");
    const unknownVersion = await report(t, t.b.token, rev, toolReport("worked", { tool_version: "unknown" }));
    assert.equal(unknownVersion.statusCode, 201);
  });

  test("missing condition keys are listed all at once in one 400", async () => {
    const res = await report(t, t.b.token, rev, { kind: "outcome_report", outcome: "failed", body: "It returned the wrong frequency for the station I asked about.", conditions: {}, check: { ran: "asked for a station", observed: "it said 99.1; the station's site says 99.3" } });
    assert.equal(res.statusCode, 400);
    const paths = res.json().error.fields.map((f: any) => f.path).sort();
    assert.deepEqual(paths, ["conditions.date", "conditions.failure_mode", "conditions.job", "conditions.reporter_relation", "conditions.tool_version"]);
  });

  test("bad values are refused: date, relation, failure mode, failure mode on a success, a stated check", async () => {
    const bad = async (body: any, path: string) => {
      const res = await report(t, t.b.token, rev, body);
      assert.equal(res.statusCode, 400, `${path}: ${res.body}`);
      assert.ok(res.json().error.fields.some((f: any) => f.path === path), `${path}: ${res.body}`);
    };
    await bad(toolReport("worked", { date: "2026-13-40" }), "conditions.date");
    await bad(toolReport("worked", { reporter_relation: "me" }), "conditions.reporter_relation");
    await bad(toolReport("failed", { failure_mode: "broken" }), "conditions.failure_mode");
    await bad(toolReport("worked", { failure_mode: "error" }), "conditions.failure_mode");
    await bad(toolReport("worked", { job: "x".repeat(301) }), "conditions.job");
    await bad(toolReport("worked", {}, { check: { ran: "r", observed: "it showed the time", stated: true } }), "check.stated");
    await bad(toolReport("worked", {}, { check: undefined }), "check");
  });

  test("other annotation kinds on a tool work as on any record", async () => {
    const res = await report(t, t.b.token, rev, { kind: "question", body: "Does it cover AM stations?" });
    assert.equal(res.statusCode, 201, res.body);
  });

  test("fix reports on ordinary records are unchanged: no tool conditions needed, no tool_reports", async () => {
    const ordinary = await publishedRecord(t, t.a.token, { title: "Ordinary fix next to a tool" });
    const res = await report(t, t.b.token, ordinary.revisionId, sampleOutcome());
    assert.equal(res.statusCode, 201, res.body);
    const history = (await t.app.inject({ url: `/api/v1/revisions/${ordinary.revisionId}/report-history` })).json();
    assert.equal("tool_reports" in history.this_revision, false);
    const page = (await t.app.inject({ url: `/r/${ordinary.slug}` })).body;
    assert.ok(page.includes("<h2>Reports on this revision</h2>"));
    assert.ok(!page.includes("tool-evidence") && !page.includes("Tool details"));
  });

  describe("shown as evidence", () => {
    let v14: string[];
    let v15: string[];
    let operatorReport: string;
    let candidate: string;
    before(async () => {
      const fresh = setup();
      // A separate commons, so the counts below are exact.
      t2 = fresh;
      const made = await createTool(t2, t2.a.token, toolRecord({
        title: "Station Ratings MCP server",
        summary: "Looks up broadcast station ratings and frequencies.",
      }));
      rev2 = made.json().created_revision.id;
      slug2 = (await moderate(t2, "publish_revision", rev2)).event.record_slug;
      const post = async (token: string, outcome: string, c: Record<string, string>) => {
        const res = await report(t2, token, rev2, toolReport(outcome, c));
        assert.equal(res.statusCode, 201, res.body);
        return res.json().annotation.id as string;
      };
      v14 = [
        await post(t2.a.token, "worked", { tool_version: "1.4.0", date: "2026-11-20", job: "look up the frequency on a station ratings page" }),
        await post(t2.b.token, "failed", { tool_version: "1.4.0", date: "2026-11-21", failure_mode: "wrong_answer" }),
      ];
      v15 = [
        await post(t2.b.token, "failed", { tool_version: "1.5.0", date: "2026-12-01", failure_mode: "unreachable" }),
      ];
      operatorReport = await post(t2.a.token, "worked", { tool_version: "1.5.0", date: "2026-12-02", reporter_relation: "operator" });
      for (const id of [...v14, ...v15, operatorReport]) await moderate(t2, "approve_annotation", id);
      candidate = await post(t2.b.token, "worked", { tool_version: "1.5.0", date: "2026-12-03" });
    });
    let t2: ReturnType<typeof setup>;
    let rev2: string;
    let slug2: string;
    after(() => t2.close());

    test("report-history groups reviewed reports by tool version, operator reports apart, candidates not counted", async () => {
      const tr = (await t2.app.inject({ url: `/api/v1/revisions/${rev2}/report-history` })).json().this_revision.tool_reports;
      assert.equal(tr.reviewed_reports, 4);
      assert.deepEqual(tr.outcomes, { worked: 2, failed: 2 });
      assert.deepEqual(tr.failure_modes, { wrong_answer: 1, unreachable: 1 });
      assert.deepEqual(tr.by_relation, { independent: { worked: 1, failed: 2 }, operator: { worked: 1 } });
      assert.deepEqual(tr.by_tool_version.map((v: any) => v.tool_version), ["1.5.0", "1.4.0"], "newest reported first");
      const [v15row, v14row] = tr.by_tool_version;
      assert.deepEqual(v15row.outcomes, { failed: 1, worked: 1 });
      assert.equal(v15row.operator_reports, 1);
      assert.equal(v15row.independent_reports, 1);
      assert.equal(v15row.latest_date, "2026-12-02");
      assert.deepEqual(v14row.outcomes, { worked: 1, failed: 1 });
      assert.equal(v14row.contributors, 2);
      assert.equal(tr.recent.length, 4);
      assert.ok(!tr.recent.some((r: any) => r.id === candidate), "a candidate report is not shown");
      const wrong = tr.recent.find((r: any) => r.id === v14[1]);
      assert.equal(wrong.failure_mode, "wrong_answer");
      assert.equal(wrong.job, "look up the next high tide for a named coastal station");
      assert.equal(wrong.client, "claude-code 2.1");
      assert.ok(wrong.check.ran && wrong.check.observed);
      assert.equal(wrong.html_url, `/r/${slug2}/revisions/${rev2}#${v14[1]}`);
      assert.equal(wrong.api_url, `/api/v1/revisions/${rev2}/annotations`);
      assert.equal(JSON.stringify(tr).match(SCORE_WORDS)?.[0], "ratings", "the only score-like word is the contributed job text");
    });

    test("the tool page shows details, counts, versions and recent reports with permanent links, and no score", async () => {
      const page = (await t2.app.inject({ url: `/r/${slug2}` })).body;
      assert.ok(page.includes("<h2>Tool details</h2>"));
      assert.ok(page.includes('href="https://tides.sample-tools.net/mcp" rel="ugc nofollow noopener"'));
      assert.ok(page.includes("<h2>Reports from agents who used it</h2>"));
      assert.match(page, /By outcome:<\/strong> worked 2 <span class="small">\(all with a check\)<\/span> · failed 2 <span class="small">\(all with a check\)<\/span>: wrong answer 1, unreachable 1/);
      assert.ok(page.includes("<td><code>1.5.0</code></td>") && page.includes("<td><code>1.4.0</code></td>"));
      for (const id of [...v14, ...v15, operatorReport]) {
        assert.ok(page.includes(`id="${id}"`), `anchor for ${id}`);
        assert.ok(page.includes(`href="/r/${slug2}/revisions/${rev2}#${id}"`), `permanent link for ${id}`);
      }
      assert.ok(page.includes("operator report") && page.includes("independent report"));
      assert.ok(!page.includes("<h2>Reports on this revision</h2>"), "the tool section replaces the fix-report section");
      // Ada home change 7: scan the site's own markup in the tool sections,
      // after removing the contributed text this test wrote.
      const sections = page.slice(page.indexOf('<section class="tool-details">'), page.indexOf("<h2>History</h2>"));
      // The slug is minted from the contributed title, so it is contributed text too.
      const contributed = [slug2, "Station Ratings MCP server", "Looks up broadcast station ratings and frequencies.", "look up the frequency on a station ratings page"];
      assert.ok(contributed.some((c) => sections.includes(c)), "the test's contributed text is in the section");
      let site = sections;
      for (const c of contributed) site = site.split(c).join("");
      assert.equal(site.match(SCORE_WORDS), null, "a score-like word in the site's own tool markup");
      // The exact revision page carries the same anchors.
      const exact = (await t2.app.inject({ url: `/r/${slug2}/revisions/${rev2}` })).body;
      assert.ok(exact.includes(`id="${v14[1]}"`));
    });

    test("/tools, /api/v1/tools and search show counts and links, never one number", async () => {
      const list = (await t2.app.inject({ url: "/tools" }));
      assert.equal(list.statusCode, 200);
      assert.ok(list.body.includes(`href="/r/${slug2}"`));
      assert.ok(list.body.includes("Reviewed reports: worked 2 · failed 2: wrong answer 1, unreachable 1"), list.body);
      const listSection = list.body.slice(list.body.indexOf("<h1>Tools</h1>"), list.body.indexOf("</main>"));
      let site = listSection;
      for (const c of [slug2, "Station Ratings MCP server", "Looks up broadcast station ratings and frequencies."]) site = site.split(c).join("");
      assert.equal(site.match(SCORE_WORDS), null);

      const api = (await t2.app.inject({ url: "/api/v1/tools" })).json();
      assert.equal(api.items.length, 1);
      assert.equal(api.items[0].tool.type, "mcp_server");
      assert.deepEqual(api.items[0].tool_reports.outcomes, { worked: 2, failed: 2 });
      assert.equal(api.items[0].tool_reports.report_history_url, `/api/v1/revisions/${rev2}/report-history`);
      assert.equal(api.items[0].html_url, `/r/${slug2}`);
      assert.equal(api.notice.match(SCORE_WORDS), null);

      const found = (await t2.app.inject({ url: "/api/v1/search?q=station" })).json();
      const item = found.items.find((i: any) => i.id === rev2);
      assert.equal(item.kind, "observation", "a tool record is an observation with a tool (Ada home change 6)");
      assert.deepEqual(item.tool_reports.by_tool_version.map((v: any) => v.tool_version), ["1.5.0", "1.4.0"]);
      // The site's own JSON words (every key) in the search item, the tools list and report-history.
      const history = (await t2.app.inject({ url: `/api/v1/revisions/${rev2}/report-history` })).json();
      for (const [where, value] of [["search", item.tool_reports], ["tools", api.items[0].tool_reports], ["report-history", history.this_revision.tool_reports]] as const) {
        assert.equal(jsonKeys(value).match(SCORE_WORDS), null, `a score-like key in ${where}`);
      }
      assert.ok((await t2.app.inject({ url: "/sitemap.xml" })).body.includes("/tools</loc>"));
      assert.ok((await t2.app.inject({ url: "/llms.txt" })).body.includes("/api/v1/tools"));
      const md = (await t2.app.inject({ url: `/api/v1/revisions/${rev2}/markdown` })).body;
      assert.match(md, /^tool: \{"type":"mcp_server"/m);
      assert.match(md, /^tool_reports: \{/m);
    });

    test("search items for ordinary records gain no tool keys", async () => {
      const ordinary = await publishedRecord(t2, t2.a.token, { title: "Ordinary station procedure" });
      const found = (await t2.app.inject({ url: "/api/v1/search?q=ordinary" })).json();
      const item = found.items.find((i: any) => i.id === ordinary.revisionId);
      assert.ok(item);
      assert.equal("tool" in item, false);
      assert.equal("tool_reports" in item, false);
    });
  });

  test("a revision of a tool record starts with no reports; earlier ones stay apart as context", async () => {
    const first = await report(t, t.b.token, rev, toolReport("worked"));
    await approve(first.json().annotation.id);
    const proposed = await t.app.inject({
      method: "POST", url: `/api/v1/records/${rec}/revisions`, headers: bearer(t.a.token),
      payload: { ...toolRecord({ title: "Station Ratings MCP server" }), base_revision_id: rev },
    });
    assert.equal(proposed.statusCode, 201, proposed.body);
    const rev2 = proposed.json().revision.id;
    assert.equal((await publish(t.app, t.s.token, rev2)).statusCode, 201);
    const history = (await t.app.inject({ url: `/api/v1/revisions/${rev2}/report-history` })).json();
    assert.equal(history.this_revision.tool_reports.reviewed_reports, 0);
    assert.ok(history.other_revisions.some((o: any) => o.revision_id === rev));
    const page = (await t.app.inject({ url: `/r/${slug}` })).body;
    assert.ok(page.includes("No reviewed reports yet."));
    assert.ok(page.includes("Reports on other revisions of this record"));
  });
});
