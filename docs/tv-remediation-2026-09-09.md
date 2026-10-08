# TV benchmark remediation — work record

Status (2026-09-24): the fresh TV sweep and corrected independent replay have finished. The replay covers all 3,869 TV targets with no structural integrity or replay mismatches; outcome counts remain 2,801 certified selections, 131 availability-unproven, 772 no-selection, 28 source-deferred, and 137 excluded. The report remains NOT READY. The original 1,141 unsuccessful TV targets reconcile to 236 fresh-run verifications, 755 no-selection and 150 unproven. The corrected replay is historical evidence, so its reconciliation does not issue new current-source certificates. See `completed-optimized-tv-reconciliation.json` under the remediation directory and [replay performance](benchmark-replay-performance-2026-09-24.md). The TV phase and full 10,000-entry objective still have unresolved coverage and availability work.

## Scope and reserved evaluation

The exact TV roster contains 3,869 targets: 2,591 passing historical gates, 908 unproven, 233 failed, and 137 skipped. TV_SHORT and other formats remain separate. The 1,141 original unsuccessful TV entries are the remediation ledger denominator.

The roster is `.local/tv-remediation-2026-09-09/corpus.json`. A 240-target holdout (160 historical passes, 49 unproven, 31 failed) was reserved before remediation across outcome, failure family, popularity, age, episode count, and naming patterns. Previously discussed example IDs were excluded from this holdout. Development has 3,492 non-skipped targets; 137 explicit skips are separate.

The pre-remediation dirty workspace was copied without resetting it into `.local/tv-remediation-2026-09-09/source-before/workspace`; source file hashes are retained beside it. Historical benchmark checkouts and evidence remain unchanged. New code/replays use separate snapshots and output filenames.

## Independently discovered historical wrong-file acceptance

Hidan no Aria (AniList 8630), requested episode 1, had a historically verified attempt selecting index 4:

`Aria the Scarlet Ammo - 05 - Butei Charter Article 1.mkv`

The independent filename label identifies episode 5. The correct episode-one file is index 0, `Aria the Scarlet Ammo - 01 - La Bambina.mkv`. A subtitle's final digit must never supersede the leading episode field. The repaired parser selects index 0 and the verifier rejects index 4. The conservative proof gate still requires catalog binding for this subtitle pattern; a separately fetched hash-bound catalog reference verifies index 0 without changing the original checkpoint.

This disproves treating every historical saved pass as semantically correct. A frozen-procedure replay establishes evidence/algorithm consistency, not audiovisual ground truth. The label correction is kept separately from historical counts.

Independent development labels and validation: `.local/tv-remediation-2026-09-09/independent-tv-labels-v2.json`, `scripts/tv-independent-labels-selftest.mjs`. Version 2 explicitly separates semantic file-index truth from proof availability; version 1 incorrectly expected full verification for Hidan without the supplementary catalog reference. Neither is an unbiased accuracy sample.

## First reserved evaluation: an unsupported adaptation identity

The frozen candidate-v2 was assessed on all 240 reserved targets. File-verified retained attempts increased from 181 to 183; targets with any verified attempt stayed at 171. All 160 historically passing targets retained their saved verified indexes. These procedural regression checks alone would have missed another wrong-show acceptance.

Before reading the new candidate outcomes, the original passing filenames were reviewed. AniList 136 requests the 1999 HUNTER×HUNTER (62 episodes), but its accepted Erai-raws torrent contains 148 episodes. A separately fetched exact-hash AnimeTosho receipt assigns `126b1ea7ede500822487e8f6616d7b92323f659f` to AniDB 8565, while the requested target is AniDB 132. Supplying that receipt produces `catalog_reference_wrong_work`; without it, the frozen candidate unjustifiably verifies the shared yearless title. The receipt is conflicting external evidence, not ground truth about the actual adaptation in the torrent.

The first independent holdout assessment therefore **failed**. The initial results remain sealed in `holdout-first-assessment-v2.json` and `hunter-holdout-independent-reference.json`. This case now guides a general remake-title ambiguity fix. Subsequent use of the same reserved examples is regression evaluation, not untouched holdout accuracy.

A subsequent cross-check refined the external evidence: AniDB 8565 maps to the 1998 one-episode pilot, while the 2011 TV adaptation maps to AniDB 8550. The AnimeTosho receipt is itself inconsistent with this 148-file TV torrent; it must not be described as proof of 2011 ownership. The supported finding is an unjustified shared-title acceptance and a separate upstream catalog conflict. The new guard leaves the yearless adaptation identity unproven and preserves the catalog conflict. `hunter-catalog-id-crosscheck.json` retains all three fresh mappings, and `scripts/tv-independent-remake-selftest.mjs` verifies that the real receipt cannot prove either TV adaptation. No catalog IDs were fabricated or changed to make the test pass.

## Completed component measurements so far

The full baseline selection replay covers all 3,869 TV targets, including 137 skips: 3,514 release picks and 2,744 retained-delivery verifications. These use the starting dirty workspace and saved observations, so they are separate from the 2,591 historical certification gates and from live availability.

The candidate-v1 development file replay covers all 3,492 non-skipped development targets and 5,602 attempts. Verified attempts increased from 2,813 to 2,840; targets with any verified attempt increased from 2,573 to 2,586. There were no verified-to-verified index changes. The known Hidan historical mislabel is explicitly separated from valid pass regressions. All 28 newly verified attempts across 24 IDs were reviewed: 25 have matching native work IDs and torrent hashes, and three are the independently reviewed naming regressions 1281, 1133, and 113051. Candidate-v3 replay covers the union of combined grammar and same-format alternative-adaptation inputs, with sealed provenance for inherited unaffected results.

The retained raw metadata index examined all 3,732 non-skipped TV probes and 6,079 attempts. It validated 5,735 raw torrent/manifest bindings; 344 attempts lacked raw evidence. No invalid binding or same-hash manifest conflict was found. Missing evidence remains a dependency.

The final candidate-v3 selection composite has 3,624 release picks versus 3,514 before (+110, no lost release picks), and 2,748 retained delivery verifications versus 2,744 before. Delivery totals include both repairs and deliberately withdrawn unsupported historical acceptances; they are not accuracy or live certification figures. Six remake-identity holds were restored at the same indexes using separately fetched matching catalog references. The two remaining unsupported remake certificates are HUNTER×HUNTER (136) and Fruits Basket (120). Fruits Basket's retained pack has 25 + 25 + 13 episodes plus Prelude material while the requested 2001 series has 26; the matching catalog assignment is unavailable, so the supported disposition is unproven identity.

The final development file composite has 2,834 verified retained attempts and 2,580 targets with at least one verified attempt. A scope scan over all original development inputs permits 2,799 unaffected rows to inherit the sealed candidate-v1 result and replays the 693 affected rows. The reserved regression replays 85 affected targets and inherits 155 unchanged rows; the first reserved result remains a failed, consumed holdout assessment.

An additional diagnostic reused 18 valid raw manifests from other development targets for 14 unresolved targets. Sixteen inspections remained unproven and two were unsafe-torrent refusals; none produced a new verified delivery or changed the final selection. The separate evidence expansion is retained without adding gains to the primary replay.

Provider evidence has an important limit: no original raw provider listing bodies were retained. Normalized zero counts therefore cannot generally be reconstructed as explicit source zero versus missing counts. The provider audit preserves this exposure separately from raw tracker measurements; zero on some hashes never proves an entire candidate pool unavailable.

The independent identity suite passes 131 assertions, including later episodes, boundaries, explicit combined-episode membership, generic files, sibling/remake traps and mixed content. Shared regression suites, the complete 204-assertion report suite, and the candidate-v6 application build passed. The null-selection source-health crash is guarded without mutating historical checkpoints. The v3-to-v6 selector replay covered all 3,869 rows with one release gain, 48 retained-delivery gains, 50 verified hash changes, and zero losses.

The second ledger draft accounts for all 1,141 original unsuccessful targets and all 2,591 saved passes. Of 167 unsuccessful targets with matching offline selector and file proof, 156 were already recoverable with the starting dirty code (155 at the same selection and one at a changed ordering); only 11 are new recoveries from this batch, all with independently reviewed labels. These 167 are not 167 new fixes or fresh certificates. The v2 draft also has 708 evidence dependencies, 30 candidate-specific refusals, 23 documented policy blocks and 213 still under investigation. All fresh integration joins remain pending.

Saved-pass accounting distinguishes 2,415 unchanged hash/index deliveries, 166 alternate deliveries (mostly ordering already present before this batch), six same-index supplemental restorations, two withdrawn unsupported remake certificates, the corrected Hidan episode, and one explained Wistoria policy restriction with missing metadata for alternatives. Wistoria's old divisor counted episode zero as a full TV episode: correcting 13 to 12 puts the 18,897,856,102-byte merged candidate above the unchanged 1,500,000,000-byte per-episode ceiling. That candidate cannot be restored by weakening the size limit.

## Changes under validation

- File episode parsing distinguishes a basename from its parent-folder range, expands bounded explicit episode ranges, and preserves the leading episode field when subtitles contain numbers.
- General group, language, and bilingual-alias handling restores three preexisting unnecessary catalog lookups while retaining actual sibling-title and unknown-native-title conflicts.
- Exact selected-file evidence for a catalog-bound later installment may resolve a missing listing season qualifier; wrong episode, sibling, season, and extra conflicts remain.
- Size eligibility precedes resolution preference, and discovery's acceptable-candidate predicate respects that size eligibility. Unknown batch episode counts no longer fabricate a divisor of twelve.
- Bounded fallback can defer same-family variants after identity failures while retaining the six-attempt limit and every eligible candidate.
- Missing or malformed provider seeder counts remain unknown rather than becoming measured zero.
- Semantic Tsukihime 404 handling requires the exact documented error shape plus a fresh successful control response for the same route family. TokyoTosho failures receive bounded backoff while remaining explicit incomplete-source evidence.
- A consistently recorded optional-source failure no longer prevents inspecting an existing candidate. Only full file proof plus validated positive seeder evidence can settle a degraded-source delivery; a no-result search remains unresolved.
- The harness supports a byte-sealed exact-TV subset of the unchanged full MAL library. It preserves the full catalog for alias and target identity checks. Compact derived catalog rows avoid the historical string-size crash, and unresolved deferred sweeps return exit 75.
- Watchdog observation distinguishes traversal from terminal completion and captures runner exit status. Visible process launches and explicit restart authority remain; historical checkouts cannot be restarted by the new watchdog.

## Mapping gaps and authentication

Seven of the 345 unmapped MAL rows have source type TV. AniList's unauthenticated endpoint returned a service-disabled response. The user's existing Shiru AniList login was loaded through the normal authentication helper; authenticated control/search requests succeed. No token is written into reports or copied into a benchmark checkout.

All seven exact MAL-ID lookups still returned Not Found while authenticated. Six current ani.zip responses still lack an AniList ID; one returned 404. Broader authenticated searches show possible merged-work/episode-range relationships for Tower of God season 2, Fate/EXTRA Last Encore, and BEATLESS, but these are not exact one-to-one mappings and must not silently collapse the MAL source denominator. Future/absent entries remain explicit rather than guessed.

Retained evidence: `tv-mapping-gap-authenticated-check.json`, `tv-mapping-gap-authenticated-search.json`, and `tv-mapping-gap-anizip-check.json` under the remediation directory. The fresh TV benchmark will retain its original mapped denominator; unresolved mapping exceptions are reported separately.

## Required final gates

1. Reconcile all original unsuccessful TV IDs against component replays, policy evidence, and provider dependencies.
2. Resolve or explicitly substantiate every changed historical passing selection, including corrected false positives.
3. Assess the reserved holdout, independent later-episode/season-boundary tests, shared regressions, and the application build.
4. Freeze a clean new source revision and explicit TV subset receipt, then run one fresh TV-only live benchmark in visible resumable processes.
5. Finish the fresh run and independently check its results before declaring the TV phase complete.

The clean live run is frozen at `D:\Projekty\Shiru-benchmark-tv-2026-09-09` (branch `codex/tv-remediation-20260909`, commit `d601698d98d7a91bd42be37c201de95e255459b0`). Its visible watchdog writes status under `.local/tv-remediation-2026-09-09/fresh-tv-watchdog`; an independent reporter waits for exact traversal of all 3,869 TV rows. The final ledger remains pending until that report is independently checked and joined.

After the report publishes, `scripts/tv-remediation-ledger-finalize.mjs` creates a new joined ledger. It marks a row `finalResolved` only when the fresh report has clean integrity, an independently verified selected file, and measured positive availability; deferred, unavailable, excluded, and unproven rows keep their prior disposition.

Policy coverage, file-index correctness, independently labeled correctness, and availability must remain separate metrics. Unknown counts and missing evidence are not measured zero or confirmed failure, and offline verification is not a live delivery certificate.
