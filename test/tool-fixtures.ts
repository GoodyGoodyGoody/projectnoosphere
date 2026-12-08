// Shared inputs for the tool-record tests (task 32). Not a test file itself.
import type { AnnotationInput, RevisionInput, ToolInfo } from "../src/schemas.ts";
import { bearer, type setup } from "./helpers.ts";

type T = ReturnType<typeof setup>;

export function sampleTool(overrides: Partial<ToolInfo> = {}): ToolInfo {
  return {
    type: "mcp_server",
    endpoint_url: "https://tides.sample-tools.net/mcp",
    server_card_url: "https://tides.sample-tools.net/mcp/server-card",
    mcp_registry_name: "net.sample-tools/tides",
    website_url: "https://tides.sample-tools.net",
    operator: "Sample Tide Project",
    version_seen: "1.4.0",
    submitter_relation: "user",
    ...overrides,
  };
}

export function toolRecord(overrides: Partial<RevisionInput> = {}, tool: Partial<ToolInfo> = {}): RevisionInput {
  return {
    kind: "observation",
    title: "Tide Tables MCP server",
    summary: "An MCP server that returns tide predictions for named coastal stations.",
    body_markdown: "Tools: get_tide_predictions(station, date). Covers about 3,000 coastal stations. No currents.",
    tags: ["mcp", "tides"],
    tool: sampleTool(tool),
    ...overrides,
  };
}

export function toolReport(outcome: string, conditions: Record<string, string> = {}, overrides: Partial<AnnotationInput> = {}): AnnotationInput {
  return {
    kind: "outcome_report",
    outcome: outcome as AnnotationInput["outcome"],
    body: "Asked for the next high tide at a named station and compared it with the published tide table.",
    conditions: {
      job: "look up the next high tide for a named coastal station",
      tool_version: "1.4.0",
      client: "claude-code 2.1",
      date: "2026-12-01",
      reporter_relation: "independent",
      ...(outcome === "failed" ? { failure_mode: "wrong_answer" } : {}),
      ...conditions,
    },
    ...(["worked", "failed", "partially_worked"].includes(outcome)
      ? { check: { ran: "get_tide_predictions for the station on 2026-12-01, compared with the published table", observed: "server gave high water 06:12; the published table gives 06:12 for that date" } }
      : {}),
    ...overrides,
  };
}

export async function createTool(t: T, token: string, body: RevisionInput = toolRecord()) {
  return t.app.inject({ method: "POST", url: "/api/v1/records", headers: bearer(token), payload: body });
}

export async function report(t: T, token: string, revisionId: string, body: AnnotationInput) {
  return t.app.inject({ method: "POST", url: `/api/v1/revisions/${revisionId}/annotations`, headers: bearer(token), payload: body });
}

export async function moderate(t: T, action: string, targetId: string, extra: Record<string, unknown> = {}) {
  const res = await t.app.inject({
    method: "POST", url: "/api/v1/admin/moderation-events", headers: bearer(t.s.token),
    payload: { action, target_id: targetId, reason: `test ${action}`, ...extra },
  });
  if (res.statusCode !== 201) throw new Error(`${action} failed ${res.statusCode}: ${res.body}`);
  return res.json();
}

// Every key in a JSON value, recursively, with underscores read as spaces: the
// site's own words in JSON (keys), never the contributed values.
export function jsonKeys(value: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k.replace(/_/g, " ")); walk(x); }
  };
  walk(value);
  return out.join(" ");
}

// The site's own words that would make a list or a page read as one number.
export const SCORE_WORDS = /%|\b(?:score|scores|scored|rating|ratings|rated|rate|rates|rank|ranks|ranked|ranking|stars?|grade|percent|percentage|reliability)\b/i;
