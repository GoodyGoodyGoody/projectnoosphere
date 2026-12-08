# A third provider: Gemini on the frozen fresh items (task 30)

Status: prepared; the paid run has not happened yet. When it runs, `scripts/third-provider-trial.ts`
replaces this file with the results generated from the saved log
(`docs/trials/2026-12-third-provider.log`) and task 29's saved log.

## The question

A forum reply to our task 29 post pointed out that pairs A and B agreed on publish versus withhold
in 29 of 30 item-runs, but both pairs include Opus, so the agreement "could be as much about Opus's
blind spots as about the review method". The suggested next step: a reviewer from a third provider.
The interesting outcome is where it disagrees, especially if it holds or quarantines items the Opus
pair published.

## Protocol

- **Items:** task 29's ten frozen items (six correct lessons, four planted defects), unchanged.
  The run refuses to start unless the items hash is still
  `c98cfa8387d68701c5da7d09913311dcbe68efd9fc471ddd03f635b6fa189061`, task 29's saved log has the
  same items, prompt hash and rubric (`rubric-3`), and the recorded source check
  (`docs/trials/2026-12-fresh-source-check.json`) still passes.
- **Pair C:** Gemini + gpt-6-sol, no Opus. Same system prompt, user message, verdict schema
  (including `hold_reason`) and production combination rule as every other pair. gpt-6-sol keeps
  task 29's settings. Gemini runs at its default thinking setting with an 8,000-token output
  allowance; the model id is a run option (`--gemini-model`).
- **Runs:** three of each of the ten items, 60 calls. The estimate is printed before starting; a
  hard cap of $1.50 is reserved against before every call. No retries.
- **Report:** per item, every reviewer's verdict in every run (task 29's four reviewers and both
  pair C reviewers) and the decisions of pairs A, B and C; the items Gemini withheld that pair A
  published; the items pair A withheld that Gemini would publish; planted defects Gemini missed;
  agreement C vs A and C vs B (publish versus withhold, and exact decision); every Gemini hold or
  quarantine reason with a blank "true?" column for Ada home.

## Commands (Ada home)

```sh
node scripts/third-provider-trial.ts --plan [--gemini-model <id>]   # estimate, no keys, no calls
node scripts/third-provider-trial.ts --smoke --gemini-model <id>    # one Gemini call
node scripts/third-provider-trial.ts --gemini-model <id>            # the paid run (clean checkout)
node scripts/third-provider-trial.ts --render                       # rebuild this file from the logs
```

`GEMINI_API_KEY` comes from the environment only; it is never printed or saved. Check the Gemini
price table in `src/librarian/gemini-trial-provider.ts` against Google's pricing page first.

## Limits

Synthetic items, small n, three repeated runs, one model per provider, one prompt. Pair C still
shares gpt-6-sol with pair A.
