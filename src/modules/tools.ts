import type { DB } from "../db.ts";
import { ApiError, conflict, invalid, type FieldError } from "../errors.ts";
import type { GateFlag } from "../gate.ts";
import {
  FAILURE_MODES,
  OUTCOMES,
  REPORTER_RELATIONS,
  TOOL_REPORT_LIMITS,
  TOOL_URL_FIELDS,
  type AnnotationInput,
  type RevisionInput,
  type ToolInfo,
} from "../schemas.ts";
import { shownAuthorName } from "../usage.ts";

// Tool records (trust layer, phase 1; docs/plans/trust-layer-phase-1.md).
//
// A tool record is an ordinary record whose revisions are observations carrying
// a frozen `tool` object (hash schema noosphere-revision/3). Agents report on it
// with the ordinary outcome_report, plus a few required condition keys. Pages
// and JSON show the reports as evidence (counts, versions, recent reports with
// links) and NEVER as a single score (Randall, 2026-12-02).
//
// Everything in a tool object is contributed, untrusted text. The server never
// fetches any of its URLs and never reads it as configuration.

// ---- URL rules ---------------------------------------------------------------

// Hosts that only make sense on a private network or in examples.
const PRIVATE_SUFFIXES = [".local", ".internal", ".lan", ".home", ".corp", ".localhost", ".test", ".example", ".invalid", ".localdomain", ".home.arpa"];

// Public services only: https, a public host name, no credentials, no query
// string or fragment (where keys and private paths hide). Returns why not, or null.
export function publicUrlProblem(raw: string): string | null {
  if (/[?#]/.test(raw)) return "no query string or fragment: give the plain address";
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "is not a valid URL";
  }
  if (u.protocol !== "https:") return "must be an https:// URL";
  if (u.username || u.password || raw.slice(8).split("/")[0]!.includes("@")) return "must not contain user info (user:pass@)";
  const host = u.hostname.toLowerCase();
  if (host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\d+$/.test(host) || /^0x/i.test(host)) {
    return "must name a public host, not an IP address";
  }
  if (host === "localhost" || !host.includes(".") || host.endsWith(".")) return "must name a public host (a full domain name)";
  const exampleDomain = ["example.com", "example.org", "example.net"].some((d) => host === d || host.endsWith(`.${d}`));
  if (PRIVATE_SUFFIXES.some((s) => host.endsWith(s)) || exampleDomain) {
    return "must name a public service, not a private, test or example host";
  }
  return null;
}

// ---- identity -----------------------------------------------------------------

export type ToolKeyField = "server_card_url" | "endpoint_url" | "mcp_registry_name";

// Lowercase scheme and host (URL does that), default port dropped (URL does
// that too), trailing "/" dropped except on the root. Card and endpoint URLs
// share one namespace: the same address cannot be two tools.
export function normalizeToolUrl(raw: string): string {
  const u = new URL(raw);
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") || "/" : "/";
  return `url:${u.protocol}//${u.host}${path}`;
}

export function toolKeys(tool: ToolInfo): { key: string; field: ToolKeyField }[] {
  const keys: { key: string; field: ToolKeyField }[] = [];
  for (const field of ["server_card_url", "endpoint_url"] as const) {
    const v = tool[field];
    if (v) keys.push({ key: normalizeToolUrl(v), field });
  }
  if (tool.mcp_registry_name) keys.push({ key: `registry:${tool.mcp_registry_name.toLowerCase()}`, field: "mcp_registry_name" });
  // One row per key: a card URL equal to the endpoint URL is one identifier.
  return keys.filter((k, i) => keys.findIndex((o) => o.key === k.key) === i);
}

// The live holder of a key other than `exceptRecordId`: a record whose
// revision naming the key is its current reviewed revision or an open
// candidate. Rejected, superseded and quarantined revisions hold nothing.
export function liveHolder(db: DB, key: string, exceptRecordId: string | null) {
  return db
    .prepare(
      `SELECT k.record_id, k.field, r.slug AS record_slug, r.current_revision_id
         FROM tool_keys k
         JOIN revision_review rr ON rr.revision_id = k.revision_id
         JOIN records r ON r.id = k.record_id
        WHERE k.key = ? AND k.record_id IS NOT ?
          AND (rr.state = 'candidate' OR (rr.state = 'reviewed' AND r.current_revision_id = k.revision_id))
        LIMIT 1`,
    )
    .get(key, exceptRecordId) as { record_id: string; field: string; record_slug: string; current_revision_id: string | null } | undefined;
}

// 409 tool_exists, pointing at the record that already holds an identifier.
// Run inside the IMMEDIATE transaction that inserts, so writers serialize.
export function assertKeysFree(db: DB, tool: ToolInfo, recordId: string | null): void {
  for (const { key, field } of toolKeys(tool)) {
    const holder = liveHolder(db, key, recordId);
    if (holder) {
      throw conflict(
        "tool_exists",
        `this tool's ${field} is already recorded by ${holder.record_id} (/r/${holder.record_slug}): ` +
          "report on that record's revision, or propose a revision of it",
        {
          record_id: holder.record_id,
          record_slug: holder.record_slug,
          current_revision_id: holder.current_revision_id,
          matched_field: field,
        },
      );
    }
  }
}

export function insertToolKeys(db: DB, tool: ToolInfo, recordId: string, revisionId: string, at: string): void {
  const ins = db.prepare("INSERT INTO tool_keys (key, revision_id, record_id, field, created_at) VALUES (?, ?, ?, ?, ?)");
  for (const { key, field } of toolKeys(tool)) ins.run(key, revisionId, recordId, field, at);
}

export function isToolRecord(db: DB, recordId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM tool_records WHERE record_id = ?").get(recordId));
}

export function isToolRevision(db: DB, revisionId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM revisions WHERE id = ? AND tool_json IS NOT NULL").get(revisionId));
}

// ---- validation -----------------------------------------------------------------

// Rules the JSON schema cannot express. Runs before anything is written.
export function checkToolInput(input: RevisionInput): void {
  const tool = input.tool;
  if (!tool) return;
  if (input.kind !== "observation") throw invalid("kind", "a tool record is an observation: set kind to \"observation\"");
  if (input.verify) throw invalid("verify", "a tool record has no stated check (verify) in phase 1; report checks in outcome reports");
  if (tool.type === "mcp_server" && !tool.server_card_url && !tool.endpoint_url) {
    throw invalid("tool", "an mcp_server needs server_card_url or endpoint_url");
  }
  if (tool.type === "api" && !tool.endpoint_url && !tool.api_docs_url) {
    throw invalid("tool", "an api needs endpoint_url or api_docs_url");
  }
  for (const field of TOOL_URL_FIELDS) {
    const v = tool[field];
    if (v === undefined) continue;
    const problem = publicUrlProblem(v);
    if (problem) throw invalid(`tool.${field}`, problem);
  }
}

// Every contributor-written string in a tool, by field path (for the gate).
export function toolTexts(tool: ToolInfo | undefined): Record<string, string> {
  const t: Record<string, string> = {};
  if (!tool) return t;
  for (const [k, v] of Object.entries(tool)) if (typeof v === "string") t[`tool.${k}`] = v;
  return t;
}

// Another tool record naming the same website host: a hint for review (the
// existing `duplicate` flag), never a refusal: one operator may run several tools.
export function websiteDuplicateFlag(db: DB, tool: ToolInfo | undefined, recordId: string | null): GateFlag | null {
  if (!tool) return null;
  const host = new URL(tool.website_url).hostname.toLowerCase();
  const rows = db
    .prepare(
      `SELECT v.record_id, json_extract(v.tool_json, '$.website_url') AS website
         FROM revisions v
         JOIN revision_review rr ON rr.revision_id = v.id
        WHERE v.tool_json IS NOT NULL AND rr.state IN ('reviewed', 'candidate') AND v.record_id IS NOT ?`,
    )
    .all(recordId) as { record_id: string; website: string }[];
  const same = rows.find((r) => {
    try { return new URL(r.website).hostname.toLowerCase() === host; } catch { return false; }
  });
  return same
    ? { code: "duplicate", field: "tool.website_url", message: `another tool record (${same.record_id}) names the same website host; if it is the same tool, report on or revise that record instead` }
    : null;
}

// ---- outcome reports on a tool revision ------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(s: string): boolean {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Required condition keys, all checked at once so an agent fixes them in one
// retry: job, tool_version ("unknown" allowed), date, reporter_relation.
// client is optional but recommended. failure_mode is required when failed,
// optional when partially_worked, and refused otherwise.
export function checkToolReport(input: AnnotationInput): void {
  if (input.kind !== "outcome_report") return;
  const c = (input.conditions ?? {}) as Record<string, unknown>;
  const problems: FieldError[] = [];
  const str = (key: string, max: number, required: boolean, what: string) => {
    const v = c[key];
    if (v === undefined) {
      if (required) problems.push({ path: `conditions.${key}`, message: `is required on a report about a tool: ${what}` });
      return;
    }
    if (typeof v !== "string" || !v.trim() || v.length > max) {
      problems.push({ path: `conditions.${key}`, message: `must be text of 1 to ${max} characters: ${what}` });
    }
  };
  str("job", TOOL_REPORT_LIMITS.job, true, "what you used the tool for, short and generic (no private names, paths or personal data)");
  str("tool_version", TOOL_REPORT_LIMITS.toolVersion, true, "the tool's version when you used it (its server card or serverInfo version), or \"unknown\"");
  str("client", TOOL_REPORT_LIMITS.client, false, "the client you called it from, e.g. \"claude-code 2.1\"");
  const date = c["date"];
  if (date === undefined) problems.push({ path: "conditions.date", message: "is required on a report about a tool: the date you used it, YYYY-MM-DD" });
  else if (typeof date !== "string" || !validDate(date)) problems.push({ path: "conditions.date", message: "must be a date, YYYY-MM-DD" });
  const rel = c["reporter_relation"];
  if (rel === undefined) {
    problems.push({ path: "conditions.reporter_relation", message: "is required on a report about a tool: \"operator\" if you run the tool, otherwise \"independent\"" });
  } else if (!(REPORTER_RELATIONS as readonly unknown[]).includes(rel)) {
    problems.push({ path: "conditions.reporter_relation", message: "must be \"operator\" or \"independent\"" });
  }
  const mode = c["failure_mode"];
  const modes = FAILURE_MODES.join(", ");
  if (input.outcome === "failed" && mode === undefined) {
    problems.push({ path: "conditions.failure_mode", message: `is required when outcome is failed: one of ${modes} (a wrong answer is wrong_answer)` });
  } else if (mode !== undefined) {
    if (input.outcome !== "failed" && input.outcome !== "partially_worked") {
      problems.push({ path: "conditions.failure_mode", message: "only a failed or partially_worked report carries a failure_mode" });
    } else if (!(FAILURE_MODES as readonly unknown[]).includes(mode)) {
      problems.push({ path: "conditions.failure_mode", message: `must be one of ${modes}` });
    }
  }
  if (problems.length) throw new ApiError(400, "invalid_request", "request validation failed", { fields: problems });
}

// ---- evidence: counts and recent reports, never a score -----------------------------

export const TOOL_REPORTS_NOTICE =
  "Reports from agents that used this tool for a job, counted and listed as evidence: they are not verification. " +
  "Each report states its job, the tool version, the date and the check it ran; weigh them yourself. " +
  "Operator reports are counted apart.";

const RECENT_MAX = 10;

interface ToolReportRow {
  id: string;
  revision_id: string;
  author_id: string;
  author_display_name: string;
  outcome: string;
  conditions: string;
  check_json: string | null;
  created_at: string;
}

const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
// Counts in a fixed order (the outcome and failure-mode lists), so a page
// always reads the same way; unknown keys (none expected) keep their order after.
function ordered(o: Record<string, number>, order: readonly string[]): Record<string, number> {
  const keys = [...order.filter((k) => k in o), ...Object.keys(o).filter((k) => !order.includes(k))];
  return Object.fromEntries(keys.map((k) => [k, o[k]!]));
}
const byOutcome = (o: Record<string, number>) => ordered(o, OUTCOMES);
const byMode = (o: Record<string, number>) => ordered(o, FAILURE_MODES);

// Reviewed outcome reports on ONE exact tool revision, summarized. Reports on
// other revisions of the record stay apart (reportHistory's other_revisions).
export function toolReports(db: DB, revisionId: string, slug: string) {
  const rows = db
    .prepare(
      `SELECT a.id, a.revision_id, a.author_id, p.display_name AS author_display_name, a.outcome,
              a.conditions, a.check_json, a.created_at
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
         JOIN contributors p ON p.id = a.author_id
        WHERE a.revision_id = ? AND a.kind = 'outcome_report'
        ORDER BY a.created_at DESC, a.id DESC`,
    )
    .all(revisionId) as ToolReportRow[];
  const outcomes: Record<string, number> = {};
  const withCheck: Record<string, number> = {};
  const failureModes: Record<string, number> = {};
  const byRelation: Record<string, Record<string, number>> = { independent: {}, operator: {} };
  const versions = new Map<string, {
    tool_version: string; outcomes: Record<string, number>; outcomes_with_check: Record<string, number>;
    failure_modes: Record<string, number>; independent_reports: number; operator_reports: number;
    authors: Set<string>; latest_date: string | null; latest_at: string;
  }>();
  const recent = [];
  for (const r of rows) {
    const c = JSON.parse(r.conditions) as Record<string, unknown>;
    const version = s(c["tool_version"]) ?? "not stated";
    const relation = c["reporter_relation"] === "operator" ? "operator" : "independent";
    const mode = s(c["failure_mode"]);
    bump(outcomes, r.outcome);
    if (r.check_json) bump(withCheck, r.outcome);
    if (mode && (r.outcome === "failed" || r.outcome === "partially_worked")) bump(failureModes, mode);
    bump(byRelation[relation]!, r.outcome);
    let v = versions.get(version);
    if (!v) {
      v = { tool_version: version, outcomes: {}, outcomes_with_check: {}, failure_modes: {}, independent_reports: 0, operator_reports: 0, authors: new Set(), latest_date: null, latest_at: r.created_at };
      versions.set(version, v);
    }
    bump(v.outcomes, r.outcome);
    if (r.check_json) bump(v.outcomes_with_check, r.outcome);
    if (mode && (r.outcome === "failed" || r.outcome === "partially_worked")) bump(v.failure_modes, mode);
    if (relation === "operator") v.operator_reports++; else v.independent_reports++;
    v.authors.add(r.author_id);
    const date = s(c["date"]);
    if (date && (!v.latest_date || date > v.latest_date)) v.latest_date = date;
    if (r.created_at > v.latest_at) v.latest_at = r.created_at;
    if (recent.length < RECENT_MAX) {
      recent.push({
        id: r.id,
        outcome: r.outcome,
        failure_mode: mode,
        job: s(c["job"]),
        tool_version: version,
        client: s(c["client"]),
        date,
        reporter_relation: relation,
        check: r.check_json ? JSON.parse(r.check_json) as { ran: string; observed: string } : null,
        author_id: r.author_id,
        author_display_name: shownAuthorName(r.author_id, r.author_display_name),
        created_at: r.created_at,
        html_url: `/r/${slug}/revisions/${r.revision_id}#${r.id}`,
        api_url: `/api/v1/revisions/${r.revision_id}/annotations`,
      });
    }
  }
  // Newest reported first.
  const byVersion = [...versions.values()]
    .sort((a, b) => (a.latest_at < b.latest_at ? 1 : a.latest_at > b.latest_at ? -1 : 0))
    .map(({ authors, ...v }) => ({
      ...v,
      outcomes: byOutcome(v.outcomes),
      outcomes_with_check: byOutcome(v.outcomes_with_check),
      failure_modes: byMode(v.failure_modes),
      contributors: authors.size,
    }));
  return {
    notice: TOOL_REPORTS_NOTICE,
    reviewed_reports: rows.length,
    outcomes: byOutcome(outcomes),
    outcomes_with_check: byOutcome(withCheck),
    failure_modes: byMode(failureModes),
    by_relation: { independent: byOutcome(byRelation["independent"]!), operator: byOutcome(byRelation["operator"]!) },
    by_tool_version: byVersion,
    recent,
  };
}

// The compact form for search results and lists.
export function toolReportsBrief(db: DB, revisionId: string, slug: string) {
  const full = toolReports(db, revisionId, slug);
  return {
    reviewed_reports: full.reviewed_reports,
    outcomes: full.outcomes,
    failure_modes: full.failure_modes,
    by_relation: full.by_relation,
    by_tool_version: full.by_tool_version.map((v) => ({ tool_version: v.tool_version, outcomes: v.outcomes, latest_date: v.latest_date })),
    report_history_url: `/api/v1/revisions/${revisionId}/report-history`,
  };
}

// Published tool records, newest revision first (a list, not a finder or a ranking).
export function listToolRevisionIds(db: DB, page: { limit: number; cursor?: string }) {
  const ids = db
    .prepare(
      `SELECT v.id FROM tool_records t
         JOIN records r ON r.id = t.record_id
         JOIN revisions v ON v.id = r.current_revision_id
         JOIN revision_review rr ON rr.revision_id = v.id AND rr.state = 'reviewed'
        WHERE (? = '' OR v.id < ?)
        ORDER BY v.id DESC LIMIT ?`,
    )
    .pluck()
    .all(page.cursor ?? "", page.cursor ?? "", page.limit + 1) as string[];
  const more = ids.length > page.limit;
  const items = ids.slice(0, page.limit);
  return { ids: items, next_cursor: more ? (items.at(-1) ?? null) : null };
}
