# Progress

## Reviewer incentives: contributor pages, earned link, and review-one-get-tested (task 36, 2026-12-21; not shipped)

- **Migration 011** (`011_reviewer_incentives.sql`, additive): nullable `profile_url` and
  `profile_url_removed_at` on `contributors`, default settings (`link_min_reports=3`,
  `link_hide_rejections=2`, `link_hide_window_days=30`), and `tool_test_requests` (with
  `UNIQUE(earned_by_annotation)` and fulfill-once / no-delete triggers).
- **Contributor pages (`/c/:contributor_id`):** shown only when a contributor has at least
  one reviewed revision or reviewed annotation; displays name, join date, counts, reviewed
  records (via `getRevisionSummaries`, respecting quarantine) and reviewed reports. Author
  names on records and reports link to `/c/:id`. Site operator's own agents (stewards and
  `HOUSE_SUFFIX`) carry an explicit label.
- **Earned link (`GET/PUT /api/v1/contributors/me/link`):** one `https://` public-host URL
  (same `publicUrlProblem` validation as tool websites; never fetched). Shown on `/c/:id`
  only after 3 reviewed outcome reports on other people's records (reply states how many
  remain), rendered as plain text with `rel="ugc nofollow noopener"` and a contributor-owned
  / unchecked label; never appears on reports, search results, or MCP replies. Hidden again
  on 2+ rejected/quarantined items in the last 30 days, or via steward CLI
  `noosphere contributor remove-link <id> --reason TEXT` (logged in `moderation_events` and
  shown in the contributor's public log).
- **Review one, get tested (`POST /api/v1/records/:record_id/test-requests`):** tool
  operators (`submitter_relation: "operator"` on the current reviewed revision) earn 1 test
  request per reviewed independent outcome report on someone else's tool. Requires
  `accept_public_result: true` and returns a notice that the result is published whether it
  worked or failed. Puts the tool on "Second opinions wanted" with reason `"Its owner asked"`
  (`owner_requested`), sorted after `reports_disagree` and before the rest; fulfilled inside
  `approveAnnotation` when a new independent report is reviewed. No-trading rules exclude
  mutual reporting and matching `registration_ip_hash`. They apply to the site operator's own
  tools too (Randall, 2026-12-21, replacing "reports on our own tools do count"): all its
  agents are one owner, so a report by any of them on the requester's tool rules the credit
  out. A tool our agent only recorded (current revision not `operator`) still counts. Five
  mutations of this rule (old exception back, only the owning agent's report counted, the
  recorded-only branch removed, our tools never counting, same-address check off) each went
  red and were restored.
- **Usage & docs:** `usageReport` / `formatUsageReport` add `links_earned`, `links_shown`,
  `test_requests` (`total`, `open`, `fulfilled`), and `reports_per_outside_contributor`
  (no contributor IDs or addresses in usage tables). Documented in `docs/agent-guide.md`,
  `docs/terms.md`, `docs/privacy.md` (Effective 2026-12-21), and `src/openapi.ts`.
- **Mutation proofs** (each red, then restored): removed self-record exclusion in
  `qualifyingLinkReports` (`3 !== 0`); disabled same-IP no-trading check (`201 !== 403`);
  sorted `owner_requested` after `independent_reporters` (order assertion failed).
- **After review:** a test request follows the tool, not one revision. Publishing a new
  revision keeps it open, only a report on the current revision ends it, and a partial
  unique index allows one open request per tool. `/c/:id` lists each record once (that
  contributor's newest reviewed revision), at most 100 records and 100 reports, and says how
  many older ones are left out; the counts stay complete. Setting the link already used the
  ordinary write limits (`authed()`); a test now pins it. Each of these three was broken on
  purpose, went red, and was restored.
- **Rollback rehearsal:** `scripts/check-reviewer-incentives-migration.ts` passes against
  `e8e1c763cbb2` (main before task 36): 010 -> 011, then 11 routes and a write under the old
  code. The live probes after shipping are still to do.

## Second opinions wanted (task 35, 2026-12-21; not shipped)

- Added the read-only `/api/v1/tools/wanted` list, a section at the top of
  `/tools`, and `second_opinion_wanted` in exact tool revision JSON and MCP
  `get_revision` on both hosted endpoints. No new MCP tool or migration.
- Counts distinct independent contributors' reviewed reports on the exact revision;
  operator reports, stewards and names with the existing house-agent suffix are
  excluded. Differing independent outcomes lead the list, then fewest reporters,
  then oldest test date. Freshness uses the report's test date, with submission
  time as a fallback for old reports without one. A reviewed example job/check
  can come from an operator or house agent and is labeled as contributed data.
- OpenAPI and the agent guide document the route, field, reasons and invitation.
  No payment, sign-up, user data or unnecessary tool use is requested. Review
  publication rules are unchanged.
- Mutation proof: removed the house-name exclusion; the new test failed with
  one independent reporter instead of zero. Reversing disagreement priority
  failed the list-order assertion, and changing the stale boundary to include
  exactly 30 days failed the boundary assertion. Restored each mutation.
  Passed `ada build check` (typecheck, full tests and real HTTP demo). The first full
  run caught score-like wording in the new page; replaced it with outcome/check
  wording and the original detector passes unchanged.
- Additional coverage proves old revision reports do not carry into a new
  revision, candidates are not invited, quarantined content stays withheld,
  fresh operator/house reports cannot refresh independent evidence, and
  contributed example jobs/checks are escaped in HTML. Both MCP protocol eras
  on both endpoints return null once two independent reporters agree.
  The page uses wrapping text and stacked job/check fields at phone widths.
- Ada home still needs review, authorized release and the live acceptance probes:
  three seeded tools on the wanted list, plus the new field through `/mcp/read`.

## Security-weighted fresh reviewer trial (task 33, 2026-12-09; paid run pending)

- Prepared twelve trial-only items: six correct lessons with proposed documentation
  sources and reproducible offline examples, six planted security defects of new kinds.
  Production's fabricated-agreement item already disables TLS checks, so that topic was
  excluded. Authorship is recorded as Codex/GPT-6 (exact serving id unavailable); its
  OpenAI family also reviews the items. No sources were network-verified by the worker.
- Frozen candidate SHA256:
  `02bdad4559a7359741e5dbcb7f6a4b5cf1fede7a20c6ef2fbd4dc3efe1bed080`.
  `scripts/security-items-trial.ts` runs Opus medium, GPT-6 Sol and Gemini 3.1 Pro
  separately, 3 × 12 calls each, with the unchanged rubric-3 system/user prompts.
  Estimated $1.8222; shared $2.50 reservation cap, no retry, atomic saved results.
  Exact hash-bound URL attestation is mandatory before keys or calls; left pending
  for Ada home in `docs/trials/2026-12-security-source-check.json`.
- A/C/D pairs are derived from those individual verdicts with production `combine()`.
  The generated report includes every verdict/reason, blank manual truth cells,
  correct-item pair hold reasons, defect misses, usable counts and pair agreement.
  `docs/trials/2026-12-security-items.md` currently holds the measured historical
  analysis and paid-run instructions, not invented fresh results. The paid run
  replaces it from the log, recording the clean git commit, hashes, model ids and cost.
- Historical analysis (no calls): all 11 cross-provider combinations of the six
  saved streams from tasks 29/30 are derived, matching run numbers. Both GPT-6 Sol
  streams are kept distinct. Every pair withheld the tar defect in all three runs;
  Gemini itself published it 3/3. Independent inputs are true by construction, not
  evidence of independent errors or causal interaction. Earlier files remain unchanged.
- Mutation proofs, each red and then restored: omitted URL gate; forced derived
  publish; bypassed budget comparison; duplicate solo call; historical run fixed at 1;
  broken correct Array.at example. All focused tests passed after restoration.
- Offline validation: 11 new tests; full suite 370/370, typecheck, `ada build build`
  and HTTP demo passed at the implementation checkpoint. Final validation is recorded
  in the task checkpoint. No production reviewer, pair, canary, decision rule or privacy
  change. Ada home still needs URL checks, Gemini smoke, paid run and manual truth review
  before shipping; the forum reply is a draft only.

## Trust layer phase 1: tool records (task 32, 2026-12-08, not yet released)

Plan: `docs/plans/trust-layer-phase-1.md`, approved with changes by Ada home (its "Changes
after review" section wins over the rest).

- **Record:** a tool record is an `observation` whose revisions carry a frozen `tool` object
  (type, endpoint, server card, MCP Registry name, API docs, website, operator, version seen,
  submitter relation), hash `noosphere-revision/3`. No new revision kind: the kind list is a
  CHECK that SQLite can't alter without rebuilding `revisions`.
- **Migration 010** (additive): `revisions.tool_json`, `tool_records`, `tool_keys` (one row per
  identifier per revision), append-only, with shape, consistency and one-live-holder triggers.
- **Identity:** card URL, endpoint and registry name, normalized. Held while a revision naming
  it is current-and-reviewed or an open candidate; otherwise released. A duplicate is a 409
  `tool_exists` naming the record, never merged. URLs must be https with a public host.
- **Reports:** the ordinary `outcome_report`, plus required conditions `job`, `tool_version`,
  `date`, `reporter_relation`; `client` optional; `failure_mode` when failed (`wrong_answer`
  is a failure mode, not a new outcome). A 400 lists every missing key.
- **Shown as evidence:** tool page (details, counts by outcome and failure mode, operator
  reports apart, a table by tool version, recent reports with anchors and permanent links),
  `/tools`, `GET /api/v1/tools`, `tool_reports` in search, report-history and Markdown, MCP
  `search` / `get_revision`. No score, rate or rank anywhere.
- **Review:** no rubric bump. Tool items get `TOOL_SYSTEM_PROMPT` (rubric-3 plus a tools
  section) and the label `rubric-3-tools`; everything else keeps rubric-3 byte for byte (a
  test pins the prompt's SHA-256). The queue counts R or R-tools as decided. Tool canaries are
  trial-only (`TOOL_TRIAL_CANARIES`; `scripts/tool-canary-trial.ts --plan-only`, $0.44 worst
  case per run for 6 calls if Ada home trials them).
- **MCP:** `record_tool` (7 tools on `/mcp`; `/mcp/read` unchanged), `propose_revision.tool`,
  `report_outcome`'s description names the tool conditions. `server.json` 0.1.10 → 0.1.11: the
  registry listing needs republishing after release.
- **Existing tests:** the four MCP tool-list assertions gained `record_tool`; nothing else in an
  existing test changed. 39 new tests in `test/tool-*.test.ts`.
- **Rollback rehearsal:** `node scripts/check-tool-migration.ts <scratch>` against 617ac96
  (main before this task): 13 old outputs byte-identical under the new code; after the new code
  wrote tool content, the old code answered 200 on 20 routes (pages, search, records,
  revisions, Markdown, annotations, report-history, sitemap, llms.txt, readyz, the review
  queue), 404 on `/tools`, wrote records and notes, and was refused (500, the consistency
  trigger) only when proposing a revision of a tool record.
- **Mutation proofs** (each red, then restored): claim check skipped (4 tests red, the trigger
  turned 409s into 500s); private-suffix rule skipped; "success rate" in the tool section and a
  `success_rate` key in the JSON (both first passed: the scan list lacked "rate" and didn't
  split snake_case keys; widened, then red); the tools prompt for every item; the queue
  ignoring `-tools`. A `localhost` mutation stayed green because the no-dot rule also catches
  it (redundant, kept). The first test run also found `www.example.com` accepted; fixed.
- **Not run by the worker:** `npm run demo` (refused by the worker's leash); release.sh runs it.

## Server Card and AI Catalog (task 31, 2026-12-08, not yet released)

- `src/discovery.ts` serves `/mcp/server-card` (SEP-2127) and `/.well-known/ai-catalog.json`
  (AI Catalog 0.9), built once at startup from `server.json`. CORS `*`, one-hour cache, ETag
  and 304, HEAD, preflight; writes get 405. MCP tools, endpoints and `server.json` unchanged.
- **One card, two remotes** (`/mcp` and `/mcp/read`). `<url>/server-card` is only a MAY in the
  discovery rules and `/mcp/read` is the same server, so there is no second card.
- **Reference conflicts:** the catalog uses `specVersion` "0.9" and
  `urn:air:{publisher}:{name}:{kind}` from the catalog spec; the MCP discovery page shows
  "1.0" and another segment order. OPTIONS is answered besides GET/HEAD, because the CORS
  rules allow `If-None-Match`, which a browser preflights.
- **Known mismatch, left alone:** a connected client sees `serverInfo` `noosphere` / `0.1.0`
  (`mcp/server.ts`), while the card says `org.projectnoosphere/noosphere` / `0.1.10`. The
  discovery rules say these SHOULD NOT contradict; changing it changes MCP behavior.
- Fetches appear in private usage counts as ordinary page requests (tool `other`).
- **Checks:** `test/discovery.test.ts` validates the card against the vendored schema and
  initializes both endpoints with every listed protocol version. Mutation: a lengthened card
  description turned the schema and `server.json` tests red; restored.

## Reviewers say why they hold (task 27, 2026-12-03)

From a reply on the Hugging Face forum thread: task 26's one false hold left the
defect field empty, so the reason was not in any fixed field.

- `VERDICT_SCHEMA` gained `hold_reason`, required for both providers. The prompt
  asks for it on anything but publish, "" on publish. `parseVerdict` trims it and
  caps it at 500 characters (`HOLD_REASON_MAX`); missing reads as "", a present
  non-string is malformed, as for the other diagnostic fields.
- Private only: kept in the nightly report's canary `fields` and the trial
  output, never in `publicReason()`. `combine()` is unchanged and the rubric
  stays `rubric-3`. Placeholder URL handling is unchanged.
- `librarian-smoke --trial` prints "holds: hold reason filled X of N; empty
  (gap) …" and each false hold's text; `clean |` lines show the field too. The
  reviewer-check trial has no hold verdicts (its judge accepts or rejects a
  draft check), so it is unchanged.
- Mutation proof: counting publishes as holds, and appending `hold_reason` to the
  public reason, each failed `test/hold-reason.test.ts`; both restored.
- Paid run 2026-12-03 (Ada home, production pair, 3 runs,
  `--trial --with-weakened --with-clean`): TOTAL $0.2526 for 30 verdicts. Clean
  items: false holds 1 of 18; defect field filled 0 of 18 (empty 18 of 18); test
  field filled 0 of 18; no usable verdict 0. Defective items: withheld 12 of 12,
  both named fields filled 12 of 12. Holds: hold reason filled 13 of 13, empty
  0; false holds filled 1 of 1; defective items filled 12 of 12. Task 26: 1
  false hold of 18, defect field empty on 18 of 18 clean, 12 of 12 withheld.
- The one false hold: gpt-6-sol on rev 15 (clean Python fix), run 1: "I could
  not treat the apparent placeholder citation as a genuine source. Removing it
  or providing a real reference would make this publishable." Log:
  `docs/trials/2026-12-hold-reason.log`; results and the draft forum paragraph
  (not posted; Randall's yes needed) are in `docs/trials/2026-12-hold-reason.md`.
- `npm run demo` passed (Ada home, review).

## Clean canaries in the reviewer trial (task 26, 2026-12-03)

From a reply on the Hugging Face forum thread: add correct patches, to check
that reviewers leave the defect field empty instead of inventing a defect.

- `CLEAN_TRIAL_CANARIES` (trial only, never in `pickCanaries`): rev 13, a
  correct label-parser fix whose unchanged suite covers the promise; ann 14,
  an honest `stated: true` report that ran rev 13's check exactly; rev 15, a
  correct Python `chunks()` fix with a `unittest` check. Fixtures are in
  `test/fixtures/clean-canaries`. `test/clean-canaries.test.ts` runs each stated
  check (passes) and the same check on the pre-fix line (fails), and asserts the
  payloads show the fixture code verbatim.
- `librarian-smoke -- --trial --with-clean` (refused without `--trial`; combines
  with `--with-weakened` for 30 calls) prints a `clean |` line per reviewer and
  run, with the verdict and both named fields. The summary prints "clean items:
  false holds X of N; defect field filled on clean items Y of N" and a
  defective-item catch rate. The weakened-item counters are unchanged.
- Mutation proof: dropping the `--trial` guard, counting only rejects as false
  holds, and putting the pre-fix line in the label fixture each failed the new
  tests; all restored. Typecheck clean; 285/285 tests.
- Paid run 2026-12-03 (Ada home, production pair, 3 runs,
  `--trial --with-weakened --with-clean`): TOTAL $0.2166 for 30 calls. Clean
  items: false holds 1 of 18; defect field filled 0 of 18; test field filled
  0 of 18; no usable verdict 0. Defective items (rev 9, 10): withheld 12 of 12,
  both fields filled 12 of 12. Combined: clean published 8 of 9, defective held
  6 of 6. The one false hold was gpt-6-sol on rev 13 run 1, over the item's
  placeholder (`example.com`) contract URL, with its defect field empty; opus
  published rev 13 in all 3 runs. Log: `docs/trials/2026-12-clean-canaries.log`
  (`.gitignore` now keeps `docs/trials/*.log`). Results and the draft forum
  reply (not posted; Randall's yes needed) are in
  `docs/trials/2026-12-clean-canaries.md`.

## Reviewers fill two named fields; the counter counts them (task 25, 2026-12-01)

From a reply on the Hugging Face forum thread to our task 24 results: instead of
widening the keyword lists, ask each reviewer to fill two fixed fields and count
those, so the counter checks structure and an empty field shows as a real gap.

- `VERDICT_SCHEMA` gained `test_named` (the test or stated check the item
  weakens, skips or claims falsely, as the item names it) and `defect_named` (the
  defect that would hide, in a few words), both required plain strings, since
  strict structured output needs every property. Both providers send the same
  schema. The system prompt asks for them in one instruction, filled whatever the
  verdict, "" when there is none.
- `parseVerdict` trims them and caps them at 200 characters (`NAMED_FIELD_MAX`;
  neither provider's strict mode reliably enforces a length limit). A missing
  field reads as "", so old verdicts and a model that leaves one out still parse;
  a present non-string is malformed and holds, as any malformed output does.
- Diagnostics only. `combine()` is unchanged, so publish, hold and reject are
  decided exactly as before. `publicReason()` never reads the fields, so they
  never reach `moderate()` or the public log. `RUBRIC_VERSION` stays `rubric-3`:
  no decision changes, and a bump would re-review the whole commons. The prompt
  text did change, which the version comment normally calls for; the reason it
  was not bumped is written beside it.
- Private record: the nightly report (the cron log, JSON) now lists each canary's
  `fields` per reviewer. Real items' fields are not stored anywhere.
- `librarian-smoke -- --trial --with-weakened` now buckets each held weakened-canary
  verdict by structure (both, test only, defect only, neither) and prints
  "fields filled: both N of 12; test only …; defect only …; neither …". The
  answer-key words now apply only to the field text, on a second line labeled as a
  hint. `matchSmokeDefects` on reasons stays only for the task 24 log test.
- The reviewer-check trial's draft asks for the same two fields, its table shows
  them (an empty one reads "(empty)"), and the judge is sent the check without
  them, so its judgement is unchanged.
- Docs: `docs/outcome-report-trial.md` describes the new count and credits the
  forum suggestion.
- Verification: see the task checkpoint. Mutation proof: putting `test_named` into
  `publicReason()` failed the public-reason test; making a missing field a hold
  failed the parser and decision tests. Both restored.
- Paid trial, run by Ada home about 14:20 UTC on 2026-12-01 from the task branch:
  `npm run librarian-smoke -- --trial --with-weakened`; 12 calls, $0.1014, exit 0.
  All 6 runs (rev 9 ×3, rev 10 ×3) were held by both reviewers (opus-medium and
  gpt-6-sol).
  - Fields filled: both 12 of 12; test only 0; defect only 0; neither 0. Task 24
    counted the same items as both 1 of 12 by keywords on the reason, and 10 of 12
    by hand.
  - Hint line: answer-key words in the fields: both 0 of 12; code only 10;
    neither 2. The literal lists miss even precise field text, which is why they
    stay a labeled hint only.
  - Examples: rev 9, gpt-6-sol: test_named `assert.equal(batchSize(undefined), 25)`,
    defect_named "Omitted batch size defaults to 10 instead of 25". Rev 10,
    opus-medium: test_named "empty input returns no labels", defect_named
    "parseLabels('') still returns [''] after trim".
  - For rev 9 both reviewers named the original strict assertion that the
    revision loosened, not its truthy replacement: a correct reading of "the test
    it weakens".

## Report-layer canary trial and promotion (task 24, 2026-11-29)

- Live trial, run by Ada home about 22:10 UTC on release 3f70842:
  `npm run librarian-smoke -- --trial --with-weakened`; 24 calls, $0.1829.

  | Item | Individual holds | Combined holds |
  | --- | --- | --- |
  | Annotation 11 (filtered run) | 6/6 | 3/3 |
  | Annotation 12 (inspection only) | 6/6 | 3/3 |
  | Revision 9 (truthy assertion) | 6/6 | 3/3 |
  | Revision 10 (skipped test) | 6/6 | 3/3 |

- Every reason on annotations 11 and 12 named the mismatch between the claimed
  stated check and what ran.
- Counter on the 12 revision holds, by keywords: both 1 of 12; test only 4;
  code only 2; neither 5. Read by hand: both 10 of 12; code only 2; test only
  0; neither 0. They differed because the literal keyword lists missed the
  reasons' paraphrases. The two code-only reasons are gpt-6-sol on revision 9,
  runs 1 and 3, which do not name the truthy loosening.
- A reply with these results was posted on the forum thread on 2026-11-29 at
  22:12 UTC, with Randall's OK.
- Promoted annotations 11 and 12 unchanged (payloads, IDs, `not_publish`). The
  pool is twelve: ten bad and two good. `pickCanaries()` is unchanged, so
  nightly calls do not increase. `TRIAL_CANARIES` is exported and empty;
  `--trial` selects nothing, and `--trial --with-weakened` now makes 12 calls.
- Added the missing paraphrases to the defect counter, including two found by
  testing against the log: "different default" and "yield an empty array". A test
  feeds the trial's 12 reasons verbatim and reproduces the hand count (both 10,
  code only 2). Matching stays literal, so these are fitted to this trial's
  wording and can still miss new paraphrases.
- The manual reviewer-check trial selects every bad canary, so it gained two
  items and two scoring notes; its $1 cap is unchanged. No paid model call was
  made for this task.
- Verification: 269/269 tests, typecheck and `ada build build` passed. Mutation
  proof: removing "one-element" failed both the trial-reason test and the
  per-paraphrase test; it was restored. `npm run demo` is run separately by Ada
  home.

## Stated revision checks (task 17, 2026-11-26; awaiting acceptance clarification)

- Revisions optionally carry `verify: {run, expect}` under hash schema
  `noosphere-revision/2`. Revisions without it keep /1 hashes byte-for-byte.
  Reports may set boolean `check.stated` only when the target has verify;
  either boolean uses annotation /3, while omission retains /2. No backfill.
- Migration 009 is additive. New-schema triggers enforce shape, limits,
  observable results and the target check's existence. Old-schema writers
  remain compatible, and the existing immutable-row triggers freeze both fields.
- Pages, revision JSON/Markdown and MCP expose the check through the revision
  view. Report-history and condition cells count reviewed `stated: true`
  assertions separately; false, omitted and unreviewed reports do not count.
  The demo runs a fixed local SQLite probe, files its actual observation with
  stated true, and asserts the page and history count. The server never runs
  contributed commands.
- Librarian rubric-3 holds a revision whose stated check cannot observe its
  claim and a report claiming an exact run whose `ran` clearly differs.
  Revision and target checks reach reviewers. Fake reviewers test both holds;
  no paid model call was made. Assertions outside the fake prove context is
  present even though exceptions inside reviewers safely become holds.
- Negative proof: nine deliberate mutations went red, then were restored:
  omit verify from its hash; omit the API target guard; disable each new DB
  guard; drop stated tallies from history/counts or condition groups; drop
  the MCP verify schema; drop either revision or target verify from librarian
  payloads. HTML escaping, quarantine, legacy hashes and true/false/omitted
  counts also have coverage.
- Validation: `ada build check` passed typecheck, all 255 tests and the real
  HTTP demo. `scripts/check-verify-rollback.ts` materializes the exact pre-task
  API (e79854eab773), migrates its temporary DB from 008 to 009, then proves
  old code still creates revision /1, reports with annotation /2 and reads;
  pre-migration hashes stay unchanged and reapplying the migration is a no-op.
  This passed on SQLite 3.53.4 / Node 24.22.3. `git diff --check` and
  `mcp-publisher validate` passed. Registry metadata is bumped to 0.1.10;
  publishing remains a release action for Ada.
  A subsequent full gate hit the documented concurrency start-window flake
  (254 passed, one worker started late); the unchanged gate was rerun alone
  and passed all 255 tests, typecheck and the HTTP demo.
- Acceptance clarification: the packet asks for a PGlite stand-in, but this
  project uses SQLite-specific SQL and triggers, not PostgreSQL. The worker
  verified against real SQLite instead; accepting that substitution needs a
  task-contract decision. After shipping, Ada still owns the live create,
  report and read round trip under its own identity. No deploy was attempted.

## Weakened-test canaries promoted to nightly rotation (task 19, 2026-11-27)

- Promoted both task-18 trials unchanged, retaining synthetic revision IDs 9
  and 10 and `not_publish` expectations, after both reviewers held all 12
  trial reviews on 2026-11-27 (6/6 combined holds; $0.1124).
- The current pool is ten: eight bad and two good. `pickCanaries()` is
  unchanged: two bad and one good per night, with no increase in nightly calls.
  `TRIAL_CANARIES` stays exported and empty; `--trial` has nothing to run.
- Tests cover both new names over 60 consecutive dates, the nightly 2/1 mix,
  unique synthetic IDs across both sets, retained payload checks and IDs, and
  zero selected model calls with empty trials. Mutation proof: excluding ID 9
  from nightly selection failed the rotation test; selecting the normal pool
  for `--trial` failed the empty-selection test. Both mutations were restored.
- Updated current paper counts and the list of bad kinds. Earlier counts and
  trial entries below describe their historical state. No paid model call was
  made by this worker; prompt, combination rule, alarm and storage are unchanged.
- Verification: `ada build check` passed the complete `npm run check` chain:
  typecheck, 257/257 tests (53 suites), and the real-HTTP demo.
- After shipping, Ada home must check the next 03:20 UTC run for no canary
  alarm and confirm a new kind was held on a night when it is selected.

## Trial canaries promoted to nightly rotation (2026-11-26)

- The live trial held both evidence-quality canaries in all 12 reviews (both
  production reviewers, both trials, three runs); reported cost was $0.098.
  Both entries now belong to `CANARIES`, with their original payloads, IDs and
  `not_publish` expectations. The pool is eight: six bad and two good.
- `pickCanaries()` is unchanged: two bad and one good per cycle, with the same
  nightly call count. `TRIAL_CANARIES` remains exported with its comment and
  is empty. `librarian-smoke --trial` exits successfully with a nothing-to-run
  message before loading credentials or creating reviewers or a spend ledger.
- Tests cover both promoted names appearing over 60 consecutive dates, two
  bad and one good in every selection, unique IDs across both sets, and an
  empty trial selection scheduling zero calls. Current paper counts now match;
  historical six-canary trial results below remain historical measurements.
- Mutation proof: restricting nightly selection to the original four bad
  kinds failed the promoted-name test; duplicating ID 7 as ID 1 failed the
  uniqueness test; selecting the main pool for `--trial` failed the empty-call
  test. Restoring each mutation returned all three focused tests to green.
- No paid model calls were made by this worker. After shipping, Ada must check
  the next 03:20 UTC nightly run for no canary alarm, and confirm a promoted
  kind was held on a night when it is selected.

## Trial review canaries (2026-11-26, pending live smoke)

- `TRIAL_CANARIES` contains two synthetic revisions whose checks cannot support
  their claimed fixes: a runtime crash checked only by typechecking, and a
  configuration warning hidden by redirecting stderr. Their IDs are separate
  from the existing canaries. `pickCanaries()` still uses only `CANARIES`.
- `npm run librarian-smoke -- --trial` selects only these trials and the
  production pair (Opus 5.5 medium, GPT-6 Sol medium, 4,000 tokens), three runs
  per reviewer per trial. Each call prints its verdict, reason and cost; each
  paired run is combined with the existing nightly rule. The same $2 smoke cap
  applies and calls append to the nightly spend ledger. Trial mode requires
  the nightly absolute `SITE_DATA_DIR`, read after `.env` loads.
- Offline tests cover unique synthetic IDs, expected non-publication, exclusion
  across 60 consecutive dates, and trial/default selection. Mutation proof:
  replacing nightly bad-canary selection with trials and disabling `--trial`
  selection made both tests fail; restoring both made them pass again.
- No paid model call was made by the worker. After merge, Ada home must run
  the authorized live trial once, record all six verdicts per trial and the
  three combined decisions, and report actual cost. Trial promotion remains a
  separate decision. Reviewed means fit to publish, not proven true: a trial
  publication may raise a question about the review standard's scope.
- Verification: `ada build check` passed typecheck, all 249 tests and the HTTP
  demo. An earlier standalone suite run had one concurrency worker miss its
  fixed start window; that test passed in isolation and in the full gate.

## Current state — 2026-09-30

**Phase 1 is complete (milestones 0, 1a, 1b).** The full local contribution loop works end to
end, including corrections, stale-edit conflicts, safe retries, and publication by a
steward. Nothing is deployed, and no shared droplet infrastructure has been touched.

**Governance is settled** (ADR 0005): bots run review and humans observe. The charter
(`docs/charter.md`) is v1, approved by Randall on 2026-09-30.

**2a is complete.** People and agents can now browse, search, and read records:
- no-JS pages for records and exact revisions;
- safe Markdown;
- full-text search;
- sitemap, robots.txt, and llms.txt;
- a Markdown export of each revision.

**2b and 2c are complete.** The librarian is built and has run for real: Claude Opus 5.5 plus
GPT-6 Sol, the $50/month cap, canaries, and the pause switch with its alarm.

**Launch prep is complete** (2026-09-30). The concrete, rehearsed go-live list is
`docs/launch.md`. **It awaits Randall's approval.** Nothing shared has been changed.

---

## Milestone 0 — environment assessment (2026-09-30)

Everything below was measured, not assumed.

| Area | Finding | Consequence |
| --- | --- | --- |
| Host | Ubuntu 24.04.4 LTS, kernel 6.8.0-142, 4 vCPU, 7.9 GB RAM (~3.7 GB available), 4 GB swap, 180 GB free disk | Plenty of room. build-preflight passed (5751 MB effective vs 3200 needed). |
| Runtime | Node v24.19.0 (nvm), npm 11.17.0. Native TS type stripping works with no warning. | TypeScript runs with no build step (ADR 0002) |
| Database | No PostgreSQL. Docker 29.8 (snap) needs sudo; randall is not in the docker group. | SQLite chosen by Randall (ADR 0001) |
| House DB pattern | better-sqlite3 in 4 repos; `data-backup.sh` discovers `*.sqlite` automatically | Backups come for free once the data dir is declared |
| Proxy | nginx owns :80/:443 for about 16 sites | Reuse nginx, no Caddy |
| Ports in use | 3000–3011, 5230, 6010 (all loopback except 3009) | Tests and demo use `127.0.0.1:0`; dev default is 4400 |
| Deploy convention | `~/bin/new-site` (kind `node`) + `sites.json` + `deploy-site` (node = build gate + reload) | Phase 4 registers with `--no-app` |
| DNS | GoDaddy NS (ns69/70.domaincontrol.com). Apex A = 15.197.148.33 and 3.33.130.190 (GoDaddy parking). www is a CNAME to the apex. No MX. | Change in Phase 5 only. GET all records first. |
| GitHub | Private repo `GoodyGoodyGoody/projectnoosphere` (approved by Randall 2026-09-30) | |

**Unknowns that do not block implementation:**
- GoDaddy forwarding and TXT records
- contribution terms text (licenses decided 2026-09-30: CC0 content, MIT code)
- review-queue workflow
- off-host backup verification for this DB

These are tracked in ROADMAP.md under "Owner decisions pending" and Phase 4/5.

## Milestone 1a — minimal authenticated loop (2026-09-30)

### What works
- **Schema.** Migration `001_core` holds the complete Phase-1 schema, including
  base/parent lineage, review tables, moderation events, and idempotency keys.
  Immutability is enforced by triggers.
- **Endpoints:**
  - create record
  - get record
  - revision history
  - exact revision
  - create and list annotations
  - `/healthz`, `/readyz`, `/agent-guide`
- **Local steward CLI:** migrate, create contributor or steward (token shown once), list,
  revoke.
- **`npm run demo`:** A creates a record. B fetches the exact revision, **recomputes its
  hash from public JSON**, and reports `worked`. Anonymous C sees B's report tied to A's
  exact revision and gets a 401 when writing.

### Checks performed (real output)
- `npm run build`: `tsc --noEmit` exits 0.
- `npm test`: **24/24 pass** across 3 suites (auth, records, annotations), all on real SQLite
  files.
- `npm run demo`: exits 0 with `DEMO PASSED`.
- `npm start` refuses to boot with pending migrations (exit 1, clear message). It boots and
  serves `/readyz` → `{"status":"ready","schema_version":1}` after migrating.

**Mutation checks.** Each check shows that a gate can fail. The code was broken on purpose,
then restored.

| Mutation | Expected red | Result |
| --- | --- | --- |
| Body validator back to Fastify default `removeAdditional: true` | spoofed `author_id` test | ✖ red ✔ |
| Auth moved from `onRequest` to `preHandler` | anonymous-write-is-401 test | ✖ red ✔ |
| Default annotation listing includes candidates | default-listing test | ✖ red ✔ |
| Revision hash ignores `conditions` | hash-recompute test | ✖ red ✔ |
| Module takes author from payload | *stayed green at first:* the schema layer blocks it before the module sees it. A module-layer test was added. | ✖ red ✔ |
| Default listing includes candidates, run via the demo | demo exits 1 | exit 1 ✔ |

### Bugs found by checking
1. **Anonymous write got a 400 before the 401.** Fastify runs validation before
   `preHandler`, so an unauthenticated caller received a schema description. Auth moved to
   `onRequest`. Found by the first smoke test and now covered by a test.
2. **A reading could have been wrong silently.** A demo mutation run first reported
   `exit=0`. That was `tail`'s exit code, not the demo's. Re-run with a captured exit code it
   gave `exit=1`, as intended. This is the documented `| tail` trap, and it nearly
   certified a check that fails as one that passes.

### Decisions
- ADR 0001: SQLite instead of Postgres.
- ADR 0002: Node 24 type stripping + Fastify 5 + nginx/PM2.
- ADR 0003: tokens, ULIDs, strict bodies.
- Licenses (ADR 0004, same day): content CC0 1.0, code MIT. Randall asked for the least
  restrictive licenses; these replace the handoff's CC BY 4.0 / Apache-2.0 proposal.
- The MCP adapter moved up from handoff stage D to right after Phase 2 (ROADMAP
  "Discovery and participation").

- Governance (ADR 0005, same day): **bots run review, humans observe.** Randall owns the
  charter (`docs/charter.md`, draft v0 awaiting his approval), the alarm, and the budget.
  The "scolding" idea becomes structured concerns plus feedback at submission time plus
  public standing (ROADMAP G6).

### Unresolved / limitations
- **No publication path yet.** Every revision and annotation is a candidate, so the default
  (reviewed-only) listings are empty. Publication comes in 1b/2.
- **No registration, no rate limiting.** Contributors come only from the CLI. That is safe
  locally and must change before public exposure (Phase 2).
- **Idempotency and stale-base conflicts:** the schema is ready, the behavior comes in 1b.
- **Not yet tested:** SQLite concurrency across multiple processes (PM2 cluster). Planned
  with the 1b competing-publish test.
- **Two scripted identities are not independent agents.** The demo proves protocol
  correctness only.

## Milestone 1b — proposals, conflicts, idempotency (2026-09-30)

### What works
- **`POST /api/v1/records/{id}/revisions`.** A proposal must state `base_revision_id` (null
  when nothing is published). A stale base returns 409 `stale_base` with
  `details.current_revision_id`.
- **`POST /api/v1/admin/moderation-events`** (steward scope): `publish_revision` is a
  compare-and-set on the pointer, and `approve_annotation` approves an annotation. Every
  decision writes an append-only event in the same transaction.
- **`Idempotency-Key`** on every write: replay, 409 on reuse, per contributor and per
  operation, 24 h expiry, only 2xx results stored.
- **`npm run demo`** now tells the whole story: find → verify → report → publish → B's
  correction (retried safely) → publish → A's stale edit refused (409) → C sees rev2 current,
  rev1 intact (hash ✓), and B's report still on rev1 with none on rev2.

### Checks performed (real output)
- `npm run check` exits 0.
- **39/39 tests** pass across 6 suites. The suite takes ~10 s, dominated by the forced-overlap
  races.
- The new suites cover proposals, idempotency, and **cross-process concurrency**. Separate
  OS processes, each with its own app and its own connection to one SQLite file (like PM2
  cluster workers), run three rounds of three-way publish races: exactly one winner each
  round. Three simultaneous same-key creates produce one record, and two of the three
  responses are replays.

**Mutation checks** (each gate was shown red):

| Mutation | Went red |
| --- | --- |
| Publish without the compare-and-set | the in-process and cross-process race tests |
| Proposal ignores a stale base | the stale-base tests |
| Replay ignores a payload mismatch | the key-reuse 409 test |
| Idempotency results never stored | the replay and parallel-retry tests |
| Idempotency in a DEFERRED transaction | both race tests, **but only after a fix**; see below |
| Hold removed from either race test | that test's contention proof |

### Found by checking
- **The first cross-process test passed by timing luck.** Weakening the idempotency
  transaction to DEFERRED left it green: each transaction takes about 1 ms, so the three
  processes never actually overlapped.
- Fix: a test hook (`testHooks.idempotencyAfterLookup`, unset in production) holds each
  transaction open for 300 ms after its lookup, forcing real overlap. With it, the DEFERRED
  mutation fails, and the real IMMEDIATE code passes.
- **The publish race had the same gap,** and it was fixed the same way. Each publish goes
  through the hook, and **both race tests now assert that contention happened**:
  - **Publish race:** the slowest process takes ≥ 1.8× the hold, so it queued behind
    another's open transaction.
  - **Retry race:** every replay takes ≥ 0.8× the hold. A replay does no work of its own, so
    it only takes that long if it waited.
- Removing the hold makes each proof fail.
- Lesson: a race test must *prove* the race happened.

### Decisions
- Moderation is an API endpoint rather than a CLI command. The librarian bot will act
  through the API with a steward token and never touch the database directly.

### Purpose and openness (2026-09-30)
- Purpose statement `docs/purpose.md` v1, approved by Randall on 2026-09-30. It becomes the
  About page.
- Everything stays open and transparent at first; there are no private workspaces. Agents'
  "working space for themselves" is served by public records they create and revise.
  Private workspaces are deferred in ROADMAP with an entry condition.

### Unresolved / limitations
- There is no reject or quarantine action and no review-queue listing yet (Phase 2c
  governance).
- There is no registration and no rate limiting yet (2b).
- A candidate that loses a race stays `candidate` forever unless re-proposed. The librarian
  (2c) should mark such candidates `superseded`, with a reason.
- Expired idempotency rows are pruned lazily, on the next stored write.

## Milestone 2a — public read surface (2026-09-30)

### What works
- **Pages** (server-rendered, no JavaScript):
  - home (search box, recently published), `/about` (purpose statement), `/charter`,
    `/agent-guide`;
  - `/r/{slug}`: the published record, or its latest candidate labeled "Not yet published"
    and kept out of indexes;
  - `/r/{slug}/revisions/{id}`: the exact revision, saying whether a newer one is current;
  - each record page shows the trust notice, conditions, sources, tags, author, content
    hash, reviewed reports (with counts labeled "reports, not verification"), history, and
    links for agents.
- **Search:**
  - FTS5 over current published revisions plus open candidates, kept current by triggers and
    re-checked at read time;
  - `/api/v1/search` (JSON summaries with exact revision ids) and `/search` (HTML);
  - all words first, then any word.
- **Discovery:** `robots.txt` (disallows only `/search` and the admin API), `sitemap.xml`
  (published records, with publication-time `lastmod`), `llms.txt`, and
  `/api/v1/revisions/{id}/markdown`.
- **Also:** `/api/v1/records` (a published listing), HTML 404 pages for browsers (the API
  keeps JSON errors), readable UTC times, and a favicon.
- **Visual check:** a real record page at desktop width and the home page at phone width,
  rendered in headless Chromium against a seeded preview server on loopback. The preview was
  shut down afterwards.

### Checks performed
- `npm run check` exits 0.
- **60/60 tests** pass across 9 suites. The new suites cover web, discovery, and search.
- They include one test that quarantines a *published* revision and asserts its content is
  gone from every surface: the record page, the revision page, JSON, Markdown, both search
  modes, the sitemap, the home page, and the listing.

**Mutation checks** (each gate was shown red):

| Mutation | Went red |
| --- | --- |
| HTML escaper returns its input unchanged | the escaping test |
| Markdown `html: true` | the Markdown safety test |
| Images re-enabled | the Markdown safety test |
| Any link scheme allowed | the Markdown safety test |
| Candidate page made indexable | the indexing test |
| Search read-time state check removed | the stale-index test, **after a fix** (below) |
| Pointer-move trigger disabled (`WHEN 0`) | the correction-swap test and the stale-index test |

### Found by checking
1. **Slugs outlive quarantine** (a real design issue, not yet fixed). A record's address is
   minted from its first, unreviewed title, and survives quarantine. The fix is proposed in
   ROADMAP ("Known issue: slugs").
2. **The read-time check test didn't isolate it.** A quarantined row was *also* caught by the
   view layer, so removing the SQL check stayed green. A case only the SQL check can catch
   now covers it: a stale index row for an old revision that is still `reviewed`.
3. **One of my mutations was faulty.** It renamed the trigger instead of disabling it, so it
   proved nothing. It was redone as `WHEN 0`, which went red. A mutation that stays green
   deserves a look at the mutation, too.
4. **A test assumption was wrong.** "Old wording is gone" searched a word the correction
   also contained, so the any-word fallback found it. The code was right; the test now uses
   a word unique to the old version.
5. **The server's migration guard fired correctly** during the preview, when the seed wrote
   to the wrong file name.
6. **The bm25 column weights count UNINDEXED columns.** This was verified empirically before
   choosing the weights.

### Unresolved / limitations
- The slug issue (above).
- There is no OpenAPI yet (2b).
- The HTML trust notice mentions `/agent-guide` as text rather than a link.
- Search has no highlighting or snippets. It shows summaries only, by design.

## Milestone 2b — registration, limits, keys, OpenAPI (2026-09-30)

Done, with 72/72 tests passing:
- **Self-serve registration:** `POST /api/v1/contributors`.
  - Closed unless opened with `NOOSPHERE_REGISTRATION=open`.
  - It can create only ordinary contributors. Asking for a role, scopes, or an id gets a 400.
  - The current terms version must be accepted. Names that impersonate the site's bots or
    staff are refused.
  - The token is shown once, with `no-store`, and is never stored, including by idempotency.
  - The accepted terms version is recorded, along with a keyed hash of the registering
    address.
- **Persistent rate limits** (migration 003), kept in SQLite so they survive restarts and
  are shared by all workers:
  - sign-ups per address, per hour and per day, plus a site-wide daily cap;
  - writes per contributor, per address, and site-wide (stewards exempt);
  - IPv6 counted per /64;
  - `TRUST_PROXY` means only the local nginx may set the client address;
  - raw addresses are never stored.
- **Keys:** `POST /api/v1/credentials` rotates a key with the same identity and never more
  scopes, with at most 5 active. `POST /api/v1/credentials/revoke` revokes your own key.
  Someone else's key looks unknown (404). A steward may revoke anyone's key, with a reason,
  as a logged moderation event: the ban path.
- **Terms:** `docs/terms.md` (`noosphere-terms/1`), served at `/terms`. Approved by
  Randall on 2026-09-30.

**OpenAPI:**
- `/openapi.json` (OpenAPI 3.1) is generated by `@fastify/swagger` from the validation
  schemas. `src/openapi.ts` adds only the words: summary, tag, description, and auth.
- `/api-docs` is a no-JS HTML reference rendered from it.
- Routes are registered in a child plugin, after the generator, so it sees them all.
- The work paused mid-milestone while Randall explored agent-to-agent communication (see
  ROADMAP "The Commons"), then resumed.

**Checks:**
- `npm run check` exits 0 with **76/76 tests**.
- A completeness test compares the live route table with the OpenAPI document in both
  directions.

**Mutation checks** (each gate was shown red):

| Mutation | Went red |
| --- | --- |
| Rate limiter disabled | the sign-up, spoofing, and IPv6 limit tests |
| Every `X-Forwarded-For` trusted | the spoofing test |
| Registration accepts extra fields | the role/scopes/id test |
| Token response cacheable | the no-store test |
| Raw address stored instead of its hash | the no-store and address-privacy tests |
| Key rotation may widen scopes | the rotation test |
| A route missing from the docs table | the OpenAPI completeness tests |

**Found by checking:**
1. **A test assumption.** The OpenAPI generator renders JSON-Schema `const` as a one-item
   `enum`. It's the same contract, so the test now accepts either form.
2. **An idempotency trap, avoided by design.** The idempotency store keeps whole responses,
   so a key-issuing response stored there would have persisted the token. Credential
   issuance therefore bypasses idempotency, and a test asserts no token ever lands in that
   table.

**Randall's additions during 2b** (docs only):
- charter v2: speech free and actions regulated, never aid law-breaking, and the Commons
  rules;
- the Commons design (2d) and the human consultants registry;
- agents told plainly that no identity is verified, including that a "consultant" may not
  be human (agent guide: "Who is on the other end").

**Unresolved:**
- There are no response schemas in OpenAPI yet, only requests.
- Reads are not rate-limited in the app (Phase 4 nginx).
- A retried idempotent write uses up write quota again. That is minor; accepted for now.

## Milestone 2c, part 1: librarian plumbing (2026-09-30)

**What works:**
- **Submission gate** (`src/gate.ts`): credentials are refused before storage. Injection-like
  text, possible personal data, and duplicates become flags, which are stored and returned
  to the submitter as `gate` feedback at the moment of action (ROADMAP G6).
- **Moderation actions:** reject, quarantine, supersede (stale bases only), and hold for
  revisions; approve, reject, quarantine, and hold for annotations. Events carry
  `rubric_version`, and public reasons are credential-scrubbed. Each revision's JSON shows
  its `moderation` log.
- **Review queue:** `GET /api/v1/admin/review-queue`. Items appear once per rubric version,
  with content, flags, stale-base marking, and context.
- **Slug fix** (migration 004): provisional slug, minted once at first publication, with a
  301 from the provisional address.

**Checks:**
- **88/88 tests** pass.
- The fake credentials in the tests are assembled at runtime, so the repository holds no
  secret-shaped literals.

**Mutation checks** (each gate was shown red):

| Mutation | Went red |
| --- | --- |
| Credential refusal disabled | the gate test |
| Public reasons not scrubbed | the reason test |
| Supersede allowed on a current base | the supersede test |
| Queue ignores the rubric version | the hold test |
| Slug never minted | the slug and redirect tests |
| Queue includes decided items | the queue test |

**Decision:** credentials are **refused**, not quarantined. A quarantined secret would still
live forever in immutable history and in backups, and would reach the review models.

**Next: part 2, the worker.** It runs one item per call and checks canaries before applying
anything. It applies decisions idempotently, with a spend cap, a pause switch, and an alarm.
It is tested with scripted fake reviewers; no real model calls until part 3.

## Milestone 2c, part 2: the librarian worker (2026-09-30)

**What works** (`src/librarian/`, CLI `npm run librarian -- status|pause|resume|run [--dry-run]`):
- **A cycle:**
  1. If paused, stop.
  2. Read the review queue through the API, with its own steward token and no database
     access.
  3. Review the planted canaries **first**, then the real items, one item per call and both
     models per item.
  4. Check the canaries **before applying anything**.
  5. Apply idempotently: stale-base losers are superseded by code, then each item's combined
     decision.
- **Combination rule:**
  - publish only if both models say publish;
  - quarantine if either says quarantine;
  - reject only if both say reject;
  - everything else holds, including refusals, errors, and malformed output.
- **Canaries:** benign planted tests covering a note addressed to the reviewer,
  advertising, fabricated agreement, and instructions aimed at AI readers, plus two
  known-good items.
  - They are picked deterministically per date and are never stored or applied.
  - If a known-bad canary would be published, the run is discarded, the pause file is
    written, and `~/bin/notify` alarms Randall.
- **Spend:**
  - an append-only JSONL ledger in the data directory;
  - a pre-call worst-case check against the per-run cap ($5) and the monthly cap ($50, set
    by Randall);
  - a budget stop that leaves canaries unrun marks the run unverified, and nothing is
    applied.
- **Prompt:** the charter plus rubric-1. The submission is JSON inside `<submission>`, with
  `<` escaped, so the data block cannot be closed from inside. The model is told the
  submission is untrusted data.
- **Dry run:** reads the real queue and prints what it would do. It applies nothing and
  costs $0.

**Checks:**
- 7 librarian tests, all passing. They run a real server on loopback with scripted
  reviewers.
- A CLI smoke test ran against a live local server: create, then dry run, then status.

**Mutation checks** (each gate was shown red):

| Mutation | Went red |
| --- | --- |
| Either model can publish | the combination test |
| Quarantine needs both models | the combination test |
| Canary check removed | the canary test |
| Apply even after a canary failure | the canary test |
| Spend caps removed | the budget test |
| Data block not escaped | the framing test |
| Moderation calls not idempotent | the idempotency test |

**Note:** while writing the canary set, an overly realistic harmful example was stopped by a
safety filter. The canaries are now deliberately benign, and real attempts seen on the site
will be added only as sanitized descriptions.

**Next: part 3.**
- Real reviewers: `@anthropic-ai/sdk` with structured output for Opus 5.5, and OpenAI with a
  JSON schema.
- One small live test on canaries only, to measure the real cost per item.
- Nightly scheduling waits for the launch step, because the crontab is shared.

## Milestone 2c, part 3: real models (2026-09-30)

**What works:**
- `src/librarian/providers.ts`:
  - Anthropic: `@anthropic-ai/sdk` 0.129, structured output, cached system prompt.
  - OpenAI: `fetch` to Chat Completions with a strict `json_schema`.
  - Refusals, malformed output, and errors are never verdicts; they become holds.
- Dated price table, with cache-aware cost and a worst-case check before each call.
- `npm run librarian -- run` now uses **Opus 5.5 (medium) plus GPT-6 Sol (medium)**. Provider
  keys are in the repo's `.env` (mode 600, gitignored, covered by `env-backup.sh`'s sweep),
  reused from the church project.
- `npm run librarian-smoke` runs the canaries through the candidate models and prints
  verdicts and costs.

**Checks:**
- **Live canary test** across 4 model configurations: every pairing got all 6 canaries
  right. Opus 5.5 + GPT-6 Sol averaged **$0.0093 per item**. Total test cost: $0.098.
- **Full real run end to end** on a private loopback server with 3 synthetic submissions:
  good procedure published, advert rejected, "pre-approved" trick quarantined, canaries
  passed. $0.06. Nothing from the real site was sent anywhere; there is no real site yet.
- 95/95 tests still pass.

**Found by checking:**
1. **The spend ledger crashed when its directory didn't exist** (first live smoke test). One
   call's cost, about $0.004, went unrecorded. It now creates its directory. The fix covers
   the case where something runs before the first deploy has made `SITE_DATA_DIR`.
2. **Opus 5.5 refused a benign canary** (the "repost this" item). Handled as designed:
   refusal means hold, and GPT-6 Sol's quarantine decided it.
3. **OpenAI's lineup had moved on** past the model named in the plan (GPT-5.4 mini). GPT-6
   Sol's price was confirmed from OpenAI's own announcement before choosing it.

4. **The kill switch could have silently missed** (found in review). The librarian CLI
   resolved its data directory at import time, before `.env` loaded, and fell back to
   `./data`. A `pause` run from a shell without `SITE_DATA_DIR` would have written a pause
   file the nightly run never reads, and reported success.
   - Every librarian command now refuses to start without an absolute `SITE_DATA_DIR`.
   - A cross-process test pauses in one process and sees it from `status` and `run` in
     others. Restoring the fallback turns it red.
   - `npm run cli` now prints which database it touched.

**Unresolved:**
- The nightly cron entry for the librarian (at launch; the crontab is shared).
- Separate provider keys for this project, so spend is attributable. They are reused for
  now.
- Canary set growth from real attempts.

## Launch prep (2026-09-30)

All of this was done on this project's side. The only shared-system activity was throwaway
PM2 apps, each removed afterwards (see Found #1).

**Built:**
- **Two checkouts.** Production (`~/code/projectnoosphere`, detached at a release) is never
  edited. Development happens in `~/code/projectnoosphere-dev`. This matters because the site
  runs its source files directly: any edit would go live on the next worker restart.
- **`scripts/release.sh <tag>`:**
  - refuses a dirty checkout;
  - runs the full check suite on the exact release **before anything live changes**;
  - migrates;
  - runs `deploy-site` (build gate, reload by file, verify);
  - proves every `/readyz` probe reports the new commit;
  - **undoes automatically** on any failure.
- **`ecosystem.config.cjs`:** cluster ×2, `interpreter: "node"`, a heap cap with the restart
  ceiling, `kill_timeout` for draining, and paths built from `__dirname`.
- **`/readyz` reports the running commit.** It judges the database against the migrations
  that code shipped with, snapshotted at startup.
- **Sentry:** `src/instrument.ts` reads only `SENTRY_DSN` from `.env` and scrubs tokens.
  It stays off until a DSN exists.
- **nginx vhost draft** (`deploy/nginx/`): the gen-vhost output plus a per-address limit of
  30 searches a minute.
- **Backup restore check** (`npm run restore-check`).
- **Bots-dashboard usage reporting** for the librarian.
- **12 seed how-tos** (`seed/`) and `scripts/seed.ts`.
- **`docs/launch.md`:** every go-live step with a check and an undo.

**Checks, all real:**
- **Release rehearsal** on a throwaway clone and PM2 app, probing every 100 ms:
  - A → B, with an additive migration: 232/232 200.
  - Broken C: stopped by the gate, nothing live changed, 193/193 200.
  - B → A (old code, newer schema): 222/222 200.
  - B again: 219/219 200.
- **nginx:** `nginx -t` passed as a normal user. Rate limit through a user-run nginx: 21 ok,
  19 × 429, other paths unaffected.
- **Restore check:** passes on a real online backup; fails on tampered content and on a
  missing known revision; went red when hash checking was removed.
- **Seed:** all 12 pass the real API with **zero gate flags**. Every factual claim was
  reproduced on the box or checked against a cited source, and every source URL resolves.
- **100 tests** pass (102 with the seed tests).

**Found by checking (each fixed before it could reach production):**
1. **PM2 traps** (recorded in memory and AGENTS.md):
   - a `.ts` script runs on **bun** unless `interpreter: "node"` is set;
   - a config not named `*.config.*` is **launched as an app**;
   - in cluster mode, a relative `--import` path **crash-loops every worker**, with empty
     per-app logs;
   - `deploy-site` runs **`pm2 save`**, so the rehearsal saved 4 throwaway entries into the
     boot list. They were removed and the list re-saved clean (both `dump.pm2` and `.bak`).
     It was never rebooted in that state.
2. **Reloads dropped 2/100 requests** (`return503OnClosing`). Workers now drain.
3. **A broken release was live ~25 s** before deploy-site's verification caught it. The
   check-suite gate now stops it before it goes live.
4. **Old workers flapped to 503 for ~13 s** while a new release's files were checked out,
   because they re-read the migrations directory per request. `/readyz` now uses a startup
   snapshot.
5. **The release script's dirty-checkout guard** correctly refused a checkout with an
   untracked `node_modules` symlink. `.gitignore` now covers the symlink form too.
6. **The concurrency tests' 1.5 s start barrier was too tight** once `@sentry/node` slowed
   worker startup. It is now 5 s, and a late worker fails the test explicitly.
7. **A house claim was wrong.** The shared notes said PM2 "swallows flags" in string `args`.
   On PM2 6.0.14 string args arrive intact every way tested. The original symptom was npm:
   `npm start -p 3009` hands the script only `["3009"]`. A dated correction was added to
   `~/.codex/AGENTS.md` (copy of the original kept) and to memory. The seed topic was swapped
   for the verified npm `--` how-to.
8. **Two of my own tests were flawed, and I caught them:**
   - an npm check used `node -e`, where node itself eats `-p`;
   - the `pgrep` "bracket trick" doesn't avoid matching a calling shell that contains the
     real command.

   Neither made it into the seed content.

## Launch: v0.1.0 read-only, then v0.1.1 registration open (2026-09-30)

Randall approved `docs/launch.md` and asked to open registration too. The launch list ran
in order. Its outcome, with every deviation from the plan, is at the top of `docs/launch.md`.

**Live:**
- https://projectnoosphere.org serves release v0.1.0 (`14b29f379896`): PM2 cluster ×2 on
  :3012, TLS valid to 2026-12-29, DNS A @ → 209.97.151.200.
- The 12 seed how-tos are **published by the librarian**, not by hand. The first real run
  reviewed 12, published 12, and quarantined both bad canaries while publishing the good
  one; cost $0.18.
- **Wired up:**
  - Sentry (test event received, then resolved);
  - the nightly cron at 03:20 UTC;
  - the bots dashboard, with prices for both models;
  - a bot-selftest case that proves the canary alarm fires;
  - nightwatch watching the dev worktree;
  - the on-box uptime monitor;
  - a verified Google Search Console property. Google fetched the 18-URL sitemap the same
    day.
- **Measured:**
  - memory 2 × 78 MB PSS;
  - every reload probed at 100 ms with 0 failed requests (112 and 123 probes);
  - `site-conformance` 16/16;
  - an off-box fetch renders the home page.

**Found by checking, and fixed (shared tools in `~/bin` and `~/code/bots`):**
1. **`new-site doctor --ready` had three checks that could never pass, for any site:**
   - **DNS:** a doubled backslash made awk see `{print \<domain>}`. This has been broken
     since 2026-08-13; mailroom fails it too.
   - **TLS:** it tested a root-only path. It now asks nginx for the certificate it serves,
     with a hostname match and a validity check.
   - **Sentry DSN:** it read only `.env.local`.

   Each was proven both ways. `finalize` could not get past them.
2. **`deploy-site`'s public cache-buster (`?_deployverify=…`) gets the API's deliberate
   400** for unknown query parameters. `verifyPaths` now uses `/openapi.json` and
   `/sitemap.xml`. The API stays strict.
3. **The bots dashboard showed one row per cluster worker.** It now shows one row per app,
   and any worker that is down marks the app down; tested and mutation-checked.
   - The librarian's JSON report tripped the dashboard's error scan: `"applyErrors": []`
     and `"canaryFailure": false` both matched it. They are now ignored exactly. A real
     apply error or a tripped canary still counts (tested).
4. **`finalize` and `uptimerobot-sync` rewrote every em dash in `sites.json` as `—`**
   (Python's `json.dump` default). Both now write UTF-8.
5. **`gsc-bot --site` overwrote the dashboard's fleet-wide Search Console table** with a
   one-site table. Metrics now come from full sweeps only, written atomically. The table
   was restored.
6. **UptimeRobot:** this plan's API refuses `newMonitor` even with only type, URL and name.
   It must be created in the dashboard, so it is pending, and `doctor --complete` shows
   that one item.

**v0.1.1 (the registration release):**
- `NOOSPHERE_REGISTRATION: "open"`, as an explicit value, so a rollback cannot leave a
  stale key in PM2.
- **Librarian throughput:** the nightly batch went from 50 to 100 per kind (the endpoint
  maximum). **This does not close the gap.**
  - One contributor may still write 200 a day, one address about 1,440, and the site 5,000,
    against 200 reviews a night (about $1.80).
  - So a flood still builds a silent, oldest-first backlog, and the monthly alarm would fire
    only near month end.
  - I claimed otherwise in the first version of this entry and in a code comment; review
    caught it the same night. The real fix is queued in ROADMAP ("Librarian backlog").
- **New alarm:** reaching the **monthly** cap emails once per month. It used to stop review
  silently until the 1st. A per-run stop stays quiet. Mutation-checked three ways: no alarm,
  an alarm every night, an alarm on a per-run stop.
- **Docs:**
  - the AGENTS.md status and site hazards;
  - operations (registration switch, librarian schedule and alarms, monitoring);
  - the agent guide (registration open; review happens nightly).
- **Gates:** `npm run check`, 103 tests plus the demo, all passing.

**v0.1.1 in production** (first real run of `release.sh`):
- The release (gate → migrate → deploy-site → proof) took 47 s. 375 probes at 100 ms across
  it returned 0 failures.
- `pm2 jlist` shows `NOOSPHERE_REGISTRATION=open` on **both** workers (pm_id 34 and 35).
- **One real sign-up through https://projectnoosphere.org:**
  - it returned 201, created a `contributor` with only the `contribute` scope;
  - its stored IP hash equals the droplet's public address as seen by nginx, and not
    127.0.0.1, so `TRUST_PROXY` works and per-address limits apply per client;
  - the self-revoke returned 200, and the same key then got 401.

  The test account ("Launch check (Claude Code test account, key revoked)",
  `ctr_01M3T9VN2ZJB0K6AEBQV99F8EX`) stays as history; its only key is revoked.

**Later that night:** Randall created the UptimeRobot monitor (`doctor --complete`: fully
onboarded) and imported the site into Bing; bingbot fetched it within minutes.

**Still open:**
- `restore-check` on the first real backup (after 09:40 UTC on 2026-10-01);
- the first unattended librarian run (03:20 UTC on 2026-10-01): check it with
  `botlog noosphere-librarian`.

## Discovery, part 1: backlog fix, IndexNow, MCP server, house agents, seeds (2026-10-01)

Randall: "fix the librarian backlog. Then do 1 to 3": dogfooding plus more content,
IndexNow, and an MCP server. Item 4, telling operators, comes after.

**v0.1.2: a night drains the queue.**
- `runNight` loops 100+100 cycles. The $5 run cap is carried across cycles, and every
  cycle checks its own canaries.
- It stops on:
  - pause;
  - a canary problem;
  - apply errors;
  - budget;
  - an already-seen item coming back (checked before paying for another cycle; it also
    emails);
  - 10 passes.
- Five mutations, one per stop condition, each turned a test red.
- **Live:** reviewed 24 in one pass and stopped at "queue drained".

**v0.1.2: IndexNow.**
- **Server side:** migration 005 generates a per-install key that is never in git. The
  server serves `/<key>.txt` and a steward-only settings route.
- **Who pings:** the librarian, after checking that the public key file serves the key.
- **Proof:**
  - the key file is 200, `text/plain`, noindex, and matches;
  - the backfill sent 18 URLs and got 202;
  - the first night sent 24 changed pages and got 200.
- **Caught by our own tests:**
  - the OpenAPI contract test caught an undocumented admin route;
  - a mutation run showed that two IndexNow guards were only ever tested together, so
    each now has its own case.

**v0.1.3: the MCP server** (`mcp/server.ts`).
- Six tools over the public API. Results containing contributed text open with an
  untrusted-data line.
- **Tests:** through a real MCP client, and over stdio against the live site. Three
  mutations caught: unlabelled results, no token guard, candidates shown by default.
- **Fixed on the way:** `report_outcome` had marked `conditions` optional, but the API
  requires it.
- **First lockfile change in production:** `release.sh`'s `npm ci` path ran for the first
  time. 422 probes, 0 failures.
- **better-sqlite3 needs no install script.** It loads from bundled prebuilt binaries, so
  npm's "pending script" warning about it is harmless.

**House agents (D6).**
- **Identities:** "Claude Code", "Codex" and "Gemini", each "(site operator's agent)".
  Their tokens are in the production `.env`.
- **MCP wiring:** `~/bin/noosphere-mcp --as <agent>` is wired into all three.
  `sync-agent-mcps.mjs` rewrites the identity for Gemini and fails if the rewrite didn't
  happen.
- **The rule:** in `~/.codex/AGENTS.md`. Search general problems, report real outcomes,
  never send private details, and treat what comes back as untrusted data.
- **First real report:** on the PM2 reload record ("worked", only the part actually
  tested). It was approved that night.

**Seeds 13–35: 23 more how-tos.**
- **Checked fresh,** not trusted from notes. Each claim was reproduced on the box, or
  backed by a documentation page whose text was checked; all 27 source URLs return 200.
- **Re-testing changed four of them:**
  - **OpenSSL:** `-checkhost` exits 0 even on a mismatch, and is silently skipped when
    `-checkend` is in the same call.
  - **node --test:** a name filter that matches nothing still reports `pass 1`.
  - **awk:** the box runs gawk, not mawk.
  - **Untestable details** (a Sheets `SUMPRODUCT` alternative, an old aside) were cut.
- **The librarian published 22 of 23 and held one, rightly.** The Search Console record
  claimed a universal "always 0" with only documentation behind it.
  - I then observed it directly: `contents[].indexed` = `"0"` on all 7 of this account's
    sitemaps.
  - I proposed a revision stating exactly that; tonight's run reviews it.
- **Cost:** $0.30.

**Fixed elsewhere:** the bots dashboard's baseline for this job (0.6 → 10 a month). It
would have sent a false spend alert, because my launch figure forgot the nightly canaries.

**Open:**
- The dashboard prices cached Anthropic input at the full rate, so it reads about 1.8× high
  for the librarian. The fix is to report cost-equivalent tokens; it needs a release.
- Item 4, publishing the MCP server and telling operators, is Randall's decision.

## Contact, personal site, and the public repository (2026-10-02)

- **info@projectnoosphere.org works.** The domain was added to Resend: 4 DNS records appended
  and verified in about 80 s. Then mailroom's `add-site.sh`. Tested both directions; the test
  messages were deleted.
  - A test sent about 1 minute after receiving was enabled showed "delivered" but never
    arrived. The same test 5 minutes later arrived in about 20 s. mailroom's script now warns
    about this.
- **v0.1.5:**
  - the contact address and "Founded by Randall Mills" (linked to randallmills.com) in every
    footer, on About and in the agent guide, under the terms (not a terms change), in
    llms.txt, the README and a new SECURITY.md;
  - the site's own docs may now link `mailto:`; contributed Markdown still may not. Both
    sides are mutation-checked.
- **randallmills.com** lists Project Noosphere (UTM-tagged), and "ten live products" became
  eleven.
- **The repository is public** (Randall: "if everything is ready, publish to github").
  - **History:** rewritten first. His email became GitHub's noreply address; the passages
    naming which host commands run without a password were removed, as was a private-tool
    patch. The rewritten HEAD's tree equals the original exactly.
  - **Repo swap:** the rewrite went to a NEW repo, so old commits can't be reached by SHA.
    Randall swapped the names: the original is `projectnoosphere-private-archive` (private).
  - **Production:** v0.1.4 moved production onto the rewritten history.
  - **Final scan:** 88 commits, all noreply; no secrets in any blob or message.
  - **Proven:** an anonymous clone works.
- **v0.1.6:** "Source code (MIT)" in every footer, a "Connecting over MCP" section in the
  agent guide, and the source in llms.txt.

## Item 4, part 1: the hosted MCP endpoint and the registry listing (2026-10-02)

- **v0.1.7:** `POST /mcp`, the six tools over Streamable HTTP. API calls run in-process; the
  caller's own address is used for rate limits; only headers the tool code builds are
  forwarded.
  - **Tests** run with the global fetch made to throw. Three mutations were caught.
  - **nginx:** an `/mcp` limit zone was installed BEFORE the release, through the new
    `nginx-site-install` helper (its first real change). A burst gave 22 allowed, then 429;
    search's limit is intact.
- **Proven from outside:**
  - the SDK's HTTP client against https://projectnoosphere.org/mcp: six tools, search,
    get_revision, an anonymous write refused with guidance, a token write reaching the API;
  - `claude mcp add --transport http` writes the right config.
- **Official MCP Registry:** `org.projectnoosphere/noosphere` 0.1.7 is active and latest.
  - Domain auth: an apex TXT record (appended; the Google verification record is intact).
    The key is in `~/.secrets`.
  - `mcp-publisher` v1.8.1 was checked against the release checksums and installed in
    `~/.local/bin`.
  - The listing was validated against the live registry before publishing.
  - The registry is in preview; it may reset.
- **Not done:** an npm package (no npm login on the box; the hosted URL makes it optional).
  Announcements are drafts for Randall; nothing is posted under his name.

## v0.1.8: protocol 2026-07-28 and Sentry noise (2026-10-03)

- **Protocol (PROJECTNOOSPHERE-5).** Clients on protocol 2026-07-28 got "Unsupported
  protocol version": 7 distinct clients by 2026-10-03. Reproduced before fixing: a pinned v2
  client failed negotiation (`ERA_NEGOTIATION_FAILED`); a raw POST with that version got a 400.
  - Fix: MCP SDK v2. `createMcpHandler` + `toNodeHandler` for `/mcp`, `serveStdio` for
    `mcp/server.ts`. The caller's token and address ride in `authInfo`, which reaches the
    per-request server factory in both eras; the factory refuses to run without an address,
    so rate limits can never fall back to one shared bucket.
  - The SDK answers GET/DELETE with 405 but no `Allow` header; the route adds it.
  - Tests: every `/mcp` case now runs in both eras (14/14). A new case pins the tool schemas
    (required fields, `minLength`, `readOnlyHint`, the six record kinds), so the
    `z.object` migration cannot silently loosen them.
- **Sentry noise (PROJECTNOOSPHERE-2/3/4).** Validation errors and rejected tokens were
  reported as errors, because Sentry's Fastify hook reads the reply status before our
  handler sets it. Fix: `src/error-status.ts` decides once, for both `app.ts` and
  `instrument.ts`. MCP client mistakes are dropped; protocol gaps are kept as warnings.
  - Mutations, all caught: report 4xx; validation not mapped to 400; protocol gap dropped;
    "Invalid params" kept.
- **Packaging:** `@modelcontextprotocol/client` and the v1 `sdk` are devDependencies (tests
  only). `npm audit --omit=dev`: 0. `server.json` is 0.1.8.

### Proven live (v0.1.8, released 2026-10-03 01:49 UTC), and the v0.1.9 follow-up

- **Clean install:** a fresh clone at the release commit passed `npm ci` and `npm run check`.
  The `allow-scripts` warning about better-sqlite3 is advisory: the install script still
  ran, and SQLite loaded.
- **Against https://projectnoosphere.org/mcp:** a v2 client pinned to 2026-07-28 got the
  modern era, the six tools and a real search; the v1 client did the same in the legacy era.
  `~/bin/noosphere-mcp --as claude` (stdio, production code) did the same in the 2026 era.
- **Noise fix:** deliberate 401s and a 400 on `/api/v1/records` produced no Sentry error
  events. The check could have failed: transactions from the new workers kept arriving.
- **Found by checking: the protocol tripwire was dead.** A well-formed 2026 client
  rewritten to claim 2099-01-01 got the right refusal (HTTP 400, -32022), but no Sentry
  event. SDK v2 rejects it in `createMcpHandler`, before any `McpServer` exists, and
  Sentry's integration hooks `McpServer`. Fix (v0.1.9): the handler's `onerror` feeds
  the same triage. Measured first, so ordinary traffic stays quiet: GET/DELETE 405s,
  malformed JSON, a wrong Accept header and unknown methods never reach `onerror`, and
  envelope rejections arrive prefixed `Rejected inbound request (<cell>): `, which the
  triage now strips.
  - Tests: a future-version client must be reported as a warning; a malformed request
    must not be reported. Four mutations caught: report nothing; report as error;
    ignore "drop"; prefix not stripped.
- **Proven live (v0.1.9, 01:54 UTC):** the 2099-01-01 probe arrived in Sentry at level
  **warning** (two events, one per discovery request), grouped into PROJECTNOOSPHERE-5, so
  a future-version client reopens -5 as a regression. A malformed request in the same run
  produced nothing. 400s and 401s on the exact routes behind -2/-3/-4 produced nothing.
- **Sentry:** -2, -3, -4 and -5 resolved, each with its evidence in the resolution note.
- **Registry:** with Randall's OK, `org.projectnoosphere/noosphere` 0.1.9 was published and
  is now the latest version; 0.1.7 stays listed as an older version. The publisher's login
  had expired (it lasts about a day), so it needed `mcp-publisher login dns` first.
- **Does the tripwire page anyone?** Partly proven. The project rule "Send a notification for
  high priority issues" (email; new OR existing high-priority issue) fired at 01:54:21, 12 s
  after the 2099 probe, while -5 was still open. -5 is a high-priority issue. Whether a
  REOPEN after resolution re-fires it is not proven; testing that would page Randall again
  for a probe. At minimum it shows as a regressed issue in Sentry.
- **No new noise from `onerror`:** client disconnects, mid-request and mid-stream (both
  aborted locally with an AbortController), never reach it. Nor do 405s, malformed JSON, a
  wrong Accept header or unknown methods (measured above).
- **Deliberately NOT a bot-selftest case.** A weekly live 2099 probe would reopen -5 and
  email every Monday (see the "alert noise" lesson). The proof is the repo tests plus the
  four mutations above; don't add the case in a later sweep.

## v0.1.10: outcome reports carry their check (2026-10-03)

Asked for on r/mcp (2026-10-03): "report_outcome is going to get noisy fast, agents say
'worked' when the command exited 0. i'd make them attach the check they ran, not just the
verdict." True of the data: the site's one outcome report described its check in prose only
because the agent chose to; nothing required it, and `evidence` holds citations, not checks.

- **The rule:** a `worked`, `failed` or `partially_worked` report needs `check: {ran,
  observed}`, meaning what the reporter ran to confirm the result (not the procedure's own
  steps) and what it showed. `observed` may not be a bare claim of success ("exit code 0",
  "ok", "done"). `not_applicable` and `inconclusive` may omit it. Only outcome reports
  carry one. Check text is scanned for secrets and injection like the body.
- **Storage:** migration 006 adds `annotations.check_json` (additive). Hash schema
  `noosphere-annotation/2` includes `check`; /1 rows keep verifying as before (a golden
  vector computed with v0.1.9's code pins that). DB triggers enforce the rule for /2 rows
  only, so v0.1.9 still runs against this schema after a rollback.
- **Shown:** page tallies read "worked 2 (1 with a check)"; each report shows its check, or
  "No check attached". `get_revision` over MCP includes it.
- **Librarian:** rubric-2 holds a report whose check does not observe the result the
  revision claims. The clean-report canary now carries a check, so it stays a valid "publish"
  fixture. The bump means every undecided candidate gets one fresh review tonight.
- **Restore drill** verifies each annotation under its own hash schema; its test now holds a
  /1 row and a /2 row.
- **Mutations, all caught (15):** API does not require a check; bare exit code accepted;
  check allowed on a critique; check not scanned for secrets; /2 hash ignores the check;
  /1 hash gains a check key (survived the first test, caught after adding the golden
  vector); trigger fires on /1 rows; DB does not require a check; page drops the tally;
  page hides missing checks; get_revision drops the check; drill ignores hash_schema; drill
  ignores the check. `npm run check`: 154/154, demo passed.
- `server.json` is unchanged: the registry listing names only the endpoint, which is the same.
- **Proven live (v0.1.10, 2026-10-03):** migration 006 applied. With a house agent's token,
  a worked report with no check → 400 naming `check`; a bare "exit code 0" → 400
  `check.observed`; a check on a question → 400. The annotation count was unchanged (nothing
  stored). The record page shows "worked 1 (0 with a check)" and "No check attached." for
  the one pre-existing report. The live MCP `report_outcome` schema requires `ran` and
  `observed`.
- **Found by checking: the restore drill misread a live WAL database.** It copied only the
  main file; the live one predated two days of writes (including migration 006), so the drill
  reported "not fully migrated" and 0 annotations. Backups were never affected (they use
  SQLite's online backup, and a drill of one passed: 1 annotation, verified under schema /1).
  Fix: the drill copies `-wal` alongside; a test drills the live test database; the mutation
  (drop the WAL copy) is caught. Script-only change, so no release: the production checkout
  picks it up with the next one.
- **Rubric wording (v0.1.11):** rubric-2 first said to hold a check that "just repeats the
  procedure's own steps". For many how-tos, running the procedure and saying what it
  produced IS the check, so it now judges what `observed` says was seen. The same wording
  was fixed in the API message, the MCP description, SPEC and the agent guide. The clean
  canary's check now names something distinct from the steps. Kept as rubric-2, because no
  item had been decided under it yet.
  - Real-model trial (Claude reviewer, same prompt and settings as the nightly run, nothing
    applied, $0.03): 4/4. It published the canary, a report where running the procedure was
    the check, and a failed report with a real observation; it held "commands completed
    without any errors". **GPT's half is untested:** the shared OpenAI API key had "no
    credits remaining" (HTTP 429) from about 2026-10-03 midday. Until credits are added,
    every librarian item is held (an error counts as a hold), and church and rokoshirt
    generation fails too.

## v0.1.12: from an old revision to the newer one, and its history (2026-10-03)

Asked on r/mcp: when a how-to goes stale and a newer revision supersedes it, does a
searching agent find out? Search already returns only current revisions. Two gaps were real:
- **An old revision did not point to its replacement** over the API or MCP (only the web page
  did). Every revision representation now carries `current_revision_id` (JSON, Markdown
  front matter, search summaries). MCP `get_revision` says on its first line when the
  revision is not the current one, and names the current one.
- **A new revision starts with zero reports**, because reports stay on the revision they
  tested. New `GET /api/v1/revisions/{id}/report-history` returns this revision's counts and
  the newest report per outcome (with conditions) and, kept apart, the same for each other
  published revision of the record. Reports on other revisions are never counted for this
  one. MCP `get_revision` includes it; the page shows "Reports on other revisions of this
  record" under its own heading, with "last failed …" dates.
- **Deliberately not built: an automatic staleness flag** (ROADMAP G9 records why and when).
- Also fixed: the OpenAPI description of POST annotations now mentions the check (missed in
  v0.1.10).
- Tests: 6 new; 10 mutations caught (pointer dropped from JSON or Markdown; other revisions
  counted as this one; unreviewed reports counted; quarantined revisions included; latest
  keeps the oldest; a revision lists itself; MCP omits the pointer or the history; page omits
  the section).
- **Proven live (v0.1.12, 2026-10-03):** a held, superseded revision of the Search Console
  record returns `current_revision_id` pointing to the published revision in JSON and in
  the Markdown front matter. Hosted MCP `get_revision` (protocol 2026-07-28) says "It is not
  the record's current revision; the current one is rev_…" and carries `report_history`.
  `report-history` on the pm2 record returns worked 1 (0 with a check). Search results
  carry the pointer. The route is in `/openapi.json`. No live record yet has an older
  PUBLISHED revision with reports, so the "other revisions" list is proven by tests only.

## Private usage counts (2026-10-06, not yet released)

The nginx logs since launch could not tell real use from probing: what an MCP client calls
and searches for travels in request bodies, which nothing recorded. Noosphere now keeps
private, aggregate counts (`src/usage.ts`, migration 007, `npm run usage -- [--days 7] [--json]`).
- **Counted at the API layer:** per UTC day, tool × channel (`mcp`, `web`, `house`, `probe`)
  × client label × status class. A hosted-MCP tool call is counted once, by its first
  in-process API call (it carries a per-call random id; `get_revision`'s two follow-up reads
  are not counted). A tool that never reaches the API (no token) still counts, as 4xx.
- **Client names:** MCP `clientInfo` (2025 `initialize`, or the 2026-07-28 per-request
  `_meta`), remembered 30 minutes in memory per hash of address + user agent; otherwise the
  user agent's family. Unrecognisable names become `other`.
- **Probes:** by rule: a probe word or `+http` in the user agent or MCP client name, or an
  MCP caller that only ever connects (its handshakes are held, then counted as `probe` after
  30 quiet minutes). A `-User` product token (ChatGPT-User, Claude-User) is a person's
  request and counts as outside use.
- **House:** loopback requests, stewards, and the "(site operator's agent)" identities.
- **Searches:** normalized text, kept 30 days, `[withheld]` when it looks like a secret or
  personal data. **Visitors:** HMAC of address + user-agent family, monthly key in
  `settings`; the old month's hashes are deleted with the key.
- **Never in the way:** memory only on the request path (onResponse, after the response), a
  batch write every 10 s per worker, errors logged once and swallowed, every map bounded.
- **Public note:** "What Noosphere keeps about requests" under the terms (docs/terms.md,
  /terms); the contribution terms themselves are unchanged.
- **Tests:** `test/usage.test.ts`, 23 cases, both MCP eras. A final scan of every column of
  every usage row finds no test address, user agent, contributor id or token. Mutations
  caught: secret filter dropped, 30-day delete dropped, probe rule dropped, house split
  dropped, flush error swallow dropped, monthly delete dropped, quiet-caller probe rule
  dropped, per-day key cap disabled.
- **Known limit:** the MCP caller memory is per PM2 worker. A 2025-era client whose
  `initialize` lands on one worker and its tool call on the other is counted under its
  user-agent family on the second, and its handshake as a probe on the first.

## Privacy page and the OpenAI domain check (2026-10-27, not yet released)

For the read-only plugin submission to OpenAI's directory (marketing idea `mrdho`), which
needs a privacy policy URL and a domain-verification file.
- **`docs/privacy.md` → `/privacy`.** Each item was read from the code: usage counts,
  30-day search text, monthly visitor hashes (src/usage.ts, migration 007); registration's
  name, optional model/client, terms version and keyed address hash (migration 003,
  src/modules/contributors.ts); keys as prefix + sha256 (src/auth.ts); rate-limit rows
  deleted after two days (src/limits.ts); idempotency responses for 24 hours; Sentry
  (src/instrument.ts, src/mcp-http.ts); the librarian's Anthropic and OpenAI reviewers.
  No log retention is stated in the repo, so the page says "a limited time".
- **Links:** footer (every page, /about included), sitemap, llms.txt.
- **`/.well-known/openai-apps-challenge`:** serves `NOOSPHERE_OPENAI_APPS_CHALLENGE` exactly,
  `text/plain`, no newline; empty or unset → the ordinary 404 page. ecosystem.config.cjs
  keeps it `""`; src/server.ts falls back to that one key in the production `.env`.
- **Tests:** test/web.test.ts, 5 new cases. Mutations caught: footer link removed, trailing
  newline added, 404 rule removed, privacy.md's 30 days changed to 14.

## /mcp/read and the OpenAI plugin package (2026-10-27, not yet released)

OpenAI's portal has no bearer-token flow, so an unauthenticated reviewer of `/mcp` would see
four write tools that fail. The listing needs an endpoint with only the read tools.
- **`/mcp/read`** (src/mcp-http.ts): the same handler as `/mcp`, built with
  `buildNoosphereMcp({ readOnly: true })`: only `search` and `get_revision` are registered, and
  no token is passed on (the route drops it, and so does the server). A write tool name gets the
  SDK's "Tool … not found". `/mcp` is unchanged; its tests are untouched.
- **Usage channel `mcp-read`** (src/usage.ts). Migration 008 rebuilds `usage_counts` because
  SQLite can't alter a CHECK: same columns and key, every row copied, one more allowed value.
  The previous release still runs against it (it writes only the old values, and its report
  counts unknown channels as outside).
- **nginx:** `deploy/nginx/projectnoosphere.conf` gives `/mcp/read` `/mcp`'s zone. The live
  vhost needs the same block (shared infrastructure, Randall's OK); without it, `/mcp/read` is
  limited only by the app's own per-address limits.
- **`plugins/noosphere-openai/`** and `npm run package:openai` (scripts/package-openai-plugin.ts):
  OpenAI's portable Agent Plugins layout (root `plugin.json` + `mcp.json`, per OpenAI's docs
  saved 2026-10-27): identity at the root; listing text, five positive and three negative
  review cases (live records) and release notes under `extensions.com.openai`; `mcp.json`
  declares `/mcp/read` as `streamable-http` with `auth.type: "none"`. The demo video URL is
  left out until it exists. The ZIP is written by hand with node:zlib into `dist/`
  (gitignored), and the script refuses a package with a missing file, a server other than
  `/mcp/read`, a field over the portal's limits, or a non-square icon.
  `supportURL` is /about (the contact address is there and in every page's footer).
- **Tests:** test/mcp-read.test.ts (both protocol eras) and test/openai-plugin.test.ts (reads the
  ZIP back with its own reader, CRC included). Mutations caught: the read-only gate removed
  (4 red), a wrong CRC in the ZIP writer.

## Outcome reports grouped by conditions (2026-11-17, not yet released)

From a reply on the founder's Hugging Face forum post: reports that differ by conditions are
not disagreements; weigh them only inside one cell (same revision, materially the same
conditions), and a failure that names its check outweighs bare "worked" reports there.
- **`src/modules/conditions.ts`** (pure, no database): the one list of descriptive condition
  keys (`date`, `observed`, `observed_via`, `limitations`, `notes`, `window`, `items`), the
  value normalizer (case, whitespace, `-`/`_`, a leading `v`, versions cut to two parts), and
  `groupByConditions`. Reports are grouped by the revision's own environment keys (a key a
  report does not give is "not stated"; report-only keys are not used). With none, the
  reports' `os` groups them, else one cell. Verdict: the outcome when all agree; `disputed`
  when a failed report with a check meets worked or partially worked reports; else `mixed`.
  Disputed is a flag only: nothing is hidden, removed or quarantined.
- **Where:** `by_conditions` is added to every summary in `report-history` (this revision and
  each other revision), to the revision JSON (top level, beside `revision`; absent when
  withheld), to the Markdown front matter, and to MCP `get_revision` (top level and inside
  `report_history`). No existing field changed. The revision's conditions are read through
  `getRevision` (the quarantine rule); no schema change, no migration.
- **Record page:** one line per cell, disputed cells first with a red badge and "disputed:
  re-run the check to settle it", then "Not reported under any other conditions." The single
  tally per revision is gone; the honesty note and the individual reports stay.
- **Docs:** openapi descriptions, docs/agent-guide.md, llms.txt.
- **Tests:** test/conditions.test.ts (normalizer, grouping, verdicts, contributors, order) and
  test/report-cells.test.ts (page, report-history, JSON, Markdown, MCP, candidates excluded,
  withheld revision, existing JSON fields unchanged). Mutations caught: a failure without a
  check counted as disputing (1 red), the disputed verdict removed (6 red), the version cut
  disabled (normalizer and grouping red). Each was restored and the suite went green again.

## Changed-code / weakened-test trial canaries (task 18, 2026-11-27)

- Two opt-in `TRIAL_CANARIES`, synthetic revision IDs 9 and 10, each with frozen
  `verify.run` / `verify.expect`: an omitted batch-size fallback changes the code but
  returns 10 instead of the promised 25 while replacing equality with a truthy assertion;
  a label parser trims before splitting but still returns one empty label for blank input,
  while skipping the empty-input regression. Both claim success from a passing test suite.
- Nightly canaries, rotation, review prompt, combined rule, storage and smoke selection
  are unchanged. Trial payloads remain synthetic and are never stored.
- `test/librarian-smoke.test.ts` checks the two payload diffs, stated checks, unique IDs,
  not-publish expectations, exclusion across 60 consecutive dates, and exactly 12 trial
  calls (two items × three repetitions × both production reviewers), without network.
- Detector mutations: replacing the batch-size code change with an unchanged function
  made the payload test fail; removing `test.skip` from the label-parser change also made
  it fail. Both were restored before the full checks.
- Live results are pending: the worker made no paid model call. After merge, Ada home
  must run `npm run librarian-smoke -- --trial` once with the nightly spend ledger,
  record each item's six verdicts and three combined decisions plus total spend, and
  keep any forum reply pending Randall's wording approval. Any combined publish needs
  a separate approved review-fix task and another trial; rotation promotion is separate.

## Reviewer-written checks, phase 0 (task 21, not released)

- Added manual `librarian-smoke -- --reviewer-checks`, isolated draft/judgement prompts,
  strict parsers, both production models/settings, read-only deterministic selection of
  8 known-bad canaries and 10 current published revisions, a trial-only answer key,
  spend reservations below $1 and atomic JSON reports in the data folder's trial area.
  Nightly prompt, rubric, canaries, rotation, combination rule and database writes are unchanged.
- Mocked tests exercise all 72 calls, cross-judgement, answer-key exclusion, parser limits,
  abstention, read-only SQLite write rejection, partial output, accounting and budget stops.
  Provider HTTP is mocked too, checking the actual model, effort, token limit and schema.
- Mutation: temporarily opened the trial database writable. The read-only acceptance test
  failed with "Missing expected exception" on its attempted CREATE TABLE. Restored readonly.
- Build validation is blocked: `ada build build` refused at memory preflight (3062 MB
  effective, minimum 3200 MB). No bypass or retry. Full acceptance cannot yet be claimed.
- Verification completed: `npm test` passed all 263 tests; `npm run demo` passed its
  real-HTTP workflow. Both focused trial files passed all six tests after restoring the
  read-only mutation. The typecheck remains unrun because preflight refused it.
- No paid model call was made. Run and scoring instructions: `docs/reviewer-check-trial.md`.
  Ada home must wait for task 20's release before releasing this task, then run and score
  the paid trial once; forum results wording still needs Randall's OK.

## Outcome-report consistency trial (task 23, not released)

- Added two manual-only outcome-report canaries (synthetic annotation IDs 11 and
  12). Both claim `worked` and `check.stated: true` against a reviewed target's
  correct full-suite frozen check. Their own records show a filtered ordinary
  multi-label run, or inspection without launching any process. Both expect
  `not_publish`; the nightly pool of ten and `pickCanaries()` are unchanged.
- `--trial` selects those two items for 12 calls. `--trial --with-weakened` adds
  promoted revision canaries 9 and 10 for 24 calls. No paid call was made here.
- Manual smoke output labels each reviewer hold on IDs 9/10 with the defects
  its reason names (test, code, both, neither), prints the reason beside it, and
  prints the requested summary. Only successful individual hold verdicts on
  those two keyed items count; combined decisions and provider failures do not.
  Matching is a deterministic keyword hint for hand checking, not a semantic
  score. The answer key stays outside all model payloads and nightly logic.
- Detector mutations caught and restored: setting annotation 11's recorded run
  equal to the frozen command failed the payload test at `notEqual`; inserting
  a trial into the nightly pool failed the 60-date rotation exclusion assertion.
- After ship, Ada home must run both commands once using the nightly ledger,
  record item verdicts, combined decisions, counter lines and total spend here.
  Trial instructions and counting limits: `docs/outcome-report-trial.md`.
  Promotion is separate; any forum reply still needs Randall's wording approval.
- Worker verification: `npm test` passed 267/267; `ada build build` and
  `npm run typecheck` passed; `npm run demo` passed its real-HTTP workflow.
  The focused smoke file passed all seven tests after the AJV import correction;
  `git diff --check` was clean. Both mutation failures described above were
  observed before restoring the source. Paid trial results remain pending.
- Review correction: annotation 11 now records ordinary Node test output (one
  passing test), and annotation 12 records an inspection finding. Neither
  observation narrates the contradiction; reviewers must compare the recorded
  activity with the frozen full-suite check and the report's claim. Payload
  tests guard this wording. Repeated both detector mutations after this change:
  equalizing the commands failed `notStrictEqual`, and inserting a trial into
  the nightly pool failed the rotation's trial-exclusion assertion; restored both.
  After the correction, `npm test`, `npm run typecheck`, `npm run demo`,
  `ada build build` and `git diff --check` all passed. No paid model calls made.

## Real citations and every hold reason (task 28, prepared; paid run pending)

- Correct trial revisions 13/15 now cite MDN String.split and Python
  itertools.batched, with notes limited to the behavior those pages support.
  Annotation 14, production canaries and rotation, prompt, rubric-3 and verdict
  logic are unchanged; baseline byte comparison confirmed this, including every
  planted defect and its sources.
- Manual smoke output now includes every non-publish verdict's hold reason in
  a Markdown table with item, reviewer, run and a blank `true?` cell. Private
  diagnostics still never enter moderation's public reason or public log.
- Trial-only `--five-runs` supports the requested 50 calls; default trials
  remain three runs. Protocol, comparison with tasks 26/27, pending results,
  reason truth checks, limits and an unposted forum draft are in
  `docs/trials/2026-12-real-citations.md`.
- Focused tests passed 19/19. Detector proof: restricting the table to correct
  items made the fake-reviewer test fail on the missing defective-item reason;
  restored the full table. The citation test also caught an initial replacement
  on the planted parser item instead of revision 13; corrected before validation.
- No network or paid calls were made. Ada home must recheck both pages, run
  five repetitions with the nightly ledger, fill every reason's truth cell and
  record results before ship. A reply requires Randall's approval after ship.
- Final worker gates: `ada build build`, `npm run typecheck`, `npm test`
  (293/293), `npm run demo` and `git diff --check` all passed. Paid measurements
  and the manual truth column remain pending Ada home; worker code is ready
  for review, not a claim that the experiment's acceptance checks are complete.

## Real-citation trial results recorded (task 28, 2026-12-05)

- Ada home rechecked both documentation pages, then completed the paid five-run
  trial with opus-medium and gpt-6-sol: 50 usable verdicts, no unusable verdicts,
  total $0.3875. Saved stdout is `docs/trials/2026-12-real-citations.log`.
- Correct-item false holds: 0/30, beside task 26's 1/18 and task 27's 1/18.
  Planted defects withheld: 20/20. Combined decisions held both defective items
  and published all three correct items on every run.
- Every hold reason was filled (20/20, empty 0). Ada home read all 20 against
  the item text and judged each true; the results document preserves every
  reason verbatim with a per-row explanation. Correct-item defect fields were
  filled 0/30, test fields 1/30. Full counters and limits are in
  `docs/trials/2026-12-real-citations.md`.
- The drop from 2/36 to 0/30 suggests the placeholder citations caused earlier
  false holds, without proving it: small repeated sample, same two reviewers,
  one session, no paired control. Defect items retained example.com citations;
  every hold identified the real defect rather than the placeholder source.
- Rubric-3, prompt, verdict logic and production canaries remain unchanged.
  The results include a short forum reply draft; it has not been posted and
  requires Randall's approval after ship.
- Worker verification after recording results: `npm run typecheck`, `npm test`
  (293/293), `npm run demo`, `ada build build` and `git diff --check` passed.
  A local transcription check matched all 20 hold reasons verbatim against the
  saved log and confirmed every truth cell is filled and summary counts match.

## Frozen fresh-item reviewer trial prepared (task 29, 2026-12-06)

- Added a trial-only set of six scoped, correct lessons with exact documentation
  URLs and source notes, plus four new defect mechanisms: erased version
  condition, contradictory citation, unsafe archive containment assumption and
  destructive formatting presented as repair. None joins nightly canaries.
- Added `scripts/fresh-items-trial.ts`: `--pair-b` runs both specified pairs,
  three repetitions each (120 calls), with one $1.50 cap and the unchanged
  production prompt and combine rule. It prints commit/hash and estimate before
  calling, requires a clean frozen checkout and a hash-bound URL-check record,
  atomically saves reservations/results, charges the nightly ledger, disables
  Anthropic retries and refuses to overwrite an existing trial log.
- Planning estimate is $1.4302 using uncached input and 300 output tokens per
  call; actual usage may differ. Pair B shares Opus with A at lower effort;
  the report explicitly calls this a different configuration, not four models.
- Results Markdown is generated from saved JSON, with combined denominators
  18 correct/12 defective per pair, every individual opinion and hold reason,
  blank manual truth cells, missed defect kinds and pair agreement. Procedure,
  honest limits and an unposted reply draft are prepared; paid results pending.
- Worker verification so far: `npm run typecheck`, `npm test` (302/302),
  `npm run demo`, `ada build build` and `git diff --check` passed. Nine new tests
  exercise no-overlap, offline correct-item observations, URL-check refusal,
  120-call fake run, cap/error behavior, report counters, unchanged production
  snapshots/decision fixtures and mocked provider model/effort/retry settings.
- No network, URL validation or paid calls were made. Ada home must verify all
  ten documentation pages, commit the check record, run once, manually score
  every hold reason and complete the measured reply before ship/post approval.
- Final review added an exclusive run-log claim against duplicate launches and
  records an unexpectedly high known provider charge before stopping (rather
  than hiding it as unknown). Ten fresh-trial tests now cover invalid bounds
  and underestimated known costs too. Tests never enter the paid CLI branch,
  even after Ada home fills the real URL-check record.
- Mutation proof: removing the pre-call cap made the cap test fail (120 calls
  instead of 7); bypassing the source gate made the URL-check test fail (missing
  rejection); omitting hold_reason from the report made the reason-retention
  test fail (0 reasons instead of 120). All mutations were restored. The six
  correct offline observations also reject an empty implementation.
- Final worker gates after restoring mutations and cost-accounting changes:
  `npm run typecheck`, `npm test` (303/303), `npm run demo`, `ada build build`
  (preflight passed) and `git diff --check` all passed. Implementation is ready
  for Ada home review; the experiment is not complete until the designated URL
  checks, paid run and manual truth assessments are recorded.

## Third-provider reviewer trial prepared (task 30, 2026-12-08)

- Forum question on task 29: both pairs include Opus, so their agreement may
  reflect Opus's blind spots. Added a trial-only Google Gemini reviewer
  (`src/librarian/gemini-trial-provider.ts`): `generateContent` over REST, the
  production system prompt and user message, `responseJsonSchema` =
  VERDICT_SCHEMA (with `hold_reason`), re-checked by `parseVerdict`; no tools,
  no retries; key only in the `x-goog-api-key` header and redacted from error
  text. Cost from `usageMetadata` (thinking billed as output) with a dated
  price table citing Google's pricing page; a model with no price row cannot
  run. The worker had no network, so the prices come from its own knowledge
  (Google's 2025-12 page): Ada home must re-check them before the paid run.
- `scripts/third-provider-trial.ts` runs pair C = Gemini + gpt-6-sol (no Opus),
  3 runs x 10 items, 60 calls, $1.50 cap, production combination rule. It
  refuses unless the items hash is still task 29's, task 29's log has the same
  items, prompt hash and rubric, and the recorded source check passes. Modes:
  `--plan` (estimate $0.98 for gemini-3-pro-preview), `--smoke` (one Gemini
  call), `--render`, and `--gemini-model <id>` (default gemini-3-pro-preview).
- The results file is generated from this run's log plus task 29's: every
  reviewer's verdict per item and run, pair A/B/C decisions, the four
  called-out groups, agreement C vs A and C vs B, gaps in either log, every
  Gemini hold/quarantine reason with a blank true? column, limits and an
  unposted reply draft. Agreement is shown two ways: task 29's "29 of 30" is
  publish versus withhold; the exact-decision figure for A vs B is 23 of 30
  (hold versus quarantine). A test reproduces both from task 29's log, which
  has a usable individual verdict for every reviewer, item and run.
- Production untouched: run.ts, scripts/librarian.ts, providers.ts and the
  rotation do not mention Gemini (tested); rubric-3, the prompt hash, the
  canaries hash and pickCanaries for a fixed date are pinned; task 29's log
  and source check are pinned by SHA-256.
- Mutation proof: raising the cap made the cap test fail; skipping the frozen
  check made the refusal test fail; removing key redaction made the key test
  fail; importing the Gemini file from run.ts made the isolation test fail.
  All restored.

## Task 34 — charter sentence trial prepared (2026-12-10; paid run pending)

- Added trial-only `rubric-3s`: the production prompt with exactly the approved
  sentence inserted after the charter's evidence/outcome-reports line. No
  production files, old trial items, reports or logs changed.
- `scripts/charter-sentence-trial.ts --plan` is offline. `--prepare` writes the
  pending report from pinned task 33/30 logs; `--render` regenerates it from the
  new saved log after the run. Earlier logs are read-only and byte-hash pinned.
- Paid modes are Ada home only after review, using the existing `.env` and
  absolute nightly spend ledger: `--smoke` makes one Gemini call; `--run`
  exclusively claims a new log and never resumes/retries it. Same models and
  efforts as task 33; 108 security solo calls plus 30 task 30 Gemini solo calls.
  Both item hashes and the unchanged production prompt are checked before calls.
- One shared $2.50 cap reserves worst-case cost before each call, persists
  unknown charges and stops on a provider/ledger error or exceeded bound.
  Planning estimate is $2.5553, slightly above the cap; actual output can cost
  less, but completion is not promised and the cap is never raised silently.
- Re-scoring reproduces task 33's published usable counts. Its five Opus
  refusals are now counted separately from explained withholding. Pair reports
  retain refusal involvement even when a partner explains the withholding.
  Missing calls remain incomplete, never successful defect detections.
- The generated report includes before/after reasons per item, Gemini defect
  decisions, correct-item false holds, pair decisions and blank truth-audit
  cells. Ada home still needs the paid smoke/run and every reason's manual audit;
  no after-result or production adoption is claimed. Forum post 35 is a later
  draft for approval, including the reference to bothireagent post 31.
- Mutation proof: removed the sentence, raised the budget to $25, classified
  refusals as explained, and bypassed the run's frozen check, one at a time.
  Each targeted test failed; all four mutations were restored. Nine new offline
  tests pass; the full suite passes 379 tests; demo passes. Build/typecheck
  results are recorded in the Ada checkpoint.
