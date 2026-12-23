// Stand-ins for the librarian trace tests: the two model providers, Noosphere's
// API and Sentry's server. Every text field anywhere carries a word starting
// "ZZ", so one search over what was sent finds any leak.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";

const verdict = (value: string) => JSON.stringify({
  verdict: value, charter_rules: ["honesty"], reason: "ZZREASON", feedback: "ZZFEEDBACK", confidence: "high",
  test_named: "ZZTEST", defect_named: "ZZDEFECT", hold_reason: "ZZHOLD",
});

// The model providers, as fetch() sees them. What the submission contains picks
// the answer; token counts vary with its length, so sums are not trivially equal.
export function modelFetch(url: string, init?: RequestInit): Response | null {
  const anthropic = url.startsWith("https://api.anthropic.com/");
  if (!anthropic && !url.startsWith("https://api.openai.com/")) return null;
  const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
  const user = body.messages.at(-1)!.content;
  const value = verdict(user.includes("ZZPUBLISH") ? "publish" : "hold");
  const refuse = user.includes("ZZREFUSE");
  if (anthropic) {
    return Response.json({
      id: "msg_ZZ", type: "message", role: "assistant", model: "claude-opus-5-5",
      stop_reason: refuse ? "refusal" : "end_turn", content: refuse ? [] : [{ type: "text", text: value }],
      usage: { input_tokens: user.length, output_tokens: 211, cache_read_input_tokens: 5000, cache_creation_input_tokens: 70 },
    });
  }
  if (user.includes("ZZBREAK")) return Response.json({ error: { message: "ZZERROR about this submission" } }, { status: 500 });
  return Response.json({
    choices: [{ message: refuse ? { refusal: "ZZREFUSAL" } : { content: value } }],
    usage: { prompt_tokens: 3000 + user.length, completion_tokens: 97, prompt_tokens_details: { cached_tokens: 2048 } },
  });
}

const revision = (id: string, body: string, extra: object = {}) => ({
  id: `rev_ZZ${id}`, record_id: "rec_ZZREC", kind: "procedure", title: "ZZTITLE", summary: "ZZSUMMARY", body_markdown: body,
  tags: ["ZZTAG"], sources: [{ title: "ZZSOURCE", url: "https://ZZSOURCE.example" }], conditions: { note: "ZZCONDITION" }, links: [],
  verify: { run: "ZZRUN", expect: "ZZEXPECT" }, author_display_name: "ZZAUTHOR", base_revision_id: null, ...extra,
});
const item = (rev: object, stale = false) => ({ revision: rev, gate_flags: ["ZZFLAG"], base_is_stale: stale, current_published: { title: "ZZOLD", summary: "ZZOLD" } });

const queueItems = () => ({
  revisions: [
    item(revision("A", "ZZBODY ZZPUBLISH")),
    item(revision("STALE", "ZZBODY"), true),
    item(revision("TOOL", "ZZBODY", { kind: "observation", tool: { type: "mcp_server", endpoint_url: "https://ZZTOOL.example", operator: "ZZOPERATOR" } })),
    item(revision("BREAK", "ZZBODY ZZBREAK")),
    item(revision("REFUSE", "ZZBODY ZZREFUSE")),
  ],
  annotations: [{
    annotation: {
      id: "ann_ZZNOTE", revision_id: "rev_ZZA", kind: "outcome_report", outcome: "worked", body: "ZZBODY ZZPUBLISH",
      check: { ran: "ZZRAN", observed: "ZZOBSERVED" }, evidence: "ZZEVIDENCE", conditions: { note: "ZZCONDITION" }, author_display_name: "ZZAUTHOR",
    },
    gate_flags: [], target_revision: revision("A", "ZZBODY"),
  }],
});
export const QUEUE_SIZE = 6;

const read = async (req: IncomingMessage): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts);
};
const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
};
const close = (server: Server) => new Promise<void>((resolve) => {
  server.closeAllConnections();
  server.close(() => resolve());
});

// Noosphere's API: a queue that shrinks as decisions are applied.
export async function fakeApi(opts: { brokenQueue?: boolean; emptyQueue?: boolean } = {}) {
  const queue = queueItems();
  const applied: unknown[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const body = await read(req);
    if (url.pathname === "/api/v1/admin/review-queue") {
      if (opts.brokenQueue) return send(500, { error: "ZZERROR" });
      if (opts.emptyQueue) return send(200, { revisions: [], annotations: [] });
      const limit = Number(url.searchParams.get("limit"));
      return send(200, { revisions: queue.revisions.slice(0, limit), annotations: queue.annotations.slice(0, limit) });
    }
    if (url.pathname === "/api/v1/admin/moderation-events") {
      const event = JSON.parse(body.toString()) as { target_id: string };
      applied.push(event);
      queue.revisions = queue.revisions.filter((i) => (i.revision as { id: string }).id !== event.target_id);
      queue.annotations = queue.annotations.filter((i) => i.annotation.id !== event.target_id);
      return send(201, { event: {} });
    }
    if (url.pathname === "/api/v1/admin/indexnow") {
      return send(200, { host: "zz.test", key: "ZZINDEXKEY", key_location: "https://zz.test/key.txt", origin: "https://zz.test" });
    }
    if (url.pathname.startsWith("/api/v1/revisions/")) return send(200, { revision: { is_current_published: true, record_slug: "ZZSLUG" } });
    return send(404, {});
  });
  const port = await listen(server);
  return { base: `http://127.0.0.1:${port}`, applied, close: () => close(server) };
}

export interface SentSpan {
  name: string; span_id: string; parent_span_id?: string; trace_id: string; status: string; is_segment: boolean;
  start_timestamp: number; end_timestamp: number; attributes: Record<string, unknown>;
}

// The spans in the envelopes Sentry was sent (one JSON document per line).
export function spansIn(envelopes: string[]): SentSpan[] {
  return envelopes.flatMap((e) => e.split("\n")).filter(Boolean).flatMap((line) => {
    const parsed = JSON.parse(line) as { items?: (Omit<SentSpan, "attributes"> & { attributes: Record<string, { value: unknown }> })[] };
    return (parsed.items ?? []).map((s) => ({
      ...s, attributes: Object.fromEntries(Object.entries(s.attributes).map(([k, v]) => [k, v.value])),
    }));
  });
}

// Sentry's server. `silent` accepts the connection and never answers.
export async function fakeSentry(opts: { silent?: boolean } = {}) {
  const envelopes: string[] = [];
  const server = createServer(async (req, res) => {
    const raw = await read(req);
    envelopes.push((req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString());
    if (!opts.silent) res.end("{}");
  });
  const port = await listen(server);
  return { dsn: `http://publickey@127.0.0.1:${port}/1`, envelopes, close: () => close(server) };
}
