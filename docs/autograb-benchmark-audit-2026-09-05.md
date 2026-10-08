# AutoGrab, downloader, and benchmark audit — 2026-09-05

Baseline: `ca7351c9`. Reviewed the supplied conversation and the current source paths for MAL export/mapping, target construction, search, picking, delivery, runtime file association, metadata resolution, checkpoints, dashboard gates, and report replay.

## Required behavior

- Crawl MAL directly, deduplicate encountered MAL IDs, and retain resumable pages and mapping batches. Rankings need not be an atomic global snapshot.
- Use AniList as the app's identity and relation bridge; explicitly account for MAL entries without equivalents.
- Replay the production AutoGrab picker, then inspect the release it chose. Do not substitute the best verifier-approved candidate after the fact.
- Verify the requested series, season, and episode against selected files. HTTP torrent/index metadata precedes bounded magnet metadata; unavailable evidence does not count as a correct match.
- Preserve checkpoints, separate source outages from matcher errors, and keep the report denominator explicit.

## Findings and changes

| Finding | Consequence | Change |
| --- | --- | --- |
| The closed cascade fetch wrapper handled the next target's Ani.zip preparation | Every second target could fail locally with `cascade_deadline_aborted`; the worker restarted and waited unnecessarily | Preparation uses the explicit between-cascade GET transport. Regression covers two successive lookups while global fetch rejects late cascade work. |
| Completed transport traces remained in Maps indefinitely | A long benchmark accumulated prior targets' trace memory | Release each closed trace after copying its checkpoint evidence. |
| Nyaa serial/fallback loops continued after the host deadline | Unnecessary requests, late logs, and mutable partial result arrays | Check deadlines before and after requests, stop subsequent queries, and copy partial results at timeout. In-flight HTTP still has its transport deadline. |
| An unsuffixed base series had no season hint | Shingeki's all-season pack selected S01E01, S02E01, S03E01, and S04E01 | Infer S1 only from a direct same-title, explicitly numbered S2 sequel without a serial prequel/parent. Ambiguous multi-season E01 selections are vetoed. |
| Old flattened episode state was reconstructed alongside current per-target delivery intents | A repeated stage could reintroduce a seasonless request and broaden delivery | Remove both legacy reconstruction paths; flattened fields are display-only. |
| An unresolved AutoGrab file request could fall back to every video | Wrong episodes could be downloaded to avoid an idle torrent | Requests bound to an anime/episode now veto that fallback. Manual targetless downloads retain their existing behavior. |
| The status bridge ignored a worker's selection veto | A torrent with no safe selected video could stay queued indefinitely | Surface the rejected selection as a delivery failure with an actionable explanation. |
| Season-stripped search stems were recorded as literal alias owners | Explicit S01 proof was permanently ambiguous because S2/S3 owned invented base aliases | Collision ownership uses actual frozen titles/synonyms. Genuine shared aliases and their source-ID requirements remain checked; season evidence handles numbered seasons. |
| `[Subbed]` and common audio codec tags were treated as hidden titles | Valid Death Note file proof remained ambiguous | Recognize these technical tags; retain meaningful OVA, remake, and sibling markers. |
| `Death Note 01 .mkv` had no independent episode proof | A conventional numbered filename remained unproven | Accept a terminal file number only when the remaining prefix is a literal target alias and a video extension is present. Tracker headlines do not gain this rule. |
| Missing container season labels survived explicit selected-file season proof | A verified S01E01 file could not resolve an unnumbered package root | Clear only missing-season uncertainty when every selected video independently verifies that season. Keep contradictions and unrelated-work context. |
| A package contents label such as `Complete Series + OVAs` was treated as a separate work | Correct files in a broad package inherited a false title warning | Recognize a narrow contents-list grammar. Standalone `[OVA]` and `[Side Story]` remain meaningful. |
| Season 3+ and named later arcs could use an incomplete prequel sum | Invented absolute numbers pointed into earlier seasons | Require complete preceding chains for those inferred offsets; explicit mapping data remains authoritative. Equally long alternative prequels are not assumed equivalent. |
| Runtime proof converted null numbers to zero and imposed redundant ordinary-season gates | Unknown facts became numeric facts; verified ordinary files could remain unassociated | Preserve absent numbers and use the file oracle's ordinary identity verdict. Unresolved extra/parent associations retain their separate restriction. |
| Malformed selected indexes were numerically coerced | A null index could be read as file zero | Reject null, string, fractional, and negative selected indexes. |
| Dashboard classified a source failure as a failed match | Red accuracy failures represented infrastructure outages | Show source failures as unproven with skipped accuracy gates. Final report already excludes these from matcher denominators. |
| Offline harness operations depended on unrelated live AniList/SeaDex canaries | Validation/selftests/checkpoint inspection could fail because of unrelated network state | Retain local environment checks; real probes use their actual traced source health. |

## Saved evidence used

The baseline Shingeki probe (`.local/downloads/mal-top-10000/probe-16498.json`) selected indexes `[8,33,45,67]` in a 97-video manifest. The revised selector chooses `[8]`, the explicit S01E01 file. The revised oracle verifies that file and rejects the S02 choice. Original probe artifacts are evidence, not rewritten certificates.

The baseline Death Note probe (`probe-1535.json`) contains `[Nep_Blanc] Death Note 01 .mkv` under a `[Subbed]` package root. This supplies a concrete positive regression, paired with wrong episode and hidden side-story negatives.

## Decisions from the conversation

The old rule inferring a modern remake from WEB/simulcast tags was unjustified; it was already removed before this audit. Both matcher and verifier have tests accepting an old show's correctly named WEB release. Explicit conflicting identity/year evidence still matters.

Direct MAL collection and simple deduplication are appropriate. Reintroducing Jikan or requiring two globally agreeing crawls would add failure modes without meeting a user requirement. Hash-bound checkpoints and report replay remain useful: they prevent mixing picks, source versions, or edited manifests in an accuracy claim.

Fetching every candidate is unnecessary for the requested metric. The selected release is the unit of certification. Metadata fallback and an independent verifier must not change the picker winner.

## What the report can claim

The current workload is `episode_one_catalog_stress_replay_v1`: episode one for a frozen catalog, using the production picker and shared delivery selector. The source is MAL's popularity ranking (members), not its score ranking. It has 10,000 unique entries; 9,655 mapped targets and 345 explicitly unmapped entries were available at the start of this audit.

The oracle checks metadata and filename identity. It does not watch the video, prove that an uploader labeled the bytes truthfully, demonstrate completed downloads, or exercise the app's live scheduling eligibility. Runtime OVA/parent association and ambiguous duplicate-file placement remain separate diagnostics. Therefore a file certification percentage must not be described as a universal playback or daily-AutoGrab success rate.

## Validation and rollout

Use the seasonal, report, metadata-resolver, library/checkpoint, strict-transport, and runtime-cache suites, plus the packaged Electron build. Positive examples must be paired with wrong season/episode/sibling cases. Resume against a clean committed source revision, archiving old probes while retaining the MAL source rather than blending old and new verdicts.

Final regression results: 620 seasonal checks and the payload/cache suites passed; 133 report checks passed; metadata resolver, strict transport, certified library/checkpoints, and runtime-cache checks passed. Five checks against the actual status-bridge module covered global veto, per-target/per-episode isolation, and verified completion. The dashboard outage check passed. Offline replays of the original Shingeki and Death Note manifests both produced a single verified selected file, without changing their saved evidence.

The final production build passed, including webpack compilation, the signed Windows installer, and the signed portable package.

## Follow-up: the predominantly unproven live results

The subsequent screenshot exposed further defects; the earlier validation was not evidence
that all real catalog selections were correct. This follow-up fixes:

- Movie-only packages being accepted for TV episode one, including Naruto Movies 01-03.
- A parent-title match swallowing an explicit, unowned named arc, including Demon Slayer's
  Hashira Geiko Hen. Both the production matcher and independent oracle reject these;
  delivery selection also vetoes the two explicit identity conflicts.
- Release groups at the start of a basename, or repeated later in a manifest, being treated
  as work titles. A trailing group exemption is bound to the candidate's conventional
  leading group; meaningful side-story/OVA identities remain protected.
- File verdicts claiming verified while retaining material uncertainty.
- Parenthesized remake years and release revision suffixes breaking literal identity.
- Roman-numbered direct sequels not establishing their base season (SAO II -> SAO S1).
  Missing metadata still does not default every target to season one.
- Unnumbered standalone film selection and runtime target association, but only for a sole
  independently verified video with frozen movie identity. Ambiguous or opaque films and
  multiple-video packages do not gain a blanket fallback.

Console result lines now distinguish `listing=inconclusive` from `selected-file=verified`,
show specific uncertainty reasons, and color overall CERTIFIED outcomes green regardless
of weaker listing evidence. The internal evidence verdicts are not rewritten for display.

Validation: 624 seasonal checks plus payload/cache tests, 133 report checks, four PowerShell
color-routing cases and parser validation, and direct gate-reason checks passed. Two standing
negative corpus cases retain rejection with the more specific `wrong_named_arc` reason;
no accepted corpus case was changed to a rejection. The exact saved Naruto and Demon Slayer
targets were also replayed through the production resolver and rejected.

Read-only replay of 12 saved selections, refreshing only the changed season-hint derivation
from their frozen input evidence: six verified (AoT, Death Note, One Punch Man, SAO, HxH
2011, Jujutsu Kaisen), two contradicted and vetoed (Naruto movies, Demon Slayer later arc),
four still unproven. This is a targeted replay, not a new coverage percentage or a live
search of replacement candidates. Old probe files were not rewritten.

Remaining: FMAB has no frozen season fact for its S01 filename; MHA's tilde-range root
still leaves title-context uncertainty; Tokyo Ghoul's multi-season package selects no
file with its unknown target season; Your Name shares aliases with a Suntory promotional
anime in the frozen catalog. The standalone-film selector fix does not manufacture a
certificate for that ambiguous real entry. Nyaa's serial-query deadline issue remains
separate. Keep these cases explicit in follow-up work, not green by policy relaxation.

The full 10,000-entry benchmark is the subsequent live validation; its completion and coverage percentage cannot be inferred from unit tests or the two saved examples. Future failures should first be reproduced from retained evidence, then classified as a picker/selector bug, verifier bug, source outage, or genuinely insufficient identity proof. Avoid adding a title-specific exception merely to turn a row green.

## Follow-up: six-point remediation

1. **Nyaa scheduling changed, not just the timeout label.** AutoGrab's breadth pass now
   overlaps at most two requests while pacing request *starts* by the existing 600 ms.
   It no longer waits for each response before adding that pause. The 15-second host
   deadline, query set, and final picker remain unchanged. Unit tests exercise both the
   pool and the real cascade entry point; all queries contribute to the final pick.
   A genuinely slow/incomplete source can still time out and remains retryable.
2. **MHA ranges:** remove the complete separated `01~13` range before the general title
   noise stripper can consume `01` alone. Tests cover tilde, hyphen, en dash, and em dash;
   episode 13 verifies, while episode 14 remains a contradiction.
3. **Tokyo Ghoul:** a finished TV adaptation root with source material, a same-title
   serial sequel/alternative, and no preceding TV/ONA/movie can establish its first run.
   Supplemental OVA prequels do not count as a preceding TV season. The saved multi-season
   package now selects one S01 file, rather than every season or nothing.
4. **FMAB:** the same relation-backed rule reconciles its first-run S01 filenames. This is
   not a universal null-to-S1 conversion: empty relations, a source-less target, an airing
   target, and TV/ONA/movie/unknown-format predecessors do not gain this inference.
   Offline replay of the saved FMAB, Tokyo Ghoul, and MHA selections verifies each using
   their frozen metadata, without rewriting those old probe files.
5. **Your Name remains an explicit evidence gap.** Its selected Nyaa listing `/view/1426521`
   references MAL 32281 and the selected infohash
   `a5f5c7f8d03da14f8c0b2b1fbcd5328c72cd4772`. This corroborates the film manually, but
   the automatic report currently has no frozen/replayed listing-reference evidence.
   Do not waive the shared Suntory-promo aliases or mark this automated result certified.
   Automating this needs a bounded, hash-bound reference-evidence path shared with the
   downloader, plus independent report replay; it is not implemented by this patch.
6. **Broader validation, bounded claims:** regression cases now exercise later episodes,
   last-episode boundaries, both seasons, wrong-season selections, and S00 extras. A
   local-only WebTorrent integration transfers synthetic S01E01 bytes through the shared
   delivery selector and confirms their exact contents and completion; S02E01 is neither
   downloaded nor complete. Trackers, DHT, local discovery, and NAT mapping are disabled.
   This does not exercise every Electron worker/UI transition or validate video playback,
   and the 10,000-entry workload itself still tests episode one only.

Validation for this pass: 629 seasonal checks plus payload/cache tests, 133 report checks,
and the synthetic local-transfer integration passed. The four saved-case replays yielded
FMAB `[0]` verified, Tokyo Ghoul `[2]` verified, MHA `[5]` verified, and Your Name `[]`
ambiguous. These are read-only replays, not a live coverage percentage.

## Catalog-reference follow-up after `42793182`

The Your Name ambiguity now has a shared implementation, not a title-specific exception.
After ordinary file proof fails on shared aliases, a single-video, episode-one MOVIE may
use one GET to its selected Nyaa listing (six-second deadline, 256 KiB maximum, no redirects).
The listing's site-owned infohash header and download ID must agree with the selected
torrent; its uploader description must reference exactly one MAL anime ID, matching the
target's frozen catalog identity. Comment links, lookalike domains, embedded foreign URLs,
multiple MAL IDs, and mismatched torrents cannot establish the binding.

This resolves shared-alias ownership only. Wrong sibling, episode, year, dangerous file,
and other material evidence remains checked. Multi-video packages and TV/special targets
do not gain this exception. A mismatching MAL reference vetoes delivery.

The downloader obtains its own reference after ordinary proof fails; renderer/cache
payloads cannot supply one. Concurrent callbacks share one request per frozen proof/run,
streamed selection waits for that bounded request, and stale responses cannot certify a
later run. The same evidence is used for unnumbered movie selection and exact-file runtime
completion mapping.

The production worker's BrowserWindow keeps web security enabled. Its restricted native
HTTPS adapter fetches only the selected Nyaa page, because that page has no CORS allowance.
It sends no credentials, follows no redirects, and shares the same deadline and body cap.

The benchmark retains the raw page and its SHA-256 beside the selected-file evidence.
The report checks the bytes and independently replays the reference parser, delivery
selector, and normalized worker proof. It also derives the expected MAL ID from the frozen
catalog row. The console distinguishes this as `selected file + hash-bound MAL identity`.

The real saved MTBB Your Name manifest replays as a single verified file with MAL 32281.
This is corroborated metadata identity, not a guarantee that the uploader truthfully labeled
the audiovisual contents; the earlier report limitations still apply.

Validation: 629 seasonal checks plus payload/cache tests, 139 report checks, the local
transfer integration, and dedicated reference/parser/worker-lifecycle tests passed.
The native HTTPS adapter also fetched the actual selected Nyaa page successfully.

## Query-integrity follow-up

An audit of the title funnel found that speculative normalization could change ordinary
titles before provider search. Examples included `Byousoku 5 Centimeter` becoming
`Byousoku 5th Season Centimeter`, `5 Centimeters per Second` becoming `... per II`, and
`The Second Raid` becoming `The II Raid`. Generic English pluralization also fabricated
forms such as `Classrooms ... Seasons`.

The funnel now preserves literal catalog titles as the first provider inputs, limits Roman
numeral aliases to known release families, removes the general pluralization rewrite, and
rejects duplicate season markers. TokyoTosho receives literal catalog titles specifically.
Regression checks exercise the generated queries and provider-facing title order, not only
the pure normalizer output.

## Live-run audit: stopped after 21 targets

The runner ended at 2026-09-05 17:41:58 UTC with exit code 1 after detecting a change to
`titleNormalize.js`. The remaining stats watcher was alive, but the benchmark was not.
Its saved operational gates were 11 certified, one failed, and nine unproven out of 21.
These are historical dashboard results, not a certificate for the changed checkout.

The final report also had an independent bug: all 21 candidate pools failed SeaDex request
binding because global fetch records `releases.moe` while the report expected `seadex`.
The report now accepts the real transport hostname and historical logical label, with the
same exact endpoint, target filter, successful request, run identity, and uniqueness checks.
Tests use the real hostname and retain wrong-host/target and duplicate-request negatives.

Delivery fallback now runs the complete ordinary selector when a provider file hint fails.
It previously returned raw filename matches that could bypass file contradictions. The
standalone movie mapping branch now shares the normal selector instead of duplicating it.
The verifier explicitly rejects selected samples/previews; movie and later-series identity
conflicts remain failures. Existing mapped-episode and folder-context fixes are included
in the combined validated snapshot, with focused negative regressions.

### Source value in the stopped run

| Source | Calls | Rows before merge | Sum of host times | Median |
| --- | ---: | ---: | ---: | ---: |
| SeaDex | 21 | 54 | 2.35 s | 101 ms |
| AnimeTosho | 21 | 4,395 | 50.72 s | 2,084 ms |
| Nyaa | 21 | 2,956 | 131.71 s | 5,337 ms |
| Tsukihime | 0 | 0 | 0 | — |
| TokyoTosho | 0 | 0 | 0 | — |

Tsukihime and TokyoTosho were skipped because primary sources already supplied a pick.
Removing either saves no time in this sample. An archived 187-entry sample invoked
Tsukihime twice for zero rows and 702 ms total; TokyoTosho twice for one row and 9.27 s.
That is too little evidence for a global source removal. AnimeTosho contributes 3,336
retained host-labelled rows, and 1,059 Nyaa-labelled rows retain AnimeTosho evidence.
Merged host labels do not establish exclusive source provenance; counts are per target,
not globally unique hashes. The diagnostic script now states these limits explicitly and
includes calls from probes without a usable manifest.

Search ladders now stop at their existing deadlines before issuing another request.
Language and Sukebei fallback results publish their partial rows for timeout recovery.
This bounds wasted work without reducing source coverage or increasing request pressure.

### Certification target and remaining design gap

All 10,000 MAL rows are accounted for, but only 9,655 have mapped targets; 345 have no
equivalent. A 100% file-certification claim over all 10,000 is therefore not supported.
The production picker can also choose an ambiguous mixed bundle over a provable release.
A future bounded delivery retry must be a production feature, retaining each rejected
attempt and the independent proof; the report must not replace a failed pick after the fact.
Opaque group tags and a root that explicitly names another film are not erased merely to
raise the percentage.

Fresh validation uses a separate Git worktree so edits in the development checkout cannot
abort or contaminate a long run. The original probes and source library remain intact.

## Source identity and live selection follow-up

Continued live probing exposed concrete supplementary-file selections: Naruto included
credit clips, Code Geass included an interview, and Re:Zero included a director's recut.
Ordinary delivery now excludes dedicated credits/interview/alternate-cut partitions while
preserving target-owned qualifiers and explicit extras requests. A single-episode intent
with several apparent matches narrows only when exactly one file independently verifies.
Multi-episode requests and multiple valid encodes are not silently reduced by that rule.

Mixed bundles now have a bounded evidence rule: a selected episode independently names the
target, a separate actual video names a catalog-known sibling, and the contents labels
contain only recognized seasons/siblings. This resolves the saved Demon Slayer and No Game
No Life bundles without ignoring an arbitrary side-story folder. `(Unofficial Batch)` is
recognized as technical release metadata, fixing the saved My Hero Academia season-three
case. Normalized downloader proof retains sanitized relation format/year and AniDB ID so
these verdicts survive the renderer-to-worker boundary.

The remaining short-name cases had no usable MAL link in their Nyaa descriptions. The
existing AnimeTosho exact-hash API supplied matching AniDB IDs instead: Naruto 239, Code
Geass 4521, Re:Zero 11370, and Shippuden 4880. The shared reference path now supports that
evidence without replacing the production picker winner. It fetches only the canonical
`feed.animetosho.xyz/json?show=torrent&hash=...` endpoint, validates the returned hash and
native positive AniDB ID against the manifest and frozen target, and retains the raw JSON
and SHA-256 for independent report replay. The maximum is one MiB with a six-second
deadline; the older Nyaa/MAL path retains its 256 KiB cap. The native worker adapter follows
no redirects and accepts no extra query parameters, credentials, ports, or foreign hosts.

Source identity permits a short literal alias or a substantial whole-word prefix of a
frozen title to support file proof. It does not turn arbitrary filenames into episodes.
Wrong episode/season, known siblings, explicit alternate-work markers, dangerous files,
and unproven selections remain checked. Renderer objects cannot inject a source-trust flag
or a reference into the worker; the worker obtains its own reference for the current run.
The title/file verifier versions are now `strict-title-v14` / `strict-file-v16`.

All four retained source-bound cases verify with their actual JSON responses and correct
selected files. This is diagnostic replay, not a rewritten certificate for the earlier
run. The report regressions include raw-byte edits, wrong/rehashed IDs and hashes, endpoint
injection, forged target identity, and removal of required source evidence. The diagnostic
selection script can optionally fetch references with `--fetch-references`, recording them
only in its output while leaving the original probes untouched.

### Expanded 70-manifest diagnostic snapshot

The next retained-evidence replay covered 70 manifests: 37 verified, 27 ambiguous,
6 contradicted. This is a diagnostic replay with newly fetched references, not 37
fresh certificates. The remaining cases include real wrong-work picks: Another
selected Loner Life in Another World; JoJo TV selected the older OVA. The source
hash references correctly reject both. Attack on Titan Final Season's collection
has no AniDB binding and the selected files include season one and Junior High;
that selection must remain unproven until corrected.

Across these 70 searches, Tsukihime and TokyoTosho were skipped in every case
because primary sources already supplied a candidate. Removing them saves zero
measured time here. SeaDex returned 150 rows in 8.34 seconds total (median 98.5 ms),
AnimeTosho 13,447 rows in 330.54 seconds (median 3.21 seconds), and Nyaa 9,327 rows
in 370.14 seconds (median 4.05 seconds). These are per-target row totals, with
source overlap: 3,306 Nyaa-labelled retained rows also carry AnimeTosho evidence.
Keep the primary sources; bounded fallback deadlines address the measurable risk
without losing their coverage. The benchmark runs entries serially because its
shared runtime caches and transport journal require per-entry isolation; naive
parallel probes would invalidate evidence attribution.

The subsequent cleanup added standard codec and compact episode filename handling,
including standalone E01 and S4 60 forms, and excluded numbered bonus material from
ordinary episode delivery. Another's interior-word match was a matcher defect and
is now rejected; source mismatches are still rejected independently. The expanded
seasonal suite passed 642 assertions, and actual local downloader transfer tests
passed. The independent report suite passed 148 assertions. Production webpack
compilation passed with minification disabled; a full installer build was not run.
The old exploration snapshot was stopped at 96 numbered probes before repinning code.

AnimeTosho's source-reference deadline is now 15 seconds, while Nyaa's remains six.
Three measured exact-hash Naruto requests completed in 14.23, 11.46 and 3.91 seconds,
so the previous six-second bound discarded valid evidence. No retries were added.

### Fresh certified-run snapshot

The next full run uses isolated commit 519dbcb2 and result directory
D:/Projekty/Shiru-benchmark-audit/.local/downloads/mal-top-source-verified.
Release identity now uses the actual premiere year before the catalog season year,
with the same precedence independently reconstructed by the report. Ranking time
and catalog sort fields are unchanged. AniList relation queries include premiere
year, and the query module is included in the benchmark source seal.

The first three entries passed the runtime certification gates. This is an early
live checkpoint, not final independent corpus certification: the reporter correctly
refuses to acquire the lock while the runner is active. The run covers 9,655 mapped
entries and preserves 345 unmapped MAL rows in the 10,000-row source universe. The
100% objective remains unfinished.

### Follow-up profiling and package proof

Controlled retained-evidence replay produced identical decisions for all 96 manifests
with normalization caching enabled and disabled. A bounded pure-string cache cuts
repeated foldPunctuation work: its sampled CPU share fell from 40.3% in the uncached
control to 2.0% in the cached run. Wall-clock totals are not a clean end-to-end speed
estimate because diagnostic loader overhead and concurrent work differ. The cache
holds at most 1,024 strings of at most 2,048 characters; it stores no provider evidence.
The seasonal regressions still pass.

Further verifier fixes prove bilingual collection roots only when every title segment
is catalog-owned, handle installment suffixes and additive OVA packages using actual
selected-file evidence, and avoid interpreting a sequel number as the prefix of 2019.
The future revision uses strict-title-v15 and strict-file-v17. The pinned running
revision remains unchanged. Its first 20 completed source collections passed; two later
entries encountered repeated AnimeTosho search deadlines and remain pending.

### Coordinated source deadlines

AnimeTosho now carries the same absolute host deadline through production IPC and
all episode, series, archive and title-to-series routes. Shared HTTP requests abort
at the remaining deadline, retry sleeps are clipped, and no retry starts afterward.
The strict transport mirrors this behavior with explicit host_deadline_aborted
closure, including expiration before the first network attempt and during a retry
pause. The report validates deadline binding and rejects post-deadline attempts or
fabricated early closures. Failed sources still prevent certification. This revision
uses strict-autograb-transport-v8 and seals the production HTTP/provider/IPC modules.
Focused runtime and strict transport tests pass; report regressions are running.

The new deadline report tests uncovered and fixed an existing audit gap: source-failure
rows returned before transport validation. Outage rows now undergo transport and raw
runtime-input trace validation before being partitioned as unresolved. All eight focused
host-deadline report checks pass, including malformed timing and zero-network closure
negatives. Production webpack compilation passed with minification disabled (129 seconds).
The full report and seasonal suites are running on the frozen next revision.

### Independent checkpoint and next revision

The stopped 519dbcb2 run retained 75 probes: 71 completed source collections and 4 retryable
source failures. Independent report: 41 certified selections, 23 unproven file proofs,
4 contradicted proofs, 1 unsafe torrent and 1 unavailable seeder-finality measurement.
Picker, transport, runtime inputs, cache isolation and target-source replay had zero
integrity failures. The sole file-proof replay mismatch was AoT's valid exact-hash
response explicitly declaring anidb_aid:null. That now means unavailable corroboration,
with wrong hashes, missing fields and wrong ID types still invalid. Focused catalog
report tests pass. Human output now separates replay mismatches from readiness failures.

The next snapshot also fixes Mirai's mixed Season+OVA directory selection, rejects
unowned trailing spin-off titles (the saved Nanatsu pool now selects the original 24-episode
series), and proves FoodWars, MHA4 and Charlotte through the actual selector. 645 seasonal
checks and actual downloader integration pass. All 159 full report checks passed before
these final bounded grammar fixes; focused reference/deadline regressions cover the
subsequent source/report change.

## General verified selection and paired A/B

Following the request to fix the picker generally, AutoGrab now ranks the discovery
pool, inspects metadata, verifies the requested episode, and tries another candidate
when eligibility is not proved. At most three distinct hashes are inspected. Exclusions
are local to the request; neither a temporary outage nor an episode-specific rejection
blacklists the torrent globally. Multi-season packs remain eligible through their exact
selected episode. NZB delivery remains with its existing external downloader.

`verifiedSelection.js` and `candidateInspection.js` are shared by production and the
benchmark. The Electron worker obtains metadata without requesting media pieces,
returns hash-checked bytes for staging, and retains the independent final file gate.
Temporary metadata torrents cannot be adopted as normal download stores. Accepted,
worker-fetched catalog receipts are reused for the exact normalized target and hash
for up to five minutes, avoiding a second network dependency during staging.

The new report profile preserves the original search winner and independently replays
every inspection and replacement from the original candidate pool. It rejects omitted,
reordered or fabricated attempts and stops at the first verified delivery. Historical
single-pick profiles remain explicitly separate.

The final paired test uses the first 100 saved entries from pinned baseline `59b11962`
in `mal-top-deadline-v8`. Both arms use identical discovery pools, targets and runtime
cache snapshots. A preserves the original result; B runs the new picker and bounded
inspection. All B source digests stayed unchanged during the comparison.

| Paired result | Before | After |
| --- | ---: | ---: |
| Verified file selections, 100 entries | 64 | 86 |
| Verified selections with healthy discovery, 99 entries | 64 | 85 |
| Previously verified entries regressed | — | 0 |

Seventeen gains required alternate candidates, three came from verifier improvements,
and two from delivery selection or new evidence for the same hash. None of the original
contradicted selections became verified merely by applying the updated oracle. Fourteen
entries remain unaccepted after three attempts. One additional entry has a valid file
proof but incomplete discovery. This paired diagnostic is not full certification.

Artifacts: `.local/downloads/picker-ab-deadline-v8-final100/ab-summary.json`,
`analysis.json`, and complete per-attempt receipts in `attempts/`. The earlier 75-entry
pilot used an older baseline and must not be substituted for this final comparison.

B took 258.287 seconds wall time, 166.703 seconds process CPU and 64.158 seconds summed
HTTP time over 93 requests. Saved metadata was reused. This measures replay and extra
inspection work, not a controlled before/after measurement of live discovery speed.

The final baseline stopped after 104 probes. Its independent report found 63 certified
selections from 103 healthy collections, 28 unproven file proofs, eight contradicted
proofs, one unsafe manifest and three unproven operational-finality measurements
(categories can overlap). All source, picker and file-proof replay integrity checks
passed. The full 10,000-entry goal remains unfinished.

Across those 104 searches Tsukihime and TokyoTosho were skipped every time, with zero
network calls or elapsed host time. Removing them saves nothing in this sample.
AnimeTosho supplied 19,211 pre-deduplication rows with median host time 3.311 seconds;
Nyaa supplied 13,338 with median 5.206 seconds. AnimeTosho's archive route contributed
2,053 parsed rows across 95 calls, median 88 ms, without failure. These are overlapping
per-target counts, not globally unique source contributions. The archive remains useful.

Validation: 648 seasonal assertions and downstream verifier/payload/cache tests;
171 full report assertions plus 17 focused retry assertions; native metadata and
preload RPC tests (including no media-piece requests and cleanup races); catalog-cache
tests; byte-for-byte local delivery integration; production webpack compilation without
minification. The full packaged installer was not built.

The fresh full-corpus run uses immutable commit `6b75c562` in
`D:/Projekty/Shiru-benchmark-verified`, progress directory
`.local/downloads/mal-top-verified-selection-v2`. It started successfully with the new
profile. Its live gates are provisional until the independent report replays its receipts.

## Follow-up general fixes and budget evidence

An immutable snapshot of 37 actual v2 probes was independently replayed: 35 selections
certified and two exhausted selections correctly remained unaccepted. There were zero
integrity, picker, ordered-attempt, metadata or file-proof replay mismatches. This is
saved-receipt validation, not completion of the still-running corpus. The report is
`.local/verified-v2-live-fallback-snapshot-report.json`.

A budget-only diagnostic kept the pinned verifier and all original first-three proofs
unchanged. Increasing the cap from three to four verified 90/100; five reached 91; six
reached 92; eight reached 93. Across the 14 previously exhausted entries, 38 additional
inspections and 76 HTTP requests cost 145.6 seconds incrementally. The eighth-candidate
recovery alone took about 49 seconds. The next production profile therefore tests six
attempts, with explicit historical version handling in the report, rather than silently
changing the meaning of old three-attempt receipts.

The verifier now recognizes an exact, non-shared own installment title extending a
known TV prequel title when a hash-bound catalog receipt also matches the target. This
removes the redundant demand for a separate broadcast-season token. It also rejects a
previously unsafe ambiguity: a bare episode in a combined S1+S2 folder cannot inherit
season ownership unless its own basename or a single-season directory proves it.

Ordinary manifest inspection no longer runs an identical verifier pass twice when no
catalog reference changes the proof. A paired function-level check produced identical
complete outputs for 100 manifests: 9,149 ms process CPU before versus 7,561 ms after
(about 17% less). This excludes discovery, network and media-transfer time. Evidence:
`.local/inspection-equivalence.json`.

## Final paired 100-entry comparison

On identical saved discovery inputs, the original selection verified 64/100, the first
shared three-attempt pipeline verified 86/100, and the combined general fixes with a
six-attempt cap verified 95/100. The 99 entries with healthy discovery scored 64, 85,
and 94 respectively. No previously verified selection regressed; no original
contradiction became accepted by the current verifier. All 100 input receipts matched
and source files remained unchanged during the replay. This is a selection diagnostic,
not independent certification of the full 10,000-entry corpus.

The final replay took 399.837 seconds versus 258.287 for the intermediate version;
process CPU was 194.691 versus 166.703 seconds. Cache conditions differed: the final
arm reused metadata from the budget diagnostic. These timings do not establish a
production speed improvement. Extra proof attempts and unavailable metadata increased
latency; JoJo alone took 84.6 seconds. The separately controlled duplicate-proof
optimization reduced inspection CPU about 17% with identical outputs.

Five entries remain unaccepted: Black Clover, JoJo TV, Kimetsu Yuukaku-hen, Haikyuu
season two, and Fullmetal Alchemist (2003). Remaining causes include title parsing,
unavailable metadata, wrong-work catalog evidence, and missing requested coverage.
No proof requirement was waived to reach the score.

Evidence: `.local/downloads/picker-ab-general-v3-100/analysis.json`, `ab-summary.json`,
and ordered per-candidate receipts under `attempts/`. Final validation passed 648
seasonal assertions with downstream suites, 184 report assertions, and production
webpack compilation without minification. The next immutable full run uses source
profile `all_content_verified_selection_v3` and selection receipt `verified-selection-v2`
in `D:/Projekty/Shiru-benchmark-general`.

The first immutable v3 snapshot independently certified all 12 captured selections,
with zero source, picker, ordered-attempt or file-proof integrity mismatches. It leaves
9,643 mapped entries unprobed in that snapshot and retains the full 10,000 MAL denominator.
Evidence: `.local/general-v3-live-snapshot-report.json`. The live v3 runner is pinned at
commit `5af089f6`; later fixes are developed only in the main workspace.

A separate five-failure fallback diagnostic returned 381 TokyoTosho rows in 53.489 summed
host seconds and 121 Tsukihime rows in 21.702 seconds, with one timeout per provider.
No hashed candidate rescued a selection under the current policy. However, 380 Tokyo
rows lacked parsed hashes despite Base32 magnets being present in the retained RSS.
This is a parser defect, so the diagnostic cannot establish that Tokyo has no useful
coverage. The Tokyo host budget is 20 seconds, including when the base budget is 15.
Evidence: `.local/downloads/extended-rescue-five/analysis.json` and raw responses.

Tokyo's scoped parser fix recovers all 381 hashes from the same retained responses;
previously only one was recognized. The Base32 conversion, malformed/conflicting-token
fixtures and strict transport regression pass. `test:providers` now runs the parser
fixtures as part of the main test command. Actual delivery rescues are measured separately
using the immutable v3 inspector so concurrent verifier work cannot affect that comparison.

The JoJo latency audit found no duplicate metadata URL requests. Two unavailable swarms
spent a combined 40 seconds waiting for peers in the diagnostic. Native desktop budgets
are longer (30 seconds direct plus 45 seconds peer) than benchmark metadata budgets;
therefore replay timings must not be presented as desktop latency. Shortening the idle
peer window is deferred until delayed-peer coverage can be measured.

The next general verifier fixes cover equivalent corner brackets, technical suffixes
following an exact source-bound work title, and explicitly numbered episode titles under
a literal source-bound series directory. The exact Black Clover and FMA receipts now
verify. An offline replay of 164 retained manifest receipts preserves all 95 previous
verified selections and finds an additional JoJo proof; the complete picker rerun is
still pending. The 648 seasonal assertions and verifier regression suite pass.
Evidence: `.local/typography-oracle-regression.json`.

The corrected Tokyo parser's separate pinned-v3 replay inspected ten candidates among
272 novel merged hashes and recovered no verified selections. It spent no new source
requests. Several candidates were manga archives; others had unavailable metadata or
proved the wrong installment. This does not support enabling extra fallback requests
for every search. Evidence: `.local/downloads/extended-rescue-base32-pinned-replay/summary.json`.

Tokyo now excludes only explicit non-anime RSS categories. The retained-response check
keeps 336/381 rows: all 242 Anime, 16 Batch, 45 Raws, 32 Non-English and one Hentai row.
It removes 10 Manga, 29 Music, two Music Video, two Drama and two Hentai (Games) rows;
unknown and absent categories remain. This excludes all five manga archives that wasted
metadata attempts in the fallback diagnostic. Parser and strict transport suites pass.
Evidence: `.local/tokyo-category-filter-analysis.json`.

The follow-up independent report regression suite passes all 184 assertions, including
historical three-attempt and current six-attempt receipt boundaries. The latest full
100-input picker rerun is ongoing in `.local/downloads/picker-ab-title-proof-100`.

The 345 unmapped MAL rows comprise 344 explicit null AniList mappings and one canonical
404. Of these, 247 are special/promotional formats. Existing title overlaps generally
refer to compilation segments, not one-to-one identities; none proves a safe mapping.
A separate refresh of only the misses is being prepared. The full denominator remains
10,000 and unchanged saved negative mapping responses are not treated as permanent truth.

## Completed follow-up paired comparison

The same 100 original inputs now yield 98 verified selections, versus 64 originally and
95 in v3. The 99 healthy-source entries yield 97 verified selections. Black Clover,
JoJo TV and FMA are the three gains. There are zero regressions, zero original
contradictions accepted by the updated oracle, zero errors and no source changes during
the replay. Haikyuu season two and Yuukaku-hen remain unaccepted at the six-attempt cap.

Replay wall time was 427.731 seconds, CPU 194.298 seconds and summed HTTP time 199.293
seconds. This arm reused C metadata and ran alongside report/full-benchmark processes;
no production latency improvement is claimed. Evidence:
`.local/downloads/picker-ab-title-proof-100/analysis.json` and `ab-summary.json`.

The tested 98-entry result is preserved separately in
`D:/Projekty/Shiru-benchmark-title-proof`. The v3 full-corpus run continues unchanged;
new verifier improvements do not mutate its source or receipts.

## Live follow-up and remaining identity gaps

The first v3 live Black Clover miss reproduces the saved title-format issue. Replaying
its four retained manifests through pinned `62d0477c` leaves the first two contradicted,
the third ambiguous, and verifies the fourth at file index 14, without network requests.
Evidence: `.local/live-black-clover-title-proof.json`.

A deeper source audit found that the first two Black Clover packs have internally
inconsistent catalog metadata: their AniDB field differs from the target, while TVDB
and TMDB match its frozen mapping; one also links the exact target MAL entry. Each
manifest contains exactly episodes 1–170. This is evidence of a catalog inconsistency,
not proof that the pack is a different anime. The manifest alone does not resolve the
shared title identity, so no contradiction is silently waived. Cross-catalog identity
consistency remains a separate issue to address with explicit evidence.

Fresh mapping requests for all 345 misses recovered zero entries: seven exact AniList
batches plus 345 ani.zip requests, with 344 null mappings and one 404. The existing
library hash is unchanged. Evidence: `.local/downloads/mapping-refresh-345-20260906/summary.json`.
Representing these entries in runtime requires provider-qualified identities, because
enqueue, file delivery, ledger and list synchronization currently require AniList IDs.
Substituting MAL IDs into that field would conflate identities and is not a valid fix.

Working-copy live gate messages now retain delivery context, e.g. four inspected
candidates with two rejected and two unproven, followed by the final picker stop reason.
The pinned live run's code and receipts remain unchanged.

## Final 100-input selection replay

The final general fixes verify 100/100 selections on the same original search inputs,
versus 64 originally and 98 in the preceding version. All 99 healthy-source inputs
verify; one original input still has incomplete source health. Haikyuu and Yuukaku now
both succeed on the first candidate. No prior verified selection regressed, no original
contradiction became accepted by the updated oracle, and there were zero errors or
source changes in the driver's start/end seal. A supplemental 87-file dependency seal
was captured during the run, with every mtime predating its start, and remained unchanged
through completion. This supplemental check is distinct from an at-start capture.

The diagnostic driver now includes the baseline manifest's complete source list in
future at-start/end seals, covering parser dependencies outside the grab directory.
The completed replay remains preserved under its original driver digest.

Wall time was 341.451 seconds; CPU 206.421 seconds; summed HTTP time 83.324 seconds.
The replay reused prior metadata and ran alongside other checks, so it does not establish
an end-to-end speedup. Evidence: `.local/downloads/picker-ab-installment-final-100/analysis.json`,
`ab-summary.json`, and `supplemental-source-seal-end.json`.

The latest fixes remove the prequel-title-prefix inference and use exact source-bound,
nonshared catalog aliases to identify installments. Explicit contradictions still veto.
Ordinal-season parsing now keeps `Second Season_-_01` from becoming season one in the
actual delivery path. Both original first packs select and prove episode one offline.
The seasonal 648 assertions, verifier regressions and shared inspection suite pass;
the independent report suite passes all 184 assertions.

The full 10,000-entry goal is not complete. The active v3 corpus continues in its pinned
worktree. A separate host-concurrency experiment evaluates overlapping independent
primary hosts without changing per-host query pacing, source coverage or merge order.

## Primary-host scheduling experiment

The bounded two-host implementation preserves per-host pacing, all primary providers,
original merge order and the AnimeTosho-to-Newznab identity dependency. Portable tests
cover reversed completion order, concurrency limits and unchanged picker inputs/results.
The cascade deadline suite and 184 independent report assertions pass.

A corrected live comparison used three frozen targets, alternating arm order and
resetting source caches between arms. Both arms issued the exact same 27 HTTP requests,
produced identical hash pools and winners, and all six cascades had healthy sources.
Observed wall time was 26.516 seconds serial versus 18.857 seconds with overlap (about
29% less in this pilot); CPU was 6.967 versus 6.375 seconds. Network variability and
first-arm local WASM initialization limit causal inference and full-corpus extrapolation.
An earlier pilot with a missed cache reset is retained but excluded from timing claims.
Evidence: `D:/Projekty/Shiru-benchmark-host-concurrency/.local/experiments/live-primary-comparison-isolated/analysis.json`.
The tested scheduling change is now in the main working copy with its portable regression.

Pinned E replay of 16 held-out completed probes retained all 12 previous verified
selections without regression. New failures motivated general mixed-dimension technical
parsing and alias-specific matching-year handling. These now prove Dororo's first
candidate and Mononoke's fifth, while unknown bracket identities and the unsafe
Mononoke torrent remain blocked. All 100 prior proofs remain verified across 149 retained
manifest receipts, and seasonal 648 assertions pass.

## Held-out picker validation

The final 17-entry comparison outside the original sample improved saved C selections
from 12/17 to 16/17, with zero regressions or errors. All 17 saved source-health receipts
are healthy. Gains were Mononoke (fifth candidate), Dororo (first), Stardust Crusaders
(second) and DEVILMAN (first). All 104 source digests and original probe hashes remained
unchanged. This warm-cache replay took 47.542 seconds, including 35.266 seconds CPU and
10.252 summed HTTP seconds; source discovery was not repeated. Evidence:
`.local/downloads/picker-ab-heldout-g17/analysis.json`.

The remaining MONSTER failure is an actual picker error: it prioritizes Re:Monster,
Behemoth, My Little Monster and Monogatari instead of the valid MONSTER releases in the
same pool. Their catalog IDs and manifests consistently identify different works.
The single-word alias guard is incorrectly disabled by other non-Latin aliases; an
alias-specific guard is being implemented while retaining pack and bilingual support.
No catalog contradiction is waived to recover these unrelated candidates.

The diagnostic driver's historical attempt count now uses saved pipeline attempts when
present, retaining the one-attempt fallback only for legacy single-selection receipts.
The 17-entry analysis already records the corrected saved counts independently.

### Final combined general fixes and full-run preparation

The final isolated-worktree replay at `.local/downloads/picker-ab-final-g17` improved the separate 17-entry cohort from 12 to 17 verified, with zero errors and no changes to any of its 104 sealed source files. These are paired saved-pool diagnostic results, not fresh full-corpus certification. MONSTER now selects its genuine TACHiKEN pack first and verifies episode index 0 using native catalog identity and file evidence. The title guard is alias-specific and preserves actual multiword catalog heads, season collections, and bilingual titles; no per-anime whitelist was introduced.

The original 100-entry offline regression retained all 100 first picks and all 100 previously verified selections. Focused title tests and 648 seasonal checks passed. General filename proof handles optional-p dimensions, EP ranges, and source-bound exact-title episode subtitles while keeping shared-title, wrong-work, wrong-episode, wrong-season, and extra-content vetoes.

The next full run is prepared in `Shiru-benchmark-general-parallel/.local/downloads/mal-top-general-parallel-v3`. It reuses 563 validated metadata records and their 563 torrent files, with a per-file SHA256 origin inventory. It imports no prior selection verdicts, probes, source receipts, manifest, or journal. The frozen 10,000-row library remains unchanged, including the 345 catalog-unmapped rows; complete certification remains unproven.

Full combined run launched at 2026-09-05T23:16:20Z from isolated commit fcc4cf5abb0d27b85de452c43fb75ed4d6e897b7 after all 184 report assertions passed. Runner PID23208, watcher17772; prior C processes9624/12652 stopped after command-line identity validation. First two fresh probes were saved successfully; the live log reports certification for Death Note. These early live results are provisional pending independent frozen-snapshot reporting. G remains unmodified after pinning; launch provenance is in its progress directory.

Independent G first-snapshot report completed: 12/12 certified selections; all captured source/picker/metadata/file-proof integrity issues zero. Missing mapped probes9643; strictReady=false as expected for the partial snapshot. Report: Shiru-benchmark-general-parallel/.local/general-parallel-first-snapshot-report.json; snapshot input SHA inventory retained. New C heldout152entries included39misses; offline current-G saved-attempt replay recovers11, leaving28 needing actual reranking/fresh evidence. Fresh paired39 replay is in progress; no full-universe completion claim.

First20 common live C/G entries: discovery span289.049s versus274.404s (5.07% lower observed),189 logical HTTP requests/attempts each, all healthy, all20 candidate hash pools/winners/request inventories identical. Summed overlapping request duration increased282.183s to319.568s, so network variation is material and the observed speed difference is not causal. Metadata inspection attempts21each; oldC0cachehits versusG21cachehits, resolver5.451s versus2.414s. This is not a cold-cache end-to-end speed comparison. Exact frozen probes and analysis: .local/live-c-g-performance-first-common/.

Post-G working-code batch: numeric plural season-range containers now use an explicit selected-season witness; actual Gintama index61 verifies. Narrow UPSCALE/AIUpscale and codec/audio technical grammar clears only those flags for Trigun/Inuyasha; remaining identity uncertainty stays unproven. All100 prior proofs retained across149manifests. Corrected picker empty-pool size classification: a pool already emptied by title/episode checks no longer reports over_size_band. Full seasonal suite649assertions passed, including empty/wrong-episode refusal and real size-ceiling coverage. Running G remains pinned unchanged; these changes are not part of its results.

Fresh paired39 completed under pinnedG:0previouslyverified to15verified,24remainingunresolved,0executionerrors. This deliberately all-miss cohort cannot establish regression rates; original100regression is separate. Full attempt/native metadata receipts retained in G/.local/downloads/picker-ab-next-heldout39. Compact unresolved issue inventory: .local/heldout39-final-unresolved.json. Running G source tree still clean.

Post-G diagnostics now show picker rejection counts when no delivery candidate exists, instead of only the terminal reason. Compared39capturedprobes:2messagesimproved,0classificationchanges. JoJoEgypt savedinput reports47wrong_episode,3shared_relation_alias,2no_match,2wrong_title_qualifier. ReLIFE now verifies firstcandidate in working-code replay after consistent source-bound ONA/OVA own-title threshold;100priorproofs and649seasonal assertions retained. K-ON punctuation collision is deliberately not waived. Further native-reference audit shows torrent-level catalog ownership can name an earlier series for explicit later-installment files or containing collections; any future reconciliation must require independent selected-file identity and validated relation/mapping evidence, not disregard native mismatches generally.

Native mismatch follow-up:42attempts audited,34mismatches triaged as17clearwronginstallments,11suspectedbase/courcatalogassignments,6collectionassignments. These labels are diagnostic, not permission to certify. Exact records/digests in .local/native-catalog-mismatch-audit42.json. Any reconciliation needs independently validated base relation and selected-file identity; currenthardmismatch retained. JoJoEgypt zero-pick analysis additionally found explicit25-48range leaves suffixnoise and can be sized as1episode byparser; bounded range normalization/counting fix under test, not yet in runningG.

Episode-range batch verified: originalJoJo20799candidatepool now selects first1080pErai25-48 pack; native sharedinspection verifies manifestindex10 (episode25), no conflicts/uncertainties. Corrects complete range suffix stripping and explicit range size counting without movie/per-file/year/dimension/reversed-range relaxations. Focused tests and649seasonal assertions passed. Original100actualpool regression pending for this batch. Native artifacts .local/downloads/jojo-episode-range-native/. G live passed102probes all provisionallycertified; first100immutable snapshot/report launched at G/.local/downloads/general-parallel-first100-snapshot with exactSHAinventory; independentreport pending.

DBZ mixed-container batch verified actualshared index26 (hashe2285efba0e74a5a4e06960b94c2a0063af5c4c8), no uncertainties. Numeric seasonrange with witnessed unselected category paths and source-bound labelledseason descriptor accepts the independently proved TV file, not the extras. Unknowncategory/missingwitness/unrelatedextra-prefix/wrongseason-year-sibling-OVA/shortprefix/wholepack negatives retained. Full649assertions passed;100original+15newproofs retained across149+144manifest inspections. Evidence .local/dbz-range-integrated.json and .local/dbz-range-proof-regression.json. IndependentGfirst100report still live PID8360/session55542; no report result claimed before completion.

IMPORTANT independent Gfirst100 result:90certified,100fileproofsverified,10operationalfinalityunproven (269,20789,97940,97668,124080,15809,8074,131681,20992,112641); allother integrity issue arrays empty except9555missingmappedprobes. NativeNode benchmark lacks seeder scrape evidence on these null-seeder selections, so production may scrape and repick. Earlier live100/100 was provisional and did not satisfy this gate. Main live gate now mirrors report measured-seeder finality requirements: exactfirst100regression90certified/10unproven with identical IDs. PinnedGsourceunchanged; its raw livecounter still omits this gate and must not be presented as independentcertification. Evidence .local/live-finality-gate-regression.json and G/.local/general-parallel-first100-snapshot-report.json. Shared runtime/benchmark seeder parity audit underway.

Corrected live-gate semantics now use metricdelivery_certified_grab_v3 so stats-watch invalidates oldercachedgates; dashboard compares importedcurrentmetric instead of hardcodedv2. Rootowns upcoming harness/report seederreceipt integration; sourcesowns sharedboundedprotocol/worker/hydration/runtime. Existingprofile remainsunproven fornullseeders. Latestcorrectedlive audit156=131certified23unproven2failed; savedmissledger .local/general-parallel-corrected-live-misses.json identifies17missingfinality cases at capture. Newrange12selection experiment is being pinned separately to avoid concurrentmainoraclechanges.

Isolatedrange-only actual12 replay COMPLETE pin03b5076299515296dec9bacecd887a3964b820ba:12/12finalfileverified,9firstpacksverified,3fallbacks (AoT104578attempt2,Bleach269attempt4,Yuukaku142329attempt4) retainpriorverifiedwinners. Allinputs/source sealsunchanged,0errors;33.32ssummedwall/34.25sCPU/25HTTP/8.94MB/0networkfailures. Original100oldwinnersremaineligibleandverified;12changedfirstpick cases now explicitlyvalidated throughboundedselection. These remainfileproofdiagnostics, notnewseeders/fullcorpuscertification. Evidence Shiru-benchmark-range-proof/.local/downloads/picker-ab-range12/. Root orderedseederreceiptreport replay integration started; newprofile/finalstage wiring andtests remainpending.

Seeder integration work-in-progress now uses profileall_content_verified_selection_v4 and sharedverified-selection-v3. Harness captures initial/fallback tracker receipts, finalzero no_seeders inspections, and terminalPick evidence. Report has orderedreceipt replay, newledger version, dead-swarm and measuredtracker finality branches; exacttracedrequest linkage, profile tests and livegate trackerbranch remainpending. Existingmeasured harnessselftest passes (.local/seeder-harness-integration-tests.log). Do not launch/pinnewfullrun untilcompleteintegrationtests. Newseeder test wiredinto test:verified-selection. G remainsunchanged andrunning.

Newseeder trace helper tests pass: exactbinarySHA/length/run/method/status/order, omitted-extra receipts and concealed successes rejected; initialglobalfetch has0retries/1attempt. Helper scripts/benchmark-seeder-trace.mjs andtest sealed/wired. Firstfocusedv4profile run10negativecheckspass,2positivefixturesfailed dueomittedinitialtrackerreceipts; fixturesbeingcorrected toactualorderedunknown→finalzero→repicksequence, no greenclaimyet. Live2hashsmokeHTTP200170ms returnedexplicit0both; raw .local/seeder-live-smoke-2026-09-06T00-06-53-596Z-receipt.json retained.

CombinedHworktree pinned91963bf6 (codex/benchmark-seeder-proof-20260906). Hfreshprogress .local/downloads/mal-top-seeder-proof-v4 seeded598cache/599torrentbytes+exactGlibrary,1198files142857463bytes, validatedSHAinventory; nooldtracker/probe/manifest/journal.14v4profiletests+sharedselection suite passed; fullreport suite11393 ongoing. Liveoneentry97668diagnostic delegated underHpin beforefullswitch. CurrentGcorrectedlive274=218certified51unproven5failed; GcontinuesPID23208/watcher17772.

Pre-launch evidence audit found/fixed missing preliminarywave-E scrape receipt: cascade now retains waveEGate.seederScrapes and report binds bothpreliminary/final receipts. Actualtransport profile is meta.profileVersion, report/fixtures corrected fromcontext. Full198suite passed beforethesefixes;16focusednewprofile tests nowpass withdistinct2stagepositive+omissionnegative. H97668smoke actualfileverifiedtracker12after2attempts butCLIprobe-id lacks certifiedmanifest bydesign; no standalonecertificationclaimed. Helperadversarial review found response-failure relabel/timing-padding holes, narrowfixes pendingfreeze beforeupdatingHpin. Gcontinuesunchanged.

CurrentGcorrectedlive302=239certified57unproven6failed. Helperadversarial repair explicitly dispatched asactiveboundedsubtask; no Hfullrun launched whileknownvalidationholesremain. Updated obsolete harness/report comments to describe sharedHTTPtracker evidence ratherthanclaimNodecannotscrape.

FinalHpin f2fab7fbcb6e0d892f16901b5e04afdb91e0cf07 includes preliminaryreceiptcapture/meta binding andadversarialhelper repairs. Finalhelperregressions+16profilecheckspass; earlierfull198suitepassed. Fresh97668live smokev2 launched/delegated beforefullswitch; no fullcorpusclaim. Hsource fixed afterpin.

Full H launched 2026-09-06T00:30:34Z at frozen commit f2fab7fbcb6e0d892f16901b5e04afdb91e0cf07; runner PID20176 and watcher22668 confirmed live. Old G runner replaced. Live v2 smoke independently matched both picker attempts, file subsets and two initial scrape receipts; final measured seeders11. First24 unique completed entries provisionally pass; an earlier transient source failure for101922 retried successfully (log events must not be counted as unique entries). Independent frozen snapshot audit dispatched; full corpus remains incomplete.

Independent H early snapshot: 29/29 certified, 29/29 selected manifest proofs verified, zero integrity/replay/source/transport/operational errors. Full original corpus preserved; 9626 mapped probes missing, so NOT READY. Snapshot contained no tracker scrape entries; tracker coverage remains live v2 smoke pending later corpus audit. Compact evidence .local/h-early-independent-compact.json and .local/h-early-snapshot-seal.json. Later H entry269 exhausted6 unproven delivery candidates; diagnosis delegated without changing frozen run.

Final combined report regression suite completed: 200 assertions passed in .local/seeder-final-full-report-tests.log, including initial preflight receipt and adversarial timing/body binding fixes. H source/tracker latency snapshot35: tracker3requests168ms all200, no timeouts; final inspections reuse receipts. Same8hash universe over fallbacks measured21times; estimated~120ms reuse saving is minor versus source cost, so no added cache. Diagnostic .local/h-source-tracker-latency-audit.json. H269 technical bracket metadata mismatch under investigation in main, frozenH unchanged.

Independent H269 frozen replay completed with original16498 relations anchor: zero integrity/replay errors; all6 file proofs remain unproven. Actual fallback tracker receipts on attempts4/5/6 validated requested sets8/7/6 and selected counts15/44/17. Tracker evidence is sound; no269certification claimed. .local/h-269-independent-compact.json and source seal retain evidence. General streaming metadata grammar fix under test in main with independent adversarial review; H remains immutable.

Main strict-file-v18 diagnostic for269 now selects first Erai366episodepack in1attempt, verified subset index0 (episode1), original835seeders, initial receipts consumed. General streaming-service grammar requires technical context; bare service labels remain unproven. Independent review caught catalog-related alias/service collision, addressed by relatedIdentity precedence after intentional target/source-package ownership and before technical/neutral bypasses; final regression/review underway. Existing original100 replay had0drops before final precedence tightening. H at82completed includes269unproven and new124080known-zero failure; new source audit dispatched. FrozenH untouched.
