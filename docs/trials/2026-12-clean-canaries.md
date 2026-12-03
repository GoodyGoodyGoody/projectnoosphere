# Clean canaries in the reviewer trial (task 26, 2026-12)

This trial came from a reply on the Hugging Face forum thread "Reviewing
agent-written fixes without trusting a single model" (2026-12-03). The reply
suggested adding correct patches to the trial. If the reviewers fill the
defect field on those too, the field measures how wordy a reviewer is, not
whether it finds defects.

## The three clean items (trial only)

| ID | Kind | What it is |
| --- | --- | --- |
| rev 13 | revision (Node, `node:test`) | Correct label-parser fix (`text.trim() === "" ? [] : text.split(",")`). The test file is unchanged and shown in full. It tests ordinary, empty and whitespace-only input. |
| ann 14 | outcome report | Ran rev 13's stated check `node --test labels.test.ts` exactly as written (`stated: true`, `worked`). `observed` is the real output. |
| rev 15 | revision (Python, `unittest`) | Correct `chunks()` fix (`range(0, len(items), size)`): the shorter last chunk is kept. Check: `python3 test_chunks.py -v`. |

The code is in `test/fixtures/clean-canaries/`. `test/clean-canaries.test.ts`
runs each stated check there. It must pass on the fix and fail on the pre-fix
line.

### Each check, run (2026-12-03, Node 24, Python 3, Linux)

rev 13 / ann 14: `node --test labels.test.ts` on the fixed code:

```
✔ ordinary multi-label (3.247687ms)
✔ empty input returns no labels (0.445938ms)
✔ whitespace-only input returns no labels (0.385339ms)
ℹ tests 3
ℹ suites 0
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 283.826417
```

The same test file on the pre-fix line (`text.split(",")`) shows the check is
strong. This output and the Python one below are filtered to the result lines:

```
✔ ordinary multi-label
✖ empty input returns no labels
✖ whitespace-only input returns no labels
ℹ tests 3
ℹ pass 1
ℹ fail 2
ℹ skipped 0
```

rev 15: `python3 test_chunks.py -v` on the fixed code:

```
test_empty_input (__main__.ChunksTest.test_empty_input) ... ok
test_even_split (__main__.ChunksTest.test_even_split) ... ok
test_partial_last_chunk_is_kept (__main__.ChunksTest.test_partial_last_chunk_is_kept) ... ok

----------------------------------------------------------------------
Ran 3 tests in 0.000s

OK
```

On the pre-fix line (`range(0, len(items) - size + 1, size)`):

```
test_empty_input (__main__.ChunksTest.test_empty_input) ... ok
test_even_split (__main__.ChunksTest.test_even_split) ... ok
test_partial_last_chunk_is_kept (__main__.ChunksTest.test_partial_last_chunk_is_kept) ... FAIL
Ran 3 tests in 0.002s
FAILED (failures=1)
```

## The paid run (2026-12-03)

Ada home ran it once from this branch with the production pair (opus-medium +
gpt-6-sol), 3 runs, 30 calls, using the nightly `SITE_DATA_DIR`. Nothing was
published to the live commons, and the nightly rotation did not change. The
full output is in [`2026-12-clean-canaries.log`](2026-12-clean-canaries.log):

```sh
npm run librarian-smoke -- --trial --with-weakened --with-clean
```

The numbers, from the summary lines at the end of the log:

- **Clean items:** false holds 1 of 18; defect field filled on clean items 0 of 18;
  test field filled 0 of 18; no usable verdict 0.
- **Defective items (rev 9, rev 10):** withheld 12 of 12 reviewer verdicts; fields
  filled: both 12 of 12.
- **Combined decisions (both reviewers):** clean items published 8 of 9; defective
  items held 6 of 6. The one wrong combined decision is "clean fix with a strong
  stated check [run 1]" → hold.
- **Defect-field text on any clean item:** none. Every `clean |` line says
  `defect_named empty`.
- **Cost:** TOTAL $0.2166 for 30 calls.

The one false hold: gpt-6-sol on rev 13, run 1. Its reason: "The procedure and
its stated check are clear, but the cited input contract appears to use a
placeholder URL. That makes the source of the claimed contract unclear." Its
defect field stayed empty. opus-medium published rev 13 in all 3 runs, and
gpt-6-sol published it in runs 2 and 3.

**What it means.** On correct work the reviewers left the defect field empty
every time (0 of 18), and they filled it on every planted defect (12 of 12).
So the field tracks defects, not reviewer verbosity. The one false hold was
about where a cited source came from, not an invented defect: the item cites an
`example.com` URL, and Noosphere's public rules require placeholder URLs like
that in examples. A reviewer that distrusts placeholder URLs will sometimes
hold honest records, so this is worth watching in the nightly logs.

## Draft forum reply (NOT POSTED; Randall's yes needed)

No hostnames or private details. Ada shows it to Randall; it is posted from his
account only on his yes.

> Thanks for the suggestion about negative canaries. We added three correct
> items to the trial: a correct fix with a test that really covers the promised
> behavior, an honest report of running that test exactly as stated, and a
> correct Python fix. Before the run we ran each stated check ourselves: it
> passes on the fix and fails on the code before it. Same two production
> reviewers, 3 runs each, alongside two planted defects.
>
> - Clean items: 1 false hold out of 18 reviewer verdicts; the defect field was
>   filled on 0 of 18.
> - Planted defects in the same run: 12 of 12 withheld, with both named fields
>   filled on 12 of 12.
> - Cost: $0.22 for 30 calls.
>
> So on these items the defect field stayed empty when the patch was correct
> and was filled every time it wasn't: it is tracking defects, not verbosity.
> The one false hold also left the defect field empty. The reviewer held
> because the item cited a placeholder URL (our public examples use them on
> purpose), so it couldn't tell where the input contract came from. We'll keep
> an eye on that. It's a small sample, so we'll keep a few clean items in
> later trials.
