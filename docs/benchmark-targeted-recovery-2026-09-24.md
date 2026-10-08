# Targeted recovery after the unresolved replay

The next pass is limited to unresolved entries. Existing passes are preserved.

Fresh production tracker receipts were collected for the 47 diagnostic passes
and 177 availability-only gaps (224 exact hashes). All receipts passed the raw
response decoder and hash binding checks: 45 returned positive counts, two
returned zero, and 177 returned no measurement. Unknown measurements remain
unknown.

All 47 diagnostic passes separately passed raw-torrent digest, length, infohash,
manifest, target and exact selected-file checks. The independent file oracle
agreed with the selected indexes in every case. The two currently zero-seeder
releases are Kamiarizuki no Kodomo (AniList 118390) and Eureka Seven Hi-Evolution
1 (98469). File validity does not override their availability result.

The 45 file-proven, tracker-positive entries form the exact planned strict
certification cohort in `selected-45-certification-ids.json`. Their original
10,000-row MAL library remains intact. Strict targeted mode binds the roster
and rejects missing, extra, changed or cherry-picked report IDs; it preserves
completed checkpoints on resume. The selected evidence alone issues no new
end-to-end certificates. The fresh probe and independent report decide that.

An additional exact-hash index collection covered all 177 tracker gaps:
175 undeleted matching AnimeTosho records, including 29 index-reported positive
counts and 146 zero counts; two records were missing. These responses have no
measurement timestamp, so they do not replace unknown tracker evidence with
measured availability. Raw responses and SHA receipts are retained.

## General size-parser correction

Leading-zero episode ranges now preserve their real span. For example,
`0001 ~ 0123` counts 123 episodes, rather than one. This reduces the retained
Conan 720p pack estimate from 100.9 GB to 820.6 MB per episode, within the
existing limit. The 1080p pack remains too large. No title exception or size
limit relaxation was introduced. Tests cover padding, invalid/reversed bounds,
years, dimensions, hash-like suffixes, films and per-file size semantics.

The broader audit found that 1,344 of the 1,839 terminal `over_size_band` outcomes
had first selected a size-allowed candidate and failed delivery verification;
only 495 were immediately size-blocked. Of these 1,839 cases, 952 lacked at least
one retained manifest. A terminal size reason is therefore not evidence that
all of these failures are size-policy defects.

Artifacts are under `.local/tv-remediation-2026-09-09/`:

- `selected-47-file-proof-v1.json`
- `fresh-selected-availability-v1/report.json`
- `fresh-selected-animetosho-index-v1/report.json`
- `over-size-audit-2026-09-24.json`
- `selected-45-certification-scope.json`

## Fresh strict run launched

The exact 45-entry run is now owned by the unattended
`run-selected-45-certification.ps1` worker. It retries unfinished transient
failures and then invokes the independent reporter with the same sealed ID
file and full source library. Its observer is separate; closing the progress
window does not stop the worker. The launch receipt is `selected-45-launch.json`.

Source snapshot: `source-selected-certification-v1/workspace`, isolated commit
`dd6e8c6f7ccc410193e819806a5bb1d08d0960d0`. No main-worktree commit was made.
Validation passed before launch: 21 targeted-scope invariants, eight actual
reporter checks including a positive certification fixture, harness CLI/resume
checks, rename-retry tests, the zero-padded range tests, and independent scope
review. The production full-library preflight confirmed 10,000 source rows,
9,655 mapped entries and 345 unmapped entries unchanged.

Outputs are `selected-45-certification-v1/` (sealed probes),
`selected-45-certification-report.json` (independent report), and the corresponding
probe/report `.log` and `.exit` files. No readiness or new-certificate claim is
made before that report completes.

## Completed 45-entry results and next scope

The producer completed all 45 entries. Independent reporting verified 42
selected deliveries; three remained unproven because magnet-only metadata
timeouts were incorrectly required to contain HTTP retry receipts. The general
reporter fix retains HTTP receipt checks for actual HTTP attempts. All three
pass corrected offline replay, which is explicitly diagnostic and does not
replace the original sealed report.

`full-mal-ledger-after-selected-45-v1.json` preserves all 10,000 MAL rows and
records 2,843 independently verified retained selections, 910 saved passes
awaiting independent verification, 1,384 no-selection rows, 4,201 unproven rows,
345 unmapped rows and 317 exclusions. These are not 10,000 end-to-end download
certificates. Of the 42 new verified selections, 23 still had runtime file
association warnings; only 19 also passed that mapping gate.

The next sealed scope (`selected-32-certification-scope.json`) contains exactly
the three affected rows plus 29 unresolved entries with positive exact-hash
release-index counts. All 32 are validated against the faulty-match queue;
none of the 42 passes is rerun. Index counts only prioritize this fresh run:
they do not establish measured availability. The full source library remains
unchanged, including unmapped and excluded rows.

The ownership fix resolves 20 of the 23 runtime mapping warnings in focused
offline replay. Three remain unproven: 101830, 164551 and 165253. A further
general parser correction admits explicit OAD/OVA episode labels only within
the catalog-bound ownership path; wrong episodes and credit extras still fail.
The new path requires the actual torrent hash, matching catalog ownership,
validated target proof, independent file verification and unique file ownership.
Regression tests remain part of `test:autograb-delivery`; the complete chain
passed, including byte-for-byte delivery and exclusion of a sibling-season file.
This diagnostic replay does not rewrite the previous certification report.

The 32-entry worker launched with frozen source commit
`b3b7e4fb6a6d55032adb719e409e4e5d88bce7bb` in
`source-selected-certification-v2/workspace`. The original full-library byte
hash was checked again before launch. `selected-32-launch.json` records the
worker; `watch-selected-32.ps1` is its separate visible observer. The worker
retries unfinished transient failures, produces the strict independent report,
then reconciles results into `full-mal-ledger-after-selected-32-v1.json` without
rerunning preserved passes. Integrity/configuration failures stop explicitly;
reconciliation errors are recorded and propagated. Final report results are
pending at launch.

## Subsequent strict and metadata passes

The 32-entry run finished. The independent report verified 11 additional
selections, with no structural or replay integrity mismatches. Twenty selected
entries remain unproven because live availability was not measured; one had no
selection. Automatic ledger reconciliation succeeded and now records 2,854
retained independently verified selections out of 10,000 MAL rows. Nine of the
11 new passes also had a proven runtime file association. The cohort and full
catalog remain incomplete.

The unattended next-stage collector examined 23 different faulty rows with
missing first-attempt manifests and historical positive candidate counts. Exact
hash index receipts returned 13 positive, nine zero and one missing record.
Fresh tracker receipts measured 11 of those 13 live and two at zero. These
measurements prioritize further verification; they do not prove file contents.

The 11 live unresolved rows are now running under a new frozen snapshot,
`source-selected-certification-v3/workspace` at commit
`98fc6309818757f34f5f91121605bef2fc2d9044`. The independent report and
ledger reconciliation are automatic. The full 10,000-row library bytes were
validated before launch, and no previous verified pass is in this scope.

The 11-entry run subsequently finished with probe exit 2 (some selections
missing), independent report exit 0 and ledger reconciliation exit 0. Seven
selections passed independent certification, four had no selection and there
were zero integrity issues. Five of the seven also have proven runtime file
association; two still need that separate proof. The latest ledger is
`full-mal-ledger-after-selected-11-v1.json`, with 2,861 retained verified
selections, 910 saved passes pending independent inspection, 1,380 no-selection,
4,187 unproven, 345 unmapped and 317 excluded rows. Full catalog certification
is still false.

The general picker now advances from a preferred resolution rung when fresh
scrape evidence shows every release on that rung is dead. A strict rerun of only
the two affected faulty rows finished with zero integrity issues: AniList 21409
became independently verified with runtime mapping, while 2548 still had no
selection and remains unresolved. The latest ledger is
`full-mal-ledger-after-selected-2-v1.json` with 2,862 retained verified
selections. The reporter's `strictReady` flag for the two-row cohort covers
report integrity and terminal accounting; it does not mean both rows selected
releases or that the full catalog is certified.

The remaining 2548 miss then exposed a general `Ep-01.wmv` verifier parsing
gap. After the bounded label and video-extension correction, only that faulty
row was rerun under frozen source
`5823ff11e1869c5b60a36b3a9034eb8ea4c6007e`. Its independent report
verified availability, title, manifest, file and runtime mapping with zero
integrity issues. The new latest ledger is
`full-mal-ledger-after-selected-1-v1.json`, containing 2,863 retained verified
selections, 910 saved historical passes pending fresh availability, 1,378
no-selection, 4,187 unproven, 345 unmapped and 317 excluded rows. Full catalog
certification remains false.

An offline, network-denied independent replay of 910 saved gate passes from
older snapshots found 807 historically verified and 103 unproven trace cases.
Because these runs used older source and most did not have fresh measured
availability, none was promoted to current-source certification. The immutable
reports and exact rows are under `saved-910-offline-v1/`.

A fresh direct identity refresh of the 345 unmapped MAL rows found 344 still
without an AniList mapping and confirmed MAL 60597 → AniList 199353. That
entry is not yet released. These results are diagnostic; the frozen 10,000-row
source library and ledger denominator remain intact. Raw receipts are under
`negative-mapping-refresh-v1/`.

The 103 historical trace warnings were then replayed with two general reporter
corrections validated against the same raw evidence; all 910 saved passes now
have historical independent picker and file proof. Fresh exact-hash tracker
scrapes measured 886 live, 22 zero and two unknown. An independent bencode
audit validated all 114 raw tracker responses. A guarded ledger overlay
promoted only the 886 live rows, preserving every other row exactly.
`full-mal-ledger-after-saved-pass-availability-v1.json` first recorded:
3,749 retained verified selections, 24 saved passes pending, 1,378
no-selection, 4,187 unproven, 345 unmapped and 317 excluded. The newly
promoted rows explicitly record historical source and fresh tracker evidence;
none claims current-source certification. Reconciliation tests passed 17
adversarial mutations. Full catalog certification remains false.

A subsequent row-level runtime mapping audit corrected the historical overlay:
535 of the 886 refreshed rows had successful mapping evaluation and 351 were
genuinely unproven. The previous report-wide aggregate had incorrectly marked
533 clean rows unproven for mapping. No selection or availability status changed.
`full-mal-ledger-after-saved-pass-availability-v2.json` preserves the same
3,749 verified selections and is the parent of later strict runs.

An independently audited exact-hash preflight of 67 hashes for 77 unresolved
targets measured 41 targets live, obtained raw metadata for 40 and found two
with conservative file proof. Strict replay of just those two (AniList 1571
and 7858) independently verified both with zero integrity issues. The worker's
automatic reconciliation initially failed because a generated assertion
expected 20,000 ledger rows. Only that assertion was corrected and
reconciliation rerun; `selected-2b-ledger-reconciliation-correction.json`
records the original failure and repair. `full-mal-ledger-after-selected-2b-v1.json`
then recorded 3,751 verified retained selections, 24 saved passes
pending, 1,377 no-selection, 4,186 unproven, 345 unmapped and 317 excluded.
Only the two targeted rows changed. Full catalog certification remains false.

The retained 38-case ambiguity replay identified a bounded technical-tag
parser gap. Source-qualified `FUNi-DL`/`Funimation-DL`, `DVDRip`, joined encode
tokens and dotted codec labels now receive technical-tag treatment, while wrong
work, episode and unsafe-file guards remain. Six rows lost false bracket
warnings; only D.Gray-man (AniList 1482) gained full file proof. A one-entry
strict rerun under frozen source `2040a53cf61ea864d74dd31cb55a2f83ba56cdb6`
verified its selection and runtime file mapping with zero integrity issues.
`full-mal-ledger-after-selected-1b-v1.json` then recorded 3,752 verified
retained selections, 24 saved passes pending, 1,377 no-selection, 4,185
unproven, 345 unmapped and 317 excluded. Full catalog certification is still
false.

The runtime ownership fix now resolves 20 of 23 previously warned mappings in
offline replay. Its bounded catalog lookup applies only after a verified file
needs stronger ownership evidence; genuine missing evidence still remains
unproven. See `runtime-ownership-remaining4-audit.md` for the retained cases.
The source-cost audit is in `provider-costs-2026-09-25.md`.

The same exact-hash catalog ownership rule supplied a bounded candidate for
Aggressive Retsuko (AniList 21726 / MAL 32977). Its catalog AniDB identity,
selected torrent hash, and selected file agreed in the offline preflight. A
one-entry strict run under frozen source
`2972ff6a0d5b8b3ac5513e78779f08f8c7f99dfd` then independently verified
the selection and runtime file mapping with zero integrity issues. The
reconciliation changed exactly that MAL row from no selection to verified.
`full-mal-ledger-after-selected-1c-v1.json` then recorded 3,753 retained
verified selections, 24 saved passes pending, 1,376 no-selection, 4,185
unproven, 345 unmapped and 317 excluded. Full catalog certification remains
false.

The sealed 120-row offline v6/v8 A/B found one newly proved file, no lost
proofs, and three changed winning hashes. The gained row was already verified
in the 10,000-row ledger. Two other changed-hash rows (MAL 145 and 9493) were
still unproven. Both alternative hashes passed a fresh two-hash tracker check,
retained raw metadata verification and a strict two-entry independent run with
verified selected files and runtime mappings. Probe and report exited 0 with no
integrity issues. A generated reconciliation assertion incorrectly expected
one unique report ID; only that assertion was corrected, and reconciliation
was rerun without repeating probes. The correction receipt records the original
failure and successful repair. `full-mal-ledger-after-selected-2c-v1.json` then
recorded 3,755 verified retained selections, 24 saved passes pending,
1,376 no-selection, 4,183 unproven, 345 unmapped and 317 excluded. Only MAL
145 and 9493 changed in this reconciliation. Full catalog certification remains
false.

A separate sealed preflight targeted 13 still-unproven entries from the
selected-1c ledger whose retained releases had 8–26 historical seeders and
plausible work titles but no saved torrent manifests. All 13 exact hashes had
fresh live tracker measurements and raw torrent metadata. None had a selected
file that passed independent work and episode verification. An offline v8
replay adding exact-hash AnimeTosho catalog evidence improved 0/13; forcing a
sole video into the two movie delivery plans also improved 0/13. Five plans
selected no files, and eight selected files remained ambiguous. In particular,
the Digimon tri movie 6 pack also selected movie 1, so its apparent title
match cannot be certified. The movie headline for Macross FB7 omits the
distinctive raw catalog subtitle, while The Star of Cottonland's hash index
has no AniDB assignment. A proposed general movie revision-token relaxation
was tested against all 13 and produced no verified file; it was reverted.
`next-13-preflight-v1/report.json`, `next13-catalog-owned-ab.json`, and
`next13-movie-version-ab.json` retain the evidence. No strict rerun or ledger
promotion followed that preflight; all 13 were unresolved at that point.

One of those 13 exposed a general delivery gap: a sole unnumbered video in a
one-episode OVA/ONA could pass full independent file verification but could
never be selected. Selection and runtime ownership now allow that case only
with a matched exact-hash native-work catalog receipt, the actual worker hash,
one video and a verified file. Wrong hash/work/file and multi-video negatives
remain rejected. Offline A/B changed only Junk Boy (MAL/AniList 3889) among
the 13; all focused and seasonal tests passed. Its first strict v9 run verified
selection and file but exposed an unproven runtime mapping, so it was not
reconciled. The mapping rule was aligned with the same narrow proof and a v10
strict rerun verified selection, file and runtime mapping with no integrity
issues. The reusable `scripts/benchmark-targeted-ledger-reconcile.mjs`
reproduced earlier one- and two-row ledgers exactly, rejected a wrong queue,
and withheld the v9 row because mapping was unproven. It then reconciled the
v10 report, changing only MAL 3889. The latest ledger is
`full-mal-ledger-after-selected-ova2-v1.json`: 3,756 verified retained
selections, 24 saved passes pending, 1,376 no-selection, 4,182 unproven, 345
unmapped and 317 excluded. Full catalog certification remains false.

Two other retained movie files passed offline verification, but fresh tracker
receipts measured zero peers for both and their alternate retained manifests
remained ambiguous; no strict run followed. A separate 17-row raw-backed
cohort had tracker responses that omitted all counts. A positive-control
scrape succeeded, while exact-hash index lookups reported 16 zero-seeder
records and one missing record. Those 17 also remain unresolved. Evidence is
in `triage-two-retained-movies-2026-09-25.md` and
`triage-17-file-proven-2026-09-25.md`.

A larger raw-manifest scan checked 168 candidate pairs across 77 still-faulty
no-seeder targets. Only two passed independent file proof. Fresh tracker
receipts measured four peers for Kurogane Communication (MAL/AniList 1660)
and six for Takahashi Rumiko Gekijou (MAL/AniList 2486). A strict two-entry
run on clean frozen source v11 verified both selections, selected files and
runtime mappings with zero integrity issues. Guarded reconciliation changed
only those two rows. `full-mal-ledger-after-selected-two-live-v1.json` is now
latest with 3,758 verified retained selections, 4,180 unproven, 1,376
no-selection, 24 saved passes pending, 345 unmapped and 317 excluded. The
other 166 pairs remained ambiguous or contradicted; no global size-band
relaxation was justified by the retained evidence.

The modal torrent search also had a metadata race: a late older search could
overwrite the newer search's timed-out hosts and Extended availability.
Metadata reset and publication now require the current search token. A
two-overlapping-search regression is in `test:seasonal`, and that suite passes.

A separate faulty-runtime regression targeted 21 previously verified
selections with explicit runtime mapping warnings. Offline replay under current
ownership code mapped each selected file uniquely; a fresh strict 21-entry
report on frozen v11 confirmed all 21 selected files and mappings with no
integrity issues. For MAL 1152, the ownership mapper had scanned an allowed
alternative episode (5) even though the delivery intent requested only
episode 1. It now validates the request against allowed episodes, then scans
all video files for duplicates of the *requested* episode. Duplicate episode
1, wrong requested episode, hash and work negatives remain rejected. A strict
one-entry v12 report confirmed the fix. Guarded mapping-only reconciliation
added 22 proofs and preserved every original selection status and independent
report. Latest ledger: `full-mal-ledger-after-runtime22-v1.json`, with 3,758
verified retained selections; among them 600 runtime mappings proven, 365
explicitly unproven and 2,793 not assessed by historical reports. Full
catalog certification remains false.

The selected-file integrity audit subsequently found 12 historical false
positives: four MOVIE selections were TV episodes or a multipart movie fragment,
and eight OVA/ONA selections were episodes of related TV series. General
selected-file guards changed exactly these 12 verdicts in sealed offline A/B
replays of 313 verified movies and 376 verified extras. A separate audit of
all 3,122 verified TV/TV_SHORT rows found no high-confidence wrong-file
contradiction in their retained episode-one evidence. The guarded correction
ledger `full-mal-ledger-after-dispute-correction-v1.json` retains the original
reports and changes only the 12 disputed rows to `unproven` in the faulty-match
queue. It has 3,746 verified retained selections, 4,192 unproven, 1,376
no-selection, 24 pending, 345 unmapped and 317 excluded. Runtime mapping among
the retained verified selections is 596 proven, 357 explicitly unproven and
2,793 not assessed. The ledger SHA is
`5367a41a24530d480e9f450d6f2128ae021f4d6b4cdeba1bb0d44cccde131004`.
No full-catalog or current-source certification follows from these counts.

The next strict frozen v13 run targeted only two previously verified selections
with unresolved runtime ownership: MAL 37711 and 22117. Both passed live
availability, selected-file verification and unique runtime mapping with no
integrity issues. Mapping-only reconciliation changed exactly these two rows,
preserving the 3,746 verified selection count and every original independent
selection report. The latest ledger is `full-mal-ledger-after-dispute-runtime2-v1.json`
(SHA-256 `2557748c66cdcedc490f7d9c69ff3cebf1b7c1e5dfa4d40646edd33755b425f9`):
598 runtime mappings proven, 355 explicitly unproven and 2,793 not assessed.

All 24 saved-pass entries had retained raw manifests and passed current offline
selected-file verification. A fresh tracker audit measured 20 swarms with zero
complete peers and two with unknown counts; only MAL 53149 and 38663 had one
complete peer each. A strict frozen v13 run rechecked those two and verified
their selected files and runtime mappings with no integrity issues. Guarded
reconciliation promoted exactly those two saved passes, leaving 22 pending.
The latest ledger `full-mal-ledger-after-saved-pass2-v1.json` has SHA-256
`36d6dab7524cbb70e292c6e60ecc47fe35604cabd2e6d2080c29c61b4d3740f3`:
3,748 verified retained selections, 4,192 unproven, 1,376 no-selection,
22 pending, 345 unmapped and 317 excluded; runtime mapping is 600 proven,
355 explicitly unproven and 2,793 not assessed. All 10,000 current-source
certification flags remain false.

An offline follow-up checked alternative hashes for the 22 still-pending saved
passes. Twelve rows have 29 distinct alternatives with retained hash-validated
raw torrent bytes and manifests; ten have none. None of the 29 passes selected-file
verification (22 ambiguous, seven contradicted), so there is no evidence-ready
alternative to scrape or strictly rerun yet. The audit is
`saved-pass22-alternatives-offline-v1.json`, SHA-256
`77c9774b279dd9aaf954cd9ced22847e2e9a91d44465710b603adf7bea25f7a5`.

The 5,568 currently unresolved rows were grouped without replaying them:
3,147 require selection or identity investigation, 2,240 lack retained raw
metadata, 167 have selected-file proof but unknown availability, three need
both diagnostic verification and availability, and 11 lack a latest replay.
The most common recorded reasons are `over_size_band` (1,830), `no_seeders`
(1,785), and `delivery_attempt_limit` (1,050); these overlap and are not a
partition. A bounded exact-hash tracker check of four file-proven TV rows
(MAL 4181, 2251, 245, 6) returned an empty count dictionary. All four remain
availability unknown, not dead or certified. Details are in
`unresolved-saved-pass2-cluster-v1.json` and
`four-selected-availability-preflight-v1/report.json`.

The four-TV alternative preflight found one file-proven, live alternative for
Great Teacher Onizuka (MAL 245). Its strict frozen v13 run selected a different
480p pack after bounded fallback; the selected episode-one file and runtime
mapping passed, and a separate fresh scrape confirmed eight seeders for the
actual selected hash. The guarded ledger reconciliation changed only MAL 245.
Latest ledger `full-mal-ledger-after-gto245-v1.json` (SHA-256
`39d05887464a8d7a1391d2a9eb533becdb8a3321c86efda8ac328050ca6a4b1b`):
3,749 verified retained selections, 4,191 unproven, 1,376 no-selection,
22 pending, 345 unmapped and 317 excluded. Of the retained selections, 601
have proven runtime mapping, 355 explicitly unproven, and 2,793 unassessed.

A general standalone-base-ONA plus related-Special matcher guard passed an
offline A/B across all 376 previously verified extras and 29 retained pending
alternatives. Exactly one pending alternative, MAL 34213, gained selected-file
proof; no previously verified verdict changed. Its fresh live tracker count
was six, and a frozen v14 strict report verified selection and file. Runtime
file ownership remained unproven for the mixed base+Special pack, so that row
is **not** promoted in this ledger. A separate runtime-ownership fix must pass
adversarial tests and another strict targeted check before reconciliation.

The runtime worker had dropped the related Special's type and episode count,
preventing it from reusing the selected-file proof. It now retains those bounded
facts and the candidate publication date; the latter keeps all eight known
related-TV extra false positives ambiguous in adversarial replay. A frozen v16
strict rerun of only MAL 34213 verified fresh availability (six complete peers),
selected file and runtime mapping with no integrity issues. Its unchanged
target row was safely reconciled across intervening disjoint ledger overlays.

The mapping-only pilot and continuity audit added two mapping proofs for
unchanged selected releases (MAL 35120 and 777), but exposed one old invalid
proof for MAL 41224: the mapping rerun had selected a different torrent and
file. The new reconciliation guard requires exact selected hash, file index,
path and length continuity. A correction removed only MAL 41224's invalid
runtime proof; its verified selection and the drifted strict check remain
preserved as separate historical evidence. The frozen 355-row mapping audit
identified 295 offline worker-map candidates, but a four-row live pilot had
selection drift in one and no selection in another. It does not justify a
blind 295-row promotion or search rerun.

Latest ledger `full-mal-ledger-after-five-superseding-selection-v2.json` (SHA-256
`a485c6792e60e4ffe4d0f1e93d65c9642a8a3e6420a6910b6838aaa8e37b85ac`)
has 3,754 retained verified selections, 4,191 unproven, 1,376 no-selection,
17 pending, 345 unmapped and 317 excluded. Runtime mapping is 3,672 proven,
49 explicitly unproven and 33 unassessed among the retained selections;
all current-source certification flags remain false. Two sealed direct
mapping certificates proved 292 and 2,750 unchanged retained selections,
respectively. They used fresh tracker receipts and exact selected-file
continuity without replaying the picker. Reconciliation independently replayed
every certificate row; an independent ledger audit found exactly 3,042
mapping-only changes and no selection or status changes.
Subsequent guarded mapping-only overlays proved five target-AniDB-bound rows
and two report-only TV rows. Their selected files remained exact, ordinary
verifier and worker mapping checks passed, and selected swarms had fresh live
receipts. MAL 14719 failed fresh availability and MAL 54852 changed selected
hash in the authoritative report, so neither was promoted.
Four newly live saved passes then passed strict targeted verification and were
promoted. Eleven ambiguous extras gained mapping-only proof from independent
exact-hash ownership receipts. Five mapping-faulty verified rows passed a
strict picker A/B with different selected hashes; the guarded final overlay
preserves their old proofs as historical and makes the new hash/file and
mapping proof authoritative. All steps kept unrelated rows and every
`currentSourceCertified` flag unchanged.

### 25 September targeted strict recovery

The current additive ledger is `full-mal-ledger-after-movie-installment-one-v1.json`
(SHA-256 `0ef121907fa25021ac5c75ba74a2eda746f5ee7d91fc4ceefcf31987a46efe4b`).
Its 10,000 rows contain 3,819 verified retained selections, 4,150 unproven,
1,358 no-selection, 11 pending, 345 unmapped and 317 excluded. Of the verified
selections, 3,755 have proven runtime mapping, 43 have explicitly unproven
mapping, and 21 were not assessed. All `currentSourceCertified` flags remain
false. These are report-time retained selection and mapping proofs, not a claim
of current-source or complete download certification.

The residual ambiguous-file preflight found 62 live hashes, 26 measured zero,
and five unknown. Forty-six live rows need a separate relation proof. The other
16 entered a sealed strict current-source replay: four exact selected files
passed independent verification and 12 remained no-selection. Five unchanged
verified selections gained exact-hash AniDB ownership, file, worker and fresh
tracker mapping proofs. The overlay changed only their mapping fields and
rejected mismatched-work receipts. Older faulty replay stays in row history.

The full 421-row delivery-cap raw-metadata recovery found 948 exact torrents
from 1,074 trusted URLs. Thirty-four candidates passed file and worker checks;
fresh tracker receipts narrowed these to 17 live hashes across 15 MAL IDs.
The sealed strict picker/report verified eight selections and left seven
unproven. Seven selected hashes match nominated recovered hashes. MAL 41361
instead selected another release, separately proven by its own raw torrent,
exact selected file, worker mapping and fresh eight-seeder receipt. The
additive reconciliation promoted only these eight rows and preserved prior
unresolved attempt history. The v2 ledger restores the omitted runtime-mapping
summary without changing v1 rows. The 948 raw recoveries are evidence
expansion, not 948 certificates.

An external AniZip episode number had made an otherwise standalone movie
require an episode-labelled file. The general verifier correction restored
whole-film identity for exact-title movies. Real-manifest A/B verified all
eight nominated files under the corrected verifier versus none before it;
wrong work, extras, numbered episodes, split film components and audio-only
files remained blocked. A strict seven-row replay verified six. A separate
one-row strict run for MAL 49942 verified a selected hash different from its
ownership candidate, using its own raw and fresh tracker proof. MAL 1796
still hit the six-attempt cap, so a general movie/OAV filter now rejects bare
OAV releases before torrent inspection while leaving mixed packages eligible.
The strict MAL 1796 rerun verified the expected Project Eden film on attempt
five. These later runs promoted eight rows and preserved the preceding failed
replay and strict diagnostics as history. All current-source certification
flags remain false, and no end-to-end download certificate is implied.

The no-selection cause audit found 636 rows with a saved post-attempt candidate
but missing raw metadata. A 284-row trusted-URL sweep recovered 254 exact raw
hashes and 18 uniquely safe files; nine had fresh live tracker evidence. A
strict frozen-v16 picker run verified eight and left MAL 97 as no-selection
because it picked a different hash. The over-size alternative sweep assessed
621 saved URLs: 531 exact raw downloads, 13 safe files, six live. Strict picker
checks promoted four; two still produced no selection. Redirect recovery then
promoted MAL 31486. A separate 1,378-row no-seeders audit found two live
retained selections, MAL 119 and 1978, both strict verified. Other rows
remained unresolved, including zero-seeder and unknown-availability cases.
Every promotion used exact selected hash/file continuity and kept older replay
evidence as history; no bulk rerun or assumption based only on search ranking
was used.

The current verifier also fixes a general season-folder proof gap: an exact-hash
AniTosho work receipt, literal target-alias parent folder naming the requested
TV season, and the requested episode file can jointly establish file identity.
An A/B against frozen v16 changes K-ON! S1's retained raw episode-one file
from ambiguous to verified with its real exact-hash AniTosho receipt. Twelve
cases across two retained raw torrents also checked wrong episode, extra,
wrong-work/hash or missing reference, whole-pack fallback and an unrelated
series; none of those gained an unsupported verified verdict.
The full seasonal test suite passes. Offline file verdicts alone did not alter
the ledger; promotion required a strict targeted report and fresh availability.

A subsequent paired, one-entry strict run tested MAL 5680 against clean source
snapshots. Frozen v16 ended with `no_selection` (report SHA-256
`d9b049364856633a22a8e37096ce669aa08eb8e9146d5f2e03828488bb833061`);
the current snapshot selected a live MTBB S1 torrent and verified its exact
episode-one file and runtime mapping (report SHA-256
`3e303cde854d277d2b6323103f81c454093495d98cc2d8bb5b4cc6ba665435ae`).
The current picker selected hash `fd9da97199bf9a0ff811c76c273b63cc07824eed`,
which differs from the MiniMTBB raw torrent used in the offline verifier A/B.
The snapshots also differ in extended-host scheduling, so the strict run is an
end-to-end observed outcome, while the retained raw-file A/B isolates the
verifier rule itself. Both reports passed their independent integrity checks.
The guarded one-row overlay promoted only MAL 5680 using the selected MTBB hash
and file, retained the earlier failed replay as history, and kept
`currentSourceCertified=false`. Its certificate is
`season-folder-5680-current-v1-certificate.json` (SHA-256
`8e0a548f128c2988702e9952e1b639879eaf37c27de50e352d95545c8f69da3a`).

A fresh tracker check of all 17 remaining saved passes found two live, 13
measured zero, and two unknown. The strict two-entry current-source picker
verified MAL 40197 on its exact retained hash and episode-one file, with
runtime mapping. MAL 33181 remained pending after the picker exhausted the
over-size band; its older saved pass and failed check remain visible. The
report SHA-256 is `4eb596d5e7f78719f5835447f36c676d04b1f17b26f267092f890ac277f32a5b`.

An independent mapping audit then checked all 82 remaining verified-selection
mapping gaps against exact saved hashes, raw torrents and file continuity.
Thirty-three were file-and-worker safe; fresh tracker checks found ten live
and 23 at zero seeders. A guarded certificate promoted only those ten mapping
fields (SHA-256 `1ffb1023769990f99cc2b4b6bd697217f93b7c672ec81fd4ae8fc5223341d716`).
The remaining 72 comprise 38 per-file ambiguities, 11 worker-mapping failures
and 23 zero-seeder cases. Selection status and hashes did not change.

The residual missing-raw audit covered 338 current no-selection rows outside
the earlier sweep. It recovered 166 exact raw hashes from 176 trusted URLs.
Seven had safe files and worker mappings, but all seven measured zero seeders;
there was no live candidate for a strict picker run. The sealed report is
`no-selection-residual-current-v1/report.json` (SHA-256
`beaad000c5e2966fe09409d5ae7bfad87ee8df93c4ae4665620132fe947c2a92`).

The latest mapping-only audit checked 67 remaining verified selections with
mapping gaps. Of 47 fresh live selected hashes, only three retained exact
selected-file and worker continuity; MAL 9926, 2044 and 53132 gained mapping
proof without replaying the picker or changing selection status. The 33 live
per-file-ambiguous cases had no safe exact-hash catalog ownership conclusion.
The separate 16-row saved-pass audit found one new live pending candidate,
MAL 35982; 12 measured zero, two remained unknown, and a second live row had
already failed a recent strict size check.

An offline current-verifier scan of 245 unresolved movie delivery-cap rows
found 20 with newly safe retained selected-file evidence. Fresh trackers
measured live peers for 21 candidate hashes across those 20 rows. A sealed
current-source run then replayed only these 20 faulty rows plus MAL 35982.
The independent report verified all 21 selected files, measured live source
availability and runtime mappings with zero integrity failures (SHA-256
`094d04bf16b70ce3bd7cd2a7f8883cd43d435cabaac439616f271da2cdd9f734`).
MAL 35982 and 39486 selected hashes different from their preflight nominees;
the guarded reconciliation checked the actual raw torrent, exact selected
indexes/files, manifest and source measurements for those releases. The
21-row overlay changed no other row and preserved earlier failed diagnostics.
The full catalog remains unresolved, and no completed-download proof was
inferred from these report-time checks.

The next exact-hash unresolved preflight checked 163 candidates across seven
retained-raw sources. All had file/worker evidence, but fresh tracker results
were 0 live, 39 zero and 124 unknown; a known-live control succeeded. It
therefore produced no new strict cohort. A separate audit of the 15 remaining
saved passes found 18 live alternate hashes. Fourteen exact raw torrents were
recovered, nine had independent file identity, and five size-allowed releases
covered four MAL rows. The strict four-ID report verified MAL 433, 17269 and
50789, but MAL 31765 still hit the delivery-attempt limit. The guarded overlay
promoted only three; the failed row stayed pending with its diagnostic.

The MAL 31765 trace identified a general movie-picker issue: numbered base-TV
episodes consumed three of six delivery attempts before a valid film release
could be checked. A general filter now excludes such bare parent episodes
without excluding named films or packs advertising movies. The verifier also
learned the `Series - Movie 01 (Subtitle)` grammar, requiring the resulting
complete title to equal an unshared movie alias. On the retained exact torrent,
the first selected film changed from ambiguous to verified in a frozen/current
file A/B. The full suite passed. A one-ID strict run on clean source
`36668622b7966f8debaf03411419e78f3b6bd4a1` selected that same film on
attempt one with 20 measured seeders, independently verified its file and
runtime mapping, and passed all report integrity checks (report SHA-256
`73c78f229f2b385a418703a9ee5c3573c9efe75781544550071b60dd73b95c29`).
Only MAL 31765 changed in the final ledger overlay; its earlier failed check
remains historical. The 11 other pending passes and all remaining uncertain
rows retain their explicit evidence gaps.
