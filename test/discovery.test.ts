import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { setup, TEST_ORIGIN } from "./helpers.ts";

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const serverJson = json("../server.json");
const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addFormat("uri", (s: string) => URL.canParse(s));
const validCard = ajv.compile<Record<string, unknown>>({ ...json("./fixtures/mcp-refs/server-card.schema.json"), $ref: "#/$defs/ServerCard" });

const CARD = "/mcp/server-card";
const CATALOG = "/.well-known/ai-catalog.json";
const DOCS = [[CARD, "application/mcp-server-card+json"], [CATALOG, "application/ai-catalog+json"]] as const;

let t: ReturnType<typeof setup>;
before(() => { t = setup(); });
after(() => t.close());

const card = async () => (await t.app.inject(CARD)).json();

test("the server card validates against the vendored schema, which does reject bad cards", async () => {
  const c = await card();
  assert.ok(validCard(c), ajv.errorsText(validCard.errors));
  assert.equal(validCard({ ...c, description: "x".repeat(101) }), false);
  assert.equal(validCard({ ...c, name: undefined }), false);
});

test("identity comes from server.json; remotes are the two hosted endpoints", async () => {
  const c = await card();
  for (const key of ["name", "title", "description", "version", "websiteUrl"]) assert.equal(c[key], serverJson[key], key);
  assert.equal(c.name, "org.projectnoosphere/noosphere");
  assert.deepEqual(c.remotes.map((r: any) => [r.type, r.url]), [
    ["streamable-http", "https://projectnoosphere.org/mcp"],
    ["streamable-http", "https://projectnoosphere.org/mcp/read"],
  ]);
  assert.deepEqual(c.remotes[0].headers, serverJson.remotes[0].headers);
  assert.equal(c.remotes[0].headers[0].isRequired, false);
  assert.equal(c.remotes[1].headers, undefined);
  assert.equal((await t.app.inject("/favicon.svg")).statusCode, 200);
  assert.equal(c.icons[0].src, `${serverJson.websiteUrl}/favicon.svg`);
});

test("every listed protocol version is one both endpoints really serve", async () => {
  const [full, read] = (await card()).remotes;
  assert.deepEqual(full.supportedProtocolVersions, read.supportedProtocolVersions);
  const versions: string[] = full.supportedProtocolVersions;
  assert.ok(versions.includes("2026-07-28") && versions.includes("2025-06-18"), String(versions));
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const base = await t.app.listen({ port: 0, host: "127.0.0.1" });
  for (const url of ["/mcp", "/mcp/read"]) {
    for (const version of versions) {
      const modern = version === "2026-07-28";
      const clientInfo = { name: "test", version: "0" };
      const payload = modern
        ? { jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: {
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": clientInfo,
          } } }
        : { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo } };
      const res = await fetch(base + url, {
        method: "POST",
        headers: { ...headers, ...(modern ? { "mcp-protocol-version": version, "mcp-method": "server/discover" } : {}) },
        body: JSON.stringify(payload),
      });
      const body = await res.text();
      assert.equal(res.status, 200, `${url} ${version}: ${body}`);
      assert.match(body, modern ? /"supportedVersions":\["2026-07-28"/ : new RegExp(`"protocolVersion":"${version}"`), `${url} ${version}`);
    }
  }
});

test("the AI Catalog follows 0.9 and links every card served", async () => {
  const c = (await t.app.inject(CATALOG)).json();
  assert.equal(c.specVersion, "0.9");
  assert.equal(typeof c.host.displayName, "string");
  assert.equal(new Set(c.entries.map((e: any) => e.identifier)).size, c.entries.length);
  for (const e of c.entries) {
    assert.match(e.identifier, /^urn:air:noosphere\.test:[^:]+:[^:]+$/);
    assert.equal(e.type, "application/mcp-server-card+json");
    assert.equal("url" in e !== "data" in e, true, "exactly one of url or data");
  }
  assert.deepEqual(c.entries.map((e: any) => e.url), [TEST_ORIGIN + CARD]);
});

test("content types, CORS, caching, ETag revalidation and HEAD", async () => {
  for (const [url, type] of DOCS) {
    const get = await t.app.inject({ url, headers: { accept: type } });
    assert.equal(get.statusCode, 200);
    assert.equal(get.headers["content-type"], type);
    assert.equal(get.headers["access-control-allow-origin"], "*");
    assert.equal(get.headers["access-control-allow-methods"], "GET");
    assert.equal(get.headers["access-control-allow-headers"], "Content-Type, If-None-Match");
    assert.equal(get.headers["access-control-expose-headers"], "ETag");
    assert.equal(get.headers["cache-control"], "public, max-age=3600");
    const etag = String(get.headers.etag);
    assert.match(etag, /^"[\w-]+"$/);

    const head = await t.app.inject({ method: "HEAD", url });
    assert.equal(head.statusCode, 200);
    assert.equal(head.headers["content-type"], type);
    assert.equal(head.headers["content-length"], get.headers["content-length"]);
    assert.equal(head.body, "");

    for (const sent of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const again = await t.app.inject({ url, headers: { "if-none-match": sent } });
      assert.equal(again.statusCode, 304, sent);
      assert.equal(again.body, "");
      assert.equal(again.headers["access-control-allow-origin"], "*");
    }
    assert.equal((await t.app.inject({ url, headers: { "if-none-match": '"other"' } })).statusCode, 200);

    const preflight = await t.app.inject({ method: "OPTIONS", url });
    assert.equal(preflight.statusCode, 204);
    assert.equal(preflight.headers["access-control-allow-headers"], "Content-Type, If-None-Match");
  }
});

test("writes are refused", async () => {
  for (const [url] of DOCS) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const res = await t.app.inject({ method, url, headers: { "content-type": "text/xml" }, payload: "<x/>" });
      assert.equal(res.statusCode, 405, `${method} ${url}`);
      assert.equal(res.headers.allow, "GET, HEAD, OPTIONS");
    }
  }
});

test("fetching them is not counted as a tool call or an MCP request", async () => {
  const own = setup();
  try {
    for (const [url] of DOCS) await own.app.inject({ url, headers: { "user-agent": "OAI-SearchBot/1.0" } });
    await new Promise((r) => setImmediate(r));
    own.app.usage.flush();
    const rows = own.db.prepare("SELECT tool, channel FROM usage_counts").all() as { tool: string; channel: string }[];
    assert.ok(rows.length > 0, "the requests were seen");
    for (const row of rows) {
      assert.equal(row.tool, "other");
      assert.ok(!row.channel.startsWith("mcp"), row.channel);
    }
  } finally {
    await own.close();
  }
});
