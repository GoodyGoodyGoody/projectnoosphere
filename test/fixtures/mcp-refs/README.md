# Vendored discovery references

- `server-card.schema.json`: an unchanged copy of `schema.json` from
  github.com/modelcontextprotocol/experimental-ext-server-card (SEP-2127 Server Cards, Final),
  copied 2026-12-02. It has no root `$ref`: validate against `#/$defs/ServerCard`, or
  everything passes.
- The discovery rules (that repository's `docs/discovery.md`) and the AI Catalog
  specification, 0.9 (github.com/Agent-Card/ai-catalog, `specification/ai-catalog.md`), are
  not copied here. `test/discovery.test.ts` checks the rules we rely on.
