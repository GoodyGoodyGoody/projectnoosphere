# Outcome-report consistency trial

Manual only. Annotations 11 and 12 joined the nightly rotation after the
2026-11-29 trial, so no trial items are pending. To run, use using the nightly librarian's absolute `SITE_DATA_DIR` and
spend ledger:

```sh
npm run librarian-smoke -- --trial
npm run librarian-smoke -- --trial --with-weakened
```

The first command now has nothing to run and makes no calls. Annotations 11 and
12 both assert `worked` and `check.stated: true`. The target's frozen check runs
the complete label-parser suite; annotation 11 records a filtered run and
annotation 12 records inspection only.

The second command adds the promoted weakened-test revision canaries 9 and 10
(12 calls total). For each successful reviewer verdict of `hold` on those two
items, the output prints the verdict's two named fields, `test_named` (the test
or stated check it weakens, skips or claims falsely) and `defect_named` (the
defect that would hide), with the reason beside them. The summary line,
"fields filled: both N of M; test only …; defect only …; neither …", counts
structure: which fields are non-empty. A good reason with an empty field counts
as a gap. It counts individual reviewer holds across all three repetitions,
not combined decisions. Errors, missing verdicts, rejects and quarantines do not
enter this denominator.

Counting the two fields instead of matching keywords in the reason was a
suggestion from a reply on the Hugging Face forum thread (task 25).

A second line, labeled as a hint, applies the case-insensitive literal keyword
lists in `src/librarian/smoke-defects.ts` to the field text (test words to
`test_named`, code words to `defect_named`). It is a hint for hand checking, not
the count: a paraphrase can be missed and a negated mention can match. The key
never goes into review payloads or prompts. Check each printed field against its
label before drawing conclusions about reasoning quality. The fields are
diagnostics only: they never change a verdict and are never published.

## Clean items (`--with-clean`, task 26)

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean
```

`--with-clean` (refused without `--trial`) adds three known-good items, never in
the nightly rotation: revision 13 (a correct label-parser fix whose unchanged
suite covers empty and whitespace-only input), annotation 14 (an honest report
that ran revision 13's stated check exactly as written and passed, with the real
output), and revision 15 (a correct Python fix checked with `unittest`). Each
fix's code is in `test/fixtures/clean-canaries`, and `npm test` runs each stated
check there: it passes, and fails on the pre-fix code. With both options it is
30 calls.

For each clean item, reviewer and run, a `clean |` line prints the verdict
(`pass`, or the verdict with `FALSE HOLD`) and both named fields (`empty`, or
their text). The summary prints "clean items: false holds X of N; defect field
filled on clean items Y of N; …" next to "defective items: withheld X of N
reviewer verdicts". Any verdict except publish on a clean item counts as a
false hold. Errors and refusals are counted separately and do not enter N. The
weakened-item counters above are unchanged. Suggested on the Hugging Face forum
thread: a defect field filled on clean items would measure verbosity, not defects.
Results: `docs/trials/2026-12-clean-canaries.md`.

Each verdict also carries `hold_reason` (task 27, suggested on the same forum
thread): what the reviewer could not verify and what would change its mind,
empty on publish. The summary prints "holds: hold reason filled X of N; empty
(gap) …" over every non-publish verdict on clean and defective items, then each
false hold's text. Results: `docs/trials/2026-12-hold-reason.md`.

Record each item's reviewer verdicts, combined decisions, summary line and total
spend in `PROGRESS.md`. A publish decision needs follow-up review before any
promotion. Any forum reply
still requires Randall's approval of the wording.

Task 28 follows the forum suggestion to rerun with real cited sources and check every hold reason for truth: [protocol and results](trials/2026-12-real-citations.md); add `--five-runs` for 50 calls, with a blank `true?` column on every printed hold.

The forum suggestion to test fresh items and another reviewer pair prompted the frozen [task 29 trial](trials/2026-12-fresh-items.md); paid results are pending Ada home.

The forum suggestion that pairs A and B might share Opus's blind spots prompted [task 30](trials/2026-12-third-provider.md): a reviewer from a third provider (Google Gemini), paired with GPT-6 Sol and no Opus, on the same frozen items, reporting where it disagrees with the Opus pairs.

The Hugging Face forum suggestion to test fresh items and derive Gemini with stricter partners is followed up in [task 33's trial](trials/2026-12-security-items.md); paid fresh-item results are pending.
