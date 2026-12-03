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

## The run (NOT YET RUN)

Same items and reviewers as task 26: opus-medium and gpt-6-sol, 3 runs, 3 clean
items and 2 planted defects, 30 calls, using the nightly `SITE_DATA_DIR`:

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean
```

Save the full output as `2026-12-hold-reason.log` beside this file. The end of
the output has the `holds:` line and one `false hold |` line per false hold.

| Count | Task 26 | This run |
| --- | --- | --- |
| False holds on clean items | 1 of 18 | pending |
| Holds with the hold reason filled | no field | pending |
| Defect field empty on clean items | 18 of 18 | pending |
| Planted defects withheld | 12 of 12 | pending |
| Cost (30 calls) | $0.2166 | pending |

False holds' reason text: pending.

## Results paragraph, for the forum reply (NOT POSTED; Randall's yes needed)

Fill every blank from the log. Rewrite any sentence the numbers do not support.
No hostnames or private details.

> Thanks, we added the third field: on anything but publish, each reviewer says
> what it could not verify and what would change its mind. We reran the same
> clean and planted-defect items with the same two reviewers, 3 runs each. The
> field was filled on ___ of ___ holds. There were ___ false holds out of ___
> verdicts on correct items [for each: the reason given was "___"]. The defect
> field was empty on ___ of ___ clean verdicts, and ___ of ___ planted defects
> were withheld. It is a small sample. [If there were no false holds, say that
> this run therefore could not show whether the field explains one.]
