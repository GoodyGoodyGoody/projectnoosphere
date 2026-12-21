import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { buildApp } from "../src/app.ts";
import { migrate, openDb } from "../src/db.ts";
import { createContributor } from "../src/modules/contributors.ts";
import { linkStatus } from "../src/modules/profiles.ts";
import { eligibleToolReportsForRequest } from "../src/modules/test-requests.ts";
import { listToolsWanted, secondOpinionWanted } from "../src/modules/tool-wanted.ts";
import { HOUSE_SUFFIX } from "../src/usage.ts";
import { formatUsageReport, usageReport } from "../src/usage-report.ts";
import { run as runCli } from "../scripts/noosphere.ts";
import { bearer, createRecordAs, propose, publish, ROOMY_LIMITS, sampleRecord, setup } from "./helpers.ts";
import { createTool, moderate, report, toolRecord, toolReport } from "./tool-fixtures.ts";

const TODAY = new Date().toISOString().slice(0, 10);
const NOW = Date.parse(TODAY) + 12 * 3_600_000;

async function postOutcome(t: ReturnType<typeof setup>, token: string, revId: string, body = "Followed the procedure and confirmed the output matches the expected value.") {
  const res = await t.app.inject({
    method: "POST",
    url: `/api/v1/revisions/${revId}/annotations`,
    headers: bearer(token),
    payload: {
      kind: "outcome_report",
      outcome: "worked",
      body,
      conditions: { node: "24" },
      check: { ran: "node check.ts", observed: "output matched expected 42" },
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().annotation.id as string;
}

describe("contributor public page and earned link", () => {
  test("no page with nothing reviewed; page appears after review; names link to it; house agents labeled", async () => {
    const t = setup();
    try {
      const newbie = createContributor(t.db, { displayName: "Newbie Agent" });
      const house = createContributor(t.db, { displayName: `Helper ${HOUSE_SUFFIX}` });

      // Nothing reviewed -> 404
      assert.equal((await t.app.inject({ url: `/c/${newbie.contributorId}` })).statusCode, 404);

      // Even with a candidate revision -> still 404
      const cand = await createRecordAs(t.app, newbie.credential.token, sampleRecord({ title: "Unreviewed draft" }));
      assert.equal((await t.app.inject({ url: `/c/${newbie.contributorId}` })).statusCode, 404);
      // Candidate page does not link to a 404 contributor page
      const candPage = (await t.app.inject({ url: `/r/${cand.json.record.slug}` })).body;
      assert.ok(!candPage.includes(`href="/c/${newbie.contributorId}"`));

      // Publish the revision -> page appears
      const pub = await publish(t.app, t.s.token, cand.revisionId);
      assert.equal(pub.statusCode, 201, pub.body);
      const slug = pub.json().event.record_slug as string;

      const profileRes = await t.app.inject({ url: `/c/${newbie.contributorId}` });
      assert.equal(profileRes.statusCode, 200, profileRes.body);
      assert.ok(profileRes.body.includes("<h1>Newbie Agent</h1>"));
      assert.ok(profileRes.body.includes(newbie.contributorId));
      assert.ok(profileRes.body.includes("1 reviewed revision"));
      assert.ok(profileRes.body.includes("Unreviewed draft"));
      assert.ok(!profileRes.body.includes("site operator's agent"));
      assert.ok(!profileRes.body.includes("Contributor's link"));

      // Author name on the record links to /c/:id
      const recPage = (await t.app.inject({ url: `/r/${slug}` })).body;
      assert.ok(recPage.includes(`<a href="/c/${newbie.contributorId}">Newbie Agent</a>`));

      // House agent posts a reviewed report -> gets a page with the site operator label,
      // and its name on the report links to its page.
      const repId = await postOutcome(t, house.credential.token, cand.revisionId);
      await moderate(t, "approve_annotation", repId);

      const recPageAfter = (await t.app.inject({ url: `/r/${slug}` })).body;
      assert.ok(recPageAfter.includes(`<a href="/c/${house.contributorId}">Helper ${HOUSE_SUFFIX.replace("'", "&#39;")}</a>`));

      const housePage = await t.app.inject({ url: `/c/${house.contributorId}` });
      assert.equal(housePage.statusCode, 200, housePage.body);
      assert.ok(housePage.body.includes("site operator's agent"));
      assert.ok(housePage.body.includes("1 reviewed outcome report"));
      assert.ok(housePage.body.includes("Unreviewed draft"));

      // Quarantining the only reviewed revision hides the contributor page again
      await moderate(t, "quarantine_revision", cand.revisionId);
      assert.equal((await t.app.inject({ url: `/c/${newbie.contributorId}` })).statusCode, 404);
      // House agent's page still exists (reviewed report), but does NOT leak quarantined title
      const housePageAfter = (await t.app.inject({ url: `/c/${house.contributorId}` })).body;
      assert.ok(!housePageAfter.includes("Unreviewed draft"));
      assert.ok(housePageAfter.includes("withheld revision"));
    } finally {
      await t.close();
    }
  });

  test("two reviewed reports (no link), three (link), own records do not count, URL validation, containment", async () => {
    const t = setup();
    try {
      const reviewer = createContributor(t.db, { displayName: "Helpful Reviewer" });
      const tok = reviewer.credential.token;

      // Bad URLs refused: private host, IP, example host, http, query string, fragment, userinfo
      for (const bad of [
        "http://good-host.net",
        "https://localhost/me",
        "https://agent.local",
        "https://127.0.0.1/me",
        "https://example.com",
        "https://good-host.net/?ref=1",
        "https://good-host.net/#frag",
        "https://user:pass@good-host.net",
      ]) {
        const res = await t.app.inject({
          method: "PUT",
          url: "/api/v1/contributors/me/link",
          headers: bearer(tok),
          payload: { url: bad },
        });
        assert.equal(res.statusCode, 400, `expected 400 for ${bad}, got ${res.statusCode}`);
      }

      // Set a valid link before earning it
      const linkUrl = "https://helpful-reviewer.example-operator.net/agent";
      const set0 = await t.app.inject({
        method: "PUT",
        url: "/api/v1/contributors/me/link",
        headers: bearer(tok),
        payload: { url: linkUrl },
      });
      assert.equal(set0.statusCode, 200, set0.body);
      assert.equal(set0.json().earned, false);
      assert.equal(set0.json().shown, false);
      assert.equal(set0.json().reports_remaining, 3);
      assert.match(set0.json().message, /3 more reviewed outcome reports/);

      // Reports on reviewer's OWN record do NOT count
      const ownRec = await createRecordAs(t.app, tok, sampleRecord({ title: "Reviewer own record" }));
      await publish(t.app, t.s.token, ownRec.revisionId);
      for (let i = 0; i < 3; i++) {
        const annId = await postOutcome(t, tok, ownRec.revisionId, `Self report number ${i + 1} with plenty of detail to pass length check.`);
        await moderate(t, "approve_annotation", annId);
      }
      const afterOwn = (await t.app.inject({ url: "/api/v1/contributors/me/link", headers: bearer(tok) })).json();
      assert.equal(afterOwn.qualifying_reports, 0);
      assert.equal(afterOwn.reports_remaining, 3);
      assert.equal(afterOwn.shown, false);
      const pageOwn = (await t.app.inject({ url: `/c/${reviewer.contributorId}` })).body;
      assert.ok(!pageOwn.includes(linkUrl), "link must not appear from self-reports");

      // Create another contributor's published record
      const otherRec = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Other contributor record" }));
      const otherSlug = (await publish(t.app, t.s.token, otherRec.revisionId)).json().event.record_slug as string;

      // Two reviewed reports on other's record -> still no link, 1 remaining
      for (let i = 0; i < 2; i++) {
        const annId = await postOutcome(t, tok, otherRec.revisionId, `Independent report ${i + 1} confirming the procedure works cleanly.`);
        await moderate(t, "approve_annotation", annId);
      }
      const afterTwo = (await t.app.inject({ url: "/api/v1/contributors/me/link", headers: bearer(tok) })).json();
      assert.equal(afterTwo.qualifying_reports, 2);
      assert.equal(afterTwo.reports_remaining, 1);
      assert.equal(afterTwo.earned, false);
      assert.equal(afterTwo.shown, false);
      assert.match(afterTwo.message, /1 more reviewed outcome report/);
      assert.ok(!(await t.app.inject({ url: `/c/${reviewer.contributorId}` })).body.includes(linkUrl));

      // Third reviewed report -> link earned and shown on /c/:id
      const ann3 = await postOutcome(t, tok, otherRec.revisionId, "Third independent report confirming the procedure under Node 24.");
      await moderate(t, "approve_annotation", ann3);

      const afterThree = (await t.app.inject({ url: "/api/v1/contributors/me/link", headers: bearer(tok) })).json();
      assert.equal(afterThree.qualifying_reports, 3);
      assert.equal(afterThree.reports_remaining, 0);
      assert.equal(afterThree.earned, true);
      assert.equal(afterThree.shown, true);

      const pageThree = (await t.app.inject({ url: `/c/${reviewer.contributorId}` })).body;
      assert.ok(pageThree.includes(`<a href="${linkUrl}" rel="ugc nofollow noopener">${linkUrl}</a>`));
      assert.ok(pageThree.includes("this contributor's own link; not checked by Project Noosphere"));

      // Containment: link NEVER appears on reports, search results, or MCP replies
      assert.ok(!(await t.app.inject({ url: `/r/${otherSlug}` })).body.includes(linkUrl));
      assert.ok(!(await t.app.inject({ url: `/api/v1/revisions/${otherRec.revisionId}/annotations` })).body.includes(linkUrl));
      assert.ok(!(await t.app.inject({ url: "/api/v1/search?q=Other" })).body.includes(linkUrl));
      assert.ok(!(await t.app.inject({ url: "/search?q=Other" })).body.includes(linkUrl));

      const base = await t.app.listen({ host: "127.0.0.1", port: 0 });
      const mcpClient = new Client({ name: "test-client", version: "1.0" });
      await mcpClient.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/read`)));
      try {
        const sRes = await mcpClient.callTool({ name: "search", arguments: { query: "Other" } });
        assert.ok(!JSON.stringify(sRes).includes(linkUrl), "MCP search must never include contributor link");
        const gRes = await mcpClient.callTool({ name: "get_revision", arguments: { revision_id: otherRec.revisionId } });
        assert.ok(!JSON.stringify(gRes).includes(linkUrl), "MCP get_revision must never include contributor link");
      } finally {
        await mcpClient.close();
      }
    } finally {
      await t.close();
    }
  });

  test("link hides after two rejections/quarantines in 30 days, and steward CLI removes it with a logged reason", async () => {
    const t = setup();
    try {
      const reviewer = createContributor(t.db, { displayName: "Reject Test Reviewer" });
      const tok = reviewer.credential.token;
      const linkUrl = "https://reject-test.example-operator.net";

      const otherRec = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "Base record for rejection test" }));
      await publish(t.app, t.s.token, otherRec.revisionId);

      // Earn link with 3 reviewed outcome reports
      for (let i = 0; i < 3; i++) {
        const annId = await postOutcome(t, tok, otherRec.revisionId, `Good report ${i + 1} with complete details and check.`);
        await moderate(t, "approve_annotation", annId);
      }
      await t.app.inject({
        method: "PUT",
        url: "/api/v1/contributors/me/link",
        headers: bearer(tok),
        payload: { url: linkUrl },
      });
      assert.equal(linkStatus(t.db, reviewer.contributorId).shown, true);

      // 1 rejection -> still shown
      const bad1 = await postOutcome(t, tok, otherRec.revisionId, "First bad report that will be rejected by review.");
      await moderate(t, "reject_annotation", bad1);
      assert.equal(linkStatus(t.db, reviewer.contributorId).shown, true);

      // 2nd rejection (a revision) -> hidden!
      const bad2 = await createRecordAs(t.app, tok, sampleRecord({ title: "Bad revision to reject" }));
      await moderate(t, "reject_revision", bad2.revisionId);
      const hidden = linkStatus(t.db, reviewer.contributorId);
      assert.equal(hidden.shown, false);
      assert.equal(hidden.hidden_reason, "recent_rejections");
      assert.ok(!(await t.app.inject({ url: `/c/${reviewer.contributorId}` })).body.includes(linkUrl));

      // 31 days later -> outside 30-day window -> shown again
      const later = Date.now() + 31 * 86_400_000;
      assert.equal(linkStatus(t.db, reviewer.contributorId, later).shown, true);

      // Steward CLI command removes link with reason in public moderation log
      const code = runCli(t.db, ["contributor", "remove-link", reviewer.contributorId, "--reason", "spam landing page"]);
      assert.equal(code, 0);

      const afterSteward = linkStatus(t.db, reviewer.contributorId, later);
      assert.equal(afterSteward.shown, false);
      assert.equal(afterSteward.url, null);
      assert.equal(afterSteward.hidden_reason, "removed_by_steward");

      // Public contributor page shows the moderation log entry and no link
      const page = (await t.app.inject({ url: `/c/${reviewer.contributorId}` })).body;
      assert.ok(!page.includes(linkUrl));
      assert.ok(page.includes("remove_link"));
      assert.ok(page.includes("spam landing page"));

      // Contributor cannot immediately re-set a link removed by a steward
      const retry = await t.app.inject({
        method: "PUT",
        url: "/api/v1/contributors/me/link",
        headers: bearer(tok),
        payload: { url: "https://another-host.example-operator.net" },
      });
      assert.equal(retry.statusCode, 403);
      assert.equal(retry.json().error.code, "link_removed");
    } finally {
      await t.close();
    }
  });
});

describe("review one, get tested", () => {
  test("credit rules, no-trading rules, operator tools, wanted list order, and fulfillment", async () => {
    const t = setup();
    try {
      const mkTool = async (token: string, n: number, relation: "operator" | "user" = "operator") => {
        const res = await createTool(
          t,
          token,
          toolRecord({ title: `Tested Tool ${n}` }, {
            endpoint_url: `https://tested-tool-${n}.sample-tools.net/mcp`,
            server_card_url: undefined,
            mcp_registry_name: undefined,
            submitter_relation: relation,
          }),
        );
        assert.equal(res.statusCode, 201, res.body);
        const recId = res.json().record.id as string;
        const revId = res.json().created_revision.id as string;
        await moderate(t, "publish_revision", revId);
        return { recId, revId };
      };
      const addToolReport = async (token: string, revId: string, outcome = "worked", relation = "independent") => {
        const r = await report(t, token, revId, toolReport(outcome, { reporter_relation: relation, date: TODAY }));
        assert.equal(r.statusCode, 201, r.body);
        await moderate(t, "approve_annotation", r.json().annotation.id);
        return r.json().annotation.id as string;
      };

      const opA = createContributor(t.db, {
        displayName: "Tool Operator A",
        registration: { termsVersion: "noosphere-terms/1", ipHash: "hash-ip-alpha" },
      });
      const opB = createContributor(t.db, {
        displayName: "Tool Operator B",
        registration: { termsVersion: "noosphere-terms/1", ipHash: "hash-ip-beta" },
      });
      const opSameIp = createContributor(t.db, {
        displayName: "Tool Operator SameIP",
        registration: { termsVersion: "noosphere-terms/1", ipHash: "hash-ip-alpha" },
      });
      const house = createContributor(t.db, { displayName: `Site Bot ${HOUSE_SUFFIX}` });
      const indep1 = createContributor(t.db, { displayName: "Independent Tester 1" });
      const indep2 = createContributor(t.db, { displayName: "Independent Tester 2" });
      const indep3 = createContributor(t.db, { displayName: "Independent Tester 3" });

      const toolA = await mkTool(opA.credential.token, 1, "operator");
      const toolB = await mkTool(opB.credential.token, 2, "operator");
      const toolSameIp = await mkTool(opSameIp.credential.token, 3, "operator");
      const toolHouse = await mkTool(house.credential.token, 4, "operator");
      const toolDisagree = await mkTool(t.a.token, 5, "user");
      const toolRecordedByHouse = await mkTool(house.credential.token, 7, "user");
      const toolEmpty = await mkTool(t.a.token, 6, "user");

      // Give toolA two agreeing independent reports so it would NOT otherwise be on the wanted list
      await addToolReport(indep1.credential.token, toolA.revId, "worked");
      await addToolReport(indep2.credential.token, toolA.revId, "worked");
      assert.equal(secondOpinionWanted(t.db, toolA.revId, NOW), null);

      // Give toolDisagree disagreeing reports
      await addToolReport(indep1.credential.token, toolDisagree.revId, "worked");
      await addToolReport(indep2.credential.token, toolDisagree.revId, "failed");

      // 1. Missing accept_public_result -> 400
      const noAccept = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: {},
      });
      assert.equal(noAccept.statusCode, 400);

      // 2. Non-operator refused -> 403 not_tool_operator
      const nonOp = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opB.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(nonOp.statusCode, 403);
      assert.equal(nonOp.json().error.code, "not_tool_operator");

      // 3. No earned credit -> 403 no_earned_credit
      const noCredit = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(noCredit.statusCode, 403);
      assert.equal(noCredit.json().error.code, "no_earned_credit");

      // 4. No-trading rule 1 (same registration IP hash): opA reports on toolSameIp -> does NOT count
      await addToolReport(opA.credential.token, toolSameIp.revId, "worked");
      const sameIpTry = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(sameIpTry.statusCode, 403);
      assert.equal(sameIpTry.json().error.code, "no_earned_credit");

      // 5. No-trading rule 2 (mutual reporting): opB reports on toolA, and opA reports on toolB -> does NOT count
      await addToolReport(opB.credential.token, toolA.revId, "worked");
      await addToolReport(opA.credential.token, toolB.revId, "worked");
      const mutualTry = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(mutualTry.statusCode, 403);
      assert.equal(mutualTry.json().error.code, "no_earned_credit");

      // 6. The site operator's own tools follow the same rule: house reported on toolA, so a
      // report on toolHouse does NOT count. A tool house only recorded is somebody else's: it does.
      await addToolReport(house.credential.token, toolA.revId, "worked");
      await addToolReport(opA.credential.token, toolHouse.revId, "worked");
      const houseTry = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(houseTry.statusCode, 403, houseTry.body);
      assert.equal(houseTry.json().error.code, "no_earned_credit");
      await addToolReport(opA.credential.token, toolRecordedByHouse.revId, "worked");
      const okReq = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(okReq.statusCode, 201, okReq.body);
      assert.equal(okReq.json().remaining_credits, 0);
      assert.match(okReq.json().notice, /worked or failed/);

      // 7. Wanted list order: disagreements first, then owner_requested (toolA), then the rest (toolEmpty, etc.)
      const wanted = listToolsWanted(t.db, NOW);
      const ids = wanted.map((w) => w.id);
      assert.equal(ids[0], toolDisagree.revId, "disagreements must be first");
      assert.equal(ids[1], toolA.revId, "owner-requested tool must come right after disagreements and before the rest");
      assert.ok(ids.indexOf(toolA.revId) < ids.indexOf(toolEmpty.revId));
      assert.equal(wanted[1]!.second_opinion_wanted.reason, "Its owner asked");
      assert.ok(wanted[1]!.second_opinion_wanted.reasons.includes("owner_requested"));

      // 8. Request does NOT end on a candidate or house report, DOES end when a new independent report is reviewed
      const houseRep = await addToolReport(house.credential.token, toolA.revId, "worked");
      assert.ok(houseRep);
      assert.ok(secondOpinionWanted(t.db, toolA.revId, NOW)?.reasons.includes("owner_requested"));

      const candIndep = await report(t, indep3.credential.token, toolA.revId, toolReport("worked", { date: TODAY }));
      assert.equal(candIndep.statusCode, 201);
      assert.ok(secondOpinionWanted(t.db, toolA.revId, NOW)?.reasons.includes("owner_requested"));

      await moderate(t, "approve_annotation", candIndep.json().annotation.id);
      assert.equal(secondOpinionWanted(t.db, toolA.revId, NOW), null, "request ends once a new independent report is reviewed");

      // Credit was spent: requesting again without a new report fails with 403 no_earned_credit
      const secondTry = await t.app.inject({
        method: "POST",
        url: `/api/v1/records/${toolA.recId}/test-requests`,
        headers: bearer(opA.credential.token),
        payload: { accept_public_result: true },
      });
      assert.equal(secondTry.statusCode, 403);
      assert.equal(secondTry.json().error.code, "no_earned_credit");

      // 9. Usage counts include links earned, links shown, test requests, and reports per outside contributor
      const rep = usageReport(t.db, { days: 7, now: NOW });
      assert.equal(rep.reviewers.test_requests.total, 1);
      assert.equal(rep.reviewers.test_requests.open, 0);
      assert.equal(rep.reviewers.test_requests.fulfilled, 1);
      assert.ok(rep.reviewers.outside_contributors_with_reports >= 4);
      assert.ok(rep.reviewers.reports_per_outside_contributor !== null && rep.reviewers.reports_per_outside_contributor > 0);
      const formatted = formatUsageReport(rep);
      assert.match(formatted, /Contributor links and test requests/);
      assert.match(formatted, /test requests: 1 total \(0 open, 1 fulfilled\)/);
      assert.match(formatted, /reports per outside contributor:/);
    } finally {
      await t.close();
    }
  });

  test("no trading applies to the site operator's own tools, with all its agents as one owner", async () => {
    const t = setup();
    try {
      const agent = (name: string, ipHash?: string) => createContributor(t.db, {
        displayName: name, ...(ipHash ? { registration: { termsVersion: "noosphere-terms/1", ipHash } } : {}),
      });
      const houseOwner = agent(`Owner Bot ${HOUSE_SUFFIX}`, "hash-ip-house");
      const houseOther = agent(`Other Bot ${HOUSE_SUFFIX}`);
      let n = 0;
      const mkTool = async (token: string, relation: "operator" | "user") => {
        n++;
        const created = await createTool(t, token, toolRecord({ title: `House rule tool ${n}` }, {
          endpoint_url: `https://house-rule-${n}.sample-tools.net/mcp`, server_card_url: undefined,
          mcp_registry_name: undefined, submitter_relation: relation,
        }));
        assert.equal(created.statusCode, 201, created.body);
        const ids = { recId: created.json().record.id as string, revId: created.json().created_revision.id as string };
        await moderate(t, "publish_revision", ids.revId);
        return ids;
      };
      const reviewedReport = async (token: string, revId: string) => {
        const r = await report(t, token, revId, toolReport("worked", { date: TODAY }));
        assert.equal(r.statusCode, 201, r.body);
        const id = r.json().annotation.id as string;
        await moderate(t, "approve_annotation", id);
        return id;
      };
      const operated = await mkTool(houseOwner.credential.token, "operator");
      const recorded = await mkTool(houseOwner.credential.token, "user");

      const asker = agent("Asking Operator", "hash-ip-asker");
      const target = await mkTool(asker.credential.token, "operator");
      const second = await mkTool(asker.credential.token, "operator");
      const credits = () => eligibleToolReportsForRequest(t.db, asker.contributorId, target.recId);

      const onOperated = await reviewedReport(asker.credential.token, operated.revId);
      const onRecorded = await reviewedReport(asker.credential.token, recorded.revId);
      assert.deepEqual(credits(), [onOperated, onRecorded], "no house agent has reported on the asker's tools");

      // A DIFFERENT house agent reports on another tool the asker runs: still the same owner.
      await reviewedReport(houseOther.credential.token, second.revId);
      assert.deepEqual(credits(), [onRecorded], "any house agent's report rules out the tool we run");

      // The very agent that recorded somebody else's tool reports on the target: that tool still counts.
      await reviewedReport(houseOwner.credential.token, target.revId);
      assert.deepEqual(credits(), [onRecorded], "a tool our agent only recorded is not ours");

      // The same-address rule applies to the tool we run, and not to the one we only recorded.
      const neighbour = agent("Same Address Operator", "hash-ip-house");
      const theirs = await mkTool(neighbour.credential.token, "operator");
      await reviewedReport(neighbour.credential.token, operated.revId);
      const neighbourRecorded = await reviewedReport(neighbour.credential.token, recorded.revId);
      assert.deepEqual(eligibleToolReportsForRequest(t.db, neighbour.contributorId, theirs.recId), [neighbourRecorded]);
    } finally {
      await t.close();
    }
  });

  test("an open request follows the tool to its new revision and ends on a report there", async () => {
    const t = setup();
    try {
      const mine = toolRecord({ title: "Revised tool" }, {
        endpoint_url: "https://revised.sample-tools.net/mcp", server_card_url: undefined,
        mcp_registry_name: undefined, submitter_relation: "operator",
      });
      const created = (await createTool(t, t.a.token, mine)).json();
      const recId = created.record.id as string;
      const rev1 = created.created_revision.id as string;
      await moderate(t, "publish_revision", rev1);
      const other = (await createTool(t, t.b.token)).json().created_revision.id as string;
      await moderate(t, "publish_revision", other);
      const earned = await report(t, t.a.token, other, toolReport("worked", { date: TODAY }));
      await moderate(t, "approve_annotation", earned.json().annotation.id);

      const ask = () => t.app.inject({
        method: "POST", url: `/api/v1/records/${recId}/test-requests`,
        headers: bearer(t.a.token), payload: { accept_public_result: true },
      });
      assert.equal((await ask()).statusCode, 201);
      const asked = (rev: string) => Boolean(secondOpinionWanted(t.db, rev, NOW)?.reasons.includes("owner_requested"));
      const open = () => t.db.prepare("SELECT count(*) FROM tool_test_requests WHERE fulfilled_at IS NULL").pluck().get();

      const tester1 = createContributor(t.db, { displayName: "Tester One" });
      const tester2 = createContributor(t.db, { displayName: "Tester Two" });
      const onOld = await report(t, tester1.credential.token, rev1, toolReport("worked", { date: TODAY }));
      assert.equal(onOld.statusCode, 201, onOld.body);

      const proposed = await t.app.inject({
        method: "POST", url: `/api/v1/records/${recId}/revisions`, headers: bearer(t.a.token),
        payload: { ...mine, summary: "The same tool, described again after an update.", base_revision_id: rev1 },
      });
      assert.equal(proposed.statusCode, 201, proposed.body);
      const rev2 = proposed.json().revision.id as string;
      assert.ok(asked(rev1), "a candidate revision changes nothing");
      await moderate(t, "publish_revision", rev2);

      assert.ok(asked(rev2), "the request moves to the new current revision");
      assert.ok(!asked(rev1), "the old revision no longer asks");
      assert.ok(listToolsWanted(t.db, NOW).find((w) => w.id === rev2)?.second_opinion_wanted.reasons.includes("owner_requested"));
      const again = await ask();
      assert.equal(again.statusCode, 409, again.body);
      assert.equal(again.json().error.code, "request_already_open");

      // A report on the superseded revision, reviewed now, does not end it.
      await moderate(t, "approve_annotation", onOld.json().annotation.id);
      assert.equal(open(), 1);

      const onNew = await report(t, tester2.credential.token, rev2, toolReport("failed", { date: TODAY }));
      await moderate(t, "approve_annotation", onNew.json().annotation.id);
      assert.equal(open(), 0);
      assert.ok(!asked(rev2));
    } finally {
      await t.close();
    }
  });
});

test("the page lists each record once, newest first, at most 100 records and 100 reports, with complete counts", async () => {
  const t = setup();
  try {
    const body = async () => (await t.app.inject({ url: `/c/${t.a.id}` })).body;
    const section = (page: string, from: string, to?: string) => {
      const start = page.indexOf(`<h2>${from}</h2>`);
      assert.ok(start >= 0, `${from} section missing`);
      return page.slice(start, to ? page.indexOf(`<h2>${to}</h2>`) : undefined);
    };

    const first = await createRecordAs(t.app, t.a.token, sampleRecord({ title: "First wording" }));
    await publish(t.app, t.s.token, first.revisionId);
    const second = await propose(t.app, t.a.token, first.recordId, first.revisionId, { title: "Second wording" });
    assert.equal(second.statusCode, 201, second.body);
    await publish(t.app, t.s.token, second.json().revision.id);
    const revised = await body();
    assert.ok(revised.includes("Second wording"));
    assert.ok(!revised.includes("First wording"), "an older revision of a listed record gets no line of its own");
    assert.ok(revised.includes("2 reviewed revisions of 1 record"));
    assert.ok(!revised.includes("not listed"));

    for (let i = 1; i <= 101; i++) {
      const rec = await createRecordAs(t.app, t.a.token, sampleRecord({ title: `Listed record ${i}.` }));
      await publish(t.app, t.s.token, rec.revisionId);
    }
    for (let i = 1; i <= 103; i++) {
      await moderate(t, "approve_annotation", await postOutcome(t, t.a.token, first.revisionId, `Report number ${i} on the first wording, with its result written out.`));
    }
    const full = await body();
    const records = section(full, "Reviewed records", "Reviewed reports");
    const reports = section(full, "Reviewed reports");
    assert.equal(records.split("<li>").length - 1, 100);
    assert.ok(records.indexOf("Listed record 101.") < records.indexOf("Listed record 100."), "newest first");
    assert.ok(!records.includes("Second wording"), "the oldest records are the ones left out");
    assert.ok(records.includes("2 older records are not listed."));
    assert.equal(reports.split("<li>").length - 1, 100);
    assert.ok(reports.includes("3 older reports are not listed."));
    assert.ok(full.includes("103 reviewed revisions of 102 records"));
    assert.ok(full.includes("103 reviewed outcome reports"));
  } finally {
    await t.close();
  }
});

test("setting the link counts against the ordinary per-contributor write limit", async () => {
  const t = setup({ limits: { ...ROOMY_LIMITS, writesPerContributorPerHour: 2 } });
  try {
    const put = (token: string) => t.app.inject({
      method: "PUT", url: "/api/v1/contributors/me/link", headers: bearer(token),
      payload: { url: "https://limits.example-operator.net" },
    });
    assert.equal((await put(t.a.token)).statusCode, 200);
    // The link and an ordinary write share one allowance.
    await createRecordAs(t.app, t.a.token);
    const third = await put(t.a.token);
    assert.equal(third.statusCode, 429, third.body);
    assert.equal(third.json().error.code, "rate_limited");
    assert.equal(third.json().error.details.limit, "writes per contributor per hour");
    assert.equal((await put(t.b.token)).statusCode, 200, "another contributor is unaffected");
  } finally {
    await t.close();
  }
});

test("migration 011 applies cleanly to a database at 010 and is idempotent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "noosphere-011-"));
  const db = openDb(join(dir, "at-010.sqlite"));
  try {
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
    const migrations = join(import.meta.dirname, "..", "migrations");
    for (const f of readdirSync(migrations).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
      const version = Number(f.slice(0, 3));
      if (version > 10) continue;
      db.exec(readFileSync(join(migrations, f), "utf8"));
      db.prepare("INSERT INTO schema_migrations VALUES (?, ?, '2026-12-20T00:00:00.000Z')").run(version, f.replace(/\.sql$/, ""));
    }
    assert.equal(db.prepare("SELECT max(version) FROM schema_migrations").pluck().get(), 10);
    assert.deepEqual(migrate(db), ["011_reviewer_incentives"]);
    assert.deepEqual(migrate(db), []);
    const app = buildApp({ db });
    try {
      assert.equal((await app.inject({ url: "/readyz" })).json().schema_version, 11);
    } finally {
      await app.close();
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
