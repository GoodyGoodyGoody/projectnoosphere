// Task 30. A Google Gemini reviewer for the MANUAL third-provider trial only.
// Never imported by run.ts, scripts/librarian.ts or any production pair: the
// nightly librarian stays Opus + GPT-6 Sol (a test checks this).
//
// Same contract as the other reviewers: no tools, the production system prompt
// and user message unchanged, structured JSON output against VERDICT_SCHEMA,
// re-checked by parseVerdict. Refusals and malformed output are not verdicts
// (the combination rule turns them into holds). No retries: one fetch per call.
// The API key travels only in the x-goog-api-key header, never in the URL, and
// is redacted from any error text before it can reach a log.
import { estimateInputTokens, type Reviewer, type ReviewInput, type ReviewResult, type Usage } from "./reviewer.ts";
import { parseVerdict, VERDICT_SCHEMA } from "./verdict.ts";

// USD per million tokens, standard (paid) tier, prompts up to 200k tokens.
// Thinking tokens are billed as output. Source: Google's Gemini API pricing page,
// https://ai.google.dev/gemini-api/docs/pricing. Ada home checked the 3.1 Pro
// row on 2026-12-08: above 200k prompt tokens it costs $4 input / $18 output;
// this trial refuses that tier. Other rows are unverified worker knowledge and
// must be checked before use. A model with no row
// here cannot run at all. Implicit-cache discounts are ignored: every prompt
// token is charged at the full input price, so costs err high.
export const GEMINI_PRICES_SOURCE = "https://ai.google.dev/gemini-api/docs/pricing";
export const GEMINI_PRICES_USD_PER_MTOK: Record<string, { input: number; output: number; asOf: string }> = {
  "gemini-3.1-pro-preview": { input: 2, output: 12, asOf: "2026-12-08, checked by Ada home on https://ai.google.dev/gemini-api/docs/pricing" },
  "gemini-3-pro-preview": { input: 2, output: 12, asOf: "2025-12 (unverified worker knowledge; re-check before the paid run)" },
  "gemini-2.5-pro": { input: 1.25, output: 10, asOf: "2025-12 (unverified worker knowledge; re-check before the paid run)" },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, asOf: "2025-12 (unverified worker knowledge; re-check before the paid run)" },
};
// Default: newest Pro model offered to Ada home's key on 2026-12-08. Ada home smoke-tests
// the exact call and records the model id actually used (--gemini-model).
export const DEFAULT_GEMINI_MODEL = "gemini-3.1-pro-preview";
const TIER_LIMIT_TOKENS = 200_000; // Above this Google charges a higher rate; never reached here.

function price(model: string) {
  const p = GEMINI_PRICES_USD_PER_MTOK[model];
  if (!p) throw new Error(`No published price recorded for Gemini model ${JSON.stringify(model)}; add it with date and source first`);
  return p;
}
export function geminiCost(model: string, usage: Usage): number {
  const p = price(model);
  return (usage.inputTokens * p.input + usage.outputTokens * p.output) / 1_000_000;
}

export function geminiReviewer(opts: {
  model: string;
  maxTokens: number; // maxOutputTokens: bounds output including thinking
  apiKey: string;
  fetch?: typeof fetch; // tests pass a fake transport
}): Reviewer {
  const id = `google/${opts.model}`;
  price(opts.model); // Refuse at construction: no paid call without a written price.
  if (!/^[a-z0-9][a-z0-9.\-]*$/.test(opts.model)) throw new Error("Unexpected Gemini model id");
  if (!opts.apiKey) throw new Error("GEMINI_API_KEY required");
  const redact = (s: string) => s.split(opts.apiKey).join("[redacted]");
  const doFetch = opts.fetch ?? fetch;
  return {
    id,
    maxCostUsd(input: ReviewInput) {
      const inputTokens = estimateInputTokens(input);
      if (inputTokens > TIER_LIMIT_TOKENS) return Infinity; // Unpriced tier: the runner refuses.
      return geminiCost(opts.model, { inputTokens, outputTokens: opts.maxTokens });
    },
    async review(input: ReviewInput): Promise<ReviewResult> {
      const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${opts.model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": opts.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.system }] },
          contents: [{ role: "user", parts: [{ text: input.user }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: VERDICT_SCHEMA,
            maxOutputTokens: opts.maxTokens,
          },
        }),
        signal: AbortSignal.timeout(120_000),
      });
      let body: any;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (!res.ok) throw new Error(redact(`Gemini HTTP ${res.status}: ${String(body?.error?.message ?? "unknown error").slice(0, 300)}`));
      const meta = body?.usageMetadata ?? {};
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
      const usage: Usage = {
        inputTokens: num(meta.promptTokenCount),
        // Thinking tokens are billed at the output rate.
        outputTokens: num(meta.candidatesTokenCount) + num(meta.thoughtsTokenCount),
      };
      const costUsd = geminiCost(opts.model, usage);
      const candidate = body?.candidates?.[0];
      const blocked = ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"];
      if (body?.promptFeedback?.blockReason || blocked.includes(candidate?.finishReason)) {
        return { reviewer: id, status: "refused", verdict: null, usage, costUsd };
      }
      const parts: unknown[] = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
      const text = parts
        .filter((p): p is { text: string } => !!p && typeof p === "object" && typeof (p as any).text === "string" && !(p as any).thought)
        .map((p) => p.text)
        .join("");
      let verdict = null;
      try {
        verdict = candidate?.finishReason === "STOP" && text ? parseVerdict(JSON.parse(text)) : null;
      } catch {
        verdict = null;
      }
      return { reviewer: id, status: verdict ? "ok" : "error", verdict, usage, costUsd };
    },
  };
}
