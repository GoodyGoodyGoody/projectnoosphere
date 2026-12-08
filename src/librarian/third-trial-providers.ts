import { geminiReviewer } from "./gemini-trial-provider.ts";
import { openaiReviewer } from "./providers.ts";

// Task 30's manual trial only. Never imported by run.ts or scripts/librarian.ts.
// gpt-6-sol keeps task 29's exact settings. Gemini gets a larger output allowance
// because its thinking (on by default) counts against maxOutputTokens; the cap
// reserves that full allowance before each call.
export const GEMINI_MAX_OUTPUT_TOKENS = 8000;
export function thirdTrialProviders(geminiModel: string) {
  const openaiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!openaiKey || !geminiKey) throw new Error("OPENAI_API_KEY and GEMINI_API_KEY required");
  return {
    gemini: geminiReviewer({ model: geminiModel, maxTokens: GEMINI_MAX_OUTPUT_TOKENS, apiKey: geminiKey }),
    "gpt-6-sol": openaiReviewer({ model: "gpt-6-sol", reasoningEffort: "medium", maxTokens: 4000, apiKey: openaiKey }),
  };
}
