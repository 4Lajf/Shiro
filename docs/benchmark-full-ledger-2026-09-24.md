# Full MAL evidence ledger — 24 September 2026

The consolidated ledger contains exactly 10,000 unique MAL IDs. It joins the
original and recovery sweep with the latest independent TV report by the sealed
MAL-to-AniList mapping. It never adds overlapping run totals.

| Initial 24 September evidence status | Entries |
| --- | ---: |
| Independently verified retained TV evidence | 2,801 |
| Saved non-TV gate passes pending independent verification | 910 |
| No acceptable selection | 1,384 |
| Unproven | 4,243 |
| Missing mapping | 345 |
| Excluded by benchmark policy | 317 |
| Total | 10,000 |

This table describes the initial v3 ledger. It is historical episode-one evidence,
not a certificate of current source
availability or coverage of every episode. The full certification goal remains
incomplete. The 910 saved passes are preserved but not promoted to independent
certificates. The 345 unmapped entries and 317 policy exclusions remain visible.

The initial v3 artifacts are under `.local/tv-remediation-2026-09-09/`:

- `full-mal-ledger-v3-2026-09-24.json`: complete evidence and input SHA receipts.
- `full-mal-ledger-v3-2026-09-24.csv`: compact human-readable rows.
- `full-mal-ledger-v3-2026-09-24-queues.json`: work lists bound to the ledger SHA.

Earlier unversioned and v2 files are intermediate snapshots. The v3 artifact
includes both MAL type and AniList format and binds the independent manifest.
These classifications differ: the sealed TV overlay contains 3,869 AniList TV
entries, not all 4,393 MAL TV source entries.

All 28 ledger invariant checks passed. `scripts/benchmark-full-ledger.mjs` refuses duplicate IDs, missing coverage,
overlapping mapping partitions, inconsistent mapping receipts, SHA mismatches,
and incompatible report scope. Per-row integrity or missing positive proof
prevents verified status. The CSV and JSON are new artifacts; input evidence is
not rewritten.

## Initial verification scope

Only `faulty_match_verification` is a replay queue: 5,627 entries. The queue is
an inventory, not a launched bulk run. Preserve the 2,801 independently verified
rows and 910 saved passes. Add a passed row to a regression run only with an
explicit reason tied to the changed matcher/verifier rule. Mapping investigation
and policy exclusions need separate review, not repeated release searches.

Targeted independent residual tests passed for AniList 102883, 113538 and 7791,
including adjacent-episode and extra-file rejection traps. These local tests do
not provide new live availability evidence and do not promote ledger rows.

The availability audit found that bounded continuation could nominate positive
seeder alternatives for GTO and TRIGUN. Neither alternative has retained raw
metadata, so neither is a verified recovery. A shared selector change also needs
coordinated harness/reporter support for returning an earlier accepted attempt.
The shared selector now uses `verified-selection-v5`; the harness uses an explicit
final-attempt index under `all_content_verified_selection_v6`. Unknown remains
unknown, and the existing six-attempt, title, size and file-verification rules
remain in force. Historical profiles preserve their earlier replay semantics.

Focused selector and harness tests cover unknown-to-live recovery, preserving
the earlier payload when later alternatives fail, measured-zero and unsafe
alternative rejection, attempt limits, and ordinary resolution fallback. The
download inspection tests also pass for direct metadata, peer metadata,
cancellation and resource ownership. These tests do not recertify saved entries.

## Unattended faulty-only replay

Run the complete unresolved queue with:

```powershell
node .local/tv-remediation-2026-09-09/source-unresolved-v5/workspace/scripts/benchmark-unresolved-run.mjs --workspace .local/tv-remediation-2026-09-09/source-unresolved-v5/workspace --ledger .local/tv-remediation-2026-09-09/full-mal-ledger-v3-2026-09-24.json --out .local/tv-remediation-2026-09-09/unresolved-v5-run
```

Add `--resume` to the same command after an interruption. Completed entries are
read from validated checkpoints. A source or input change requires a new output
directory; evidence from different code versions is not silently combined.

The default is two isolated workers and a three-minute limit per entry. Each
worker uses retained evidence, validates available raw torrent metadata, and
blocks network requests. The run covers 931 TV, 938 movie, 887 special, 658 ONA,
2,011 OVA and 202 TV-short unresolved entries. The 4,373 other ledger rows are
not replayed. No selection result automatically changes the certification ledger.

`--concurrency` accepts 1 to 8 (it was capped at 4 until 9 October). Workers
take entries largest probe file first, so the heaviest replays run in parallel
rather than last; the plan, its hash and every output keep ledger order. On a
sample of 60 entries, 2, 4 and 6 workers produced identical outputs, and 4 or 6
workers ran about twice as fast as 2. Child processes keep normal priority: on a
saturated machine, below-normal children got no CPU and every entry hit the
three-minute timeout.

`progress.json` records the current totals every 15 seconds and at the end; `rows/<malId>.json` records each
outcome and its evidence hashes. `manifest.json` binds the queue and source
files. Missing evidence, unknown availability, timeouts and replay errors remain
explicit. A completed run means the queue was processed, not that every entry
was certified. Fresh metadata or source measurements still require a subsequent
targeted evidence-collection pass.

The full unattended run was launched at 18:20 UTC on 24 September (PID 31748).
It uses a 705-file source snapshot with SHA
`603544efae27c97200e5b00450f264abc0ea5889f8ff362fb9576a5edd681865`;
later edits to the working tree do not change its source. Dependency directories
are shared junctions and must retain the recorded lockfile's installed versions.
The launch receipt is `unresolved-v5-launch.json`; stdout and stderr are saved
beside it. The runner owns the two workers and advances the queue without an
assistant monitoring each entry.

Validation before launch: 28 ledger invariants, 13 new reporter-profile checks,
18 historical/reuse checks, selector/harness and download-inspection tests,
runner timeout/resume tests, and a real TV/movie/availability smoke. All passed.

### Automatic recovery

The initial runner stopped after 1,176 saved checkpoints when Windows rejected
replacing `progress.json` with `EPERM`. Its evidence and source snapshot remain
unchanged. Recovery uses `scripts/benchmark-unresolved-supervisor.mjs` with the
original frozen runner and an explicitly recorded `windows-fs-retry.mjs` preload.
The preload only retries transient rename errors; it does not change evidence
or relax checkpoint verification. The observer now opens JSON with delete sharing
so its reads do not prevent atomic replacement.

The supervisor retries operational crashes with 2–60 second backoff and resumes
saved work. It stops on source, checkpoint or evidence integrity failures. Its
`supervisor.json` records runner/preload hashes, process IDs and per-launch logs.
Rename retry tests, runner resume tests and supervisor restart/fatal-error tests
passed before recovery was launched. Recovery receipt:
`unresolved-v5-recovery-launch.json`. Closing the progress window does not stop
the supervisor or its worker.

### Completed unresolved pass

The resumed run completed all 5,627 queued entries at 21:07:10 UTC on
24 September, with exit code 0 and no additional supervisor restarts. Final
outcomes: 47 retained-delivery diagnostic passes, 177 file-verified selections
with unknown availability, and 5,403 unresolved selections. No timeout, blocked
or replay-error outcomes were recorded. This adds zero independent certificates;
successful diagnostics need independent verification and fresh availability.

`reconcile-unresolved-completion.mjs` checks exact queue coverage, checkpoint
digests and referenced replay artifact hashes before attaching the diagnostics
to the original 10,000 rows. It preserves every original certification status.
Outputs are `full-mal-ledger-after-unresolved-v5.json` and
`unresolved-v5-completion-summary.json` in the remediation directory.

### Current retained-evidence ledger (25 September)

The latest additive ledger is
`.local/tv-remediation-2026-09-09/full-mal-ledger-after-movie-installment-one-v1.json`
(SHA-256 `0ef121907fa25021ac5c75ba74a2eda746f5ee7d91fc4ceefcf31987a46efe4b`).
Its parent `full-mal-ledger-after-pending15-four-v1.json` has SHA-256
`7545f610390d2cc632cf7488a1b92c465fba2aa72134fa1367d5f7be834c2852`.
The preceding `full-mal-ledger-after-movie-cap-live21-v1.json` has SHA-256
`09382682807f35abb6f1e67900fca0d3dade0dc8b26300ca1f3f013487728328`.
Its parent `full-mal-ledger-after-mapping67-live-three-v1.json` has SHA-256
`d23b36b9630a1deaaa2d4e4885bff84a0012800bb2f772a48c964fd275f0b4c5`.
The preceding `full-mal-ledger-after-movie-extra-1796-v1.json` has SHA-256
`39eedecf1f4964da7e2dfd896cd0c19f3f81a19c7eda2e909468056ebada8bec`.
Its parent `full-mal-ledger-after-mapped-movie-seven-and-extra46-one-v1.json`
has SHA-256 `d651b2a209c985bffab7e89831c39ee3330ec91b929aae02b53c9fb8af30f9a8`.
The preceding `full-mal-ledger-after-mapped-movie-seven-v2.json` has SHA-256
`be1e05f2c411bed23d2d2c801ec9fadb2ccd00c5f881c36f62ee748090f4da64`.
The earlier `full-mal-ledger-after-delivery-cap-live15-v2.json` has SHA-256
`f4821b6760e2046f01fb15918a8b7b44baa208245bb95f2c613e7fb05791bc74`.
Its parent `full-mal-ledger-after-delivery-cap-live15-v1.json` has SHA-256
`8813e18b1cce65ea6e0dd86217f534e6c0d9f34411f8b9797dd5b98282200adb`;
v2 restores the runtime-mapping summary omitted by generic reconciliation
without changing any row. The preceding
`full-mal-ledger-after-residual16-and-relation5-v1.json` has SHA-256
`27ad7aad553da682e8b0d0756c49447cbd6be783b583a9d4f0579ce2ecc40c4b`.
Its strict-selection parent `full-mal-ledger-after-residual-nonrelation16-current-v1.json`
has SHA-256 `3066860afcf587c3e8b7667e296562cadc8e5ead4f016e2b1c5bdcd81f22e935`.
The preceding `full-mal-ledger-after-pending17-and-runtime10-v1.json`
has SHA-256 `ecb41b1ad48b202ec350681adb3f57f286173908f501dfe1164a5504a6d70b38`.
Its parent `full-mal-ledger-after-pending17-one-current-v1.json`
has SHA-256 `28d9d96631feef35667f7b3e3b310f82b9d60bd219b9ebc6b53110d075d27407`.
The preceding `full-mal-ledger-after-season-folder-5680-current-v1.json`
has SHA-256 `70a32aca565a178359d1fa5f981efe481399ec1bae48c2a5cf2712f7aa1267f0`.
The earlier `full-mal-ledger-after-no-seeders-two-strict-v2.json`
has SHA-256 `cd3a3a0547f25da0a954ffeb22c9696c0da8d8d931e8be1e52d875847d837125`.
The preceding `full-mal-ledger-after-no-selection-nine-strict-v2.json`
has SHA-256 `2af1d9b78acc70103fa06d0484c47c93fc8d5fcd76524240cf4ffb26c0f7ac71`.
The preceding `full-mal-ledger-after-over-size-31486-strict-v2.json`
has SHA-256 `14a55ad4e37ea0a69dfd6e2480f3d0f587837f60c5bcbb557cbfd56237732cd0`.
The earlier `full-mal-ledger-after-five-superseding-selection-v2.json`
has SHA-256 `a485c6792e60e4ffe4d0f1e93d65c9642a8a3e6420a6910b6838aaa8e37b85ac`.
Its immediate parent `full-mal-ledger-after-extra-ownership-eleven-v1.json`
has SHA-256 `be3f959518eb0fc5d24f73600ad57368d7a98bac549c05e086f09483fea8f227`.
The earlier `full-mal-ledger-after-pending21-four-v1.json` has SHA-256
`b9b0b695e0b535874305814d9727de4f94d8584869572879e5bfce98dfe267e7`;
its parent `full-mal-ledger-after-report-tv-two-v1.json` has SHA-256
`9c569abb37bbeb54326fabaf49edbb25f708f57d8965299ce71ae3fc0d4938a2`.
The earlier `full-mal-ledger-after-target-anidb-five-v1.json` has
SHA-256 `06679bc31f69919a9c5ef410eddb3fcd96d3eace82cefefec1b5891694ae97ea`.
The earlier `full-mal-ledger-after-runtime3042-v1.json` has SHA-256
`d8a7b62b8988ca1e80b1b13c415d34dc6a849930224a8043741f3e6b46fc8367`;
its parent `full-mal-ledger-after-runtime292-v1.json` has SHA-256
`2cff550e2416b0b78f218163097c06cb8ba6bce2ee0f1f7a6a49c4f09dfa6840`.
The earlier `full-mal-ledger-after-ona34213-v1.json` has SHA-256
`a98a7773c9cc1354d1961bd9a55361b65987b425e067171017ae8bda811b3cc4`.
Its parent `full-mal-ledger-after-runtime-drift-correction-v1.json`
has SHA-256 `d743783880e904951ec6baf912a48c0194872bea6124b976d70cebadbb7cc850`.
Earlier `full-mal-ledger-after-gto245-v1.json` has SHA-256
`39d05887464a8d7a1391d2a9eb533becdb8a3321c86efda8ac328050ca6a4b1b`;
`full-mal-ledger-after-saved-pass2-v1.json` has SHA-256
`36d6dab7524cbb70e292c6e60ecc47fe35604cabd2e6d2080c29c61b4d3740f3`.
The earlier `full-mal-ledger-after-dispute-runtime2-v1.json` has SHA-256
`2557748c66cdcedc490f7d9c69ff3cebf1b7c1e5dfa4d40646edd33755b425f9`.
The earlier `full-mal-ledger-after-dispute-correction-v1.json` has SHA-256
`5367a41a24530d480e9f450d6f2128ae021f4d6b4cdeba1bb0d44cccde131004`.
It contains exactly 10,000 unique MAL rows: 3,819 retained independently
verified selections, 11 historical saved passes pending independent proof,
1,358 no-selection rows, 4,150 unproven rows, 345 unmapped rows and 317
excluded rows. The historical saved-pass overlay promoted 886 entries only
after independent picker/file replay and fresh live tracker receipts. It
records historical source provenance and does not claim current-source or
end-to-end download certification. Runtime file mapping is a separate gate;
among the 3,819 verified retained selections, 3,755 have proven runtime file
mapping, 43 have explicitly unproven mapping, and 21 historical reports
did not assess mapping. These categories are separate from selection/file
verification. Every row's `currentSourceCertified` flag remains false; a
strict report validates its frozen source at report time, not the current
working checkout or an end-to-end download for all 10,000 entries.
The residual 93-row ambiguous-file preflight found 62 live, 26 zero-seeder,
and five unknown hashes. Forty-six live rows still require separate relation
proof. The other 16 underwent strict current-source replay: four exact selected
files passed, while 12 stayed no-selection. Five existing verified selections
then gained mapping-only proof from exact-hash AniDB work receipts, safe file
and worker checks, and fresh tracker measurements. Their selected releases and
status did not change; wrong-work receipts were rejected.
The 421-row delivery-attempt-limit metadata sweep recovered 948 exact raw
torrents from 1,074 trusted direct URLs. Thirty-four candidate files passed
file and worker checks; fresh tracker measurements found 17 live hashes across
15 MAL IDs. A strict targeted picker and independent report verified eight
selections and left seven unproven. Seven winning hashes matched the recovered
nominees; MAL 41361 selected a different release, which passed its own exact
raw, file, worker, and measured-availability proof. Reconciliation preserved
earlier failed attempts as history. Other raw recoveries alone issue no
certificate.
The mapped-movie correction treats a film with an external AniZip episode
number as a standalone film when its exact title and file prove ownership.
Real-manifest A/B changed eight nominated films from 0/8 to 8/8 file proofs;
wrong-work, extra, episode, component and audio-only controls stayed
unverified. Strict current-source replay then verified six of seven remaining
delivery-cap movie rows. MAL 49942, the sole safe candidate among 46 live
relation-gated no-selection rows, also passed a separate strict run on a
different but independently proven selected hash. The last movie, MAL 1796,
needed the picker to reject bare OAV releases before they consumed its six
delivery attempts; the strict rerun selected its exact film file and passed.
These later strict runs added eight selections in total. Each has separate
report-time raw, file, availability and runtime mapping evidence; earlier
failed checks remain historical.
The 25 September direct mapping audit added proof for exactly 3,042 existing
selections: 292 from explicit historical warnings and 2,750 from historical
reports without mapping assessment. Each certificate rechecked the original
selected hash and file, raw torrent, source seal, target identity, file verifier,
unique worker mapping and fresh tracker receipt. Reconciliation independently
replayed all certificate rows and changed only mapping fields; it did not rerun
the picker or alter selection verdicts. An independent audit confirmed all
10,000 statuses, original selection evidence and source-certification flags
unchanged. At that intermediate stage, 62 explicit and 43 unassessed mappings
remained unresolved.
Five further unassessed mappings were proven by a general independent target
AniDB receipt check: the AniZip response must bind the exact AniList and MAL
IDs and agree with the hash-bound AniTosho receipt; the ordinary file verifier
must then pass, along with fresh tracker and exact selected-file continuity.
MAL 14719 failed fresh availability despite passing the diagnostic identity
check. Two more report-only TV mappings passed the original verifier and fresh
tracker check. MAL 54852 was excluded because the authoritative report chose a
different torrent hash. These two guarded overlays changed seven mapping
fields only; 60 explicit and 38 unassessed mappings remain unresolved.
Fresh tracker checks found four of the 21 pending saved passes live again.
A strict four-entry frozen-v16 report verified their exact original hashes,
selected files and runtime mappings with no integrity issues; only those four
were promoted. Eleven of 25 ambiguous extra-target mapping rows then gained
mapping-only proof from independent exact-hash AnimeTosho work-ID receipts,
ordinary per-file and unique-worker checks, and fresh tracker availability.
Six other receipts conflicted on work ID and eight Nyaa descriptions lacked a
unique target link, so those remained unresolved. Finally, a strict five-entry
A/B found new live releases for five verified rows whose old selected swarms
were dead or mapping-unproven. A guarded overlay made the new exact hash and
file authoritative while retaining each old independent proof as historical;
it did not transfer new mapping proof to the old hash. All five selected files
and runtime mappings passed with no integrity issues. These steps yielded the
earlier 3,672 / 49 / 33 partition. The other 17 pending passes had 15
zero-seeder measurements and two unavailable tracker measurements.

The next read-only cause audit found that all 1,376 `no_selection` rows had
nonempty saved source pools. Of these, 636 have a saved post-attempt candidate
but lack raw metadata, 102 lack raw metadata without such a candidate, 432
had a ranked candidate that delivery refused, and 206 had candidates but no
ranked match. The separate 4,191-row `unproven` audit groups 1,383 as
`over_size_band` and 1,378 as `no_seeders`; these are terminal replay reasons,
not proof that every source is too large or every swarm is dead. For example,
873 of the combined 1,830 over-size terminal rows have a saved post-attempt
alternative, and 681 of those bind one trusted exact torrent URL. A 60-row
raw-metadata pilot and resumable 621-row sweep found 17 offline exact-file
proofs in total, seven with fresh positive tracker counts. These are only
candidates for strict targeted selection reports, not new certificates.
The corrected partition is recorded by the disputed ledger and was refreshed
for only MAL 37711 and 22117 by a strict frozen v13 run. Both had verified
selected files already; the run proved their runtime mappings and left all
selection statuses unchanged. The previous
`runtime-mapping-evidence-after-runtime22.json` remains bound to its immutable
parent ledger.

The correction applies the general movie-component and related-TV extra guards
to saved selected-file evidence. All 313 verified MOVIE rows and all 376
verified ONA/OVA/SPECIAL rows were replayed offline: four and eight respectively
lost their selected-file proof, with no other verdict changed by these guards.
The 12 rows are now `unproven` in `faulty_match_verification`, with an explicit
dispute and their original proof retained as historical evidence. The proposal
SHA receipts and original-row hashes were checked before applying the overlay;
the other 9,988 rows are JSON-identical to the parent. The separate TV/TV_SHORT
audit assessed all 3,122 verified selections and found no high-confidence
wrong-series or wrong-episode contradiction in the retained episode-one files.
These audits do not establish current availability or complete-season coverage.

All 24 pending saved passes had retained raw manifests and passed offline
selected-file checks. A fresh tracker audit found just two positive swarms,
MAL 53149 and 38663, with one complete peer each; 20 measured zero and two
had unknown counts. A strict frozen v13 run rechecked those two and verified
availability, selected files and runtime mapping without integrity errors.
Reconciliation promoted only those two; the other 22 remain pending.

A bounded alternative search for four file-proven but availability-unknown TV
entries found one live fallback for Great Teacher Onizuka (MAL 245). The strict
frozen v13 run selected a different verified 480p season pack with eight live
seeders, and an independent post-run scrape confirmed that selected hash.
Its episode-one file and runtime mapping verified without integrity errors.
Only MAL 245 changed in that GTO overlay; the other three remain unknown.

The runtime-mapping-only audit found that a prior MAL 41224 recheck had selected
a different hash and file from its retained verified selection. Its invalid
runtime proof was removed in an additive correction, while the original
selected-file proof and drifted strict check remain preserved. A new exact
hash, selected index, path and length continuity gate prevents mapping-only
reconciliation from making the same mistake. Two unchanged pilot rows, MAL
35120 and 777, gained mapping proofs; a third pilot row drifted and was skipped.

The general standalone base-ONA plus related-Special rule then verified MAL
34213's selected file. Runtime worker normalization was fixed to preserve the
bounded relation facts and publication date needed to map that file while
rejecting related-TV substitutions. Its frozen v16 strict run verified live
availability, selected file and runtime mapping. Only MAL 34213 was promoted
from the pending saved-pass queue. The earlier v16 scope was safely reconciled
against this ledger's advanced parent only after proving its targeted row was
unchanged across the intervening disjoint overlays.

No full-catalog certification claim is warranted. The remaining rows have
specific evidence gaps rather than a presumed wrong match. The 345-ID direct
mapping refresh confirmed one AniList identity for an unreleased entry and
left 344 without a direct mapping. The 67-hash exact preflight measured 41
unresolved targets live, verified raw metadata for 40 and found two immediately
file-proven targets; both then passed a strict run. Subsequent general technical
tag parsing verified D.Gray-man in a one-entry strict run. An exact-hash
catalog-owned candidate for Aggressive Retsuko also passed a one-entry strict
run with verified runtime file mapping. A sealed 120-row offline A/B against v6
then surfaced two unresolved rows with alternative verified file choices.
Fresh availability and a strict two-entry independent report certified both
(MAL 145 and 9493), with no previously verified row rerun. Frozen source trees
and prior passed probes remain unchanged.

A separate exact-hash preflight checked 13 other unresolved rows: all 13 had
fresh peers and raw metadata, but none passed selected-file identity proof.
Catalog binding and a narrow single-video movie check did not safely improve
the result. A general exact-hash catalog-bound, sole-video OVA/ONA selection
and runtime-mapping fix then verified one of them, Junk Boy, in a fresh strict
run. The remaining 12 stayed unresolved. Two other movie files and a later
17-row raw-backed cohort lacked fresh positive peer evidence, so none was
promoted from those checks.

An offline scan of 168 raw-metadata candidate pairs from 77 additional
no-seeder targets found two exact selected-file proofs. Fresh tracker receipts
measured 4 and 6 peers for Kurogane Communication (MAL 1660) and Takahashi
Rumiko Gekijou (MAL 2486). A strict two-entry report on frozen source v11
verified both selected files and runtime mappings; reconciliation changed only
those two rows. The other candidate pairs remained ambiguous or contradicted.

The current ownership code then underwent faulty-only strict reruns of 21
earlier verified selections whose runtime mappings were explicitly unproven;
all 21 passed selected-file and runtime mapping checks on frozen source v11.
A general requested-episode fix resolved one more false collision where an
alternative absolute episode number had been mistaken for a second requested
file; MAL 1152 passed its own strict v12 check. Mapping-only reconciliation
added 22 runtime proofs without changing any selection status or the original
independent selection reports. At that stage 354 mapping warnings remained;
the later, separately sealed mapping overlays and current partition are
described above.

The 25 September mapping-gap refresh checked all 67 remaining verified
selections without runtime mapping. Forty-seven selected hashes had fresh
positive tracker measurements, but only three had exact selected-file and
worker continuity sufficient for a mapping-only overlay: MAL 9926, 2044 and
53132. The other live per-file ambiguities had no safe catalog ownership
proof. Selection statuses stayed unchanged. A separate audit of 245 unresolved
movie delivery-cap rows found 20 with newly safe retained file evidence and
fresh live tracker measurements. Those 20 and one live pending saved pass
(MAL 35982) underwent a sealed, current-source 21-ID strict run. All 21
independent verdicts were verified with selected file and runtime mapping
proof. Two winning hashes, for MAL 35982 and 39486, differed from the
preflight candidates; their actual selected raw torrents, files and live
source measurements were checked before reconciliation. The guarded overlay
changed only those 21 rows, preserved earlier diagnostics, and left all
`currentSourceCertified` flags false. Its report SHA-256 is
`094d04bf16b70ce3bd7cd2a7f8883cd43d435cabaac439616f271da2cdd9f734`.

A fresh tracker preflight of 163 other exact-hash unresolved candidates with
retained raw torrents and file/worker proof measured no live swarms: 39 zero
and 124 unknown. A known-live control returned one seeder, so that cohort has
no safe strict-rerun shortlist now. The sealed report SHA-256 is
`141e4e751788689180b96aeb50959ab551a6be8db6fd395188de7271c6727528`.
The separate 15-row pending-pass audit found 18 live alternate hashes. Fourteen
exact raw torrents were recovered; five safe, size-allowed releases covered
four MAL IDs. A strict four-ID run verified MAL 433, 17269 and 50789, while
MAL 31765 remained pending after the six-attempt picker cap. The guarded
overlay promoted only those three and recorded the fourth failed check.

MAL 31765 exposed two general issues: bare parent-TV episodes were consuming
movie delivery attempts, and `Movie 01 (Subtitle)` was not recognized as the
film's own literal title. The picker now excludes the wrong episodic parent
releases, and the verifier recognizes the numbered-film heading only when its
complete normalized title equals an unshared catalog movie alias. Wrong
subtitles, wrong selected films and parent-TV episodes remain unverified.
The actual first release's retained raw torrent changed from ambiguous to
verified in a frozen/current A/B. The full test suite passed; a fresh one-ID
strict run on clean source `36668622b7966f8debaf03411419e78f3b6bd4a1`
selected that same hash on its first attempt with 20 measured seeders and
verified the exact film file and runtime mapping. Its report SHA-256 is
`73c78f229f2b385a418703a9ee5c3573c9efe75781544550071b60dd73b95c29`.
Only MAL 31765 was promoted in the final overlay; the prior failed check
remains in history and no completed-download certificate is claimed.

The next faulty-only pass corrected two more general identity gaps. DTS-HD MA
inside a technical release bracket no longer creates a false second title; an
exact-hash AnimeTosho AniDB episode ID can now establish an unnumbered OVA
file only when the catalog and raw torrent agree on the sole video path and
size. The episode ID survives the runtime proof boundary, allowing the worker
to map that exact file. Wrong episode IDs, other files, multi-video packs and
wrong-work labels remain non-verifying. A sealed A/B changed the retained
Lovely Complex file from ambiguous to verified, while a fresh tracker found
one seeder. Strict current-source reports verified Lovely Complex (MAL 2034)
and Nijiiro Days OVA (MAL 33181); Nijiiro alone was rerun after the runtime
proof fix. The reports are SHA-256
`052e30f6591e255a00b03b5587865a28134507cdc447e72fbb44e4f6ad60d85f`
and `cf0260034fe0aee32a9fa81fb5eafce4541c88b4e0008fd57150d41fa21ec8ea`.
Guarded reconciliation promoted exactly those two entries. The new 10,000-row
ledger SHA-256 is
`d46ff3a229021e0a04ad1fd5ce24867345553668bef9e877ecd38a0ac6c769e8`:
3,821 verified retained, 4,150 unproven, 1,357 no-selection, 10 pending,
345 unmapped and 317 excluded. All `currentSourceCertified` flags remain false;
these are report-time selections and runtime mappings, not completed downloads.

A further high-rank faulty-match pass found that some scene filenames repeat
the exact anime title after `S01E01` before their codec tags. The verifier now
recognizes that repetition only with exact source work ownership, a matching
pre-episode title and a wholly technical remainder; wrong-work suffixes stay
unverified. Uzaki-chan Wants to Hang Out! (MAL 41226, rank 484) changed from
ambiguous to verified in a frozen/current A/B on the same raw torrent; a fresh
tracker receipt measured 16 seeders. Its one-ID strict current-source report
selected that hash and verified the file and worker mapping with no issues.
Report SHA-256 is
`5354d2ac1581655ed407641fa0f85b1844c2b2a5dea1eb222b9bd210bc416e7d`.
The guarded ledger overlay promoted only that row. Its 10,000-row ledger
SHA-256 is
`39186f55ac2307b2a14eec40224bee9d2de9c65f167c904bf4862697a920f5d5`:
3,822 verified retained, 4,150 unproven, 1,356 no-selection, 10 pending,
345 unmapped and 317 excluded. The full universe is still not certified.

A read-only audit of the remaining 5,507 unproven/no-selection rows found
1,819 `over_size`, 1,782 `no_seeders` and 1,004 six-attempt-cap stops.
Eighty-eight cap stops lie in the top 1,000 ranks; 50 lack at least one
retained candidate manifest, so raising the cap alone would not establish
correct matches. The sealed cohort report SHA-256 is
`e768a6a1bf694620db2208f1543f22e8a8402612f425e0a06d7ef30ff386439a`.
Tsukihime had no verified winner in the frozen TV sample, but merged source
provenance does not prove it is safe to drop. The existing overlapped extended
search is the supported latency improvement without a source-coverage claim.

The pending-pass audit exposed a tracker routing gap: Nyaa-only scrapes could
leave Sukebei swarms unknown. The picker, runtime bridge and strict transport
now carry the source to a separately versioned, allowlisted Sukebei scrape;
archived Nyaa v1 receipts remain valid. A fresh Sukebei response found 19
seeders for Princess Lover! OVA (MAL 8918). Its one-ID strict run selected the
same hash and verified the selected torrent file, but the runtime worker
could not prove unique extra ownership without a catalog relation. It stays
pending. That strict report SHA-256 is
`a6637c6879303f7cab4c00f01537d64f0ac4a5228ffa3462c5055c2869dd8344`;
the latest guarded 10,000-row ledger remains the one above.

The next cap-focused audit examined 88 unresolved entries in the top 1,000
whose replay stopped after six delivery attempts. Fifty lacked at least one
retained manifest. A bounded exact-hash recovery acquired 74 raw torrents for
30 previously unexamined rows and found six safe file/runtime candidates.
Fresh tracker checks found two live candidates. Strict current-source replay
verified the selected files and runtime episode mappings for *5 Centimeters
per Second* (MAL 1689) and *Sailor Moon* (MAL 530). The strict report SHA-256
is `4e98aca577a88f2aebd33d250cb461ba097c4e6f54fdad78b6e6c7348144c323`.
The guarded 10,000-row ledger SHA-256 is
`8a9963b3a265d0029f1a5441d4861eab2c72cee147eb7ad5118dc3b8e1ac326d`:
3,824 verified retained, 4,150 unproven, 1,354 no-selection, 10 pending,
345 unmapped and 317 excluded. No full-catalog or completed-download
certificate follows from this targeted result. The remaining missing-metadata
attempts include direct URLs returning 404, fetch failures, untrusted
redirects, and rows with no trusted direct URL; they stay unresolved.

The companion complete-manifest cap audit found a narrower first-season
verifier gap: an exact-hash AniTosho work and episode receipt named the sole
video file for *My Girlfriend Is Shobitch* (MAL 35712), but its seasonless
`- 01` filename remained ambiguous. The verifier now accepts this pattern
only when the candidate title, torrent name and sole selected file are
identical, the trusted catalog AID/EID and file path/size match, the requested
mapped episode is one, and no other conflict or uncertainty exists. A raw
torrent A/B changed two real attempts to verified while eight wrong-work,
wrong-episode, wrong-season and mapping mutations stayed unverified. The
fresh one-ID strict report selected one of those exact hashes, verified its
file, availability and runtime mapping, and had no issues. Report SHA-256 is
`73cb8d28587bfcc4970b242f865381e99bd17f474a8f7f00f8065b3ce9301730`.
Guarded reconciliation promoted only MAL 35712. The latest 10,000-row ledger
SHA-256 is `d19b4712a8cda60e2ad3efb5aae2bb2d150f7e4be636863d5bbe0416d001d0`:
3,825 verified retained, 4,150 unproven, 1,353 no-selection, 10 pending,
345 unmapped and 317 excluded. The full catalog remains uncertified.

The next size-band audit found 1,819 unresolved `over_size_band` rows, including
27 in the top 1,000. All 220 measured size rejections in the retained sample
were whole TV packs; this does not justify raising the size limit globally.
Strict current-source replay did find a safe exact S1E01 file for *Gantz*
(MAL 384) within a larger pack. Its exact hash had two freshly measured
seeders, and independent file verification and runtime mapping both passed.
The strict report SHA-256 is
`212c6e3360aed29c0bcf75b0cba57ade64f3ced8ba83d22621db277cb7e55c30`.
Guarded reconciliation promoted only MAL 384. The latest 10,000-row ledger
SHA-256 is `1b54cfca0cc3912f8f56004c8d8d70152b8c105ec365746ce9dad674e0b9e7ae`:
3,826 verified retained, 4,150 unproven, 1,352 no-selection, 10 pending,
345 unmapped and 317 excluded. These are retained selection and runtime
proofs, not completed-download certificates.

The `no_seeders` terminal label is not an accurate cohort description on its
own. Of 1,787 unresolved rows with that stop label, 1,415 had selected a
release and 1,374 had retained delivery attempts. In a fresh exact-hash
tracker sample of 23 top-1,000 candidates, three were live and 20 measured
zero. A live *Itazura na Kiss* candidate still failed strict file verification
because its filename has two leading group brackets. That rare syntax occurs
in only six of 997 accessible top-1,000 basenames, so a blanket rule to ignore
the second bracket would be unsafe. The diagnostic report SHA-256 is
`f62dc540de27177c5447d5fe1309539ecc49b54a55faa1c3744ef8f3b09fb34a`.

Fresh tracker reads for 16 top-1,000 `verified_delivery_availability_unknown`
rows returned no usable swarm measurements. They remain unknown, not dead or
certified; the diagnostic report SHA-256 is
`21d52acb2f2758888fbfcd2204ceedfe2a14f10dd2aa3d77f55cefd5636b3513`.

The file parser now recognizes four-digit zero-padded episode numbers only
when they have a clear episode anchor. On the retained 123-video *Detective
Conan* pack, the frozen raw-torrent A/B changed episode 1, 2 and 123 from no
selection to exactly their respective files; episode 124 and wrong season,
year, resolution, OVA and episode-zero controls stayed unselected. The A/B
SHA-256 is `96c1733ac0e42309446ba6e5153f4d733303e1c60bc2023ef53d0b89823c59a9`.
The fresh one-ID strict report for MAL 235 verified episode 0001, its exact
file, runtime mapping and a freshly measured seeder, with no issues. Its
SHA-256 is `02563a73bb68d32ff199ea446ee5f34bde17ca1b9581e7527cf06f43ee891b07`.
Guarded reconciliation promoted only that row; the intermediate 10,000-row
ledger SHA-256 is `5e85eef5f4f5bd48a308d6d5d464f381dd657575f39e2271a9fa28e6e5e74310`.

An ONA audit found 875 ONA rows, of which 643 remain unresolved or pending;
362 have extra-identity blockers and 301 of those describe multiple episodes.
The verifier and delivery planner now treat a multi-episode ONA without a
frozen parent association as a primary numbered series. Single-episode and
parent-bound ONAs retain the stricter extra checks. On retained *BNA* raw
torrents, two numbered releases changed from ambiguous to verified file and
runtime mappings; a release whose basename supplied only `S01E01-Runaway
Raccoon` stayed ambiguous.
The runtime worker also now requires verifier proof before a serialized ONA
file can mark the target complete; a wrong sibling episode cannot inherit a
filename-only mapping. The fresh strict one-ID MAL 40060 report verified
the selected file, runtime mapping and measured availability with no issues;
its SHA-256 is `53635c01ed84041407df269a21af85e9b1b065843d9d00f683dcb5f8424e7d6e`.
Guarded reconciliation promoted only BNA. The latest 10,000-row ledger
SHA-256 is `49c3d5c039e13b9d80736cc3dc4b89f3a4301c85bb51257cb8175e70e1112708`:
3,828 verified retained, 4,149 unproven, 1,351 no-selection, 10 pending,
345 unmapped and 317 excluded. The full catalog is still uncertified.
The final source passed `pnpm test`, `pnpm test:tv-remediation`, the Electron
production web build, and `git diff --check`.

The next targeted pass used a stricter final verifier snapshot. On five
multi-episode ONAs (*Baki: Dai Raitaisai-hen*, *DanMachi V*, *Aggretsuko*,
*Eve no Jikan*, and *Immortal King S2*), a fresh five-ID strict run verified
five selected files, five exact-hash availability checks, and five runtime
mappings with no integrity issues or whole-pack fallback. Its report SHA-256
is `f45b11aeb7282d0a5e1619cebe6ff32e946629b987a004e003531595079c6c02`.
The raw A/B still rejected the higher-ranked JoJo and Baki sibling/part
cases whose retained releases lack adequate work or season evidence.

The same final source handles a variable second encoder-group bracket only
when the exact torrent's files establish that position as a versioned group
slot and an independent catalog binding identifies the work. For *Itazura na
Kiss* (MAL 3731), the retained raw torrent changed from ambiguous to verified
for its sole requested Ep01 file. Wrong work, sibling, episode, one-file and
unsupported second-bracket controls stayed unverified. The strict report
SHA-256 is `0ddd6e4ce6426a83bf29d08d04ce6740923db67ff08bab3e475e11087e81d360`;
its selected file, runtime mapping and 19 freshly measured seeders passed.
The verifier also removed a circular bracket exemption that could have
accepted an unexplained `[Other-Work-2]` label.

For top-ranked *Horimiya* (MAL 42897, rank 75), both previously missing
exact-hash manifests were recovered. One measured zero seeders. The other
measured one seeder and initially remained ambiguous because its release
did not state a season. An exact-hash AniTosho catalog receipt bound the
release to the target work; the final-source one-ID strict run verified its
episode-one file and runtime mapping. Its report SHA-256 is
`6bf2ffb3db15b220fc75fd786bbbffaed8bfd95cf4b3647e34cecc5ccab590df`.

Of ten legacy saved passes awaiting independent proof, only *Meitantei Conan
vs. Kaitou Kid* (MAL 57441) passed final-source strict replay with its exact
previous hash, file index, path and size unchanged, one measured seeder, and
a verified runtime mapping. Its report SHA-256 is
`ff0aaaa1298dff098508e315f84174bddcc90861cdde415a1ae0096a9bdb9c3a`.
The other nine remain pending due to zero or unknown availability, unresolved
extra identity, or no safe selection. The sealed pending-ten assessment
SHA-256 is `6c88b84153092868112f0c20add075a15c851c711390e32a0dcc88d60e5ab69f`.

Guarded reconciliation promoted exactly these eight rows from the 3,828-row
parent. The intermediate 10,000-row ledger SHA-256 was
`04365c5d57c37696eff6f71f55609cb62423595c4457442b8202be4a48f64ada`:
3,836 verified retained, 4,144 unproven, 1,349 no-selection, nine saved
pending, 345 unmapped and 317 excluded. All current-source catalog-wide and
completed-download certificates remain unproven.

A follow-up regression check found that removing the older circular bracket
exemption initially made 127 prior retained raw-manifest proofs ambiguous.
The final verifier restored 115 through exact-catalog-bound, independently
witnessed release-group or technical labels, while keeping unsupported
`[Other-Work-2]` and candidate-only brackets unproven. The final comparison
covered 1,596 replayable catalog-bound rows and found no new demotions from
the preceding stricter snapshot; 12 historical selections remained ambiguous
under final source. The raw-manifest regression summary SHA-256 is
`ec6122016067b3ec62b0603b0caddc9394b3d332bb517533b67499acd9985a28`.

One strict final-source replay reran exactly the eight recent promotions and
verified all eight selected files, live availability and runtime mappings;
the report SHA-256 is
`9caf4f628c592e356890ebc3f87383dd80bac0ff4815218547a166024d0deba4`.
The 12 historical bracket disputes then received their own strict targeted
run, SHA-256 `8ee32f64e79ce4b7019e2d47d79a2837f184285c2e2eab338260963987575c05`.
Eight obtained an independently verified current selection; exact file
continuity with their historical selections could not be proven. Four had no safe
current selection and returned to unproven: *Saint Seiya* (MAL 1254),
*Change!! Getter Robo* (MAL 978), and both *Moonlight Mile* seasons
(MAL 1941 and 2929). Their historical proofs remain preserved as disputed
evidence. The guarded latest 10,000-row ledger SHA-256 is
`78dc8f1c5c53a73862795bbd973b0bab46f6e63baca073ae271943a356b360be`:
3,832 verified retained, 4,148 unproven, 1,349 no-selection, nine saved
pending, 345 unmapped and 317 excluded. No row claims full current-source
or completed-download certification.
The final verifier source passed `pnpm test`, `pnpm test:tv-remediation`,
the Electron production web build, and `git diff --check`.

On 2026-09-25, a receipt-pinned mapping refresh checked the highest-ranked
unmapped MAL rows 27821, 38414 and 53273 against direct AniList `idMal`
and ani.zip responses. None had an exact AniList identity. An exhaustive
direct-ID check of all 345 unmapped rows found one mapping, MAL 60597 to
AniList 199353, but AniList still marks it unreleased, so it is not eligible
for release certification. The fresh priority receipt SHA-256 is
`a67dd3580713117e0a63fe5ce80772fba5c8b903ba620f859fd8dfc56872e5db`.
No title-only parent-work substitution or ledger promotion was made.

The next bounded top-1,000 TV review inspected 119 cached exact attempted
manifests from 39 no-selection MAL rows. Pokémon (MAL 527) had the sole
catalog-bound episode-one file proof, but its fresh validated tracker
availability was unknown. Dr. Stone: Stone Wars (MAL 40852) had seven
seeders and a selected episode-one file, but its catalog reference identified
the wrong work. Monogatari Series: Second Season (MAL 17074) had one seeder
but no proven season and no selected file. All remain unresolved. The offline
audit SHA-256 is `b52a89533b67e93a78893369d539e01d71f22c255337085ad03857b0396eb319`;
the Pokémon tracker report SHA-256 is
`4709c63f48f22cd35d14f0231cb45ac352351a5e53eb44d125564a6d978a355a`.

The nine saved-gate passes were refreshed only at their exact selected hashes.
Eight measured zero seeders. Princess Lover! OVA (MAL 8918) measured 20
Sukebei seeders and has a verified selected file, but the prior strict run
could not prove that the extra uniquely belongs to the OVA. It remains
pending. The sealed pending-nine report SHA-256 is
`2fef6f7593a01be8836ef5ba49825452f9628aad1c54db847b5edc798a450b90`.

Of the unproven rows, 122 have file/manifest proof but lack live
availability. A bounded fresh scrape of 12 higher-ranked exact hashes
returned no tracker counts. Eureka Seven Hi-Evolution 1 (MAL 35134) had a
plausible historical listing but its fresh exact-hash scrape measured zero
seeders. Previously green-looking movie and related-series cases include
selected TV episodes or unresolved extra ownership and remain disputed. The
sealed cohort audit SHA-256 is
`9998d9c0833ef3fa900c61e416df1564ae946b3a2bb4bd24d2d3ba7de55cb5cf`.
No 2026-09-25 diagnostic produced a defensible new ledger promotion.

A fresh mixed tracker request put twelve availability-only hashes and the
Pokémon hash alongside a known-live control. The same valid HTTP 200 response
reported one seeder for the control but omitted all thirteen disputed hashes.
Omission means unknown availability, not zero seeders. The raw receipt SHA-256
is `5e9ee8e9ac46396116f91b851e58e4b47fed9a7950fa3a8f0f48fa9f19931418`;
the seeder-scrape self-test now covers empty and partially populated tracker
responses.

The verifier now reports selected-file extra-identity uncertainty only when a
video file was actually selected. A narrowly source-bound `SPECIAL` title may
also establish extra identity when the exact catalog work/hash binding and an
unshared literal target alias independently support it. It does not change
the catalog requirement for runtime extra ownership. The saved-manifest A/B
compared 2,269 affected and retained rows, including 5,427 cached exact
manifests: zero verdict transitions, zero retained regressions, and 1,814
misleading warnings removed. No row gained a new certificate. The sealed A/B
report SHA-256 is
`f6c41e98621d288c43bafa758c5ca40a3893ab1262edd278e85a94b7af349c5b`.
Princess Lover! OVA (MAL 8918) remains pending: its file is verified and
live, but its AniZip target lacks an AniDB ID, the exact hash has no AniTosho
catalog match, and production has no authoritative global alias-collision
evidence to prove unique runtime ownership by filename alone.
This source change passed `pnpm test`, `pnpm test:tv-remediation`, the
Electron production web build, and `git diff --check` on 2026-09-25. The
latest ledger remains byte-identical at SHA-256
`78dc8f1c5c53a73862795bbd973b0bab46f6e63baca073ae271943a356b360be`.

After that diagnostic, the movie file selector gained a narrow recovery for a
multi-video torrent with dedicated MENU/PV/bonus directories: only when one
remaining main video independently passes the full manifest verifier is it
selected. A saved-manifest A/B covered 217 attempts, including 61 retained
movie controls and 40 wrong-work/sibling controls. It changed two outcomes,
caused no retained demotion, and promoted no wrong-work control; its SHA-256 is
`75104181069ca90f5dfd52a8a664d397a267337bb528c7cf85f7265c84666819`.
The four-ID strict current-source report, SHA-256
`ba6dd03c36193099888cd67707ee4b3c2978091adc864c5025f57a0d78489043`,
verified selected file, fresh availability and runtime mapping for three
previously faulty entries plus one retained control. The source READY SHA-256
is `2008e3f9a61154607eab061f130f3667a78a52b392f7909b602b65e84bf0d434`.
Guarded reconciliation changed exactly MAL 33674 (*No Game No Life: Zero*),
37987 (*Violet Evergarden Movie*) and 16762 (*Mirai Nikki: Redial*); the
control and all other rows were byte-identical. The new 10,000-row ledger is
`full-mal-ledger-after-no-files-three-v1.json`, SHA-256
`5d464d8376a91964526d61633a005c9d2f6b121995b53d83c5a14d1e5e67d76e`:
3,835 retained historical proofs, 4,145 unproven, 1,349 no-selection, nine
saved pending, 345 unmapped and 317 excluded. All remain point-in-time
evidence; no full current-source or completed-download certificate is claimed.

Separately, an exact raw-torrent/announced-tracker UDP scrape of 72
availability-only rows measured 49 positive seeder counts and 23 zero on
opentrackr, with a live and random-negative control in every batch. Its
report SHA-256 is
`d75a6c624dd2039d3f1efa99d0f2a56c8ddef2b4078b6be08ae1468afc2511e1`.
These observations are availability-only, not work/file/runtime certificates.
## Allowlisted tracker fallback and 49-row strict replay (2026-09-25)

The current-source inspection path now accepts a bounded UDP scrape only for
the fixed opentrackr endpoint when the selected exact-hash raw torrent itself
announces that endpoint. The independent reporter replays the raw connect and
scrape packets against the saved torrent bytes; a zero response from that
alternate tracker remains unknown rather than declaring the whole swarm dead.
Positive availability alone still cannot establish work identity or a selected
file.

The sealed 791-file source snapshot `source-opentrackr-positive49-v1/READY.json`
has SHA-256 `a6f0e47a1e3889c582985c499d629620fdfbcd4d9b02f214dcfee98d8f9651f5`
and HEAD `8a62a26c87ea80a5551e89a312c96554ba1693f4`. The targeted strict
report `opentrackr-positive49-strict-v1-report.json` has SHA-256
`27ab25de6c551c5377ef784316d975942899b047543596ac577ea8e144923003`:
49/49 selected-file and runtime mappings verified, 49/49 selected availability
verified, no integrity issues, and `strictReady=true`. Forty-seven selected
the exact hashes from the earlier UDP-positive diagnostic and carried fresh
v3 raw UDP receipts. Two selected different releases with positive source
seeder counts; the report independently verified their selected files.

Guarded reconciliation changed exactly those 49 previously unproven MAL rows
and no others. The new 10,000-row ledger
`full-mal-ledger-after-opentrackr-positive49-v1.json` has SHA-256
`ded356bb692605ad6c3bc1dbc61b3726f2b6b10623ac146ed6d662f8f49eb38f`:
3,884 retained historical selection/file proofs, 4,096 unproven, 1,349
no-selection, nine saved pending, 345 unmapped, and 317 excluded. These are
point-in-time proofs, not completed-download or whole-catalog certificates.
An independent saved-evidence review recomputed all 49 raw torrent and info
hashes, checked selected index/path/length and safety, and found no suspected
wrong-work or wrong-file promotion. Its row-level diagnostic SHA-256 is
`405eed91fcda7d9c680c290ccb526d546d214f6801e41753fc484cf616a2c845`.

The remaining-availability audit recovered an exact raw torrent for MAL 8536
*Fortune Arterial: Akai Yakusoku*. Two fresh opentrackr scrapes measured two
seeders with a positive live control and zero random negative. A separate
sealed one-ID strict report (SHA-256
`ac846add040dffef40499208bcc795b05563e57f40c34696e1c9b79ffbf3bd60`)
then selected the same exact hash and one episode-1 file, verified runtime
mapping and safety, and recorded no integrity issues. Guarded reconciliation
changed only MAL 8536. The latest 10,000-row ledger
`full-mal-ledger-after-availability8536-v1.json` has SHA-256
`ffe20dcb610ff70c8366d5afdf1e2a857d6d73b36abfd0dce6b6000ce22efc52`:
3,885 retained historical proofs, 4,095 unproven, 1,349 no-selection, nine
saved pending, 345 unmapped, and 317 excluded. Fifty of the original 122
availability-only rows have now passed strict verification. None of these
results proves completed media download.

## Seventh-attempt and lower-rank targeted continuation (2026-09-25)

The versioned seventh distinct-hash AutoGrab attempt received a full test and
Electron build before its first sealed run. That run exposed a strict reporter
error: post-cascade retry tracker receipts were incorrectly required to occur
inside the already closed cascade transport trace. The corrected reporter
validates each raw retry receipt in delivery replay and passed 219 selftest
assertions, including forged-receipt rejection. Guarded per-row reconciliation
from the first reports promoted only four clean top-1,000 faults and MAL 3420;
their globally not-ready reports never certified the trace-fault rows. A new
sealed targeted report (SHA-256
`09ec3ffac91731f9f76de1c4148a4dc36f50548a1d80beef6e27097f4668136c`)
verified all seven previously trace-affected promising faults and three
retained controls, with `strictReady=true`. Those seven were promoted.

The first 600 lower-ranked six-attempt-cap faults produced 41 exact-hash
offline identity/file matches with fresh positive availability. The strict
report (SHA-256
`31602b75925ac15d4db2132fbbae9fb4691b9227cf5743af0660294a8648c22e`)
verified 34 of those 41 and all four retained controls, leaving seven
no-selections. An extra movie size-band candidate, MAL 464, also remained
unselected. Guarded reconciliation promoted exactly the 34 verified faults.
A separate five-ID saved-pending report (SHA-256
`fb76085ffb8a8b8e5877bc34a81a3afacf880c955f9fc9ddd361b974956ad864`)
verified and promoted MAL 36198. MAL 8918's file and availability passed,
but its OVA runtime ownership lacks hash-bound catalog proof and remains
pending. None of these proofs establishes completed media transfer.

The current 10,000-unique-MAL-row ledger
`full-mal-ledger-after-pending9-live1-v1.json` has SHA-256
`64f5dfc9b7ef4a42343affe1779569ab3ee55e06d5082adc25db791949336f7b`:
3,932 retained historical selection/file proofs, 4,071 unproven, 1,327
no-selection, eight saved pending, 345 unmapped, and 317 excluded. Compared
with the preceding MAL8536 ledger, exactly 47 previously unresolved rows
changed to retained evidence and the other rows' statuses did not change.
The top 1,000 have 877 retained, 71 unproven, 48 no-selection, three unmapped,
and one excluded. These remain point-in-time selected-file and runtime proofs,
not current-source certification of every row or completed-download proof.

The completed 913-row lower-ranked attempt-cap triage yielded 53 distinct
offline-safe saved picks with fresh positive availability. After the 34
first-cohort promotions, a narrow season-pack size fix and exact-hash
movie/special ownership lookup passed full tests, adversarial controls, and
Electron build. Their new sealed 24-ID strict report (SHA-256
`dfb8c8758ac1349b14d61dc1078eb47d7297ee12c6077642b3d09a81f356d9a8`)
passed four retained controls and promoted 15 additional faulty rows through
guarded reconciliation. Three selected rows remain unproven for runtime file
mapping, and the wrong-season and wrong-episode negatives stayed unselected.
The cumulative 53 capped saved picks now stand at 48 retained, four unproven,
and one no-selection.

The latest 10,000-row ledger `full-mal-ledger-after-next-capped-pack-v1.json`
has SHA-256
`7845bae7ee1a6c88e5984d5d69106f309612447276aac3f278ce8f1169ab9c99`:
3,947 retained historical selection/file proofs, 4,063 unproven, 1,320
no-selection, eight saved pending, 345 unmapped, and 317 excluded. Exactly
15 statuses changed from the preceding ledger; all 10,000 MAL IDs remain
unique. The top 1,000 have 878 retained, 71 unproven, 47 no-selection,
three unmapped, and one excluded. The retained status still does not prove a
completed download or current-source validity of every row.

A subsequent seven-ID sealed strict report (SHA-256
`f6005c57c233dd664a946621376970fa336e0ea6a469f9b472299e8c2a0ba51e`)
tested two exact-hash positives from the first 100 high-ranked missing-raw
size-band rows, two positives from the capped no-next diagnostic, and three
retained controls. It passed all controls and promoted MAL 47162, MAL 9117,
and MAL 1583 through guarded reconciliation. MAL 32323's selected file and
availability passed, but its runtime mapping remains unproven. The new
10,000-unique-MAL-row ledger `full-mal-ledger-after-oversize-nonext4-v1.json`
has SHA-256
`e48cd008313cde0e8eb8031af53a7cdf3bd677c48ba7cd256ed530192c0f2796`:
3,950 retained historical proofs, 4,062 unproven, 1,318 no-selection, eight
saved pending, 345 unmapped, and 317 excluded. Exactly three statuses changed
from the preceding ledger; the top-1,000 distribution is unchanged.
