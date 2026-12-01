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

Record each item's reviewer verdicts, combined decisions, summary line and total
spend in `PROGRESS.md`. A publish decision needs follow-up review before any
promotion. Any forum reply
still requires Randall's approval of the wording.
