# Completing the frozen benchmark

The active baseline is `D:/Projekty/Shiru-benchmark-seeder-proof`, commit
`f2fab7fbcb6e0d892f16901b5e04afdb91e0cf07`, with progress in
`.local/downloads/mal-top-seeder-proof-v4`. Keep this checkout unchanged and let
the run traverse all 9,655 mapped entries. The 345 unmapped MAL entries remain
explicitly accounted for in the 10,000-entry source universe.

Passing the first 100 is a regression milestone, not a prerequisite for continuing
and not a reason to restart. Retain failed and unproven probes. Changes in the main
checkout are candidates for the next batch, not changes to the running baseline.

Release selection and selection of files inside a torrent now also have separate
offline component benchmarks. See [benchmark-stages.md](benchmark-stages.md).
Use these for isolated iteration; the frozen run remains the integration baseline.

## Pending batch validated during takeover

The streaming metadata grammar in `benchmarkVerifier.js` recognizes distributor
tags with technical context. Bare distributor labels and catalog-known sibling
identities remain insufficient evidence. The final working-code replay retains
100/100 previously verified selections. The saved Bleach pool selects the first
Erai pack and verifies only episode one, index 0, in one attempt. These are offline
diagnostics; they do not change Bleach's result in the frozen baseline.

Evidence: `.local/streaming-original100-finalproofs-v4.json` and
`.local/streaming-269-selection.json`.

Takeover validation completed on 2026-09-06: `pnpm test` and
`pnpm -C electron web:build` both exited successfully. The full test command
includes matcher/verifier, catalog references, benchmark replay, shared selection,
providers, and a local byte-for-byte episode transfer. Logs are retained in
`.local/takeover-full-tests.log` and `.local/takeover-build.log`. This validates
the working checkout, not completion of the full catalog or universal accuracy.

## Reviewing the completed run

1. Generate the independent report with the frozen checkout's report tool and
   original full library. A live dashboard count is provisional.
2. Generate a read-only miss inventory:

   ```powershell
   node --experimental-default-type=module scripts/benchmark-miss-ledger.mjs D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4 > .local/benchmark-misses.json
   ```

3. Review groups of shared causes. The inventory retains both candidate proof
   failures and terminal selection reasons because an entry can have both. For
   example, Horimiya 124080 has a rejected collection candidate followed by a
   `no_seeders` stop. This does not establish that the app downloaded a wrong file.
4. Separate wrong identity/episode selections, insufficient proof, source failures,
   unavailable torrents, and mapping gaps. Preserve refusals where the available
   evidence cannot establish identity.
5. Apply general fixes in a bounded batch, replay saved failures and regressions,
   then evaluate a separately labeled sample not used to develop those fixes.
   Include later episodes and extras; this catalog workload tests episode one.
6. Only then launch a new full validation run. Keep each run's source revision,
   inputs, and results distinct.

The miss inventory is diagnostic, not an atomic snapshot or an independent
certificate. Counts of overlapping reason groups must not be summed into an
accuracy percentage. Certification checks metadata and selected filenames; it
does not establish audiovisual ground truth or completed playback.

## Headline definition (binary verdict)

The benchmark has one headline: **PASS / reachable**. Every entry is in exactly
one state: CHECKING, RETRYING (in flight), PASS, NOT PASS with one reason, or
UNREACHABLE with one reason. The rules live in `scripts/benchmark-verdict.mjs`
and are shared by the runner, the dashboards, the final report and the ledger
headline. The console vocabulary is in `docs/benchmark-watchdog.md`.

- **PASS**: AutoGrab picked a release, its hash-bound files prove the episode,
  and live seeders were measured.
- **Reachable** = PASS + NOT PASS + RETRYING: everything classified that is not
  UNREACHABLE. A RETRYING row counts as reachable and not PASS, so the live
  headline is never inflated by retries; the final report turns it into NOT PASS
  (source timeout / metadata unavailable) without moving the denominator.
  CHECKING (not classified yet) is shown beside the headline only. The legacy `official` outcome is not in the denominator.
- **UNREACHABLE** (listed under the headline by reason, never in the
  percentage): unmapped, unaired (NOT_YET_RELEASED), cancelled, music, and no
  seeders. No seeders counts only when a fresh, receipt-backed measurement shows
  every matcher-accepted candidate dead. An unmeasured, unknown, stale or
  listing-only seeder answer is NOT PASS (insufficient evidence). A
  matcher-accepted candidate refused before measurement (over the size ceiling,
  raw disc, held group) means the pool is not all dead: over-size gives NOT PASS
  blocked by size, the others NOT PASS insufficient evidence. RELEASING
  entries are reachable.
- **NOT PASS** (listed after the unreachable block, by reason). The groups are
  wrong series, source timeout (after retries are spent), blocked by size
  (`over_size_band`), no acceptable release (including `no_result` and
  `no_match`, because search coverage is what is being measured), and
  insufficient evidence (everything else that is unproven). When reasons
  conflict, wrong series wins.

The groups do not overlap, so the NOT PASS counts sum to the NOT PASS total. The
final report prints this headline in addition to `strict certification:
READY/NOT READY`, and its exit code still follows strict certification.

## Current 10,000-row continuation (2026-09-25)

The authoritative ledger is `D:/Projekty/Shiru/.local/tv-remediation-2026-09-09/full-mal-ledger-after-oversize-nonext4-v1.json`
(SHA-256 `e48cd008313cde0e8eb8031af53a7cdf3bd677c48ba7cd256ed530192c0f2796`).
It contains 3,950 retained historical selection/file proofs, 4,062 unproven,
1,318 no-selection, eight saved passes awaiting independent evidence, 345
unmapped, and 317 explicit exclusions. None is a full current-source or
completed-download certificate. In the top 1,000, 878 are retained historical
proofs, 71 unproven, 47 no-selection, three unmapped, and one excluded.

Binary headline for this ledger. It was produced with
`node scripts/benchmark-ledger-headline.mjs --ledger <ledger> --library
D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4/library-all.json`.
The library is the frozen one, SHA-256 `6bf041733d45bb7b…`.

- **PASS 3,950 / reachable 9,338 = 42.30%.** All 3,950 PASS rows are retained
  historical proofs, not current-source certificates.
- **Unreachable 662**: unmapped 345, unaired 209, music 104, cancelled 4.
- **NOT PASS 5,388**:

  | Group | Count | Main reasons |
  |---|---:|---|
  | insufficient evidence | 2,558 | `no_seeders_unconfirmed` 1,689, `delivery_attempt_limit` 730, `verified_delivery_availability_unknown` 107 |
  | blocked by size | 1,663 | `over_size_band` |
  | wrong series | 618 | `catalog_reference_wrong_work` 298, wrong episode 208 |
  | no acceptable release | 549 | `no_match` 277, `candidate_pool_exhausted` 189, `no_result` 54 |

- **By rank**: top 100 is 99/100 (99.00%), top 1,000 is 878/996 (88.15%), and
  top 3,000 is 2,185/2,962 (73.77%).

The ledger's no-seeders stops come from historical replays
(`historical_observations_only_not_fresh_availability`), so none of them counts
as unreachable. Only a fresh run with tracker receipts can move them. Wrong
series includes rows whose recorded candidate or manifest reasons name a wrong
work, even when the replay stopped later for size or attempts.

The next iterations should follow the missing proof, in this order:

1. Work the highest-ranked unresolved entries, then repeat the same triage on
   lower ranks. For each entry retain the exact candidate hash, raw manifest,
   selected file index/path/size, catalog identity, fresh availability, and
   runtime mapping. Correct wrong picks before seeking more releases.
2. Fix common picker/verifier causes in bounded cohorts: no selected file,
   bracketed work identity, extra ownership, missing season, and wrong-work
   catalog references. A general fix needs both positive and sibling/wrong-work
   negatives. Compare old and new source against cached faulty rows and the
   affected retained controls, then strict-replay only changed faulty matches
   and relevant regressions. Keep unchanged historical rows historical.
3. For the 70 remaining rows of the 122-row availability-only cohort and eight
   saved pending rows, refresh exact hashes in batches with a known-live
   control and preserve raw
   tracker receipts. A tracker omission is unknown, not zero. Try independently
   attributable exact-hash source evidence where available; do not substitute
   stale listing counts. Do not repeat broad metadata work when a cached raw
   torrent remains hash-valid.
4. Treat the 345 unmapped rows as a separate identity problem. Seek direct
   MAL-to-AniList/AniDB bindings and record no-map receipts. Do not map a
   special, movie, or ONA to its parent by title. An unreleased row may be
   identity-mapped without becoming release-certified.
5. Prioritize source and runtime improvements by measured yield per wall time.
   Keep Nyaa and AnimeTosho; Nyaa supplies most verified winner labels.
   TokyoTosho has four verified fallback labels. Tsukihime cost 1.391% of
   recorded fresh-TV discovery time and no final winner label, so test an
   attributable provider-off ablation on its 251 affected pools before any
   removal. Use bounded concurrency, raw-manifest reuse, checkpointing, and
   automatic retry for transient errors, without changing the evidence gate.
6. Reconcile only strict current-source passes through guarded, hash-pinned
   scripts. Report historical retained evidence, current-source selected-file
   proof, live availability, runtime ownership, and completed-download proof as
   separate fields. Publish every unresolved reason; never convert absence of
   evidence into a positive certificate to improve the percentage.

Success is measured by more defensible verified rows and fewer wrong matches,
not by forcing all 10,000 into a positive status. The 317 excluded entries
need an explicit policy disposition; unavailable releases, missing mappings,
and ambiguous ownership remain unresolved until new evidence exists.

A 2026-09-25 triage of the preceding no-files-three ledger found 1,321
`unproven` rows whose top-level `reasons` list is empty but whose latest faulty
replay records a
terminal reason. Of these, 711 ended at `over_size_band`, 334 at `no_seeders`,
and 116 at `no_match`; these are replay stop reasons, not automatically matcher
defects. The over-size group has 411 rows with all attempted raw manifests
already available and 300 with one to five missing raw manifests.

The user has since decided the size policy: `standard` stays the preference,
but when no in-band release survives (none exists, or every in-band row
scrapes dead) AutoGrab takes the smallest oversized torrent by bytes per
episode that passes every identity and policy check, in the order the picker
has always used (family diversity, identity, the group's own revisions, bytes per
episode). One explicit health override may replace that pick X with a row Y
at most 1.25x its size, identity-equal, from another parsed group (an
ungrouped X or Y never takes part), not superseded or revised away, with the
same subtitle-language and dub/hardsub tags, and not behind X on the user's
pinned group or preferred-groups list (SeaDex-best excepted): when X's counted
swarm is under 20 and Y's is at least max(2X, X+10) (`seeders`), or when Y's
count clears the floor and Y outranks X on the curation order every ranker
uses (`curated`): Y SeaDex-best over an X that is neither SeaDex-best nor
trusted, or Y trusted (with `trustedFirst` on) over an X with no SeaDex flag
of any kind and no trust — a SeaDex-alt X is never handed to a merely trusted
Y. Nothing else — upload age, encode-quality points, size-efficiency steps, the
pool-level superseded mark — moves the pick; `pick.sizeFallback` records
`healthOverride`, `smallest` and `chosen`. Health otherwise works as in band
and as before: measured-dead rows are never taken, and the 6-seeder floor is a
preference, so a 1-5 seeder release is taken only when no counted row clears
it (something rather than nothing), and a live thin count at delivery is
delivered. Identity still ranks above the override, and only rows the listing
verifier (`verifyBenchmarkCandidate`) calls `verified` for the target enter the
oversized tier at all; with none, the result is the strict `over_size_band`
refusal. The verifier proves that against the catalog's literal titles (the
benchmark's `rawSearchTitles`; a production target carries the same set as
`oversizeIdentity`), never the expanded search stems, and a target with no
literal titles keeps the tier shut. A row named only by an alias another
work also answers to is `ambiguous` (`unproven_alias_ownership`), so it stays
out of the tier too. The owners come from the target's direct relations and
from the alias-ownership ledger the target carries as `aliasOwners`
(`aliasOwnersFor` over `listAliasOwnershipIndex`, `aliasOwnership.js`). Every
builder uses that one definition: the AniList titles and synonyms of every
entry, plus those of every direct ANIME relation node the entries carry, and no
ani.zip titles. The app builds it over the user's whole list, whatever each
entry's status (`getListLedgerMedia`), from the bulk list query
(`queryListObjects`), which selects every entry's synonyms for it (a selftest
builds the ledger from that query's fields and compares it with the ledger over
full media); the benchmark probe and the report's replay build it over the
frozen library. An account signed in through MyAnimeList has no AniList-shaped
list payload, so its ledger is empty and only the ledger-independent doubts
below apply. A title mixing scripts also answers to its Latin projection
(`latinProjection`): the identity fold drops other scripts' letters, so
`Macross Δ` meets a line as `Macross`, the target carries the ledger rows of
the projected name, and a projection that is not a strong name on its own (and
no all-Latin title of the target spells) proves nothing. A direct serial
prequel shorter than a stated number still owns it while the number may be its
numbering carried on into the target (`prequelNumberingContinues`: `Show - 15`
after 13 episodes is the sequel's episode 2 to a continuous group); only a
number past the target's own count settles that. A user's list is usually narrower
than the corpus, so the ledger can miss a work the user does not list and the
relations do not reach. The verifier therefore never reads an empty owner set
as proof on its own: a line naming only a head the target answers to through a
year or a later installment (`unproven_unqualified_head`; also an extra or film
named by its franchise's head through a name the line only partly spells, and a
mixed-script name such as `Show Ω` matched by its Latin head `Show`), a bracketed
name qualifier or a closing mark (`Show*`, `Show!+!`) no target title carries
(`unproven_title_qualifier`), and a bracket naming a related work
(`unproven_related_bracket`) stay ambiguous whatever the ledger holds. Ownership is
a work's across all its spellings (`workOwnershipKeys`: a sequel that also answers
to the bare head owns that head's later season), and a closing numeral may be the
name's own (`Ranma 1/2`, `Samurai X`), so such a title answers both as a season
and as a name (`ownershipReadings`). NZB rows are never eligible above the ceiling. This ships as `verified-selection-v7` under the
runner profile `all_content_verified_selection_v8`; v2–v7 probes still replay
with the strict refusal (`oversizeFallback:false`), as do `hasAcceptableRelease`
and the cascade's Wave E preflight, so discovery still searches for in-band
rows. Inside verified delivery, an in-band attempt counts as gone only when it
ends `dead_swarm` (a fresh measured-zero scrape), `contradicted_delivery` or
`unsafe_torrent`. Any other in-band outcome (metadata unavailable or timed out,
inspection failed, manifest unproven, availability unmeasured or invalid) keeps
every later re-pick strict, so the walk ends at `over_size_band` and production
retries on the next poll instead of committing to a far larger download. Re-picks
see only rows the walk can deliver (v1-hashed torrents), so before the first
re-pick that could open the oversized tier the strict picker is also asked about
the rest of the pool (NZBs, hashless torrents): if it accepts an in-band one, the
band still has a survivor and the same hold applies. The report replay derives
both holds from its own decisions. Recovering missing
exact manifests is still needed to certify any of the new oversized picks.

The bounded top-1,000 attempt-cap A/B inspected all 80 mapped unresolved rows
that exhausted six delivery attempts. Only three saved next picks had validated
raw manifests; none passed the existing identity and file gates. The apparent
*Dr. Stone: Stone Wars* season pack is hash-bound to the season-one AniDB work,
while the other two picks cover the wrong episodes or work. Three retained TV
controls stayed accepted. The diagnostic report SHA-256 is
`a317f883ac2a241bd4cd991fc6b6d36da9c24d797210d39943fc484adf270617`.
Raising the attempt limit on the three originally cached next picks had no
demonstrated certification yield. A later exact-hash acquisition recovered 66
of the 72 missing raw manifests; six direct paths still returned 404. An
offline manifest/catalog A/B then found 15 possible correct next picks, 22
unproven, 29 rejected, and six lacking raw metadata. Two wrong-work controls
remained rejected and three retained TV controls remained accepted. Its report
SHA-256 is `555d788be0ce44da52930ac2dad44d27b933291bfa416edc89af3aa2fffd875e`.
Fresh exact-hash scrapes then measured 12 positive, two zero on the observed
trackers, and one unknown. A versioned one-extra-attempt policy is under
targeted strict evaluation. The current-source offline A/B report SHA-256 is
`c812259b446f83642af8a14dceec79ec9cf6f8bbe3d73c17ac782697555acf1c`;
it confirms 15 file-accepted next picks, three retained TV controls accepted,
and two wrong-work controls rejected, but produces no certificate by itself.

The allowlisted opentrackr fallback then gave a measured 49/49 strict
selected-file, live-availability, and runtime-mapping pass on a sealed source
snapshot. Forty-seven selections used fresh raw UDP receipts, while two
selected different releases with positive source seeder counts. Guarded
reconciliation promoted exactly those 49 previously unproven rows. The
remaining availability-only cases need their own direct tracker or source
evidence; a zero on one alternate tracker is not a negative certificate.

One additional availability-only row, MAL 8536 *Fortune Arterial: Akai
Yakusoku*, passed a separate sealed strict replay with the exact nominated
hash, one episode-1 file, a fresh two-seeder UDP receipt, and runtime mapping.
Its report SHA-256 is `ac846add040dffef40499208bcc795b05563e57f40c34696e1c9b79ffbf3bd60`.
The guarded overlay changed only that MAL row; the latest ledger SHA-256 above
includes this fiftieth promotion from the 122-row availability cohort.

The 49-row strict replay took 474.2 seconds. Measured discovery accounted for
289.8 seconds and two stalled metadata fetches for 66.3 seconds; all 47 UDP
fallback checks together took 2.75 seconds. No row reached the TokyoTosho or
Tsukihime wave, so this cohort cannot support a source-cut claim. A seventh
delivery attempt on all 80 top-1,000 cap stops is modeled at about 51–389
additional seconds depending on metadata tails, not yet measured by a causal
max-six/max-seven run. Keep long-tail metadata resolution and bounded
concurrency ahead of broad source removal as performance priorities.

The versioned seventh-attempt picker was sealed and strictly replayed after an
offline A/B on all 80 capped top-1,000 faults. The first report had a reporter
trace bug for post-cascade tracker checks; guarded per-row reconciliation kept
only four independently clean faulty rows and three passing controls. The
corrected reporter selftest passed 219 assertions, and a new sealed targeted
run verified seven more faulty rows plus three retained controls with
`strictReady=true` (report SHA-256
`09ec3ffac91731f9f76de1c4148a4dc36f50548a1d80beef6e27097f4668136c`).
A separate sealed availability replay promoted MAL 3420, while MAL 28221 was
one of the seven corrected-run promotions. No failed row was inferred from
the read-only diagnostic.

The first 600 of 913 lower-ranked capped faults were triaged in four bounded
150-row batches. Exact raw torrent, catalog identity, file, and controlled
availability checks produced 41 positive strict targets; the cumulative
diagnostic SHA-256 is
`5a7a1c82f17411e72438558be9700414fb8f4e5ddac06a296d6326760a2e8b9d`.
Their sealed strict report (SHA-256
`31602b75925ac15d4db2132fbbae9fb4691b9227cf5743af0660294a8648c22e`)
passed 34 of those 41, four retained controls, and left seven unselected.
An additional size-band movie target also stayed unselected. Guarded
reconciliation promoted only the 34 verified faulty rows. A separate
five-entry saved-pending strict report (SHA-256
`fb76085ffb8a8b8e5877bc34a81a3afacf880c955f9fc9ddd361b974956ad864`)
promoted MAL 36198. MAL 8918 remains pending: its file and availability pass,
but runtime ownership of the extra is ambiguous without hash-bound catalog
proof. The authoritative ledger at the start of this section includes those
promotions and the subsequent targeted replay below.

Catalog acquisition, not tracker checking, now dominates lower-rank triage:
four batches spent 614 of 762 seconds there. A same-hash A/B with eight
workers returned HTTP 429 for 33 of 40 requests in each repeat, whereas four
workers returned 40 of 40 valid, byte-identical responses. Keep four workers
and bounded retry/backoff for transient catalog responses; do not raise
concurrency merely to shorten apparent wall time. A separate exact-raw size
audit found that some true season packs were counted as one episode because
title ordinals such as “2nd Season” and “Samurai 7” were parsed as episode
numbers. A narrow pack-coverage fix corrected seven exact manifests, kept
wrong-season, single-episode, and film controls unchanged, and passed the full
test suite and Electron build. A new sealed strict replay was then required
before promoting affected ledger rows.

The completed 913-row capped-fault triage produced 53 distinct offline-safe
saved picks with fresh positive availability. A final 163-row batch used a
paced catalog worker with no HTTP 429s, compared with 94 rate-limit responses
when an earlier batch overlapped other live replays. The cumulative target
artifact is `lower-postcap-first913-anilist-targets-v1.json`; its explicit
`aniListIds` are the strict CLI scope, while MAL IDs are only references.
The 24-ID sealed replay of the remaining positives, pack-size fix, and
movie/special ownership fix had `strictReady=true` (report SHA-256
`dfb8c8758ac1349b14d61dc1078eb47d7297ee12c6077642b3d09a81f356d9a8`).
All four retained controls passed. Guarded reconciliation promoted 15 faulty
rows, while three selected files lacked unambiguous runtime mapping and the
wrong-season and wrong-episode negatives stayed unselected. Of the 53 capped
saved picks, 48 now have retained historical selection/file proofs, one has
no selection, and four remain unproven. None of these figures claims a
completed download or a current certificate for all 10,000 rows.

A separate bounded audit of the first 100 high-ranked missing-raw-manifest
size-band cases recovered 133 exact torrents from 182 distinct hashes. Only
two releases passed offline identity/file checks with fresh positive
availability. Two further candidates came from current search of the capped
rows whose post-cap alternative had been omitted from the diagnostic. A
seven-ID sealed strict report (SHA-256
`f6005c57c233dd664a946621376970fa336e0ea6a469f9b472299e8c2a0ba51e`)
passed three retained controls and promoted three of those four candidates.
MAL 32323 has a verified selected file but unresolved runtime mapping and
remains unproven. The earlier `no_next_pick` label for six capped rows was a
measurement coverage error: their historical baseline was marked certified,
so the diagnostic never computed `afterSavedAttempts`. The full capped
inventory is being recalculated after that coverage fix.

## Live targeted run (frozen library)

A live run re-probes rows against the frozen library; it never re-exports the MAL
list. `.local/scripts/run-top-coverage.ps1` is not for this: in a progress
directory without `benchmark-manifest.json` it re-exports the live top 10,000 over
`library-all.json`, and that run's library hash can never reconcile into a ledger
pinned to `6bf041733d45bb7b…`.

Only a targeted report reconciles. `scripts/benchmark-targeted-ledger-reconcile.mjs`
requires the report's `run.targetedScope` (so a `--probe-all` report has no path into
the ledger), and in `selection_promotion` mode it aborts the whole reconcile when a
retained control fails to re-verify. A promotion pass is therefore the 5,388
promotable rows of the authoritative ledger: `faulty_match_verification` (4,062
unproven + 1,318 no-selection) plus the eight `preserve_saved_pass` rows. The 3,950
retained proofs stay retained and are not used as controls. To re-measure everything,
retained proofs included, use the whole-catalog `full_run` mode in "Full live run"
below. Holdout IDs are included on purpose: a live run measures and does not tune
anything.

Everything runs on Windows PowerShell 5.1, the only PowerShell installed here.

1. Pin a clean worktree at the commit under test, with its `node_modules`
   junctions (never delete it recursively; remove the junctions with
   `cmd /c rmdir` first):

   ```powershell
   $HEAD = '<commit>'; $W = 'D:\Projekty\Shiru-live-<short>'
   git -C D:\Projekty\Shiru worktree add --detach $W $HEAD
   cmd /c mklink /J "$W\node_modules" "D:\Projekty\Shiru\node_modules"
   foreach ($p in 'common','electron','client') { cmd /c mklink /J "$W\$p\node_modules" "D:\Projekty\Shiru\$p\node_modules" }
   ```

2. Build the promotable ID list (ASCII JSON, sorted AniList IDs; refuses a
   library that is not the frozen one and never overwrites):

   ```powershell
   $LIB = 'D:\Projekty\Shiru-benchmark-seeder-proof\.local\downloads\mal-top-seeder-proof-v4\library-all.json'
   $PARENT = 'D:\Projekty\Shiru\.local\tv-remediation-2026-09-09\full-mal-ledger-after-oversize-nonext4-v1.json'
   node scripts/benchmark-certified-targets.mjs promotable-ids --ledger $PARENT --library $LIB --out D:\runs\promotable-v1-ids.json
   # {"ids":5388,"byQueue":{"faulty_match_verification/unproven":4062,...},"holdoutIncluded":true}
   ```

   Any other list of mapped AniList IDs works too (a JSON array; a UTF-8 BOM from
   `Set-Content -Encoding utf8` is fine). For a reconcile, every ID must be
   promotable in the parent ledger.

3. Dry-check, then launch:

   ```powershell
   $run = @{ Workspace = $W; Library = $LIB; Ids = 'D:\runs\promotable-v1-ids.json'; Progress = 'D:\runs\promotable-v1'; ParentLedger = $PARENT }
   ./scripts/run-certified-targets.ps1 @run -Check   # validates everything; creates nothing
   ./scripts/run-certified-targets.ps1 @run           # opens the visible run window
   # Where script execution is disabled: powershell -ExecutionPolicy Bypass -File scripts/run-certified-targets.ps1 -Workspace ... (same parameters)
   ```

   The launcher checks that the workspace is clean, the library hash is the
   frozen one, the IDs pass the runner's own targeted-scope validation, and (with
   `-ParentLedger`) that every ID is promotable. Its window copies the library
   into the new progress directory and runs `library-search-audit.mjs
   --certified-probe-ids` from the workspace. It retries automatically on exit 75
   (deferred rows remain; each pass resumes from the checkpoints) and on transient
   errors, up to `-MaxProbeAttempts` passes (default 8). It then runs the strict
   report (`--require-current-source`; exit 0 READY, exit 2 NOT READY, report
   written either way) and prints the binary headline: `PASS x / reachable y =
   z%`, then the UNREACHABLE and NOT PASS breakdown, then `strict certification`.
   After an interruption, rerun the same command with `-Resume`. Outputs sit next
   to the progress directory: `-probe.log`, `-probe.exit`, `-report.json`,
   `-report.log`, `-report.exit`, plus `-reconcile.json`, `-scope.json` and
   `-READY.json` when `-ParentLedger` was given.

4. Reconcile into a new ledger and read its headline. The reconcile promotes only
   verified rows and refuses existing outputs:

   ```powershell
   node scripts/benchmark-targeted-ledger-reconcile.mjs D:\runs\promotable-v1-reconcile.json
   node scripts/benchmark-ledger-headline.mjs --ledger D:\runs\promotable-v1-ledger.json --library $LIB
   ```

   The new ledger becomes the parent of the next targeted run.

The visible watchdog (`scripts/watch-mal-benchmark.ps1`, see
[benchmark-watchdog.md](benchmark-watchdog.md)) also runs on 5.1. It drives only
`--probe-all` runs, which have no reconcile path. A 9,655-row run that reconciles
uses `run-certified-targets.ps1 -Scope full` (see "Full live run").

At about 9.7 s per row on this CPU, the 5,388-row pass takes roughly 15 h of probe
time before retries. Historical v7 retained proofs may no longer replay on current
source (for example MAL 8536 now fails picker replay with
`delivery_verification_receipt_mismatch`). This is one more reason not to include
retained controls.

## Full live run (whole catalog)

Decision (2026-10-10): the next live run measures the whole catalog, all 9,655
mapped entries of the frozen library, not only the 5,388 open rows. Retained
proofs are re-measured with everything else, so the result says which of them
still hold on current source.

**Mode.** The full run goes through `--certified-probe-ids` with the full ID list,
not through `--probe-all`. Only a report with `run.targetedScope` can be
reconciled, and a `--probe-all` report has none. The runner, the strict report and
the reconcile all accept a 9,655-ID targeted scope. Running `check-ids --full 1` on
the frozen library returns 9,655 IDs (`idsSha256 1df8559ac4cb…`).
`--validate-certified-library --require-mal-universe` reports 10,000 source rows,
9,655 mapped, 345 unmapped and none ambiguous. The runner probes a targeted scope in
library order, which is MAL rank on this library. The top ranks are therefore
measured first, and an interrupted run has a meaningful prefix.

**Reconcile.** The launcher writes a `full_run` reconcile template. Unlike
`selection_promotion`, nothing aborts on a retained proof that fails. Every mapped
row's status comes from the fresh run:

- `currentSourceCertified: true` (status `verified_retained_evidence`, queue
  `preserve_verified`) needs the same evidence a promotion needs: the report
  verdict PASS, `freshStatus` verified, no integrity issue on the row, and a proven
  runtime mapping. A report PASS without runtime mapping is NOT PASS
  `runtime_mapping_unproven`.
- A retained proof that now fails is a **regression**. `fullRunRegression` records
  the reason, the previous status, the previous report hash and whether the old
  proof had a runtime-mapping proof (`previousRuntimeMappingVerified`). The whole
  previous row, including its proofs, moves into `history`, so nothing is dropped.
  Its `kind` separates two cases. `lost_evidence` means the row had what the run
  asks for and lost it. `stricter_bar` means the old proof never had a
  runtime-mapping proof and fails now only for want of one (`runtime_mapping_unproven`).
  About 800 of the authoritative parent's 3,950 retained proofs have no
  runtime-mapping proof, so read the two counts separately.
- Each other row is a **promotion** (newly certified), **unchanged** (pass to pass,
  or not pass to not pass), **unreachable**, or **now reachable**. Unreachable means
  unmapped, or a library exclusion (unaired, cancelled, music) on a row the report
  itself excluded. It also covers no seeders, when a fresh measurement found every
  candidate dead on a non-excluded row with no integrity issue. A report that calls
  a row it did not exclude unaired, cancelled or music contradicts itself, and that
  row is NOT PASS `integrity_issue`. Now reachable means the parent row was
  UNREACHABLE and the fresh run says NOT PASS, so it joined the denominator.
- A report NOT PASS keeps the report's own reason, even when the row sits on an
  integrity list. The report already reads those lists when it picks the reason, and
  several are outcomes rather than replay failures: `unprovenSourceFailureIds` is
  `source_timeout`, `unprovenMetadataFailureIds` is `metadata_unavailable` and
  `selectedOperationalFinalityUnprovenIds` is `seeders_unmeasured`. A retained proof
  lost to a source timeout is therefore a `source_timeout` regression. NOT PASS
  `integrity_issue` is reserved for a report PASS or UNREACHABLE that the row's own
  evidence does not support. The lists the row sits on are always kept in
  `currentSource.integrityIssues`.
- Every row carries `currentSourceCertified`, `currentSource` and
  `fullRunPreviousVerdict` (the parent row's verdict under the parent ledger's
  own rules). `currentSource` holds the fresh verdict, reason, group, counts,
  issues and the report hash. The summary counts promotions, regressions (by
  reason and by kind), unchanged, unreachable and now-reachable rows, and lists the
  promoted, regressed and now-reachable IDs.

All existing guards still apply: hashes of the parent ledger, report, library and
ID list; the parent/library MAL universe; scope and parent continuity; a strict
current-source report with no lock present; and outputs that may not already
exist. `full_run` additionally refuses an ID list that is not every mapped library
entry, a report without the MAL-universe contract, a report row without a binary
verdict, a report whose verdict contradicts its counts, and any queue filter,
promotion subset or scope parent. It also refuses a report with **run-level
integrity issues**, meaning an integrity entry that names no row: a malformed probe
file, a run-manifest, provenance or relations-artifact issue, or a missing
integrity block. Such an entry lands on every row and would turn every retained
proof into a regression at once. Fix the cause, regenerate the strict report
(the step 5 command, to a new path), and point the reconcile config's `report` at it.

The ledger headline (`benchmark-ledger-headline.mjs`) recognises the
`full-mal-full-run-v1` ledger. Under it, PASS means `currentSourceCertified` only.
A historical proof the run did not repeat is NOT PASS, whatever its status says.

A `full_run` ledger is the parent only of another full run. `promotable-ids`,
`reconcile-config` and the targeted modes of the reconcile all refuse it. A
targeted reconcile would rewrite the ledger version, and the headline would then
judge every untouched row by the historical rules again. For example, a fresh
`no_seeders` would read as `no_seeders_unconfirmed` and move back into the
denominator. To re-measure after a full run, run another full run against it. Its
`fullRunPreviousVerdict` then compares with the first run's current-source
verdicts.

### Procedure

Everything runs on Windows PowerShell 5.1. Do not start other live benchmarks
while it runs: overlapping runs drew HTTP 429s from the catalog worker.

1. **Pin a worktree** at the commit under test (step 1 of "Live targeted run":
   `git worktree add --detach`, plus the `node_modules` junctions). Never point
   `-Workspace` at `D:\Projekty\Shiru`, because other sessions edit it. The
   runner refuses a dirty tree, and the run fingerprint pins the source.

2. **Dry-check** (validates everything and creates nothing; a missing ID list is
   built into TEMP, checked and deleted):

   ```powershell
   $W = 'D:\Projekty\Shiru-live-<short>'
   $LIB = 'D:\Projekty\Shiru-benchmark-seeder-proof\.local\downloads\mal-top-seeder-proof-v4\library-all.json'
   $PARENT = 'D:\Projekty\Shiru\.local\tv-remediation-2026-09-09\full-mal-ledger-after-oversize-nonext4-v1.json'
   $run = @{ Scope = 'full'; Workspace = $W; Library = $LIB; Progress = 'D:\runs\full-v1'; ParentLedger = $PARENT }
   ./scripts/run-certified-targets.ps1 @run -Check
   #   scope      full
   #   ids        D:\runs\full-v1-ids.json (9655 IDs; built on launch)
   #   probe      up to 24 passes, heap 3072 MB
   #   reconcile  D:\runs\full-v1-reconcile.json (full_run)
   ```

   Use the latest reconciled ledger as `$PARENT`. The `full_run` template refuses
   a parent whose mapped rows differ from the ID list.

3. **Launch** with the same command without `-Check`. The launcher writes
   `D:\runs\full-v1-ids.json` (`full-ids`: every mapped entry, sorted, holdout
   included). Its window then copies the library into the progress directory,
   writes `-reconcile.json`, `-scope.json` and `-READY.json`, and probes. A full
   scope defaults to 24 probe passes and a 3,072 MB probe heap (the report gets
   the same). Override them with `-MaxProbeAttempts` and `-ProbeHeapMb`.
   - *Retry and resume:* exit 75 (rows deferred after three in-process attempts)
     starts the next pass after 60 s. A transient error (EPERM, ECONNRESET,
     ETIMEDOUT, ...) in that pass's own last 15 lines, or V8 heap exhaustion, starts
     it after a backoff. An earlier pass's error left in the shared log never excuses a
     later pass. Heap exhaustion is recognised by the `FATAL ERROR ... heap out
     of memory` line anywhere in that pass's output (Node prints a 50-line native
     stack after it, so a log tail would miss it). Every pass resumes from the
     checkpoints.
   - *Checkpointing:* each row's `probe-<id>.json` is written atomically before the
     catalog moves, so a crash loses at most the row in flight.
   - *After an interruption* (passes spent, a reboot, a non-transient error),
     rerun the same command with `-Resume`. It reuses `full-v1-ids.json`, and
     refuses if the library copy changed or the report already exists.

4. **Monitor** without touching the run:

   ```powershell
   node scripts/benchmark-certified-targets.mjs status --progress D:\runs\full-v1 --ids D:\runs\full-v1-ids.json
   Get-Content D:\runs\full-v1-probe.log -Tail 20 -Wait
   ```

   `status` is read-only. It reports checkpoints out of 9,655, s/row over the last
   200 checkpoints, an ETA, the last pass marker, and a provisional live headline
   built from the latest `RESULT` line per ID. Do not run the runner's own
   `--status` during the run, because it takes the run lock and rewrites
   `PROGRESS.md`. Do not point `stats-watch` at the progress directory either.

5. **Report.** The window runs it automatically once probing has traversed
   everything: `seasonal-benchmark-report.mjs --ids-file <full ids>
   --require-mal-universe --expect 10000 --require-current-source`. It exits 0 for
   READY and 2 for NOT READY, and writes the report either way. The report goes to
   `D:\runs\full-v1-report.json` (log and exit code beside it), and the window
   prints the binary headline.

6. **Reconcile** into a new ledger (refuses existing outputs):

   ```powershell
   node scripts/benchmark-targeted-ledger-reconcile.mjs D:\runs\full-v1-reconcile.json
   # writes D:\runs\full-v1-ledger.json and D:\runs\full-v1-ledger-summary.json
   ```

7. **Headline:**

   ```powershell
   node scripts/benchmark-ledger-headline.mjs --ledger D:\runs\full-v1-ledger.json --library $LIB
   # PASS x / reachable y = z% (full run: PASS only for current-source certified rows)
   # ...
   # Full run against the parent ledger: a promoted, b regressed (s of them only by the runtime-mapping bar ...), c unchanged, d unreachable, e now reachable
   #   regressed     n  <reason>
   ```

   The new ledger is the parent of the next full run only (see "Reconcile" above).
   `promotable-ids` and targeted reconciles refuse it.

### Run-time estimate

| Stage | Basis | 9,655 rows |
|---|---|---:|
| Probe | Fresh TV corpus: 3,869 rows from 2026-09-09 23:12 to 09-10 10:17, 10.3 s/row. Seeder-proof v4 first 645 rows: 12.6 s/row. 49-row strict replay: 9.7 s/row. | 26–34 h (about 28 h central) |
| Deferred passes | 28 of 3,869 TV rows deferred (0.7%), so about 70 rows plus 60 s between passes | under 1 h |
| Strict report | Optimized full TV replay: 3,869 rows in 3,173 s (0.82 s/row) | about 2.2 h |
| Reconcile and headline | Real-scale dry run on the authoritative ledger with a synthetic report: 2 s, ledger about 45 MB | seconds |

Plan for **30–37 hours** of wall time on this CPU-throttled machine, mostly
probing. The ETA from `status` replaces this estimate after the first few hundred
rows. Per-row cost has not depended much on rank: the seeder-proof top 645 rows
and the all-rank TV average are within 25% of each other. Movies, OVAs and specials
have no separate measurement yet.
