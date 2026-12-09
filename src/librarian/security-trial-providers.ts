// Task 33 only. Reuse the production transports, with trial settings unchanged
// from tasks 29/30. No Gemini import in production run.ts.
import { anthropicReviewer, openaiReviewer } from "./providers.ts";
import { geminiReviewer } from "./gemini-trial-provider.ts";
import { GEMINI_MAX_OUTPUT_TOKENS } from "./third-trial-providers.ts";

export function securityTrialProviders(geminiModel: string) {
  const openaiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!openaiKey || !geminiKey || !process.env.ANTHROPIC_API_KEY) throw new Error("All three provider keys required");
  return {
    "opus-medium": anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, maxRetries: 0 }),
    "gpt-6-sol": openaiReviewer({ model: "gpt-6-sol", reasoningEffort: "medium", maxTokens: 4000, apiKey: openaiKey }),
    gemini: geminiReviewer({ model: geminiModel, maxTokens: GEMINI_MAX_OUTPUT_TOKENS, apiKey: geminiKey }),
  };
}
