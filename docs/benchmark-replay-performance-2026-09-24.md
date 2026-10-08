# Offline replay performance

The completed TV benchmark remains immutable. These changes speed up its independent evidence replay; they do not rerun discovery, change matching policy, or convert missing evidence into success.

## Findings and changes

- The old reporter parsed all 3,869 probes (2.15 GB of JSON) before starting replay. It now indexes paths and reads one probe at a time. Input inventory and final mutation checks remain intact. Progress covers startup, sealing, indexing, replay, and final validation.
- Initial candidate ranking was performed again for delivery attempt zero. Reuse now requires an exact digest of the candidate pool, target, cache evidence, tracker receipts, and attempted-family state. Reuse is restricted to the current entry and returns a clone.
- Accepted delivery evidence was independently computed again in the final selection checks. Validated per-entry results can be reused only after binding the selected candidate, target, complete inspection record, and final receipt. The surrounding comparisons and counter updates remain.
- The journal reader repeatedly copied an unfinished line on every chunk. It now retains bounded fragments and joins each line once, preserving UTF-8, line limits, early termination, and malformed-input behavior.
- Cold candidate matching repeatedly normalized the same title strings. The existing working-code memoization can be applied as an explicitly recorded cache-only overlay to the frozen runtime. Cached season objects now return copies, and pair keys use an unambiguous encoding.

The full replay stays serial. The picker temporarily replaces global fetch and changes shared affinity/relation/size caches. Concurrent calls in that process would race. The existing parallel diagnostic wrapper also omits checks required by the full replay; it is not a drop-in replacement.

## Validation so far

- Streaming: six real-case reports equal the previous reports except generation time; both full 3,874-file seals retained; six malformed/mutation regressions passed. Observed sampled peak RSS was 324 MiB.
- Reporter reuse: four real-case reports retained identical rows, counts, and integrity findings. Observed row CPU dropped from 23.453 to 21.094 seconds. Concurrent activity makes the wall-time comparison unsuitable for a speed claim.
- Journal helper: synthetic 32 MiB-line median fell from 2,663 to 176 ms. This is not an end-to-end report measurement.
- Title memoization: 7,860 independent comparisons passed, including Unicode, NUL, eviction, oversized keys, and caller mutation. All 358 candidate results in both cold and warm passes matched the frozen implementation. Cold CPU for that pool fell from 6.953 to 4.422 seconds.
- The combined optimized runtime passed the four-entry full-seal report comparison, with identical rows, counts, and integrity findings. A supplementary six-entry deferred comparison also stayed unchanged. Eighteen reuse/catalog/tampering checks and sixteen seeder checks passed.
- Combined sampled row CPU was 23.453 seconds before and 11.688 seconds after (50.2% lower). The four-entry replay took 13.318 seconds with sampled peak RSS of 308 MiB. Wall-time comparisons are affected by concurrent activity; this is not a full-corpus speed guarantee.
- `npm run test:replay-performance` passed and is included in the normal test chain. It covers title-cache equivalence/mutation/eviction and streaming journal behavior.

The visible full replacement was launched on 2026-09-24 at 17:27 local time (Node PID 27196) from `fresh-tv-optimized-reporter-correction-v2`, with the hash-bound `title-cache-overlay-init-v2.mjs` preload. It retains full initial/final evidence seals, a 1,536 MiB heap limit, and percentage/rate progress. A Windows absolute-path preload error in the launcher was corrected to a `file:` URL before the successful launch; the failed startup logs are retained separately.

The full 3,869-entry replay finished at 18:20 local time after 3,173.148 seconds (52m53s). Peak sampled RSS was 605,573,120 bytes (about 578 MiB). Structural integrity and replay mismatches are zero. All outcome counts and verdicts match the original report; the only row changes remove the six documented false source-health mismatch flags. The retained outcomes are 2,801 certified selections, 131 availability-unproven selections, 772 no-selection rows, 28 source-deferred rows, and 137 exclusions. Exit 2 correctly reflects NOT READY, not a crash.

This is explicitly a historical evidence replay. The fresh-ledger finalizer correctly refuses to treat it as a new current-source report. `completed-optimized-tv-reconciliation.json` instead binds the original report, corrected report, and existing fresh ledger by hash. It retains the 1,141-row ledger's 236 verified / 755 no-selection / 150 unproven accounting without issuing fresh certificates. Remaining coverage/availability gaps and the full 10,000-entry objective are unresolved.

Artifacts are retained under `.local/tv-remediation-2026-09-09/`, including the stage profiles, `title-cache-independent-review.json`, `helper-io-performance.json`, and generated reporter correction receipts. Original frozen sources and published reports are unchanged.

## Extended-source discovery overlap (25 September)

AutoGrab now starts the independent TokyoTosho and Tsukihime fallback hosts
600 ms apart and allows at most two in flight. It still waits for both and
merges their results in the original host order. Neither source was removed:
TokyoTosho supplied four verified fallback winners in the fresh TV corpus,
while Tsukihime supplied no final verified winner but has overlapping merged
provenance that prevents a safe global cut.

A sealed timing A/B over the 251 affected TV probes holds both providers'
recorded responses and durations fixed. It estimates 323,432 ms (5m23s) less
discovery wait across the 3,869-entry TV pass, with all four TokyoTosho
winners retained in that model. This is a component timing estimate, not a
measured end-to-end speedup under live network contention. The artifact is
`.local/tv-remediation-2026-09-09/extended-overlap-ab-2026-09-25-v1.json`.
Seasonal, AutoGrab delivery, benchmark report, and focused scheduling tests
passed after the change.
