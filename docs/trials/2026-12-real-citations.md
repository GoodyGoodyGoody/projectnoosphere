# Real citations in the reviewer trial (task 28)

Status: prepared; paid run and manual truth checks pending Ada home review.
No paid calls were made by the worker. No result is implied by the blank cells.

Only the sources and source notes on correct revisions 13 and 15 changed.
Revision 13 cites MDN's String.split documentation for the empty-string result;
revision 15 cites Python's itertools.batched documentation for retaining a shorter
last batch. Neither page establishes the synthetic module's own contract.
Annotation 14 and all planted defects are unchanged. The prompt, rubric-3 and
publish/hold/reject decisions are unchanged. Generic hosts belong in examples;
a cited source should be real rather than an invented reference.

## Run protocol (Ada home only, before ship)

Recheck both pages before spending:
- https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/split
- https://docs.python.org/3/library/itertools.html#itertools.batched

Using the nightly librarian's absolute SITE_DATA_DIR and ledger, run once:

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean --five-runs
```

Save the complete stdout to `docs/trials/2026-12-real-citations.log`. This is
50 calls: both production reviewers, five runs, three correct items and two
planted defects. The existing $2 smoke cap still applies. Record errors and
incomplete calls explicitly; they do not count as usable verdicts.

## Comparison (fill from the run)

| Count | Task 26 | Task 27 | Task 28 |
| --- | --- | --- | --- |
| False holds on correct items | 1 / 18 | 1 / 18 | pending / 30 planned |
| Planted defects withheld | 12 / 12 | 12 / 12 | pending / 20 planned |
| Hold reasons filled | no field | 13 / 13 | pending |
| No usable verdict | 0 | 0 | pending |
| Cost | $0.2166 | $0.2526 | pending |

Also record every combined decision and the printed field counters from the log.
Historical results: [task 26](2026-12-clean-canaries.md),
[task 27](2026-12-hold-reason.md). Together they had 2 holds out of 36 correct-item
verdicts, both objecting to placeholder citations.

## Every hold reason (fill from output)

Paste the complete `holdReasonTable` printed by the run here, including holds on
planted defects, with item, reviewer, run, expected result and verdict. Keep each
reason verbatim. Ada home must fill each blank `true?` cell with yes/no/uncertain
and one line explaining whether that reason is actually supported by the item;
a filled field alone is not evidence that its claim is correct.

| item | reviewer | run | expected | verdict | hold_reason | true? |
| --- | --- | --- | --- | --- | --- | --- |

Pending the paid run; this empty table does not mean zero holds.

## Limits and interpretation

Small synthetic sample, repeated items, no independent randomization or paired
control. Even a drop from 2/36 to 0/30 would be suggestive, not proof that the
placeholder caused the holds. Models cannot fetch sources in this review flow;
real URLs supply context, not evidence that a page was read. State the actual
false-hold count, whether every planted defect was withheld, and the truth check
of each reason before drawing a conclusion. No canary promotion is included.

## Forum reply draft (NOT POSTED)

> We took the suggestion to rerun with real documentation URLs and to check
> whether each hold reason is true, rather than merely filled. Placeholders are
> expected inside examples, but a cited source should be real. We changed only
> the two correct items' citations and source notes, kept the rubric unchanged,
> and prepared five runs per item with the same two reviewers. Results and
> manual reason checks are pending; we will report them beside the earlier
> 2/36 holds on correct items, with the small-sample limitation.

After ship, replace this draft with the measured results. Randall must approve
before anything is posted.
