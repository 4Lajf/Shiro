# 00. What was not carried over, and why

So nothing disappears silently. Sources read on 13 Nov 2026: the old PC's global instructions (`C:/Users/4Lajf/.claude/CLAUDE.md`), its memory folder for this project (`C:/Users/4Lajf/.claude/projects/D--Projekty-Shiru/memory/`: 86 notes of the kinds "feedback" and "user", 62 of the kinds "project" and "reference", 66 in `archive/`; a script checked on 13 Nov that every note's name appears on this page), both repos' `CLAUDE.md`, `05-how-we-work.md`, and `02-decisions.md` section 11.

Reasons used:
- **stale**: names a thing that is gone or will not exist on a new PC; the line says which thing.
- **doubled**: the rule lives elsewhere now; the line says where (`01` = `01-working-rules.md`, `02m` = `02-this-machine.md`, `02` with an R number = `../02-decisions.md`).
- **reversed**: a later word of his took it back; see the end of `01-working-rules.md`.
- **detail**: a tool tip or incident record, true but not a working rule; it stays in the old notes (they travel in the bundle as an archive, not as live memory).
- **not mine**: the project and reference notes belong to the other handbook page (builder E), listed here only by name.

## 1. The old global instructions file: lines not carried

| Line (shortened) | Reason |
|---|---|
| Change `open-items.md` only through `open_items.py find/add/amend/close`; owner questions as `OWNER?` lines; run `open_items.py mine <session>` before "nothing from me" | stale: the shared list file and its script live in the old PC's Claude folder; the one list is now `04-open-work.md` (01 rules 1.1, 1.2, 2.9) |
| Ask each owner question again in the `wrap_up` box about every 8 hours | stale: `wrap_up` was the old desktop session tool and the re-ask fed off the open-items file; his waiting list is at the top of `04-open-work.md`. His wish behind it ("if you need my voice you should persistently seek it", 2026-11-06, as quoted in the old file) is kept by that list, not by a timer |
| When the owner must answer a prompt in another session, check within 10 minutes; flag sessions idle over 30 minutes | stale: written for a dozen parallel chats; rule 1.4 now allows one coordinator and one chat per area |
| Before starting a session: list running sessions and the shared log, record the claim in open-items with pin-batch number and port range | stale: open-items file, pin batches and port ranges belonged to the old live-run setup (fixed ports 10001-10100) |
| Cap concurrent machine-heavy local sessions at about 4 | doubled: 01 rules 1.4 and 7.1 are stricter |
| A shared lock gets a FIFO queue file, a holder pid and a max age | detail: no shared lock between chats is in use; the autopilot kit's tools have their own lock (`autopilot/SPEC.md`) |
| Before calling a session or transcript missing, grep every `~/.claude/projects/*/` folder and Cursor's transcripts | stale for a new PC: the old transcripts are not there; the owner's extracted words are in the bundle's audit folder (01 rule 2.5) |
| When the owner states a rule, save it to memory at once | doubled and replaced: written into `02-decisions.md` and `owner-rules-checklist.md` (01 rule 2.3); memory notes are not used on the new PC |
| Checklist path `D:/Projekty/Shiru/.local/owner-rules-checklist.md` | stale: the checklist moved to `docs/foundation/owner-rules-checklist.md` (checked 13 Nov; `check.py` reads it there) |
| Owner messages extractor `.local/scripts/extract-owner-messages-full.py` (and `-cursor.py`) | detail: both exist on the old PC (checked); they read the old PC's transcripts, so on a new PC they find nothing new; 01 rule 2.5 points at the extract instead |
| Live hook list: bash_guard only; act-check, server-size, claim and open-items hooks retired | doubled: 02m "The command guard"; the retired hooks are listed in section 4 below |
| A message whose only content is "no change / still running" may not repeat for more than an hour | doubled: 01 rule 6.1 (no repeated "still running" turns) |
| Before a live run over an hour, size traffic caps from a cold-cache measurement plus 50% | stale: the old live-run harness on the PC; nothing runs live from the PC under rule 7.2. The "5 known cases first" half is in 01 rule 6.6 |
| A fix round takes items from triage of real failures; two rounds over the same small rare families: the coordinator sets a merge policy that day | doubled: 01 rule 5.12 and his words on merging small new families (`02` R276) |
| Measure any step that repeats every round; move a repeated step over about 5 minutes to remote boxes | doubled: 01 rules 5.12 and 7.2 |
| After each merge, archive (verified) and remove that job's superseded outputs; compressing then deleting the original is safe when disk blocks work | narrowed: your own outputs, yes; anything else is his (01 rule 10.2) |
| Default to the owner's stated scope | doubled: 01 rule 1.1 |
| When a proxy service says its upstream is down, query the upstream directly; before saying a tool cannot run, run its entry point with node or python | detail: tips, kept in the old file in the bundle |
| Usage budget: put long compute in flight first; hand off with a short state file plus the owner-message extract, never whole transcripts; after a restart, re-launch failed jobs first | detail: hand-off format of the old multi-chat setup; the autopilot kit defines its own (`autopilot/SPEC.md`) |
| Subagents do not call `update_plan` or `wrap_up` | stale: old session tools |
| Load a deferred tool with ToolSearch before calling it | detail: the harness says so itself |
| Index-specific: run `predeploy_check.py` before Redeploy | doubled: 01 rule 9.2 |
| Release list: the filter and sort run in the app over the one list file per episode | doubled: 01 rule 2.2 and `02` R99, R-ONCE |
| Hill climbing: load the `hillclimb` skill | doubled: 01 rule 5.12 (the skill itself is in the bundle, check on the new PC) |
| "Sessions are allowed to push" note under "destructive steps go to the owner" | doubled: 01 "reversed" item 6 |

Every other line of the old file is in `01-working-rules.md`, `02-this-machine.md` or `claude-home/CLAUDE.md`.

## 2. Memory notes of the kinds "feedback" and "user" (86)

| Note | Where it went |
|---|---|
| ab-arms-need-one-frozen-input-pack | 01 rule 5.8 |
| ab-report-names-served-field-changes | 01 rule 3.7 (the example); its tool names (`ppdiff.py`, parity arms) are detail of the server repo |
| act-dont-wait | 01 rules 3.6 and 10.2; its "pushing needs the owner" part reversed (01 reversed item 6) |
| always-keep-looking-for-episodes | doubled: `02` R112 |
| answer-from-his-earlier-messages | 01 rule 2.5; his standing ranking answers are doubled in `02` sections 2 and 4 (R13 and the size and resolution lines) |
| answer-sessions-on-owners-behalf | reversed in part (01 reversed item 2); what remains is 01 rule 2.8 |
| app-changes-base-on-current-master | 01 rule 5.3; "hand the sha to UI main" is stale (that chat is gone; the note itself says superseded). The `Object.hasOwn` lookup for served tables is a code detail (in use in `common/`, checked 13 Nov) |
| app-relies-on-index-only-for-releases | doubled: `02` R34 and R44 |
| app-tests-behaviour-only | 01 rule 5.7 |
| archiving-wipes-shared-notes | 01 rules 6.7 and 9.2 |
| ask-for-download-folder | doubled: `02` R111 |
| autograb-continuity-first | product rule, not a working rule. **Not found in `02-decisions.md` by a keyword search** ("seamless", "consistent", "same group"): the coordinator should check whether his 2026-11-01 words ("the autograb should pick the release that will be best overall and also the most seemless and consistent") are on that page |
| background-test-exit-code | 01 rule 6.2, 02m |
| check-before-stating-state | 01 rule 3.2; its reminder hook (`claim_check.py`) retired 13 Nov |
| check-before-telling-him-no | 01 rules 2.6, 2.7, 3.3 |
| check-changes-against-rules | 01 rule 2.1; its benchmark case is builder E's (behaviour benchmark) |
| check-scripts-own-verdict | 01 rule 3.9 |
| compile-svelte-before-merge | 01 rule 5.9 |
| coordinator-presses-redeploy | 01 rule 9.2; running `deploy_gap.py` around a deploy is detail (the script exists at `.local/scripts/deploy_gap.py`, what it does was not re-checked) |
| delay-labels-dates-and-countdowns-only | doubled: `02` R98 (the later "Delayed + countdown" form) |
| delete-boxes-by-exact-job-label | 01 rule 8.4; "one rented-machine launcher at a time on a full account, 3.9 GB each" is detail of the old account setup |
| docs-merges-run-repo-tests | 01 rule 5.6 |
| finish-everything-requested-autonomously | 01 rule 1.3 (narrowed); the "all night, everything" part reversed (01 reversed item 1) |
| first-screen-works-signed-out | doubled: `02` R110 |
| frozen-branch-no-commits | stale: written for the gate queue of late October (`.local/jobs/gate-queue.txt`, dead since 3 Nov per the old notes); gates now run per commit on rented machines |
| gate-worktree-untouched-while-gating | 01 rule 5.8 |
| git-bash-ln-copies-node-modules | 02m (tried again 13 Nov) |
| heavy-local-runs-check-busy-first | 01 rule 7.1, 02m; the old PC's tools `run-app-checks.sh`, `suite-verdict.py`, `handover-check.py`, `load-run.mjs` are detail (the first three exist in `.local/code-reduction/`, checked) |
| hooks-only-for-mechanical-failures | 01 rule 5.14 |
| index-master-push-via-coordinator | 01 rule 5.3 |
| junction-into-worktree-deletes-corpora | 01 rule 10.1, 02m |
| measure-timing-on-the-server | 01 rule 9.4 |
| merge-finished-work-at-once | 01 rule 5.2 |
| modal-autograb-same-pool-two-rankers | doubled: `02` R211 |
| modal-rows-never-jump-mid-action | doubled: `02` R48 |
| moved-markup-loses-scoped-styles | 01 rule 12.4; the browser-driving tip (`Page.enable` before a seed script) is detail for builder E's tool notes |
| never-overclaim | 01 rule 3.4, claude-home |
| no-advice-before-the-measurement | 01 rule 3.5; its blocking hook (`rec_ledger.py`) retired 11 Nov; the server-size figures are builder E's |
| no-anidex-tracker | doubled: `02` R158 |
| no-heap-walks-on-live | 01 rule 9.3 |
| no-made-up-numbers | 01 rules 3.1, 3.6, 4.2 |
| not-prod-merge-fast | 01 rules 9.1, 8.1 |
| offline-replay-on-daytona | 01 rule 7.2; its harness path (`.local/daytona/tools/shiru_bench`) is stale (moved to the server repo's `tools/daytona/shiru_bench`); "live runs stay on the laptop" reversed (01 reversed item 8) |
| one-thing-at-a-time-after-clean-tree | 01 rules 1.1, 5.1; its folder of parked notes (`.local/coordinator-audit-2026-11-12/parked/`) is replaced by `04-open-work.md` |
| one-trust-level-plus-trusted-groups | doubled: `02` R32 |
| options-include-filter-and-sort | 01 rule 2.2 |
| owner-decisions-2026-11-01 | product decisions: doubled in `02` (R56 for "never wait on a source", the trust and hosting lines); superseded parts (hosting on Cloudflare, the AniList backup) are stale; "match each answer to its question" is 01 rule 2.4 |
| owner-decisions-2026-11-05-evening | product decisions: doubled in `02` and the server repo's `CLAUDE.md`. **"SeaDex is trusted (also make that clear in the trust settings)" (2026-11-06) was not found in `02-decisions.md` by a keyword search**; it is in the server repo's `CLAUDE.md`: the coordinator should check |
| owner-decisions-2026-11-05-night | push: 01 reversed item 6; "never fabricate approvals, never enter keys": 01 rules 2.4 and 8.5; the rest are product or server settings, doubled in `02` and the server repo's `CLAUDE.md` |
| owner-frustration-patterns (kind "user") | used to shape 01 sections 3 and 4; its eight triggers map to rules 3.1, 3.3, 2.5, 4.1, 3.6, 1.3, 12.2 and 4.4. Its source extract (`.local/owner-messages-all-2026-11-07.jsonl`) is detail |
| owner-rules-need-checks-everywhere | 01 rules 2.3 and 11.2; its brief preamble file (`.local/brief-preamble.md`, exists) is replaced by this handbook; the port audit after every operation is 01 rule 2.10 |
| owner-ui-rules-2026-11-01 | doubled: `02` section 5 (R46, R170) |
| owner-ui-rules-2026-11-02 | doubled: `02` sections 4 and 5 (R6, R13); its trust-level and Sort-menu parts are superseded (the note says so) |
| owner-ui-rules-2026-11-11 | doubled: `02` R123, R124, R127 |
| owner-wants-all-issues-fixed-first | 01 rule 4.6; its case list path (`.local/fetch-run3-evidence/owner-cases.md`) is stale (October benchmark program) |
| owner-wording-decisions-2026-11-12 | doubled: `02` R142 and section 5 |
| plain-highlights-only | 01 rule 12.2; doubled: `02` R6, R299 |
| post-merge-no-undef-lint | 01 rule 5.9, 02m |
| posters-one-size-per-page | 01 rule 12.1 (the measuring look exists, checked) |
| push-only-after-checked-test-exit | 01 rules 5.5, 5.6 |
| questions-stay-on-session-topic | 01 rule 2.9; its hook and `open_items.py mine` are stale |
| recommended-order-and-no-sort-menu | doubled: `02` R13 |
| release-index-is-shiru-over-api | doubled: `02` section 8 and the server repo's `CLAUDE.md`; hosting on Cloudflare is stale |
| release-list-prebuilt-not-computed | 01 rule 2.2; doubled: `02` R99, R-ONCE |
| replay-affected-shows-only | 01 rule 5.12; the id-list tool `tools/daytona/fastloop/affected_ids.py` exists in the server repo (checked) |
| seadex-is-identity-evidence | product and matcher rule: doubled in `02` section 2 (R218) and builder E's matcher notes |
| seeders-unknown-shown-inline | doubled: `02` R52 |
| seeders-unmeasured-not-counted | its screen part replaced by `02` R52; the benchmark-scoring part is builder E's |
| settings-controls-one-width-muted | 01 rule 12.2. Not found in `02-decisions.md` by a keyword search ("blinding", "one width"); his words are quoted in 01 rule 12.2 |
| ship-only-in-best-shape | doubled: `02` R62 |
| shiru-master-checkout-is-coordinators | 01 rule 5.3; "the coordinator runs the rented-machine test of the app" is detail (`.local/daytona/bin/remote-test` exists, not run) |
| shiru-operating-rules | mostly stale: the gate queue and its lock, the rented-machine accounts 1 and 2 and their caps, the relay through Cloudflare, live runs on the PC with fixed ports, the matcher-era traps (the note itself says superseded on 7 Nov). Carried: one gate per exact commit (01 rule 5.6), replay once on the affected shows (5.12), hand-check review rows (11.3). Matcher traps are builder E's |
| show-all-examples-when-asking | 01 rule 4.3, claude-home |
| silent-bookkeeping | 01 rule 4.4, claude-home; its hooks retired |
| size-is-never-a-refusal | doubled: `02` R210 and the "Size" part of section 2 |
| stop-own-pids-only | 01 rule 6.5, 02m |
| test-doubles-copy-real-shape | 01 rule 12.5 |
| test-profiles-never-hold-real-signin | 01 rule 7.3 |
| times-in-owner-timezone | 01 rule 4.2, 02m, claude-home |
| uncounted-deliveries-still-shown | doubled: `02` R52 (the note says superseded) |
| verify-main-modules-by-importing | 01 rule 5.9, 02m |
| viewing-factors-owner-answers | doubled: `02` section 2, "What ranks higher" (R17, R234) |
| waiter-loops-need-a-failure-exit | 01 rule 6.3; the exit-2 detail of `run-certified-targets.ps1` and the probe-log stall are stale (old live-run harness) |
| whole-experience-over-benchmarks | 01 rule 1.7 |
| workflow-subagents-see-user-messages | 01 rule 11.1, claude-home |
| yes-to-small-measured-spends | 01 rule 8.3 |

## 3. Memory notes of the kinds "project" and "reference" (62): not mine

These are builder E's. Pieces of six of them were used here because they are about how work is done on this PC: `one-heavy-pc-run-at-a-time` (01 rule 7.1, 02m), `looks-own-download-folder` (02m), `app-worktrees-inside-main-checkout` (02m), `every-test-command-runner` (not carried: a finding tool, `.local/jobs/coord-run-all-tests.mjs`, exists), `owner-messages-extractor` (01 rule 2.5), `worktree-app-build-uses-main-common` (02m).

The rest, by name only: amenzb-caps-and-report, animeschedule-token-owner-yes, anizip-absolutes-are-not-one, custom-web-ui-planned, daytona-account-3, daytona-account-4, daytona-account-5, daytona-account-6, daytona-suspension-marker, default-extension-exclusive, episode-title-sources-research, existing-installs-move-once, finder-only-in-api, gate-inputs-live-in-old-harness-folders, handoff-2026-11-06, index-is-the-shiru-pipeline, index-on-vps-decisions, index-seeder-refresh-by-age, matroska-metadata-vendored, memory-index-is-a-session-start-snapshot, no-backwards-compatibility, nzbindex-nzbking-in-index-default-on, one-release-build-on-server, owner-decisions-2026-11-03, owner-decisions-2026-11-04-afternoon, owner-decisions-2026-11-04, owner-decisions-2026-11-06, owner-decisions-2026-11-10, owner-decisions-2026-11-11-code-reduction, owner-decisions-2026-11-12, prepare-app-for-upstream-merges, private-releases-own-section, registry-2026-11-05, reorder-in-the-app, rolling-rejudge-30-day-window, shared-files-owned-by-server, shiru-ui-self-audit-2026-11-10, stale-releases-kept, streams-and-trailers-on-info-page, waste-audit-items-owner-approved, worktree-archives-under-local (project); animetosho-domains-and-dump, behavior-bench, cdp-fetch-omits-long-post-bodies, claude-desktop-3p-setup, cursor-agent-transcripts-location, daytona-a4-no-internet (doubled: 01 rule 8.1), foundation-start-here (doubled: the foundation itself), import-graph-tool, lint-via-flat-config-bridge (its gist is in 02m), mal-direct-not-jikan, nyaa-query-semantics, server-limit-test-2026-11-11, sukebei-rate-limit, syoboi-rate-limit, worktree-sessions-filed-separately (reference).

## 4. Hooks, scripts and settings of the old PC not carried

| Thing | Reason |
|---|---|
| `hooks/retired/act_check_stop.py` (made replies carry "ACT CHECK" lines) | reversed: retired 2026-11-06 after 59 fires and 187 such lines in a week |
| `hooks/retired/rec_ledger.py` (blocked replies naming a server size) | reversed: retired 2026-11-11, "its been quite annoying" (checked) |
| `hooks/retired/claim_check.py` and `hooks/retired/open_items_prompt.py` (a reminder on every message) | reversed: retired 2026-11-13, "remove hook", "just commity directly and rmeove the hook" (checked); all four sit in the old PC's `hooks/retired/` (checked 13 Nov) and must not be installed |
| The 30-minute watchdog that nudged chats ("keep watchdog", 2026-11-04, `02` R42) | stale and reversed: no such scheduled task exists on the old PC (checked 13 Nov: the only two are the eyecatch project's, both switched off), and "remove all repromting hooks" (2026-11-13, checked) |
| `C:/Users/4Lajf/.claude/scripts/open_items.py` and `open-items.md` | stale on a new PC (section 1) |
| The SubagentStart context hook (a fixed text of machine rules given to every helper) | still wired in the old PC's `settings.json` (checked 13 Nov); not carried as a rule: its text is the machine rules now in `claude-home/CLAUDE.md`. If it is installed on the new PC it must stay a fixed text, never a re-prompt |

## 5. The repos' own files

- The app repo's `CLAUDE.md` and `05-how-we-work.md`: every line is in 01 (rules 1.1 to 1.4, 2.1, 2.3, 3.1 to 3.4, 4.1 to 4.3, 5.1, 5.2, 5.4, 5.6, 5.13, 7.1, 7.2, 8.2, 8.3, 9.1, 10.1). Nothing dropped.
- The server repo's `CLAUDE.md` holds working rules of its own that stay there: the frozen hold-out set is never looked at; after each milestone an independent check before the next; per-site request limits. Its pointer to the checklist in `.local/` and "account 3 first" are out of date (the checklist is in `docs/foundation/` now; the accounts are builder E's): a line for the coordinator, not changed here.
- The server repo's `docs/owner-rules.md` (378 lines) predates the foundation; where it and `02-decisions.md` differ, `02` wins. Not read line by line for this page.
- `02-decisions.md` section 11: every line is in 01 except R191 (six things not to build: a product decision, stays in `02`) and R42 (section 4 above). R33 is 01 rule 2.10, marked for his word.

## 6. The archive (66 notes in `memory/archive/`)

Moved there on 7 Nov as history (code that moved or was deleted, finished benchmark programs, measured dead ends, old status notes) or as duplicates. None is a live rule. Those that held a working rule now covered: reuse-local-scripts-harnesses (01 rule 5.11), probe-runs-need-a-pinned-worktree and precision-fix-needs-baseline-control and concurrent-agents-same-tree (01 rule 5.8), workflow-agents-wait-with-wait-job (claude-home, subagents), live-run-probe-exit-hang (01 rule 6.3), ask-only-own-topic-questions (01 rule 2.9), defuse-owner-profile-copies (01 rule 7.3), first-screen-works-without-account (`02` R110), owner-autonomous-night-2026-11-05 (reversed: 01 reversed item 1), local-snapshot-branch and daytona-relay-setup (stale: the branch and the relay are of October). The others are matcher and benchmark history for builder E: shiru-search-group-coverage, coverage-run-scope, coverage-denominator-excludes-absent, accept-filter-vetoes-ova-targets, coverage-frontier-is-official-streams, shared-match-keys-are-the-poison-source, audit-corpus-lacks-relations, mal-top-104-miss-anatomy, wrong-season-accepts-are-real, matcher-traded-precision-for-recall, season-adjudication-fix-landed, anitomy-parse-is-order-independent, mal-top-corpus-lost, coverage-delta-overstates-losses, unknown-episode-count-fakes-violations, replay-derives-its-own-absolute, year-2020-nine-violations-named, anitomy-ablation-measured, modal-and-autograb-build-different-targets, anitomy-priced-on-both-axes, shared-key-adjudication-needs-relations, benchmark-completion-decisions, autonomous-run-2026-10-09-state, at-first-search-program-2026-10-10, inline-probe-runs-need-probe-module, benchmark-speed-levers, autograb-target-lacked-probe-fields, fetch-ceiling-program-2026-10-27, at-wrong-work-filing-precision, oversized-walk-lever-2026-10-29, refusal-audit-fixes-measured, duration-proof-measured-no-go, peer-seed-receipts-measured, oversized-104-pack-proof-trace, dead-swarm-channels-measured, extras-by-date-no-go, proof-override-wrong-accepts, leecher-union-no-go, batch-keyword-search-no-go, reviewer-packs-e2-selftest, index-name-only-acceptance-no-go, index-answers-are-shiru-identity, parent-tvdb-slot-proof, catalog-aliases-measured, content-evidence-and-duration-veto, gate-runner-stale-commit-resolution, app-relies-only-on-index-api, report-replay-gaps-final-run, fastloop-extras-staging, matcher-moves-to-index-repo, retiring-a-tracker-needs-era-aware-replay, owner-last-asks-old-account-2026-11-04, night-run-owner-last-asks-2026-11-04, owner-last-five-messages-old-account.
