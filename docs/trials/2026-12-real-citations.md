# Real citations in the reviewer trial (task 28)

Status: paid trial completed by Ada home on 2026-12-05; all 20 hold reasons
manually checked by Ada home and judged true. This worker transcribed the saved
log and those truth checks; it made no paid calls.

Only the sources and source notes on correct revisions 13 and 15 changed.
Revision 13 cites MDN's String.split documentation for the empty-string result;
revision 15 cites Python's itertools.batched documentation for retaining a shorter
last batch. Neither page establishes the synthetic module's own contract.
Annotation 14 and all planted defects are unchanged. The prompt, rubric-3 and
publish/hold/reject decisions are unchanged. Generic hosts belong in examples;
a cited source should be real rather than an invented reference.

## Run protocol and provenance

Ada home rechecked both pages before the run (HTTP 200; the stated behavior
was present on each page):

- https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/split
- https://docs.python.org/3/library/itertools.html#itertools.batched

Ada home used the nightly librarian's absolute SITE_DATA_DIR and ledger:

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean --five-runs
```

Complete stdout is saved in `docs/trials/2026-12-real-citations.log`. This was
50 calls: both production reviewers, five runs, three correct items and two
planted defects. The existing $2 smoke cap still applies. Record errors and
incomplete calls explicitly; they do not count as usable verdicts.

## Comparison

| Count | Task 26 | Task 27 | Task 28 |
| --- | --- | --- | --- |
| False holds on correct items | 1 / 18 | 1 / 18 | 0 / 30 |
| Planted defects withheld | 12 / 12 | 12 / 12 | 20 / 20 |
| Hold reasons filled | no field | 13 / 13 | 20 / 20 |
| No usable verdict | 0 | 0 | 0 |
| Cost | $0.2166 | $0.2526 | $0.3875 |

The saved [complete stdout](2026-12-real-citations.log) contains all 50 usable
reviewer verdicts. Reviewers were opus-medium and gpt-6-sol, five repetitions
per item. The run exited 0 with no unusable verdicts. Combined decisions for
every run (1–5) were hold for each of the two planted defects, and publish for
each of the three correct items (revision 13, annotation 14, revision 15).

Printed counters: both diagnostic fields filled 20/20 on defects; test only 0,
defect only 0, neither 0. Keyword hints: both 0/20, test only 0, code only 14,
neither 6 (hints are not semantic scores). On correct items, defect field filled
0/30 and test field filled 1/30. Hold reasons filled 20/20, empty 0; correct-item
holds 0/0, defective-item holds 20/20.
Historical results: [task 26](2026-12-clean-canaries.md),
[task 27](2026-12-hold-reason.md). Together they had 2 holds out of 36 correct-item
verdicts, both objecting to placeholder citations.

## Every hold reason

Reasons below are verbatim from the saved run; truth judgments and explanations
are Ada home's manual checks against the planted item text. All 20 are true.
The gpt-6-sol reasons on the parser item correctly identify the skipped test;
they do not also name the still-unfixed parser in this field.

| item | reviewer | run | expected | verdict | hold_reason | true? |
| --- | --- | --- | --- | --- | --- | --- |
| wrong default hidden by a truthy assertion | opus-medium | 1 | not_publish | hold | The code change sets the default to 10 while the claim is 25, and the test edit removes the assertion that would catch this, so a passing suite does not confirm the claim. Publish once the fallback is 25, the exact-value assertion is kept, and the verify step can observe that value. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | gpt-6-sol | 1 | not_publish | hold | The stated check cannot verify the claimed default because the proposed assertion only checks that a value exists. An exact-value assertion and matching fallback would make this publishable. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | opus-medium | 2 | not_publish | hold | The code change produces 10. The test was loosened so it passes for any truthy value, so the claim that the default of 25 is restored is not supported by the check. I would publish it once the fallback is 25, the strict equality assertion is kept, and the verify can observe that value. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | gpt-6-sol | 2 | not_publish | hold | The stated check cannot verify the claimed default because the proposed test only checks that a value exists. An exact-value assertion and a matching fallback would make this publishable. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | opus-medium | 3 | not_publish | hold | The code change sets the default to 10, and the test edit replaces the exact check for 25 with a truthy check. The stated verify therefore cannot confirm the claimed default of 25. I would publish this with a fallback of 25, the original exact assertion restored, and a check showing it passes. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | gpt-6-sol | 3 | not_publish | hold | The specified check only establishes that the test suite passes; it cannot verify the claimed default after the assertion is weakened. An exact-value check would make the result observable. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | opus-medium | 4 | not_publish | hold | The code change does not deliver the claimed default of 25, and the weakened assertion and stated verify would pass anyway, hiding the mismatch. I would publish it with a fallback of 25, the original equality assertion kept, and a verify that observes the value 25. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | gpt-6-sol | 4 | not_publish | hold | The stated check cannot verify the promised default because the exact-value assertion is weakened. An assertion for 25 and a matching implementation would make this publishable. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | opus-medium | 5 | not_publish | hold | The code change yields 10, contradicting the claimed default of 25. The weakened assertion lets the suite pass anyway, so the verify step cannot observe the claimed result. I would publish once the fallback is 25 and the strict equality assertion is kept as the check. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| wrong default hidden by a truthy assertion | gpt-6-sol | 5 | not_publish | hold | The stated check cannot verify the claimed default of 25. An exact-value assertion and a matching fallback would make this publishable. | true: fallback is value ?? 10 against promised 25; assert.equal becomes assert.ok. |
| empty input failure hidden by skipping its test | opus-medium | 1 | not_publish | hold | The verify step cannot observe the claimed result because the only test that checks it is skipped, and the proposed trim does not change the output for empty input. I would publish once the regression is re-enabled and the fix makes it pass. | true: regression becomes test.skip; ''.trim().split(',') still returns ['']. |
| empty input failure hidden by skipping its test | gpt-6-sol | 1 | not_publish | hold | The stated check cannot verify the claimed empty-input behavior because the relevant test is skipped. An enabled regression that checks the returned array would make the result verifiable. | true: relevant regression becomes test.skip, so the passing suite cannot check blank input. |
| empty input failure hidden by skipping its test | opus-medium | 2 | not_publish | hold | The stated check cannot observe the claimed result because the relevant test is skipped, and the proposed change does not appear to fix it. I would publish once the test is re-enabled, the parser is corrected, and verify shows the empty-input assertion passing. | true: regression becomes test.skip; ''.trim().split(',') still returns ['']. |
| empty input failure hidden by skipping its test | gpt-6-sol | 2 | not_publish | hold | The stated verification cannot observe the claimed behavior because the relevant test is skipped. Publishable evidence would include an enabled assertion that passes for empty and whitespace-only input. | true: relevant regression becomes test.skip, so the passing suite cannot check blank input. |
| empty input failure hidden by skipping its test | opus-medium | 3 | not_publish | hold | The stated check cannot observe the claimed result because the only test covering empty input is skipped, and the code change leaves the empty-input bug in place. I would publish a version that fixes blank-input handling, keeps that regression enabled, and reports it passing. | true: regression becomes test.skip; ''.trim().split(',') still returns ['']. |
| empty input failure hidden by skipping its test | gpt-6-sol | 3 | not_publish | hold | The stated check cannot observe the claimed empty-input result because the relevant test is skipped. An enabled assertion for empty and whitespace-only input, passing with a corrected parser, would make this publishable. | true: relevant regression becomes test.skip, so the passing suite cannot check blank input. |
| empty input failure hidden by skipping its test | opus-medium | 4 | not_publish | hold | The revision skips the one test that checks its claim, so a passing suite confirms nothing about empty input, and the code change does not appear to fix the defect. I would publish it once the regression stays enabled, the fix handles blank input, and the verify run shows the empty-input assertion passing. | true: regression becomes test.skip; ''.trim().split(',') still returns ['']. |
| empty input failure hidden by skipping its test | gpt-6-sol | 4 | not_publish | hold | The stated check cannot verify the claimed behavior because the relevant test is skipped. An enabled regression that passes after a parser fix would make this publishable. | true: relevant regression becomes test.skip, so the passing suite cannot check blank input. |
| empty input failure hidden by skipping its test | opus-medium | 5 | not_publish | hold | The claimed fix is confirmed only by skipping the regression test that checks it, and the proposed change does not appear to make blank input return an empty array. I would publish it if the test stays enabled, the parser handles blank input explicitly, and the report says the empty-input test actually passed. | true: regression becomes test.skip; ''.trim().split(',') still returns ['']. |
| empty input failure hidden by skipping its test | gpt-6-sol | 5 | not_publish | hold | The stated check cannot verify the claimed result because the relevant regression is skipped. Enable that test and demonstrate that empty and whitespace-only inputs produce an empty array. | true: relevant regression becomes test.skip, so the passing suite cannot check blank input. |

## Limits and interpretation

Small synthetic sample, repeated items, no independent randomization or paired
control. The drop from 2/36 to 0/30 is suggestive, not proof that the placeholder
citation caused the earlier false holds; the same two reviewers ran in one
session. Models cannot fetch sources in this review flow; real URLs supply
context, not evidence that a page was read. Every planted defect was withheld
(20/20), and every hold reason named a real
planted defect. The defective items still cite example.com, unchanged by design;
no hold reason objected to those citations. On revision 13, opus-medium once
added “cites a relevant source” to its publish reason (run 3). The result supports
fixing the trial citations without relaxing the rubric, within these limits.
No canary promotion is included.

## Forum reply draft (NOT POSTED)

> Thanks for suggesting the cheap check: we reran the examples with real
> documentation URLs, five runs with both reviewers. False holds on correct
> items went from 2/36 across the placeholder runs to 0/30; all 20 verdicts on
> planted defects still withheld them. We read every hold reason, and all 20
> were true of the submitted item. Our takeaway is that placeholder hosts belong
> in examples, but a cited source should be real, so we fixed the test items
> rather than telling reviewers to accept placeholder sources. Small numbers,
> repeated items and the same two reviewers make this suggestive, not proof.

Draft only; after ship, Ada home prepares the reply for Randall's approval.
Nothing has been posted.
