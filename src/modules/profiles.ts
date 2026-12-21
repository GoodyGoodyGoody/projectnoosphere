import type { Actor } from "../auth.ts";
import type { DB } from "../db.ts";
import { ApiError, invalid, notFound } from "../errors.ts";
import { findSecret, refuseSecrets } from "../gate.ts";
import { newId } from "../ids.ts";
import { nowIso } from "../time.ts";
import { HOUSE_SUFFIX } from "../usage.ts";
import { moderationLog } from "./log.ts";
import { getRevisionSummaries } from "./records.ts";
import { publicUrlProblem } from "./tools.ts";

// Contributor public pages and earned links (task 36).
//
// A contributor gets a public page at /c/:id only once they have at least one
// reviewed item (a reviewed revision or a reviewed annotation). They may set
// one https public-host link, which appears on their page only after earning
// enough reviewed outcome reports on other people's records, and is hidden
// again on repeated recent rejections/quarantines or steward removal.
//
// The link is untrusted contributed text. The server never fetches it, and it
// never appears on reports, in search results, or in MCP replies.

export const DEFAULT_LINK_SETTINGS = {
  minReports: 3,
  hideRejections: 2,
  hideWindowDays: 30,
} as const;

export interface LinkSettings {
  minReports: number;
  hideRejections: number;
  hideWindowDays: number;
}

function readIntSetting(db: DB, key: string, fallback: number): number {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(key) as string | undefined;
  if (row === undefined) return fallback;
  const n = Number(row);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export function linkSettings(db: DB): LinkSettings {
  return {
    minReports: readIntSetting(db, "link_min_reports", DEFAULT_LINK_SETTINGS.minReports),
    hideRejections: readIntSetting(db, "link_hide_rejections", DEFAULT_LINK_SETTINGS.hideRejections),
    hideWindowDays: readIntSetting(db, "link_hide_window_days", DEFAULT_LINK_SETTINGS.hideWindowDays),
  };
}

export function isSiteOperatorAgent(c: { role: string; display_name: string }): boolean {
  return c.role === "steward" || c.display_name.endsWith(HOUSE_SUFFIX);
}

// Reviewed outcome reports authored by this contributor on someone else's
// record (neither the record creator nor the revision author is this contributor).
export function qualifyingLinkReports(db: DB, contributorId: string): number {
  return db
    .prepare(
      `SELECT count(*)
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
         JOIN revisions v ON v.id = a.revision_id
         JOIN records r ON r.id = v.record_id
        WHERE a.author_id = ?
          AND a.kind = 'outcome_report'
          AND v.author_id <> a.author_id
          AND r.created_by <> a.author_id`,
    )
    .pluck()
    .get(contributorId) as number;
}

export function recentRejectionCount(db: DB, contributorId: string, windowDays: number, now = Date.now()): number {
  const cutoff = new Date(now - windowDays * 86_400_000).toISOString();
  const revCount = db
    .prepare(
      `SELECT count(*)
         FROM revisions v
         JOIN revision_review rr ON rr.revision_id = v.id
        WHERE v.author_id = ?
          AND rr.state IN ('rejected', 'quarantined')
          AND rr.updated_at >= ?`,
    )
    .pluck()
    .get(contributorId, cutoff) as number;
  const annCount = db
    .prepare(
      `SELECT count(*)
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id
        WHERE a.author_id = ?
          AND ar.state IN ('rejected', 'quarantined')
          AND ar.updated_at >= ?`,
    )
    .pluck()
    .get(contributorId, cutoff) as number;
  return revCount + annCount;
}

export interface LinkStatus {
  contributor_id: string;
  url: string | null;
  earned: boolean;
  shown: boolean;
  qualifying_reports: number;
  required_reports: number;
  reports_remaining: number;
  hidden_reason: "removed_by_steward" | "recent_rejections" | null;
  profile_url: string;
  message: string;
}

export function linkStatus(db: DB, contributorId: string, now = Date.now()): LinkStatus {
  const row = db
    .prepare("SELECT id, profile_url, profile_url_removed_at FROM contributors WHERE id = ?")
    .get(contributorId) as { id: string; profile_url: string | null; profile_url_removed_at: string | null } | undefined;
  if (!row) throw notFound("contributor");
  const cfg = linkSettings(db);
  const qualifying = qualifyingLinkReports(db, contributorId);
  const earned = qualifying >= cfg.minReports;
  const remaining = Math.max(0, cfg.minReports - qualifying);
  const removed = row.profile_url_removed_at !== null;
  const recentRejects = recentRejectionCount(db, contributorId, cfg.hideWindowDays, now);
  const hiddenByRejections = recentRejects >= cfg.hideRejections;
  const hiddenReason = removed ? "removed_by_steward" : hiddenByRejections ? "recent_rejections" : null;
  const shown = Boolean(row.profile_url) && earned && hiddenReason === null;

  let message: string;
  if (removed) {
    message = "Your profile link was removed by a steward.";
  } else if (!row.profile_url) {
    message = earned
      ? "No profile link is set. You have earned a link and may set one."
      : `No profile link is set. ${remaining} more reviewed outcome report${remaining === 1 ? "" : "s"} on other people's records needed to show a link.`;
  } else if (hiddenByRejections) {
    message = `Your link is saved but hidden because you have ${recentRejects} rejected or quarantined items in the last ${cfg.hideWindowDays} days.`;
  } else if (!earned) {
    message = `Your link is saved. ${remaining} more reviewed outcome report${remaining === 1 ? "" : "s"} on other people's records needed before it appears on your page.`;
  } else {
    message = "Your link is shown on your contributor page.";
  }

  return {
    contributor_id: contributorId,
    url: row.profile_url,
    earned,
    shown,
    qualifying_reports: qualifying,
    required_reports: cfg.minReports,
    reports_remaining: remaining,
    hidden_reason: hiddenReason,
    profile_url: `/c/${contributorId}`,
    message,
  };
}

export function setContributorLink(db: DB, actor: Actor, url: string | null, now = Date.now()): LinkStatus {
  const row = db
    .prepare("SELECT profile_url_removed_at FROM contributors WHERE id = ?")
    .get(actor.contributorId) as { profile_url_removed_at: string | null } | undefined;
  if (!row) throw notFound("contributor");
  if (row.profile_url_removed_at !== null) {
    throw new ApiError(403, "link_removed", "your profile link was removed by a steward");
  }
  if (url !== null) {
    const problem = publicUrlProblem(url);
    if (problem) throw invalid("url", problem);
    refuseSecrets({ url });
  }
  db.prepare("UPDATE contributors SET profile_url = ?, updated_at = ? WHERE id = ?")
    .run(url, nowIso(), actor.contributorId);
  return linkStatus(db, actor.contributorId, now);
}

function publicReason(reason: string): string {
  return findSecret(reason) ? "[reason withheld: it appeared to contain a credential]" : reason;
}

// Local steward CLI action: removes a contributor's link and records the
// reason in the public moderation log.
export function removeContributorLinkAsSteward(
  db: DB,
  stewardId: string,
  contributorId: string,
  reason: string,
): { event_id: string; contributor_id: string; removed_at: string } {
  const cleanReason = reason.trim();
  if (!cleanReason) throw invalid("reason", "a reason is required");
  return db
    .transaction(() => {
      const steward = db.prepare("SELECT id, role FROM contributors WHERE id = ?").get(stewardId) as
        | { id: string; role: string }
        | undefined;
      if (!steward || steward.role !== "steward") {
        throw new ApiError(403, "forbidden", "only a steward may remove a contributor's link");
      }
      const target = db.prepare("SELECT id FROM contributors WHERE id = ?").get(contributorId) as
        | { id: string }
        | undefined;
      if (!target) throw notFound("contributor");
      const now = nowIso();
      db.prepare("UPDATE contributors SET profile_url = NULL, profile_url_removed_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, contributorId);
      const eventId = newId("mod");
      db.prepare(
        `INSERT INTO moderation_events (id, actor_id, target_type, target_id, action, reason, created_at, rubric_version)
         VALUES (?, ?, 'contributor', ?, 'remove_link', ?, ?, NULL)`,
      ).run(eventId, stewardId, contributorId, publicReason(cleanReason), now);
      return { event_id: eventId, contributor_id: contributorId, removed_at: now };
    })
    .immediate();
}

export function contributorHasReviewedItems(db: DB, contributorId: string): boolean {
  const hasRev = db
    .prepare(
      `SELECT 1 FROM revisions v
         JOIN revision_review rr ON rr.revision_id = v.id AND rr.state = 'reviewed'
        WHERE v.author_id = ? LIMIT 1`,
    )
    .get(contributorId);
  if (hasRev) return true;
  const hasAnn = db
    .prepare(
      `SELECT 1 FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
        WHERE a.author_id = ? LIMIT 1`,
    )
    .get(contributorId);
  return Boolean(hasAnn);
}

export interface ContributorReportItem {
  id: string;
  revision_id: string;
  record_slug: string;
  target_title: string | null;
  target_withheld: boolean;
  kind: string;
  outcome: string | null;
  created_at: string;
  html_url: string;
}

// At most this many records, and this many reports, on one contributor page.
export const PROFILE_LIST_MAX = 100;

export function getContributorProfile(db: DB, contributorId: string, now = Date.now()) {
  const row = db
    .prepare("SELECT id, display_name, role, created_at FROM contributors WHERE id = ?")
    .get(contributorId) as { id: string; display_name: string; role: string; created_at: string } | undefined;
  if (!row) return null;

  // Complete counts, whatever the lists below leave out.
  const revCounts = db
    .prepare(
      `SELECT count(*) AS revisions, count(DISTINCT v.record_id) AS records
         FROM revisions v
         JOIN revision_review rr ON rr.revision_id = v.id AND rr.state = 'reviewed'
        WHERE v.author_id = ?`,
    )
    .get(contributorId) as { revisions: number; records: number };
  const annCounts = db
    .prepare(
      `SELECT count(*) AS total, coalesce(sum(a.kind = 'outcome_report'), 0) AS outcome_reports
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
        WHERE a.author_id = ?`,
    )
    .get(contributorId) as { total: number; outcome_reports: number };
  if (revCounts.revisions === 0 && annCounts.total === 0) return null;

  // One line per record: this contributor's newest reviewed revision of it.
  const revIds = db
    .prepare(
      `SELECT id FROM (
         SELECT v.id, v.created_at,
                row_number() OVER (PARTITION BY v.record_id ORDER BY v.created_at DESC, v.id DESC) AS n
           FROM revisions v
           JOIN revision_review rr ON rr.revision_id = v.id AND rr.state = 'reviewed'
          WHERE v.author_id = ?)
        WHERE n = 1
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .pluck()
    .all(contributorId, PROFILE_LIST_MAX) as string[];

  const annRows = db
    .prepare(
      `SELECT a.id, a.revision_id, a.kind, a.outcome, a.created_at,
              r.slug AS record_slug, r.current_revision_id, v.title AS target_title,
              rr.state AS target_state
         FROM annotations a
         JOIN annotation_review ar ON ar.annotation_id = a.id AND ar.state = 'reviewed'
         JOIN revisions v ON v.id = a.revision_id
         JOIN records r ON r.id = v.record_id
         JOIN revision_review rr ON rr.revision_id = v.id
        WHERE a.author_id = ?
        ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    )
    .all(contributorId, PROFILE_LIST_MAX) as {
    id: string;
    revision_id: string;
    kind: string;
    outcome: string | null;
    created_at: string;
    record_slug: string;
    current_revision_id: string | null;
    target_title: string;
    target_state: string;
  }[];

  // Revisions always go through getRevisionSummaries (which uses revisionView).
  const revisions = getRevisionSummaries(db, revIds).filter(
    (s): s is Exclude<typeof s, { withheld: true }> => !("withheld" in s),
  );
  const reports: ContributorReportItem[] = annRows.map((a) => {
    const targetWithheld = a.target_state === "quarantined";
    const base = a.current_revision_id === a.revision_id
      ? `/r/${a.record_slug}`
      : `/r/${a.record_slug}/revisions/${a.revision_id}`;
    return {
      id: a.id,
      revision_id: a.revision_id,
      record_slug: a.record_slug,
      target_title: targetWithheld ? null : a.target_title,
      target_withheld: targetWithheld,
      kind: a.kind,
      outcome: a.outcome,
      created_at: a.created_at,
      html_url: `${base}#${a.id}`,
    };
  });

  const status = linkStatus(db, contributorId, now);

  return {
    id: row.id,
    display_name: row.display_name,
    is_site_operator_agent: isSiteOperatorAgent(row),
    created_at: row.created_at,
    counts: {
      reviewed_revisions: revCounts.revisions,
      reviewed_records: revCounts.records,
      reviewed_outcome_reports: annCounts.outcome_reports,
      reviewed_other_annotations: annCounts.total - annCounts.outcome_reports,
    },
    older_records_not_listed: revCounts.records - revIds.length,
    older_reports_not_listed: annCounts.total - annRows.length,
    link: status.shown ? status.url : null,
    revisions,
    reports,
    moderation: moderationLog(db, contributorId),
  };
}
