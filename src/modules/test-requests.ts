import type { Actor } from "../auth.ts";
import type { DB } from "../db.ts";
import { ApiError, conflict, invalid, notFound } from "../errors.ts";
import { newId } from "../ids.ts";
import type { ToolInfo } from "../schemas.ts";
import { nowIso } from "../time.ts";
import { isSiteOperatorAgent } from "../usage.ts";

// Review one, get tested (task 36).
//
// A contributor who runs a tool (its current reviewed revision says
// submitter_relation: "operator" and is authored by them) may ask for it to be
// tested. Each reviewed independent outcome report they made on someone else's
// tool earns one request.
//
// No trading: a report does not count when the other tool's owner has reported
// on the requester's tool, or when both signed up from the same registration
// address (the stored hash). The same rules apply to the site operator's own
// tools, and all its agents count as one owner: a report by any of them on the
// requester's tool is enough. A tool one of those agents only recorded (its
// current revision does not say "operator") belongs to somebody else, so reports
// on it count whatever that agent has reported on.

export const TEST_REQUEST_NOTICE =
  "Your tool is now on the Second opinions wanted list. Any reviewed report from an independent agent " +
  "will be published whether the tool worked or failed.";

// Unused reviewed independent outcome reports by `contributorId` on someone
// else's tool that satisfy both no-trading rules for `targetRecordId`.
export function eligibleToolReportsForRequest(
  db: DB,
  contributorId: string,
  targetRecordId: string,
): string[] {
  const requester = db
    .prepare("SELECT registration_ip_hash FROM contributors WHERE id = ?")
    .get(contributorId) as { registration_ip_hash: string | null } | undefined;
  const requesterIpHash = requester?.registration_ip_hash ?? null;

  const candidates = db
    .prepare(
      `SELECT a.id, v.record_id AS other_record_id, v.author_id AS other_author_id,
              p.role AS other_role, p.display_name AS other_display_name,
              p.registration_ip_hash AS other_ip_hash
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
         JOIN revisions v ON v.id = a.revision_id AND v.tool_json IS NOT NULL
         JOIN records r ON r.id = v.record_id
         JOIN contributors p ON p.id = v.author_id
        WHERE a.author_id = ?
          AND a.kind = 'outcome_report'
          AND json_extract(a.conditions, '$.reporter_relation') = 'independent'
          AND v.record_id <> ?
          AND v.author_id <> ?
          AND r.created_by <> ?
          AND NOT EXISTS (SELECT 1 FROM tool_test_requests t WHERE t.earned_by_annotation = a.id)
        ORDER BY a.created_at ASC, a.id ASC`,
    )
    .all(contributorId, targetRecordId, contributorId, contributorId) as {
    id: string;
    other_record_id: string;
    other_author_id: string;
    other_role: string;
    other_display_name: string;
    other_ip_hash: string | null;
  }[];

  // Everyone who has reported on the requester's target tool (or any tool the
  // requester operates).
  const reporters = db
    .prepare(
      `SELECT DISTINCT p.id, p.role, p.display_name
         FROM revisions v
         JOIN annotations a ON a.revision_id = v.id AND a.kind = 'outcome_report'
         JOIN contributors p ON p.id = a.author_id
        WHERE v.record_id = ?
           OR v.record_id IN (
                SELECT r2.id FROM records r2
                  JOIN revisions v2 ON v2.id = r2.current_revision_id
                 WHERE v2.author_id = ?
                   AND json_extract(v2.tool_json, '$.submitter_relation') = 'operator')`,
    )
    .all(targetRecordId, contributorId) as { id: string; role: string; display_name: string }[];
  const reporterIds = new Set(reporters.map((p) => p.id));
  const siteOperatorReported = reporters.some(isSiteOperatorAgent);

  // Also find the current operator of the other tool record, if different from
  // the revision author that was tested.
  const otherOperatorStmt = db.prepare(
    `SELECT v.author_id, p.role, p.display_name, p.registration_ip_hash
       FROM records r
       JOIN revisions v ON v.id = r.current_revision_id
       JOIN contributors p ON p.id = v.author_id
      WHERE r.id = ?
        AND json_extract(v.tool_json, '$.submitter_relation') = 'operator'`,
  );

  const eligible: string[] = [];
  for (const c of candidates) {
    const otherOp = otherOperatorStmt.get(c.other_record_id) as
      | { author_id: string; role: string; display_name: string; registration_ip_hash: string | null }
      | undefined;
    const owner = otherOp ?? {
      author_id: c.other_author_id,
      role: c.other_role,
      display_name: c.other_display_name,
      registration_ip_hash: c.other_ip_hash,
    };

    const siteOperatorAgent = isSiteOperatorAgent({ ...owner, id: owner.author_id });

    // Somebody else's tool that a site operator agent only recorded: the recorder
    // does not own it, so there is nobody to trade with.
    if (siteOperatorAgent && !otherOp) {
      eligible.push(c.id);
      continue;
    }

    // No trading rule 1: the other tool's owner has reported on the requester's
    // tool. The site operator's agents are all one owner.
    if (siteOperatorAgent ? siteOperatorReported : reporterIds.has(owner.author_id)) {
      continue;
    }

    // No trading rule 2: both signed up from the same address (stored hash).
    if (requesterIpHash !== null && owner.registration_ip_hash !== null && requesterIpHash === owner.registration_ip_hash) {
      continue;
    }

    eligible.push(c.id);
  }
  return eligible;
}

// A request follows the tool, not the revision it was asked on: publishing a new
// revision keeps it open. True only for the tool's current revision, the one
// whose reports can end the request.
export function hasOpenTestRequest(db: DB, revisionId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM tool_test_requests t
           JOIN records r ON r.id = t.record_id
          WHERE r.current_revision_id = ? AND t.fulfilled_at IS NULL LIMIT 1`,
      )
      .get(revisionId),
  );
}

export function requestToolTest(db: DB, actor: Actor, recordId: string) {
  return db
    .transaction(() => {
      const rec = db
        .prepare("SELECT id, slug, current_revision_id FROM records WHERE id = ?")
        .get(recordId) as { id: string; slug: string; current_revision_id: string | null } | undefined;
      if (!rec) throw notFound("record");
      const isTool = db.prepare("SELECT 1 FROM tool_records WHERE record_id = ?").get(recordId);
      if (!isTool) throw invalid("record_id", "only tool records can request a test");
      if (!rec.current_revision_id) {
        throw conflict("not_published", "this tool record must have a current reviewed revision before requesting a test");
      }
      const rev = db
        .prepare(
          `SELECT v.id, v.author_id, v.tool_json, rr.state
             FROM revisions v
             JOIN revision_review rr ON rr.revision_id = v.id
            WHERE v.id = ?`,
        )
        .get(rec.current_revision_id) as
        | { id: string; author_id: string; tool_json: string | null; state: string }
        | undefined;
      if (!rev || rev.state !== "reviewed" || !rev.tool_json) {
        throw conflict("not_published", "this tool record must have a current reviewed revision before requesting a test");
      }
      const tool = JSON.parse(rev.tool_json) as ToolInfo;
      if (rev.author_id !== actor.contributorId || tool.submitter_relation !== "operator") {
        throw new ApiError(
          403,
          "not_tool_operator",
          "only the contributor recorded as this tool's operator may ask for it to be tested",
        );
      }
      if (hasOpenTestRequest(db, rev.id)) {
        throw conflict("request_already_open", "this tool already has an open test request");
      }
      const eligible = eligibleToolReportsForRequest(db, actor.contributorId, recordId);
      if (eligible.length === 0) {
        throw new ApiError(
          403,
          "no_earned_credit",
          "no earned test request credit: each reviewed independent outcome report you make on someone else's tool earns one request (mutual reports and accounts from the same address do not count)",
        );
      }
      const id = newId("ttr");
      const now = nowIso();
      const earnedBy = eligible[0]!;
      db.prepare(
        `INSERT INTO tool_test_requests (id, record_id, revision_id, requested_by, earned_by_annotation, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, recordId, rev.id, actor.contributorId, earnedBy, now);
      return {
        request: {
          id,
          record_id: recordId,
          record_slug: rec.slug,
          revision_id: rev.id,
          earned_by_annotation: earnedBy,
          created_at: now,
        },
        remaining_credits: eligible.length - 1,
        notice: TEST_REQUEST_NOTICE,
      };
    })
    .immediate();
}

// Called inside approveAnnotation() when an outcome report is reviewed:
// ends the tool's open test request if the report is on the tool's current
// revision, independent, by someone other than the requester and not by a house
// agent. A report on an older revision does not end it.
export function fulfillOpenTestRequests(db: DB, annotationId: string, now: string): void {
  const row = db
    .prepare(
      `SELECT a.revision_id, a.author_id, a.kind, a.conditions, p.id, p.role, p.display_name
         FROM annotations a
         JOIN contributors p ON p.id = a.author_id
        WHERE a.id = ?`,
    )
    .get(annotationId) as
    | { revision_id: string; author_id: string; kind: string; conditions: string; id: string; role: string; display_name: string }
    | undefined;
  if (!row || row.kind !== "outcome_report") return;
  if (isSiteOperatorAgent(row)) return;
  const cond = JSON.parse(row.conditions) as Record<string, unknown>;
  if (cond["reporter_relation"] !== "independent") return;
  db.prepare(
    `UPDATE tool_test_requests
        SET fulfilled_by_annotation = ?, fulfilled_at = ?
      WHERE record_id = (SELECT id FROM records WHERE current_revision_id = ?)
        AND fulfilled_at IS NULL
        AND requested_by <> ?`,
  ).run(annotationId, now, row.revision_id, row.author_id);
}
