# Completed MAL sweep: analysis and repair plan — 2026-09-09

The sweep traversed every mapped target. It did not resolve every case. The retained checkpoint evidence yields **3,501 passing the saved certification gates, 4,992 unproven, 845 failed, and 317 skipped**. The principal problem is incomplete coverage and proof, especially for OVAs and specials. These data do not establish 845 wrong downloads.

## Scope and confidence

- Source universe: 10,000 MAL entries ordered by membership; 345 unmapped entries remain outside the 9,655-target replay.
- Union: 638 hash-pinned original checkpoints plus 9,017 recovery checkpoints, no duplicate IDs, every library target present.
- Checked: continuation receipt SHA-256 against the recovery manifest; original manifest SHA-256; both library files against their seals; inherited checkpoint SHA-256; every row's run-manifest fingerprint. Each analyzed row is also hash-recorded in the diagnostic ledger.
- Classifications use the frozen recovery checkout's gate classifier. This is an inventory of saved verdicts, not the full independent report that re-decodes raw torrent/source evidence and replays proof. A combined report still needs to handle the two source revisions explicitly.
- Workload: episode one, synthetic planning/progress-zero state, all catalog formats including adult titles. This does not test every episode, real queue scheduling, audiovisual identity, or completed playback.
- The frozen run used file verifier strict-file-v17. Working-checkout filename/folder changes documented as v19 were intentionally not inserted into the running baseline. Replaying current code can improve results without repeating live discovery, but must be labeled separately.

## Results

| Outcome | Entries | Share of 9,338 non-skipped targets |
|---|---:|---:|
| Saved certification gates passed | 3,501 | 37.49% |
| Unproven | 4,992 | 53.46% |
| Failed | 845 | 9.05% |

Skipped: 209 not yet released, 104 music, 4 cancelled. Internal runner statuses instead show 3,658 ok, 4,242 miss, and 1,438 source-failure checkpoints. These are different stages: an ok row can lack measured seeder evidence, and a miss can contain inconclusive candidate inspections.

All **845 failed rows have no successful final selection**. They are failures to obtain an acceptable delivery under the configured policy, not saved final selections that the gates subsequently marked as wrong. This also does not prove zero false positives; that requires independent labels and evidence replay.

The runner finished with **8,217 terminal rows and 1,438 deferred rows**, returning an unresolved-work condition. The watchdog marked COMPLETE from file count. Its meaning is “traversal finished,” not “everything settled.”

| Format | Non-skipped | Gates passed | Pass coverage | Unproven | Failed |
|---|---:|---:|---:|---:|---:|
| TV | 3732 | 2591 | 69.43% | 908 | 233 |
| OVA | 2161 | 150 | 6.94% | 1746 | 265 |
| MOVIE | 1242 | 304 | 24.48% | 786 | 152 |
| SPECIAL | 894 | 7 | 0.78% | 832 | 55 |
| ONA | 862 | 204 | 23.67% | 568 | 90 |
| TV_SHORT | 447 | 245 | 54.81% | 152 | 50 |

The first 100 mapped entries passed 97/100, the first 500 passed 431/500, and the first 1,000 passed 816/999 non-skipped. Popular-title performance is substantially better than full-catalog performance. The all-format aggregate hides a severe OVA/special gap.

## Failure and uncertainty inventory

Terminal reasons across all 5,837 failed/unproven entries:

| Final stop | Entries | Interpretation |
|---|---:|---|
| no_seeders | 1,899 | Remaining candidates could not satisfy seeder policy; may follow prior identity rejections |
| source_failure_retryable | 1,438 | Source-health rule prevented a terminal classification |
| over_size_band | 1,393 | Remaining acceptable candidates exceeded the configured size ceiling |
| delivery_attempt_limit | 471 | Bounded fallback stopped after candidate inspections |
| candidate_pool_exhausted | 176 | No remaining candidate survived inspection |
| no_match | 167 | No candidate matched under the final picker state |
| verified_delivery, seeder proof missing | 157 | Files verified, but operational finality remains unproven |
| Other stops | 136 | Episode/season/sibling/policy and other refusals |

The 845 failed rows specifically end with over_size_band 476, no_seeders 280, no_match 36, delivery_attempt_limit 33, and other reasons 20. These stop reasons are not sufficient root-cause labels: Hataraku Saibou, for example, has identity rejections before its size stop.

Candidate-level evidence flags appear in overlapping groups, each counted once per entry. They cannot be summed as distinct recoverable titles:

- Selected file identity/episode unproven: 2,421.
- Bracketed candidate title identity unproven: 2,281.
- No selected files: 2,149.
- Manifest work context unproven: 2,098.
- Extra identity unproven on selected files: 1,999.
- Extra parent season unproven on candidates: 1,618.
- Selected-file parent path identity unproven: 828.
- Missing explicit release season on candidates: 613.
- Manifest unavailable: 507.
- Catalog reference says wrong work: 487. Some will be correct refusals of a neighboring work; do not waive this conflict wholesale.

For source failures, 993 entries include Tsukihime HTTP 404, 677 TokyoTosho timeout, 342 TokyoTosho HTTP 522, 300 invalid TokyoTosho RSS, and 281 TokyoTosho HTTP 500. Groups overlap. The current source-health function makes any attempted-source failure invalidate the entry. A 404 needs endpoint-specific interpretation; it must not be blindly treated as either healthy emptiness or a retryable outage. There are 163 source-failure rows with a chosen candidate, but they lack the final selected-file verification block, so they cannot simply be promoted to passes.

## Prioritized plan

### 1. Correct reporting and source-health handling

Teach the combined report to resolve inherited evidence in its original directory and validate each source manifest. Show traversed, terminal, retryable, selected, file-verified, and live-availability-proven separately. Change the watchdog completion state to distinguish finished-with-deferred-work and inspect the runner exit code.

Audit the 993 Tsukihime 404 cases at their exact endpoints and fix the adapter or retire the broken route if appropriate. Add provider-level backoff/circuit breaking for persistent TokyoTosho failures, and avoid retrying every title against a known-broken endpoint. Preserve discovery incompleteness when an outage matters to a no-result claim. If an independently verified viable delivery already exists, record optional-source degradation separately from delivery correctness. Validate that distinction in both harness and report; do not rewrite historical probes.

Acceptance: source-health fixtures cover successful empty results, semantic 404, broken endpoint 404, malformed RSS, 5xx, and timeouts; targeted reruns settle provider-recoverable entries without certifying incomplete file evidence.

### 2. Replay existing general filename fixes on the full retained evidence

Run the separate file-selection benchmark against all retained attempts, including rejected candidates, under the current verifier. Measure precisely how much the existing folder, group suffix, bracket metadata, and numbered-basename fixes recover. Build independently reviewed expected file indexes/refusals for representative patterns. Keep the old 3,501 passes as a regression corpus and compare exact selected indexes, not just pass totals.

Examples: BLEACH stops after six unproven candidates with bracket/season flags; Ginsoukikou Ordian has a filename that independently verifies alias and episode but a parent-folder context that remains unproven. The previously documented BLEACH fix is a candidate improvement, not a changed historical result.

Acceptance: each relaxed naming rule passes appropriate positive cases and wrong-show, wrong-season, sibling, multi-season-pack, credits/trailer negatives. Report regressions and recovered entries separately.

### 3. Repair work identity and extras as a dedicated batch

Start with the OVA and SPECIAL cohorts. Distinguish standalone OVAs/ONAs from parent-associated extras. Establish the work identity from exact catalog IDs and hash-bound evidence, then map the requested episode/extra to actual file indexes. Support explicit S00/special numbering and known parent-season mappings without requiring a standalone work to invent a parent season. Use selected paths to resolve demonstrably narrow package-level ambiguities; a collection label alone cannot choose a sibling work.

Acceptance: independently labeled standalone works, parent extras, multiple specials in one pack, generic numbered files, and wrong-sibling traps. Report identity correctness and file-index correctness separately.

### 4. Audit selection policies and availability without turning them into identity rules

Trace the 1,393 size stops through earlier attempts. The existing picker already computes bytes per episode and adjusts for duration, so verify wrong pack counts, unknown counts, movie duration, and multi-season containers rather than assuming it compares whole-pack bytes directly. Use a separately labeled diagnostic with a broader size policy to measure policy loss; do not silently change user preferences.

For 1,899 seeder stops and the 157 file-verified entries, distinguish measured zero, missing measurements, scrape failure, and an actually unavailable swarm. Recheck availability only where necessary. Cached content identity remains reusable; liveness needs a fresh observation. Preserve zero/unknown distinctions.

Acceptance: explicitly measure policy-blocked coverage and live availability independently of matcher/file correctness. No passing entry gains an invented seeder count.

### 5. Improve bounded fallback after the preceding fixes

For 471 attempt-limit and 176 exhausted-pool cases, replay saved candidate ordering and manifests. Determine whether a valid candidate was present beyond the budget, whether near-duplicate failed candidates consumed it, or whether all retained choices were unsuitable. Use evidence caching and diversity of candidate attempts where supported; do not simply increase every timeout and attempt cap.

Acceptance: higher recovery on labeled retained pools, bounded inspection cost, and unchanged refusal of genuinely wrong works/files.

### 6. Validate a finite batch, then do one fresh integration run

Keep release selection and file selection as separate offline benchmarks. Select a reviewable development sample stratified by failure family and format, and a held-out sample not used to tune fixes. Replay the entire retained corpus offline after the batch. Requery only source/metadata/liveness-dependent cases. Once regressions are resolved and held-out precision/coverage are acceptable, freeze a new revision and run a fresh full integration benchmark once. Include later-episode and special-index tests outside this episode-one sweep.

The first implementation batch should be reporting/source health, current-verifier replay, and standalone/extras identity. Another full live benchmark now would repeat known problems and obscure which fix helped. Universal 100% acceptance is not a sensible acceptance criterion for unavailable, unmapped, policy-blocked, or insufficiently identified releases. Aim for high selection correctness plus explicit, measurable coverage and honest unresolved categories.

## Artifacts

- Combined per-entry diagnostics: .local/benchmark-analysis-2026-09-09/combined-diagnostics.json.
- Aggregated breakdown and examples: .local/benchmark-analysis-2026-09-09/breakdown.json.
- All 5,837 failed/unproven entries with paths and reason flags: .local/benchmark-analysis-2026-09-09/fix-ledger.csv.

This analysis made no matcher changes, did not rerun network discovery, and did not alter the frozen checkpoints.
