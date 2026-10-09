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

## Warm replay workers for the unresolved queue (9 October)

`benchmark-unresolved-run.mjs` used to spawn one Node process per ledger row. Profiling
(sample of 60 non-holdout `faulty_match_verification` rows) showed about 61% of row wall time
was per-process overhead: Node start and hook registration, importing the matcher graph,
and exit. Only about 39% was the replay itself.

The runner now keeps one warm worker per concurrency slot
(`scripts/tv-selection-replay-worker.mjs`). Each worker imports the graph once and replays
rows one at a time through the same `replayRoster` function the CLI runs. It writes the same
`replay.json`, journal, `stdout.log` and `stderr.log` that a fresh process would.
`--per-process` restores the old executor. The manifest identity records `executor` so a run
cannot be resumed under the other one.

Exactness rules:

- The one real difference is Anitomy. A fresh process boots its WASM on the first parse, and
  Emscripten first tries the replay's blocked `fetch` for the `.wasm` file. That attempt
  counts toward `blockedRequests` on any row that parses at all. The worker boots Anitomy
  once, uncounted, outside any row. A resolve hook that only the worker registers maps
  `anitomyscript` to `scripts/anitomyscript-counting-shim.mjs`, and each row adds back 1 if
  it made a parse that would have booted the WASM. Every other row field comes straight from
  the replay.
- Any row the worker cannot vouch for is replayed in its own process from a cleaned
  directory. This covers a throw out of `replayRoster`, an uncaught error or rejection, a
  process warning, a crash, or OOM.
- A row that writes to stderr is also re-run in its own process. If that process's stderr
  differs, warm mode is switched off for the rest of the run. Output outside a job switches
  it off too.
- A timeout kills the worker, so the close code and signal match a killed replay process.
- Workers are recycled after 200 rows or 450 MB of heap.
- `SHIRU_WORKER_SELFCHECK=1` replays every 20th warm row in its own process under
  `<out>/selfcheck` and stops the run on any difference other than timing.

Validation used the same normalisation as the profiling `compare.mjs`. Only timestamps,
temp paths, elapsed times, pids and code-identity hashes are dropped; every verdict, reason,
hash, title, attempt, file index, availability count and `blockedRequests` must match. All
of the following were identical:

- sample-60 against the unmodified 51e0b46b baseline at concurrency 1, 2 and 4;
- the same 60 rows pushed through a single worker in forward, reverse and two shuffled
  orders;
- a SELFCHECK run (60 warm rows, 0 fallbacks, 3 in-run process comparisons);
- a separate 300-row non-holdout sample at concurrency 4, with both warm runs matching both
  old runs.

Interleaved timings (ABBA order, medians, on a shared machine with the live replay running):

| Sample | Old | Warm | Speedup |
|---|---|---|---|
| 60 rows, concurrency 2 | 559.9 s (6.4 rows/min) | 75.6 s (47.7 rows/min) | 7.4x |
| 300 rows, concurrency 4 | 1,484 s (12.1 rows/min) | 157.6 s (115 rows/min) | 9.4x |

Warm concurrency sweep on 60 rows (two runs each): c1 137.6 s, c2 72.8 s, c4 44.8 s.
Concurrency 4 is the best setting. At the 300-row rate, the 5,380-row queue drops from
about 7.4 h to about 47 min, though the absolute figures depend heavily on machine load.
