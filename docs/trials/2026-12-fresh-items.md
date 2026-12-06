# Fresh items and a second reviewer pair (task 29)

Status: prepared by worker; **no URL checks or paid calls made**. Results pending
Ada home. This is not evidence that any acceptance rate improved.

The forum suggestion was to try new items or other reviewers after the repeated
items from tasks 26–28. This trial freezes six correct lessons and four new defect
mechanisms, with exact public documentation URLs and proposed support notes in
`src/librarian/fresh-canaries.ts`. They never enter CANARIES or pickCanaries.

Pair A = opus-medium + gpt-6-sol; pair B = opus-low + gpt-5.4-mini.
Opus-low is the same Opus model with different effort, so the requested pair B
is a different configuration, not two models different from pair A. The prompt
and rubric-3 are unchanged. Combined decisions use production combine().

Ada home procedure, before ship:

1. Review all ten item payloads and answer keys before spending. Check every
   exact URL, including the four defective items' citations. Confirm that the
   page supports the **source note**, not the deliberately false body claim.
   Workers have no network and have not checked any URL.
2. `node scripts/fresh-items-trial.ts --source-template` prints the current item
   hash, exact URLs and proposed notes. Save the completed check in
   `docs/trials/2026-12-fresh-source-check.json`: checkedAt is an ISO date,
   checkedBy identifies Ada home, each supportsNote is true and observation says
   what was actually read. Do not mark unchecked pages true. Commit the frozen
   items and this check via Ada; the paid mode refuses a dirty worktree, an
   existing run log or a missing/hash-mismatched check.
3. `node scripts/fresh-items-trial.ts --plan --pair-b` prints an estimate without
   keys or calls. The estimate assumes 300 output tokens and uncached input;
   actual reasoning tokens and cache charges differ. Existing mini prices are
   marked unverified. The $1.50 cap reserves worst-case cost before each call,
   disables Anthropic retries, and stops on unknown-cost errors without retry.
4. With the nightly environment available, run ONCE:
   `node scripts/fresh-items-trial.ts --pair-b`.
   This runs both pairs, three repetitions per item, 120 planned calls, sharing
   one $1.50 cap. Omitting --pair-b runs A only and does not answer the pair
   comparison. The script prints commit and item hash before its first call,
   atomically saves `docs/trials/2026-12-fresh-items.log` before/after each call,
   charges the nightly ledger and fills this Markdown from that saved report.
   Run files contain synthetic text only. An interrupted run must be investigated,
   not deleted and retried under a fresh cap.
5. `node scripts/fresh-items-trial.ts --render` regenerates this document from
   the saved log without providers. It overwrites manual truth cells; use it
   before, not after, manually scoring every hold_reason. Fill each blank true?
   with true/false and one line why; retain every reason, including false holds.
   Complete the draft paragraph using the measured outcomes, including misses.

The generated report includes per-item verdicts across runs, every individual
reviewer's reason and hold_reason, combined false holds out of 18 correct-item
runs per pair, defects withheld out of 12, specifically held counts, missed
kinds, incomplete/unusable rows, and matched pair agreement out of 30.
Do not confuse combined counts with the 36/24 individual opinions per pair.
Rubric, prompt and items must not change after any paid call in this task.

Limits: small synthetic sample, repeated items, two providers, shared Opus model,
no random independent sample. Models cannot fetch sources. The URL check is a
human/coordinator check of the answer key. Partial or refused calls do not count
as successful defect detection. None of these results alone establishes broad
generalization.

Forum reply draft (NOT POSTED; fill after the run, approval required to post):

> Thanks for suggesting fresh items and another reviewer pair. We froze six new
> correct lessons with real documentation sources and four new defect mechanisms
> before testing, without changing the rubric. [Insert false holds, defect
> catches and misses, pair agreement, and checked hold reasons from the saved
> run.] The second configuration shares Opus at lower effort; this remains a
> small synthetic trial across two providers, not proof of generalization.
