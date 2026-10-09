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
- A timeout kills the worker. (Superseded: since the review fixes below, the row is then
  re-timed in its own process; see "Review fixes, master merge and final numbers".)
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

## In-thread module hooks for the unresolved runner (9 October)

`scripts/benchmark-unresolved-run.mjs` boots one Node child per ledger row, and
profiling showed about 61% of a row's wall time was fixed per-process cost.
The largest piece was `module.register()` in `shiru-node-hooks.mjs`: it starts
Node's off-thread loader worker, and every later resolve is a cross-thread
round trip. Under a saturated CPU each of those waits also pays a scheduler
wake-up.

The runner's children now load `scripts/shiru-node-hooks-sync.mjs`. It installs
the same resolve decisions in-thread with `module.registerHooks`. Both entry
points share `shiru-node-env.mjs` (vendor wrapper, stub paths, browser globals),
and both take their resolve decisions from `shiru-resolve-hook.mjs`, which
exports async `resolve` and sync `resolveSync` around one `redirect` table.
Tests and other scripts keep the async hooks.

Children also get `NODE_COMPILE_CACHE=<out>/.node-compile-cache`, one V8 code
cache per run. Node checks each entry against the module source, so stale code
cannot be served. The runner deletes the directory after a completed run and
keeps it across `--resume`. `manifest.json` now records `nodeVersion`. This is
informational only and not part of the resume identity.

The supervisor is unchanged. Its `--preload` is the runner's own preload
(`windows-fs-retry.mjs`), and the runner process needs no module hooks.

Validation was on 60 sampled `faulty_match_verification` rows, with no holdout
IDs. Every run (old and new, concurrency 2 and 4) was compared with a pristine
51e0b46b run. All of them matched exactly once timing fields, temp paths and
code-identity hashes were removed: rows, replay artifacts, journals, rosters,
stdout and stderr. Runs alternated old and new on a machine that was saturated
throughout:

| Concurrency | Old median wall | New median wall | Rows/min old → new |
|---|---|---|---|
| 2 (ABBA, 2 each) | 521.3 s | 241.0 s | 6.9 → 15.0 |
| 4 (ABC-CBA, 2 each) | 281.3 s | 170.1 s | 12.8 → 21.5 |

On a lightly loaded machine, an earlier 12-row A/B measured a 17% gain. The gain
is larger under load because the async loader thread competes for CPU.
`--max-semi-space-size=32` measured 148.0 s at concurrency 4, but the spread
was too wide to tell it apart from the plain change, so it was not adopted.

## Hook-free replay children: `--boot prelink` (9 October)

`scripts/benchmark-unresolved-run.mjs` starts one Node child per ledger row. Each stock child
preloads `shiru-node-hooks.mjs`, whose `register()` starts a separate loader-hooks thread,
and then resolves the same module graph of about 120 modules through that thread. On a
CPU-saturated machine every one of those round trips waits for the hooks thread to be
scheduled. The import phase alone took a median of 10.8 s per child, against 1.5 s for the
same modules loaded without hooks.

`--boot` is opt-in. The default `stock` boot keeps the historical run identity, and
`benchmark-unresolved-supervisor.mjs` passes `--boot` through.
Since the combined runner (below), `prelink` needs `--per-process`, because warm workers already
import the graph once per worker.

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

## Combined runner: warm workers + in-thread hooks + 8-slot cap (9 October)

The four branches above were merged into one runner (`auto/perf`). What composes and what
changed in the merge:

- **Default executor:** warm workers (`tv-selection-replay-worker.mjs`), one per slot. The
  workers, the per-process fallback and `--per-process` children all preload the in-thread
  hooks (`shiru-node-hooks-sync.mjs`) and share the per-run `NODE_COMPILE_CACHE`. The worker
  installs its Anitomy counting shim with `module.registerHooks` too. In-thread hooks run
  last-registered first, so the shim answers `anitomyscript` before the preload maps it to
  the vendor wrapper.
- **Compile cache cleanup:** the runner waits for every worker to exit before deleting
  `<out>/.node-compile-cache`. It waits on `exit`, not `close`, because a child that the
  runner disconnected exits without ever emitting `close`.
- **Concurrency and dispatch:** `--concurrency` accepts 1 to 8. Probes are dispatched
  heaviest-first, and `progress.json` is written by the 15 s timer and at the end. The
  default is still 2, so pass `--concurrency 4`.
- **`--boot`:**
  - `stubs` works in either mode. The cross-fetch stub mapping sits in the shared `redirect`
    table, so both the async and the sync hooks honour it.
  - `prelink` now requires `--per-process`; otherwise it is refused with
    `invalid_boot:prelink_requires_per_process`. Prelinked copies resolve `anitomyscript`
    straight to the vendor wrapper, which would bypass the worker's counting shim.
  - With warm workers, the import cost is paid once per worker (recycled every 200 rows),
    so prelink has nothing left to save there.
- **Shared environment:** `shiru-node-env.mjs` sets up the environment both hook entry points
  share. That covers the vendor wrapper, stub paths and `SHIRU_CROSS_FETCH_STUB`, and it
  calls `installRendererGlobals()` from `shiru-node-globals.mjs`.

How to run (the supervisor passes `--concurrency` and `--boot` through and gets warm workers
by default):

```
node --import ./scripts/windows-fs-retry.mjs scripts/benchmark-unresolved-run.mjs \
  --ledger <ledger.json> --out <new-dir> --concurrency 4
# optional: SHIRU_WORKER_SELFCHECK=1 replays every 20th warm row in its own process and stops on any difference
# old behaviour: --per-process        hook-free per-process children: --per-process --boot prelink
```

An existing run directory from an earlier runner cannot be resumed with this one. The
runner and replay hashes are part of the resume identity, so start with a fresh `--out`.

**Correctness.** Every run below was compared with the unmodified 51e0b46b c2 baseline using
the harness `compare.mjs` normalisation:

- dropped: timestamps, pid, temp work paths, `elapsedMs`, the checkpoint/identity/artifact
  digests that cover them, and code-identity hashes (reported only);
- exact: verdicts, reasons, hashes, titles, file indexes, attempts, availability counts,
  `blockedRequests`, roster, journal rows, stdout lines and stderr.

All 23 sample-60 runs were **IDENTICAL**:

- warm at c1, c2, c4, c6 and c8 (2 runs each);
- a `SHIRU_WORKER_SELFCHECK=1` run at c4: 60 warm rows, 0 fallbacks, 3 in-run process checks;
- warm with `--boot stubs`;
- `--per-process` with sync hooks;
- `--per-process --boot prelink`;
- the old runner's own 4 runs from the A/B below.

The 300-row non-holdout sample (`perf1/sample-300.json`) at c4 was also IDENTICAL to the old
runner's 300-row run.

**Speed.** sample-60, interleaved ABBA, medians of 2 runs. "Old" is the 51e0b46b runner, one
process per row with async hooks, run against the same worktree. The machine was shared with
the live replay, at 100% CPU with large swings, so the old runner alone ranged from 95 to
178 s at c2.

| Concurrency | Old wall | New wall | Old rows/min | New rows/min | Speedup |
|---|---|---|---|---|---|
| 2 | 136.4 s | 40.8 s | 26.4 | 88.3 | 3.3x |
| 4 | 97.2 s | 25.3 s | 37.0 | 142.5 | 3.8x |

- **Concurrency sweep (warm, not interleaved):** c1 57.6 s, c2 40.8 s, c4 25.3 s, c6 37.7 s,
  c8 49.4 s. With c6 and c8, per-row times grew 2–3x and the summed row time tripled. On this
  shared 8-core box, c4 is the setting to use.
- **Against the old default:** old c2 → new c4 is **5.4x** on the same sample (136.4 s →
  25.3 s).
- **Full queue:** the 300-row sample at c4 took 69.3 s (260 rows/min), which projects the
  5,380-row `faulty_match_verification` queue to about 21 min at today's load. The old runner
  at c2 on the same sample-60 projects to about 3.4 h at today's load (about 11 h was observed
  under the heavier load of the original run).
- **Per row:** the median dropped from 2.6–5.4 s (old) to 0.38–0.45 s (warm). What is left is
  the replay itself. The slowest rows take about 11 s even when warm, and they set the tail.

## Review fixes, master merge and final numbers (9 October)

The review approved the combined runner with four findings. All four are fixed, and
`benchmark-unresolved-run-selftest.mjs` covers each one.

- **A worker that never says `ready` cannot hang the run.** Boot gets the same budget a fresh
  process has for its whole life, `--timeout-ms`. After that the worker is killed and the row
  replays in its own process. A slot whose worker fails to start twice stays per-process.
  `warmWorkers.bootTimeouts` counts these.
- **Warm failures match a fresh process.** A fresh process exits only when its event loop is
  empty, so a rejection or `process.exitCode = 1` from work the row left pending still makes
  it fail.
  - The worker now ends a job only after every ref'd resource the row added has gone
    (`process.getActiveResourcesInfo()` compared with the idle worker's own handles). Only
    then does it judge the row on uncaught errors, unhandled rejections, warnings and a
    non-zero `exitCode`.
  - The runner then sends `ack`. The worker settles again and answers `acked`, and the row
    is accepted only on a clean answer.
  - Faults are never cleared. A fault that arrives after the ack belongs to no row, because
    a fresh process for the previous row would already have exited. The next job is
    refused, and that row replays in its own process.
  - Any failed job recycles the worker. `warmWorkers.lateFaults` counts failures first seen
    at the ack.
- **Pre-change workspaces.** `--workspace` is checked before anything is written:
  - A tree without `scripts/shiru-node-hooks-sync.mjs` runs the way its own runner did: one
    process per row, preloading its async `shiru-node-hooks.mjs`. The manifest records
    `hooks: "async"` and `executor: "process-per-row"`, and `--boot stubs|prelink` is
    refused there.
  - A tree with no hooks at all, or with no `tv-selection-replay.mjs`, fails with
    `workspace_missing_*`.
  - A run whose rows all end `blocked` now exits non-zero with `all_rows_blocked:<errors>`
    and `progress.json` state `failed_all_rows_blocked`. It is no longer reported as
    `complete`. The supervisor treats both errors as fatal.
- **Timeouts match the old runner.** A per-process row's `--timeout-ms` covers Node start,
  hooks, imports, the replay and exit.
  - A warm job may use `--timeout-ms` minus its worker's measured boot time. Boot is the
    part of a fresh process's budget that the worker has already spent.
  - If the job runs past that, the worker is killed and the row replays in its own process
    with the full `--timeout-ms`.
  - So a `timeout` status, and its code and signal, always come from a fresh process with
    the old budget. The cost is that a row that truly hangs takes up to twice
    `--timeout-ms`. That is rare, and the alternative would be a warm verdict with no
    fresh-process equivalent.

The manifest `executor` is now `warm-worker-v2`, so runs from before the fixes cannot be
resumed.

**Merge.** `master` (d0a2b664) was merged in. That brought the retirement of the
standalone-extra rule and its corpus alias index. `tv-selection-replay.mjs` keeps the
importable `replayRoster`, and the retired `--standalone-extra-index` flag is refused at its
start (`standalone_extra_index_retired`), as on master. The prelink entry list drops the
deleted `standalone-extra-index.mjs`. After the merge, `common/`, `electron/` and `client/`
are byte-identical to master.

**Baseline.** The baseline is master's own code, run the old way: one process per row with
async hooks. `git archive master scripts` was unpacked under the performance scratch
directory, `finish/master/`. Two kinds of path were repointed, each marked
`BASELINE PATCH`:

- The runner takes its replay script and hooks from that copy. `--workspace` still points
  at this tree, whose `common/` equals master.
- The hooks and the vendor helper take `common/` from this tree.
- The three scripts that import npm packages (`tv-retained-metadata-index.mjs`,
  `ui-stub.mjs` and `settings-stub.mjs`) load from this tree. Those files are
  byte-identical to master; the copy has no `node_modules` to resolve their packages from.

No logic line was changed.

**Correctness.** Every run below was compared with the first master c4 run using the
harness `compare.mjs`, with the normalisation described above. All were **IDENTICAL**:

- sample-60: the second master c4 run, both new c4 runs, both new c8 runs, a separate new c4
  run and a `SHIRU_WORKER_SELFCHECK=1` c4 run (60 warm rows, 0 fallbacks, 0 boot timeouts,
  0 late faults, 3 in-run process checks);
- review40/sample-40: the second master c4 run, both new c4 runs and both new c8 runs.

Both samples are holdout-free. Master's runner accepts at most 4 slots, so the new c8 runs
were checked against master at c4.

**Speed.** Runs were interleaved ABBA, and figures are medians of 2 runs. The machine was
shared and loaded: the master runner alone took 158–227 s on sample-60 at c4, against 97 s
in the earlier measurement above.

| Sample | Master c4 | New c4 | New c8 | Speedup c4 | Speedup c8 (vs master c4) |
|---|---|---|---|---|---|
| sample-60 | 192.5 s (18.7 rows/min) | 43.8 s (82.2 rows/min) | 47.5 s (75.8 rows/min) | 4.4x | 4.1x |
| review40 | 113.9 s (21.1 rows/min) | 31.2 s (76.9 rows/min) | 29.6 s (81.1 rows/min) | 3.65x | 3.85x |

- **Per row:** the median dropped from 10.5–11.2 s to 0.75–1.0 s at c4, and to about 1.3–1.5 s
  at c8. On this machine, c8 runs each row slower and finishes the batch in about the same
  time as c4. Use c4 unless the machine is otherwise idle.
- **Full queue:** the steady-state cost excludes runner setup and teardown but keeps the
  slow-row tail, which a large run amortises. It was 0.51–0.63 s per row for the new runner
  and 2.7–3.1 s for master at c4. For the 5,380-row `faulty_match_verification` queue, that
  is about **46–56 min** with the new runner, against about **4.1–4.7 h** for master at c4,
  at today's load. On the lighter load of the 300-row measurement above, the new runner
  projected to about 21 min.

How to run is unchanged:

```
node --import ./scripts/windows-fs-retry.mjs scripts/benchmark-unresolved-run.mjs \
  --ledger <ledger.json> --out <new-dir> --concurrency 4
```

`--timeout-ms` (default 180000) keeps its old meaning per row. A warm row that would exceed
it is re-timed in its own process. To replay an older tree, pass `--workspace <tree>`; a
tree without the in-thread hooks runs per process automatically. The run log ends with a
`warmWorkers` line:
`{workersStarted, bootTimeouts, warmRows, fallbackRows, timeouts, lateFaults, selfchecked, disabled}`.
`fallbackRows` > 0 means some rows were replayed in their own process, and the other fields
say why.
