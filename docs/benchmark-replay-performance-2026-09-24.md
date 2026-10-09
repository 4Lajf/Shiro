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

## Hook-free replay children: `--boot prelink` (9 October)

`scripts/benchmark-unresolved-run.mjs` starts one Node child per ledger row. Each stock child
preloads `shiru-node-hooks.mjs`, whose `register()` starts a separate loader-hooks thread,
and then resolves the same module graph of about 120 modules through that thread. On a
CPU-saturated machine every one of those round trips waits for the hooks thread to be
scheduled. The import phase alone took a median of 10.8 s per child, against 1.5 s for the
same modules loaded without hooks.

`--boot` is opt-in. The default `stock` boot keeps the historical run identity, and
`benchmark-unresolved-supervisor.mjs` passes `--boot` through.

- `stubs`: the child runs with `SHIRU_BENCHMARK_STUBS=1`. The resolve hook then maps
  `cross-fetch-ponyfill` to `scripts/benchmark-stubs/cross-fetch-ponyfill.mjs`. parse-torrent
  uses the ponyfill only in `remote()`, which nothing in the replay imports. The stub keeps
  node-fetch, `node:http`/`https`/`zlib`/`net`/`stream` and the lazily loaded undici globals
  out of every child. Any call would also go through the replay's offline fetch blocker
  instead of the real fetch that the ponyfill captured at import time.
- `prelink`: stubs, plus `scripts/benchmark-prelink.mjs`. Once per runner start, a throwaway
  recorder child imports the replay's entry modules under the stock hooks, with a recording
  hook on top. It also imports every literal dynamic import that never ran, so the graph is
  complete; today that is only `hydrateSeeders.js` → `@/modules/bridge.js`. Each ES module is
  then copied under `<out>/prelink/<seal>-<pid>-<time>/modules/`, with every import specifier
  replaced by the URL the hooks resolved it to and `import.meta.url` replaced by the original
  URL. CommonJS and JSON files load from their original locations. The children preload
  `benchmark-replay-boot.mjs` (renderer globals only, no `register()`), and
  `tv-selection-replay.mjs` imports its entries through the `SHIRU_REPLAY_PRELINK` map.
  - The builder refuses rather than approximates:
    - a non-literal dynamic import;
    - any use of `import.meta` other than `.url`;
    - a CommonJS `require` that Node's own resolver would answer differently from the hooks;
    - a module reached from both ES and CommonJS parents.
  - The manifest binds the source seal, the Node version and a SHA-256 for every original,
    copy and external file. The runner re-verifies it before the first row and after the last
    one; any change voids the run, just as a source-seal change does.

Validation, with normalisation as in the performance harness's `compare.mjs` (timing, pid,
temp paths and code-identity hashes dropped; verdicts, reasons, hashes, file indexes,
attempts and `blockedRequests` exact). Every run of every boot mode was **IDENTICAL** to the
unmodified 51e0b46b baseline:

- sample-60: 4 runs each at c2, 2 at c4;
- a disjoint, holdout-free 300-row sample at c4.

Wall time, interleaved ABBA on sample-60 while the machine was at 100% CPU from unrelated
work. Medians are over 2 runs per variant:

| Boot | c2 wall | c2 rows/min | c2 per-row median | c4 wall | c4 rows/min |
|---|---|---|---|---|---|
| stock (51e0b46b) | 586.4 s | 6.41 | 18.1 s | 338.2 s | 10.6 |
| stubs | 489.4 s | 7.46 | 15.0 s | | |
| prelink | 276.0 s | 13.2 | 6.8 s | 269.7 s | 13.35 |

On the 300-row sample at c4 (one run each, stock then prelink), stock took 1,092.8 s
(16.5 rows/min) and prelink 727.3 s (24.8 rows/min). The prelink build adds 18–32 s of
setup once per runner start, which is included in all figures above. A
V8 compile cache on top of prelink (`module.enableCompileCache`) measured 287.2 s at c2, so
it was not kept.
