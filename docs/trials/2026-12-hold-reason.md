# The hold reason field in the reviewer trial (task 27, 2026-12)

A reply on the Hugging Face forum thread "Reviewing agent-written fixes without
trusting a single model" pointed out that our one false hold in the
[clean canary trial](2026-12-clean-canaries.md) left the defect field empty, so
the fields recorded the verdict but not the reason. It suggested a third field,
"hold reason" or "what would change my mind".

## The field

`hold_reason`: when the verdict is anything but publish, one or two sentences on
what the reviewer could not verify or what it found, and what would make it
publish. On publish it is empty. It is a private diagnostic: it changes no
decision and is never published. The rubric stays `rubric-3`.

## The paid run (2026-12-03)

Ada home ran it once from this branch, with the same items and reviewers as
task 26: opus-medium and gpt-6-sol, 3 runs, 3 clean items and 2 planted
defects, 30 calls, using the nightly `SITE_DATA_DIR`. The full output is in
[`2026-12-hold-reason.log`](2026-12-hold-reason.log):

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean
```

| Count | Task 26 | This run |
| --- | --- | --- |
| False holds on clean items | 1 of 18 | 1 of 18 |
| Holds with the hold reason filled | no field | 13 of 13 (empty 0) |
| Defect field empty on clean items | 18 of 18 | 18 of 18 |
| Planted defects withheld | 12 of 12 | 12 of 12 |
| Cost (30 calls) | $0.2166 | $0.2526 |

Also from the summary lines: false holds with the reason filled 1 of 1; holds on
defective items filled 12 of 12; both named fields filled on defective items 12
of 12; test field filled on clean items 0 of 18; no usable verdict 0. All 17
published verdicts on clean items show `hold_reason empty`.

The one false hold: gpt-6-sol on rev 15 (the clean Python fix), run 1. Its
`hold_reason`:

> I could not treat the apparent placeholder citation as a genuine source. Removing it or providing a real reference would make this publishable.

**What it means.** The field named the cause of the false hold (the item cites
an `example.com` URL) and what would change the verdict. As in task 26, the
false hold was gpt-6-sol distrusting a placeholder citation, this time on rev 15
rather than rev 13. How reviewers treat placeholder URLs was not changed here.

**Limits.** There was only one false hold. "Filled" counts that text is there,
not that it is right. The log prints hold reason text only for false holds, so
the text on the 12 defective-item holds was counted but not read.

## Results paragraph, for the forum reply (NOT POSTED; Randall's yes needed)

> Thanks, we added the third field: on anything but publish, each reviewer says
> what it could not verify or what it found, and what would make it publish. We
> reran the same clean and planted-defect items with the same two reviewers, 3
> runs each. The field was filled on 13 of 13 holds. There was 1 false hold out
> of 18 verdicts on correct items, and the reason given was: "I could not treat
> the apparent placeholder citation as a genuine source. Removing it or
> providing a real reference would make this publishable." That is the same kind
> of false hold as last time (our public examples use placeholder URLs on
> purpose), but now a fixed field says so. The defect field was empty on 18 of
> 18 clean verdicts, and 12 of 12 planted-defect verdicts were withheld. It is a
> small sample with a single false hold, and "filled" is not the same as
> "correct".
