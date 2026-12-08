import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { FastifyInstance, FastifyReply } from "fastify";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/server";
import { NEWEST_SUPPORTED_MCP_REVISION } from "./error-status.ts";

// Pre-connection discovery: the MCP Server Card (SEP-2127) at /mcp/server-card
// and the AI Catalog (specVersion 0.9) at /.well-known/ai-catalog.json that
// points to it. Both are public, static for the life of the process, and built
// from server.json (what the official MCP Registry lists), never a second copy.
// The schema they follow is vendored in test/fixtures/mcp-refs/.
//
// One card covers both endpoints: /mcp/read is the same server with fewer
// tools, so it is a second remote, not a second server.

const CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
const CARD_TYPE = "application/mcp-server-card+json";
const CATALOG_TYPE = "application/ai-catalog+json";

export const SERVER_CARD_PATH = "/mcp/server-card";
export const AI_CATALOG_PATH = "/.well-known/ai-catalog.json";

interface ServerJson {
  name: string;
  title: string;
  description: string;
  version: string;
  websiteUrl: string;
  repository: { url: string; source: string };
  remotes: { type: string; url: string; headers?: unknown[] }[];
}

export function serverCard(server: ServerJson) {
  const remote = server.remotes[0]!;
  // The 2026-07-28 revision the SDK serves per request, then the 2025-era ones.
  const supportedProtocolVersions = [...new Set([NEWEST_SUPPORTED_MCP_REVISION, ...SUPPORTED_PROTOCOL_VERSIONS])];
  return {
    $schema: CARD_SCHEMA,
    name: server.name,
    title: server.title,
    description: server.description,
    version: server.version,
    websiteUrl: server.websiteUrl,
    repository: server.repository,
    icons: [{ src: `${server.websiteUrl}/favicon.svg`, mimeType: "image/svg+xml", sizes: ["any"] }],
    remotes: [
      { ...remote, supportedProtocolVersions },
      // Read-only: no headers, because it takes no authentication.
      { type: remote.type, url: `${remote.url}/read`, supportedProtocolVersions },
    ],
  };
}

export function aiCatalog(server: ServerJson, publicOrigin: string) {
  const host = new URL(publicOrigin).hostname;
  return {
    specVersion: "0.9",
    host: { displayName: server.title, identifier: host, documentationUrl: `${publicOrigin}/agent-guide` },
    // No displayName, description or version: the card is their one source.
    entries: [
      {
        identifier: `urn:air:${host}:${server.name.split("/")[1]}:mcp`,
        type: CARD_TYPE,
        url: publicOrigin + SERVER_CARD_PATH,
      },
    ],
  };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET",
  "access-control-allow-headers": "Content-Type, If-None-Match",
  "access-control-expose-headers": "ETag",
};

// If-None-Match uses weak comparison (nginx weakens an ETag when it compresses).
function matches(header: string | undefined, etag: string): boolean {
  return (header ?? "").split(",").some((v) => {
    const tag = v.trim().replace(/^W\//, "");
    return tag === "*" || tag === etag;
  });
}

function serve(app: FastifyInstance, path: string, type: string, document: unknown): void {
  const body = Buffer.from(JSON.stringify(document, null, 2) + "\n");
  const etag = `"${createHash("sha256").update(body).digest("base64url")}"`;
  const headers = (reply: FastifyReply) =>
    reply.headers({ ...CORS, "cache-control": "public, max-age=3600", etag });

  // Fastify answers HEAD from this route too.
  app.get(path, async (req, reply) => {
    headers(reply);
    if (matches(req.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.type(type).send(body);
  });
  // The preflight a browser sends before a GET carrying If-None-Match.
  app.options(path, async (_req, reply) => reply.headers(CORS).code(204).send());
  // Read-only. Refused in onRequest, so a body is never parsed.
  const refuse = async (_req: unknown, reply: FastifyReply) =>
    reply
      .headers({ ...CORS, allow: "GET, HEAD, OPTIONS" })
      .code(405)
      .send({ error: { code: "method_not_allowed", message: "this document is read-only: use GET or HEAD" } });
  app.route({ method: ["POST", "PUT", "PATCH", "DELETE"], url: path, onRequest: refuse, handler: refuse });
}

export function registerDiscoveryRoutes(app: FastifyInstance, opts: { publicOrigin: string }): void {
  const server = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8")) as ServerJson;
  serve(app, SERVER_CARD_PATH, CARD_TYPE, serverCard(server));
  serve(app, AI_CATALOG_PATH, CATALOG_TYPE, aiCatalog(server, opts.publicOrigin));
}
