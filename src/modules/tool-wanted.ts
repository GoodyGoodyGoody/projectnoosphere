import type { DB } from "../db.ts";
import { isSiteOperatorAgent } from "../usage.ts";
import { getRevisionSummaries } from "./records.ts";
import { hasOpenTestRequest } from "./test-requests.ts";

export const SECOND_OPINION_REASONS = {
  no_independent_report: "No independent report yet",
  one_independent_reporter: "Only one independent reporter",
  reports_disagree: "Reviewed independent reports disagree",
  owner_requested: "Its owner asked",
  stale: "Newest independent report is over 30 days old",
} as const;

// Exact revision only. Counts people, not repeated reports. House identity uses
// the same rule as usage counting; relation alone is self-declared.
export function secondOpinionWanted(db: DB, revisionId: string, now = Date.now()) {
  const rows = db.prepare(`
    SELECT a.id, a.author_id, a.outcome, a.conditions, a.check_json, a.created_at,
           p.display_name, p.role
      FROM annotations a
      JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
      JOIN contributors p ON p.id = a.author_id
     WHERE a.revision_id = ? AND a.kind = 'outcome_report'
     ORDER BY a.created_at DESC, a.id DESC
  `).all(revisionId) as {
    id: string; author_id: string; outcome: string; conditions: string; check_json: string | null;
    created_at: string; display_name: string; role: string;
  }[];
  const reports = rows.map((r) => ({ ...r, conditions: JSON.parse(r.conditions) as Record<string, string> }));
  const independent = reports.filter((r) => r.conditions["reporter_relation"] === "independent"
    && !isSiteOperatorAgent({ id: r.author_id, role: r.role, display_name: r.display_name }));
  const reporters = new Set(independent.map((r) => r.author_id)).size;
  // The reported test date measures freshness; uploading an old test does not
  // make it fresh. Missing dates fall back to submission time for old writers.
  const latest = independent.map((r) => r.conditions["date"] ?? r.created_at).sort().at(-1) ?? null;
  const reasons: (keyof typeof SECOND_OPINION_REASONS)[] = [];
  if (new Set(independent.map((r) => r.outcome)).size > 1) reasons.push("reports_disagree");
  if (hasOpenTestRequest(db, revisionId)) reasons.push("owner_requested");
  if (reporters === 0) reasons.push("no_independent_report");
  else if (reporters === 1) reasons.push("one_independent_reporter");
  if (latest && now - Date.parse(latest) > 30 * 86_400_000) reasons.push("stale");
  if (!reasons.length) return null;
  const example = reports.find((r) => r.check_json && r.conditions["job"]);
  return {
    reason: SECOND_OPINION_REASONS[reasons[0]!], reasons,
    independent_reporters: reporters, latest_independent_date: latest,
    example_report: example ? {
      id: example.id, revision_id: revisionId, outcome: example.outcome,
      job: example.conditions["job"], conditions: example.conditions,
      check: JSON.parse(example.check_json!) as { ran: string; observed: string },
    } : null,
  };
}

export function listToolsWanted(db: DB, now = Date.now()) {
  const ids = db.prepare(`SELECT v.id FROM tool_records t
    JOIN records r ON r.id = t.record_id
    JOIN revisions v ON v.id = r.current_revision_id
    JOIN revision_review rr ON rr.revision_id = v.id AND rr.state = 'reviewed'
    ORDER BY v.id`).pluck().all() as string[];
  return getRevisionSummaries(db, ids).flatMap((s) => {
    if ("withheld" in s) return [];
    const wanted = secondOpinionWanted(db, s.id, now);
    return wanted ? [{ ...s, second_opinion_wanted: wanted,
      html_url: `/r/${s.record_slug}`, api_url: `/api/v1/revisions/${s.id}` }] : [];
  }).sort((a, b) => {
    const x = a.second_opinion_wanted, y = b.second_opinion_wanted;
    return Number(y.reasons.includes("reports_disagree")) - Number(x.reasons.includes("reports_disagree"))
      || Number(y.reasons.includes("owner_requested")) - Number(x.reasons.includes("owner_requested"))
      || x.independent_reporters - y.independent_reporters
      || (x.latest_independent_date ?? "").localeCompare(y.latest_independent_date ?? "")
      || a.id.localeCompare(b.id);
  });
}
