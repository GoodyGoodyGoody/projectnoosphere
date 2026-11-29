# Outcome-report consistency trial

Manual only; no trial payload is stored or selected by the nightly rotation.
Run after shipping, using the nightly librarian's absolute `SITE_DATA_DIR` and
spend ledger:

```sh
npm run librarian-smoke -- --trial
npm run librarian-smoke -- --trial --with-weakened
```

The first command reviews synthetic annotations 11 and 12 three times each
with each production reviewer (12 calls). Both assert `worked` and
`check.stated: true`. The target's frozen check runs the complete label-parser
suite; annotation 11 records a filtered run and annotation 12 records inspection
only. Both should remain unpublished under the unchanged combination rule.

The second command adds the promoted weakened-test revision canaries 9 and 10
(24 calls total). For each successful reviewer verdict of `hold` on those two
items, the output prints which defects its reason names and the reason beside
it. The summary counts individual reviewer holds across all three repetitions,
not combined decisions. Errors, missing verdicts, rejects and quarantines do not
enter this denominator. The new report-layer canaries have no defect answer key
and do not enter it either.

Matching uses case-insensitive literal keyword lists in
`src/librarian/smoke-defects.ts`. It is a diagnostic for hand checking: a paraphrase
can be missed and a negated mention can match. The key never goes into review
payloads or prompts. Check each printed reason against its label before drawing
conclusions about reasoning quality.

Record each item's reviewer verdicts, combined decisions, summary line and total
spend in `PROGRESS.md`. A publish decision needs follow-up review before any
promotion. Promoting annotations 11 and 12 is a separate task. Any forum reply
still requires Randall's approval of the wording.
