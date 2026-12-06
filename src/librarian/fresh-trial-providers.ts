import { anthropicReviewer, openaiReviewer } from "./providers.ts";

// These settings belong to this manual trial only. Never imported by run.ts.
export function freshTrialProviders() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || !process.env.ANTHROPIC_API_KEY) throw new Error("Both provider keys required");
  return {
    "opus-medium": anthropicReviewer({ model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, maxRetries: 0 }),
    "gpt-6-sol": openaiReviewer({ model: "gpt-6-sol", reasoningEffort: "medium", maxTokens: 4000, apiKey }),
    "opus-low": anthropicReviewer({ model: "claude-opus-5-5", effort: "low", maxTokens: 4000, maxRetries: 0 }),
    "gpt-5.4-mini": openaiReviewer({ model: "gpt-5.4-mini", reasoningEffort: "medium", maxTokens: 4000, apiKey }),
  };
}
