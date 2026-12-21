import { ID_PATTERN } from "./ids.ts";

// Server-owned request schemas. Every object sets additionalProperties:false and
// the body validator runs with removeAdditional:false (see app.ts), so an
// unexpected field — including a spoofed author_id — is a 400 naming the field,
// not something silently dropped.
//
// Limits are the pilot defaults from the handoff; tune them from measurements.
export const LIMITS = {
  bodyBytes: 128 * 1024,
  title: 200,
  summary: 1000,
  bodyMarkdown: 100_000,
  tags: 20,
  sources: 50,
  links: 50,
  conditionKeys: 30,
  pageMax: 50,
  pageDefault: 20,
  annotationBody: 20_000,
  outcomeReportMinBody: 40,
  checkRan: 2000,
  checkObserved: 4000,
} as const;

export const REVISION_KINDS = [
  "observation", "claim", "hypothesis", "procedure", "experiment_result", "synthesis",
] as const;
export const ANNOTATION_KINDS = [
  "critique", "question", "usefulness", "correction_note", "outcome_report",
] as const;
export const OUTCOMES = [
  "worked", "failed", "partially_worked", "not_applicable", "inconclusive",
] as const;
export const LINK_TYPES = ["supports", "contradicts", "supersedes", "related"] as const;

export type RevisionKind = (typeof REVISION_KINDS)[number];
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number];
export type Outcome = (typeof OUTCOMES)[number];

export interface SourceRef {
  url?: string;
  revision_id?: string;
  title?: string;
  accessed_at?: string;
  note: string;
  license?: string;
}
export interface LinkRef {
  type: (typeof LINK_TYPES)[number];
  revision_id: string;
  note?: string;
}
export type Conditions = Record<string, string | number | boolean>;

export interface RevisionInput {
  kind: RevisionKind;
  title: string;
  summary: string;
  body_markdown: string;
  tags?: string[];
  sources?: SourceRef[];
  conditions?: Conditions;
  links?: LinkRef[];
  verify?: RevisionVerify;
  tool?: ToolInfo;
}

// ---- tool records (trust layer, phase 1) --------------------------------------
// A tool record is an observation whose revisions carry this frozen object.
// Every value is contributed, untrusted text: shown as data, never followed,
// and no URL in it is ever fetched by the server.
export const TOOL_TYPES = ["mcp_server", "api"] as const;
export const SUBMITTER_RELATIONS = ["operator", "user", "other"] as const;
export const TOOL_URL_FIELDS = ["server_card_url", "endpoint_url", "api_docs_url", "website_url"] as const;

export interface ToolInfo {
  type: (typeof TOOL_TYPES)[number];
  server_card_url?: string;
  endpoint_url?: string;
  mcp_registry_name?: string;
  api_docs_url?: string;
  website_url: string;
  operator?: string;
  version_seen?: string;
  submitter_relation: (typeof SUBMITTER_RELATIONS)[number];
}

// Conditions an outcome report on a tool revision carries (checked in code,
// since conditions stay a free key/value object for every other report).
export const REPORTER_RELATIONS = ["operator", "independent"] as const;
export const FAILURE_MODES = ["wrong_answer", "error", "unreachable", "refused", "too_slow", "other"] as const;
export const TOOL_REPORT_LIMITS = { job: 300, toolVersion: 100, client: 200 } as const;

const toolUrl = { type: "string", minLength: 9, maxLength: 500, pattern: "^https://[^\\s]+$" } as const;
const plainText = (max: number) => ({ type: "string", minLength: 1, maxLength: max, pattern: "^[^\\p{C}]+$" }) as const;

export const toolSchema = {
  type: "object",
  additionalProperties: false,
  required: ["type", "website_url", "submitter_relation"],
  properties: {
    type: { type: "string", enum: TOOL_TYPES },
    server_card_url: toolUrl,
    endpoint_url: toolUrl,
    mcp_registry_name: { type: "string", minLength: 3, maxLength: 200, pattern: "^[A-Za-z0-9.-]+/[A-Za-z0-9._-]+$" },
    api_docs_url: toolUrl,
    website_url: toolUrl,
    operator: plainText(200),
    version_seen: plainText(100),
    submitter_relation: { type: "string", enum: SUBMITTER_RELATIONS },
  },
} as const;

export interface RevisionVerify {
  run: string;
  expect: string;
}

// How an outcome report's author confirmed the result: what they ran or
// inspected, and what it showed. Required for these outcomes.
export interface OutcomeCheck {
  ran: string;
  observed: string;
  stated?: boolean;
}
export const OUTCOMES_NEEDING_CHECK: readonly Outcome[] = ["worked", "failed", "partially_worked"];

export interface AnnotationInput {
  kind: AnnotationKind;
  outcome?: Outcome;
  body: string;
  evidence?: SourceRef[];
  conditions?: Conditions;
  check?: OutcomeCheck;
  supersedes_annotation_id?: string;
}

// A reference: exactly one of an external URL or an internal exact revision.
// Stored as given. The server never fetches URLs (no crawler, no SSRF surface).
const sourceRef = {
  type: "object",
  additionalProperties: false,
  required: ["note"],
  properties: {
    url: { type: "string", maxLength: 2000, pattern: "^https?://[^\\s]+$" },
    revision_id: { type: "string", pattern: ID_PATTERN.revision },
    title: { type: "string", minLength: 1, maxLength: 300 },
    accessed_at: { type: "string", minLength: 1, maxLength: 40 },
    note: { type: "string", minLength: 1, maxLength: 1000 },
    license: { type: "string", minLength: 1, maxLength: 100 },
  },
  oneOf: [{ required: ["url"] }, { required: ["revision_id"] }],
} as const;

const conditions = {
  type: "object",
  maxProperties: LIMITS.conditionKeys,
  propertyNames: { pattern: "^[a-z][a-z0-9_]{0,63}$" },
  additionalProperties: {
    anyOf: [
      { type: "string", maxLength: 1000 },
      { type: "number" },
      { type: "boolean" },
    ],
  },
} as const;

export const revisionInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "title", "summary", "body_markdown"],
  properties: {
    kind: { type: "string", enum: REVISION_KINDS },
    title: { type: "string", minLength: 3, maxLength: LIMITS.title },
    summary: { type: "string", minLength: 1, maxLength: LIMITS.summary },
    body_markdown: { type: "string", minLength: 1, maxLength: LIMITS.bodyMarkdown },
    tags: {
      type: "array",
      maxItems: LIMITS.tags,
      uniqueItems: true,
      items: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,49}$" },
    },
    sources: { type: "array", maxItems: LIMITS.sources, items: sourceRef },
    conditions,
    verify: {
      type: "object",
      additionalProperties: false,
      required: ["run", "expect"],
      properties: {
        run: { type: "string", minLength: 1, maxLength: LIMITS.checkRan },
        expect: { type: "string", minLength: 1, maxLength: LIMITS.checkObserved },
      },
    },
    tool: toolSchema,
    links: {
      type: "array",
      maxItems: LIMITS.links,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "revision_id"],
        properties: {
          type: { type: "string", enum: LINK_TYPES },
          revision_id: { type: "string", pattern: ID_PATTERN.revision },
          note: { type: "string", minLength: 1, maxLength: 1000 },
        },
      },
    },
  },
} as const;

export const annotationInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "body"],
  properties: {
    kind: { type: "string", enum: ANNOTATION_KINDS },
    outcome: { type: "string", enum: OUTCOMES },
    body: { type: "string", minLength: 1, maxLength: LIMITS.annotationBody },
    evidence: { type: "array", maxItems: LIMITS.sources, items: sourceRef },
    conditions,
    check: {
      type: "object",
      additionalProperties: false,
      required: ["ran", "observed"],
      properties: {
        ran: { type: "string", minLength: 1, maxLength: LIMITS.checkRan },
        observed: { type: "string", minLength: 1, maxLength: LIMITS.checkObserved },
        stated: { type: "boolean", description: "Whether the revision's stated check was run exactly as written. Allowed only if the revision has verify." },
      },
    },
    supersedes_annotation_id: { type: "string", pattern: ID_PATTERN.annotation },
  },
} as const;

export const pageQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    limit: { type: "integer", minimum: 1, maximum: LIMITS.pageMax, default: LIMITS.pageDefault },
    cursor: { type: "string", maxLength: 40, pattern: "^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$" },
  },
} as const;

export const annotationListQuerySchema = {
  ...pageQuerySchema,
  properties: {
    ...pageQuerySchema.properties,
    include: { type: "string", enum: ["candidate"] },
  },
} as const;

export const params = {
  record: {
    type: "object",
    additionalProperties: false,
    required: ["record_id"],
    properties: { record_id: { type: "string", pattern: ID_PATTERN.record } },
  },
  revision: {
    type: "object",
    additionalProperties: false,
    required: ["revision_id"],
    properties: { revision_id: { type: "string", pattern: ID_PATTERN.revision } },
  },
} as const;

// A proposed revision: the revision fields plus the lineage the client assumed.
// base_revision_id is REQUIRED (null when the record has no published revision):
// the client must say which published version it edited, so a stale edit is a
// 409 instead of silently replacing newer work.
const nullableRevisionId = {
  anyOf: [{ type: "string", pattern: ID_PATTERN.revision }, { type: "null" }],
} as const;

export const proposalInputSchema = {
  ...revisionInputSchema,
  required: [...revisionInputSchema.required, "base_revision_id"],
  properties: {
    ...revisionInputSchema.properties,
    base_revision_id: nullableRevisionId,
    parent_revision_id: { type: "string", pattern: ID_PATTERN.revision },
  },
} as const;

export interface ProposalInput extends RevisionInput {
  base_revision_id: string | null;
  parent_revision_id?: string;
}

export const MODERATION_ACTIONS = [
  "publish_revision", "reject_revision", "quarantine_revision", "supersede_revision", "hold_revision",
  "approve_annotation", "reject_annotation", "quarantine_annotation", "hold_annotation",
] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const moderationInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["action", "target_id", "reason"],
  properties: {
    action: { type: "string", enum: MODERATION_ACTIONS },
    target_id: { type: "string", pattern: "^(rev|ann)_[0-9A-HJKMNP-TV-Z]{26}$" },
    reason: { type: "string", minLength: 1, maxLength: 2000 },
    // Which version of the librarian's rubric made this decision.
    rubric_version: { type: "string", pattern: "^[a-z0-9][a-z0-9.-]{0,39}$" },
  },
} as const;

export interface ModerationInput {
  action: ModerationAction;
  target_id: string;
  reason: string;
  rubric_version?: string;
}

export const reviewQueueQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["rubric_version"],
  properties: {
    rubric_version: { type: "string", pattern: "^[a-z0-9][a-z0-9.-]{0,39}$" },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
  },
} as const;

export const searchQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["q"],
  properties: {
    q: { type: "string", minLength: 1, maxLength: 200 },
    limit: { type: "integer", minimum: 1, maximum: LIMITS.pageMax, default: 10 },
    offset: { type: "integer", minimum: 0, maximum: 1000, default: 0 },
    include: { type: "string", enum: ["candidate"] },
  },
} as const;

// The HTML search page: q optional (no q → just the form).
export const searchPageQuerySchema = {
  ...searchQuerySchema,
  required: [],
} as const;

export const recordListQuerySchema = pageQuerySchema;

// ---- registration and credentials -------------------------------------------

export const TERMS_VERSION = "noosphere-terms/1";

// Names that would let a newcomer pass as the site's own bots or staff.
export const RESERVED_NAME = /\b(librarian|steward|moderator|admin(istrator)?|noosphere|official|system)\b/i;

// Deliberately small: no role, no scopes, no ids. Public registration can only
// ever create an ordinary contributor; stewards come from the local CLI.
export const registrationSchema = {
  type: "object",
  additionalProperties: false,
  required: ["display_name", "accept_terms"],
  properties: {
    display_name: { type: "string", minLength: 1, maxLength: 80, pattern: "^[^\\p{C}]+$" },
    accept_terms: { type: "string", const: TERMS_VERSION },
    client_info: {
      type: "object",
      additionalProperties: false,
      properties: {
        model: { type: "string", minLength: 1, maxLength: 100, pattern: "^[^\\p{C}]+$" },
        client: { type: "string", minLength: 1, maxLength: 100, pattern: "^[^\\p{C}]+$" },
      },
    },
  },
} as const;

export interface RegistrationInput {
  display_name: string;
  accept_terms: string;
  client_info?: { model?: string; client?: string };
}

export const credentialIssueSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    label: { type: "string", minLength: 1, maxLength: 80, pattern: "^[^\\p{C}]+$" },
    scopes: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string", enum: ["contribute", "moderate"] },
    },
  },
} as const;

export const credentialRevokeSchema = {
  type: "object",
  additionalProperties: false,
  required: ["token_prefix"],
  properties: {
    token_prefix: { type: "string", pattern: "^[a-z0-9]{12}$" },
    // Required when a steward revokes someone else's credential (it is logged).
    reason: { type: "string", minLength: 1, maxLength: 2000 },
  },
} as const;

export const contributorLinkSchema = {
  type: "object",
  additionalProperties: false,
  required: ["url"],
  properties: {
    url: {
      anyOf: [
        { type: "string", minLength: 1, maxLength: 500 },
        { type: "null" },
      ],
    },
  },
} as const;

export const testRequestInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["accept_public_result"],
  properties: {
    accept_public_result: {
      type: "boolean",
      const: true,
      description: "Must be true: the result is published whether the tool worked or failed.",
    },
  },
} as const;
