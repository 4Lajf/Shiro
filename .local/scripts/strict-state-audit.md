# Strict benchmark: module-level mutable state audit (C1)

- Commit: `d8aa8c66` (worktree `D:/Projekty/Shiru-ws-egress`, branch `auto/egress-pool`). Read-only audit; no source changed.
- Date: 2026-10-19.
- Scope: every module the strict AutoGrab benchmark loads into one Node process, starting from
  `.local/scripts/library-search-audit.mjs` (LSA), `.local/scripts/strict-autograb-transport.mjs` (transport) and
  `.local/scripts/benchmark-lanes.mjs`, plus the `--import ./scripts/shiru-node-hooks.mjs` preload the benchmark is
  launched with (it installs globals and the resolve hook). Requirement: SPEC-CONCURRENCY.md C1 (N shows in one process,
  per-show state in AsyncLocalStorage).
- Per-row reset today: `resetStrictRuntimeCaches` (LSA l.3957-4001) clears the cascade host breakers, SeaDex, relations
  and curated-size memory, re-pins fansub groups, and removes/restores two localStorage keys. `strictAutograbCascade`
  (LSA l.4050-4255) also sets/restores the app settings store (l.4138/4241) and the group-affinity localStorage key
  (l.4134/4243).

## Method

1. **Import graph.** A walker (session scratchpad, outside the repo) followed every static `import … from`,
   `export … from`, side-effect `import '…'` and literal `import('…')`, with comments stripped. It resolved relative paths,
   the `@/` alias to `common/`, and the redirects in `scripts/shiru-resolve-hook.mjs`: `svelte-sonner` and `*.svelte` go
   to `scripts/ui-stub.mjs`, `@/modules/settings.js` to `scripts/settings-stub.mjs`, and `anitomyscript` to the
   generated vendor copy. Bare specifiers (node_modules) were recorded but not walked.
   - No non-literal `import(expr)` exists in the graph.
   - Result: 112 graph nodes (110 JS/MJS and 2 JSON).
2. **What actually loads.** "Loaded" means the static closure of the entries plus the dynamic imports that always
   execute: LSA's top-level awaits (l.60-165, l.721) and `assertHarnessReady`'s imports of networking.js, anitomyParse.js
   and ui-stub.mjs. Each conditional dynamic import was checked by hand:
   - `networking.js:175`: inside a toast button `onClick`. Never runs.
   - `library/lists.js:147`: inside `loadLibraryLists`. Nothing in the graph calls it; LSA imports only `flattenUserLists`.
   - `hydrateSeeders.js:30`: Electron-only branch. Under Node, l.27 returns before it.
   - `LSA:2254-2255`: webtorrent and memory-chunk-store, both third-party.
   - `LSA:4584`: pick.js, already loaded.

   Result: **85 JS + 2 JSON modules load**. The other **25** are in the static graph but are only reachable through the
   never-executed imports above (the renderer UI stack under `navigation.js`, `providers/helper.js` and `torrent.js`).
   Their state is listed as UNUSED.
3. **Finding state.** A brace-depth tokenizer (it handles strings, templates, regexes and comments, and every file closed
   at depth 0) listed every top-level statement of all 110 files. On top of that I ran these greps: `^(let|var) `,
   `^const X = new (Map|Set|WeakMap|WeakSet)`, `writable|readable|derived`, `globalThis.`/`window.` assignments,
   `process.on/once`, `setInterval`, `setTimeout(...).unref`, `process.env` writes, `Date.now =`, writes to UPPERCASE
   constants (`X.y =`, `X.set/add/push/clear(`), and module-scope `/g` and `/y` regexes used with `.test`/`.exec`. Each
   hit was read in context, and its writers and readers were found with grep. All line numbers were checked with
   `grep -n` against d8aa8c66.
4. **Skipped as not state.**
   - Constant tables that nothing mutates. A grep found no write to any of them. Examples: `RETRYABLE_PROBE_STATUSES`,
     `LADDER_HOSTS`, `GROUP_FAMILY`, `FANSUB_GROUPS`, `SHOW_ALIASES`, `DEFAULT_SEASONAL`, the frozen
     `ANIMETOSHO_HOST_BREAKER`, tsukihimeResponse `CONTROL`, the bridge default objects, and the `Debug()` instances.
   - `process.env` values captured once at boot (`shiru-node-env.mjs:14-20`).
   - Regexes: no module-scope `/g` or `/y` regex is used with `.test`/`.exec`. They are used only with
     `matchAll`/`replace`/`match`, which are safe.

## Headline

Counts by row (one row per state item; a closely coupled group shares one row, for example the four UI stub writables):

| Resolution | Rows |
|---|---|
| PER-CONTEXT | 27 |
| SHARED-SAFE | 46 |
| UNUSED (loaded but never exercised, or never loaded) | 61 (15 in loaded modules, 46 in the 25 never-loaded modules) |
| **Total** | **134** |

Riskiest items (all high):

1. **Transport run state is a process singleton** (`activeRunId`, `runs`, `pendingByRun`, `acceptingRequests`; transport
   l.482-488, instance at LSA:118).
   - A second concurrent `beginRun` throws `strict_transport_run_already_active`.
   - A late continuation from show A is recorded into show B's trace once B is the active run.
   - `fetchPostCascadeVerification` refuses every show while any show is mid-cascade.
2. **`window.seasonal` is captured once by `bridge.js:155` (`SEASONAL`) at import.** Every cascade call goes to the
   singleton surface; per-show dispatch must happen inside that one object.
3. **`globalThis.fetch` = `tracedGlobalFetch` (transport l.1494).** It attributes a request to the global `activeRunId`,
   and it passes through *untraced* when no run is active. SeaDex, relations, curated `.torrent` sizes and seeder
   scrapes all go through it.
4. **Transport `hostBreaker` (l.480; providerHealth.js:62) is never reset, even today.** A 10-minute open breaker on
   the AnimeTosho feed or NyaaCache carries from row to row, and soon across concurrent shows.
5. **TsukiHime `proofs` / `failedControls` (tsukihimeResponse.js:19-20; owned by transport l.877) are never reset.**
   One show's control request (300 s proof, 60 s failure lockout) decides whether another show's 404 becomes an empty
   result and whether a control request appears in its trace.
6. **cascadeSearch `HOST_BREAKER` (l.135).** Three timeouts in one show skip that host for 3 minutes in every show.
7. **SeaDex `cache` (seadex.js:15).** A shared hit hands show B SeaDex rows with no request in B's trace.
8. **relations.js state (l.21-32), especially `fetchPromise` de-duplication.** Show B awaits A's fetch, so B's trace
   lacks the relations GET and its artifact capture is unprovable. Mixed `pinned_artifact` and `capturing_fresh`
   installs also overwrite each other.
9. **curatedSize `sizeCache` (l.68).** It is snapshotted per row as a replay input (LSA l.4197). A shared map puts
   other shows' entries into each show's snapshot.
10. **Save/restore of process globals.** These are the `settings` store (settings-stub.mjs:13; LSA l.4138/4241) and
    `localStorage` (shiru-node-globals.mjs:36; LSA l.3968/3997/4134/4243). Show A's `finally` restores the defaults
    (`adult: 'none'`) and the affinity key while show B is mid-cascade, which changes B's adult host routing.
11. **`nextTorrentMetadataRequestAt` (LSA l.222).** It is a process-wide pacing slot for the metadata walk. Waiting for
    other shows' slots uses up a show's metadata budget (`waitWithinMetadataBudget`), so deadline outcomes depend on
    concurrency.

Medium:

- networking `status` and `isOffline`: one offline flip from the import-time ping makes SeaDex return `[]` for every show.
- `strictRuntimeClock`.
- The relations-artifact load cache, because of the concurrent first-capture race.
- The process `unhandledRejection` policy.
- The `fs.renameSync` retry, which blocks the event loop.

## Per-module tables

Legend:
- "Reset per row today?" refers to `resetStrictRuntimeCaches` unless stated otherwise.
- "Partly" means a save/restore elsewhere in `strictAutograbCascade`.
- "n/a" means the item is lifecycle state, not a cache.

### .local/scripts/library-search-audit.mjs

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 44-52 | `store` + `globalThis.localStorage` polyfill | top-level block Map + global patch | `setItem/removeItem/clear` | n/a | UNUSED | low | Dead: the preload (`shiru-node-globals.mjs:35`) defines localStorage first, and l.54 exits without the hook. |
| 117 | `globalThis.window ??= globalThis` | global patch | import | n/a | SHARED-SAFE | low | No-op after the preload; aliases window to globalThis. |
| 222 | `nextTorrentMetadataRequestAt` | `let` pacing timestamp | `waitForTorrentMetadataSlot` 1387-1391 (from `fetchCachedTorrentManifestAt` 1855, `fetchAnimeToshoMetadataByExactEid` 1973, `…ByExactHash` 2087); selftest 3035 | No | PER-CONTEXT | high | Order/time dependent and charged against the show's metadata budget. Move to the per-egress pacer (C2). See §5. |
| 309-312 | `INITIAL_SHORT_TITLE_YEARS`, `SHORT_TITLE_YEARS`, `SHORT_TITLE_YEARS_SOURCE` | file snapshot (plain object) | read once at import (`readShortTitleYearsSnapshot` 287) | n/a | SHARED-SAFE | low | Never written after import; read by `shortTitleYearOverrideFor` 3260. Freeze it. |
| 354, 368 | `STRICT_AUTOGRAB_SETTINGS`, `STRICT_AUTOGRAB_GLOBAL_SETTINGS` | unfrozen config objects | none (grep: no writes; spread at 4140, passed by reference to `cascadeSearch` 4153 / `pickAcceptableRelease`) | n/a | SHARED-SAFE | low | Deep-freeze them. The nested `sortEngine` is shared by reference with `DEFAULT_SEASONAL`. |
| 465 | `strictRuntimeClock` | `let` frozen-input clock | `setStrictRuntimeClock` 473 (from `prepareCertifiedRunManifest` 6876); read by `strictPinnedAiring` 487, `buildTarget` 3388/3512/3568, `strictRuntimeClockSnapshot` 468 (4449, 4822, 6800, 6879, 6898) | No (run-scoped) | PER-CONTEXT | medium | One value per run today. Put it in the run context, which each show context references. |
| 6989-7002 | `unhandledRejection` handler (and removal of Emscripten's) | process handler | `installTrackerAbortGuard` (from `main` 7001) | n/a | SHARED-SAFE | medium | Process-wide by nature. With N shows, one stray rejection ends all of them. See §4. |
| 7062-7063 | `SIGINT`/`SIGTERM` once-handlers | process handler | `main`; removed at 7457-7458 | n/a | SHARED-SAFE | low | Run-level lock release. |

### .local/scripts/strict-autograb-transport.mjs (instance state; one instance at LSA:118)

The module scope holds only constants and `SEARCH_TRANSPORT_METHODS` (l.350, never mutated). All state lives in the
`createStrictAutoGrabTransport` closure (l.462-1539). Because LSA creates one instance at module load, that state is
process-global in practice.

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 480 | `hostBreaker` (states Map in providerHealth.js:62) | circuit breaker (AnimeTosho feed, NyaaCache) | `searchNyaa` cache leg 1177/1181, `getFeed` 1255/1258; read 1164, 1247 | **No** (`resetHostBreakers` only clears cascadeSearch's map) | PER-CONTEXT | high | Uses wall-clock `now`, opens for 10 min, and already leaks across serial rows. |
| 482 | `runs` | Map runId→trace | `beginRun` 513, `releaseRun` 539; read `activeTrace` 525, `getTrace` 532, `endRun` 619 | n/a (per-row begin/release) | PER-CONTEXT | high | The trace becomes the show context's own object. |
| 484 | `pendingByRun` | Map runId→Map(reqId→state) | `beginRun` 514, `getText` 867/873, `tracedGlobalFetch` 1067/1072, `releaseRun` 540; read `endRun` 624 | n/a | PER-CONTEXT | high | `endRun` must abort only its own show's in-flight work. |
| 485 | `activeRunId` | `let` | `beginRun` 515 (throws at 494 if set), `endRun` 651; read 521, 954, 1090, 1521 | n/a | PER-CONTEXT | high | The core blocker for concurrency. Replace with the ALS lookup. |
| 488 | `acceptingRequests` | `let` | `beginRun` 516, `endRun` 623; read 522, 955, 1090 | n/a | PER-CONTEXT | high | Another show's `beginRun` re-opens the gate for show A's late continuations. |
| 489 | `nextRun` | `let` counter | `beginRun` 495 (`strict-${now()}-${++nextRun}`) | No | PER-CONTEXT | low | The run id depends on wall time and order. Derive it from the entry id, or let the canonicaliser normalise it. |
| 490-491 | `installedGlobalFetch`, `globalFetchWrapper` | `let` install bookkeeping | `install` 1491-1494, restore 1500-1502 | n/a | SHARED-SAFE | low | One process-wide wrapper is correct, provided it dispatches through ALS. |
| 1494 | `globalThis.fetch = globalFetchWrapper` | global patch | `install` (LSA:119) | n/a | PER-CONTEXT | high | Must resolve the show context; see §4. Request ids are `trace.requests.length + 1` (701, 930, 1092), so they become per-show automatically. |
| 1496 | `window.seasonal = seasonal` | global patch (IPC surface) | `install` (LSA:119) | n/a | PER-CONTEXT | high | Captured by `bridge.js:155`; see §4. |
| 1535 | `fetchPostCascadeVerification` property | mutable object property | swapped only by `aniZipMappingFetchSelftest` LSA:1117-1131 | n/a | UNUSED | low | Selftest only. The production gate (1521) reads the global `activeRunId`, which is covered by row 485. |

### electron/src/main/seasonal/tsukihimeResponse.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 19 | `proofs` (closure of `createTsukihimeTextRequester`, instance at transport l.877) | Map route→proof (TTL 300 s) | `fetchText` 26, 36; read 30 (validity re-checked 31, 36, 39) | **No** | PER-CONTEXT | high | Decides whether a 404 is a semantic "absent" result (`'{"data":null}'`) and whether a control request is made. |
| 20 | `failedControls` (same closure) | Map route→retry-after (60 s) | `fetchText` set 32, delete 36; read 31 | **No** | PER-CONTEXT | high | Wall-clock lockout shared across shows. |

### electron/src/main/seasonal/providerHealth.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| none | | | | | | | No module-level state. `createHostCircuitBreaker`'s `states` (l.62) is per instance and is listed under the transport's `hostBreaker`. |

### .local/scripts/benchmark-lanes.mjs

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 45 | `workerSeq` | `let` counter | `workerRequest` 59 | n/a | SHARED-SAFE | low | IPC correlation id. Correct multiplexing; carries no show data. |
| 46 | `workerWaiters` | Map seq→resolve | `workerRequest` 55/61 | n/a | SHARED-SAFE | low | Keyed by a unique seq. |
| 47 (+52) | `workerListening` + `process.on('message')` | `let` flag + process handler | `workerRequest` 50-57 | n/a | SHARED-SAFE | low | Installed once. `withCascadeToken` (l.73) is a corpus-wide mutex: in-process concurrency must not route through it (it is a plain call outside lane workers). |

### .local/scripts/strict-relations-artifact.mjs

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 28 | `loadedArtifacts` | Map (progressDir + run fingerprint)→loaded artifact | `loadRelationsArtifact` 349; `resetRelationsArtifactLoadCacheForTest` 357 (selftest) | No | SHARED-SAFE | medium | Caches only a validated, immutable on-disk artifact for this run. Medium because of the first-capture race (§5). |

### common/modules/networking.js (loaded by harness-selfcheck l.85 and statically by seadex.js)

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 19 | `offlineController` | `let` AbortController | `status.subscribe` 36-38 | No | UNUSED | low | Only used by the wrapper's external branch (l.74). In Node that branch is dead: `location` is undefined, so `isExternal` is always false (l.62-67). |
| 22 (+35) | `status` writable (+ subscription) | Svelte-style store | `isOffline` throttled check 225/248/268 | No | PER-CONTEXT | medium | Read by `fetchSeadexTorrents` (seadex.js:98) and harness-selfcheck:86. Pin it to `online` in the strict context; one flip silently empties SeaDex for every show. |
| 55, 57 | `fetch` capture + `window.fetch` wrapper | global patch | import | n/a | SHARED-SAFE | low | A pass-through under Node. It sits below the transport, which captured it as `fetchImpl`/`rawFetchImpl` at LSA:118. |
| 95 (+119) | import-time `networkPing(300)` + `isOffline` closure (`monitor`, `promise`, `resolvePromise`, `throttleWait`, timers) | timer + closure state | `check`/`throttledCheck` 205-297 | No | PER-CONTEXT | medium | The only Node trigger is the untraced startup ping to cp.cloudflare.com. A failure starts a ping loop that never ends while offline (`setTimeout`, not unref'd). |
| 128 | `isAnilistDown` closure | closure state | only from `fetchError` (dead branch) / `printError` | No | UNUSED | low | Not reached on the benchmark path. |

### common/modules/anime/seadex.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 15 | `cache` | Map alId→{at, torrents} (TTL 1 h) | `fetchSeadexTorrents` 124; `resetSeadexCacheForTest` 32 | Yes | PER-CONTEXT | high | Called by cascadeSearch 1193. A hit skips the traced GET. C2 plans a run-wide immutable SeaDex DB, which would be SHARED-SAFE once frozen per run. |
| 19 | `cacheRevision` | `let` | reset 31; read 99/123/129 | Yes | PER-CONTEXT | high | Guards late writes. It is redundant once the cache is per context. |

### common/modules/anime/anitomyParse.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 46 | `anitomyWarmup` | `let` promise gate | `callAnitomy` 63, 68 | No | SHARED-SAFE | low | Only gates WASM boot. Parse output is pure (shown byte-identical under concurrency, per l.36-37). |

### common/modules/anime/titleOwnedTokens.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 1 | `targetMaskCache` | WeakMap target→patterns | `maskPatternsFor` 3-22 | No | SHARED-SAFE | low | Keyed by the per-show target object's identity. |

### common/modules/bridge.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 155 | `SEASONAL` | import-time capture of `window.seasonal` | bound once when cascadeSearch is imported (LSA:120, after `install` at LSA:119) | n/a | PER-CONTEXT | high | Must stay one stable facade that dispatches per show; swapping `window.seasonal` later has no effect. |
| 151-154, 156 | `TORRENT`, `COMMON`, `ANDROID`, `ELECTRON`, `SYNCPLAY` | import-time captures (default objects) | none | n/a | UNUSED | low | `TORRENT` is consulted only in hydrateSeeders' Electron branch (l.30), which Node never reaches. |

### common/modules/seasonal/grab/aliasOwnership.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 86 | `CANONICAL_CACHE` | Map title→reading (cap 50k, cleared wholesale) | `canonicalTitle` 78-82 | No | SHARED-SAFE | low | Pure string memo. |
| 291 | `OPENINGS` | WeakMap target→openings | `titleOpenings` 274/288 | No | SHARED-SAFE | low | Identity-keyed. |
| 339 | `SHARED_OPENINGS` | `let` lazy index | `sharedOpenings` 333-334 | No | SHARED-SAFE | low | Built from the shipped `sharedNames.json`. |
| 641 | `SHARED_NAMES` | `let` lazy index | `sharedNameIndex` 655-673 | No | SHARED-SAFE | low | Same source; rows are frozen. |
| 690 | `keysByBaseCache` | WeakMap index→{size, byBase} | `keysByBase` 697/706 | No | SHARED-SAFE | low | Keyed by the per-show ownership index object. |

### common/modules/seasonal/grab/benchmarkVerifier.js

All rows are Reset No, Resolution SHARED-SAFE, Risk low. They are pure memos: either keyed by string, or keyed by the
identity of a per-show target/paths object, which no other show can reach.

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 40 | `sourceBoundTargets` | WeakSet | `bindNativeIdentity` 45 | No | SHARED-SAFE | low | A privilege mark on a fresh copy made at l.44. |
| 41 | `sourceBoundOriginalTargets` | WeakMap | `bindNativeIdentity` 54 | No | SHARED-SAFE | low | Same. |
| 379 | `relatedMaskTargets` | WeakMap | `relatedMaskTarget` 385 | No | SHARED-SAFE | low | Re-validates the titles on a hit. |
| 440 | `filmTypographyCache` | WeakMap→Map | `filmTypography` 444-447 | No | SHARED-SAFE | low | |
| 502 | `romanizedWordCache` | Map word→fold (cap 50k) | `romanizedWord` 504-507 | No | SHARED-SAFE | low | Pure string memo. |
| 587 | `ownSpellingCache` | WeakMap→Map | `ownSpelling` 596-598 | No | SHARED-SAFE | low | |
| 602 | `spellingNameCache` | WeakMap | `spellingNames` 627 | No | SHARED-SAFE | low | |
| 752 | `ownMainTitleCache` | WeakMap | `ownMainTitles` 780 | No | SHARED-SAFE | low | |
| 1074 | `relatedResidueCache` | WeakMap | `relatedTitleResidues` 1108 | No | SHARED-SAFE | low | |
| 1394 | `canonicalAliasCache` | Map title→canonical (cap 50k) | `canonicalAlias` 1396-1400 | No | SHARED-SAFE | low | Pure string memo. |
| 1822 | `anthologyMembers` | WeakMap target→Set | `partName` 1838-1841 | No | SHARED-SAFE | low | Keyed by target only; the first call's `primary` wins (a within-show quirk only). |
| 3011 | `packGroupCache` | WeakMap paths→WeakMap target | `folderNumbers` 3041-3058 | No | SHARED-SAFE | low | Two-level identity key. |
| 3985 | `folderStandingCache` | WeakMap→Map | `folderStanding` 3997-3998 | No | SHARED-SAFE | low | |

### common/modules/seasonal/grab/cascadeSearch.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 135 | `HOST_BREAKER` | Map host→{failures, trippedAt} | `noteHostResult` 152-164, `hostIsTripped` 145, `resetHostBreakers` 168 | Yes | PER-CONTEXT | high | Wall-clock cooldown (3 min). Also imports `SEASONAL` (bridge) and `appSettings` (settings-stub; read 417, 1858); both are listed in their own modules. |

### common/modules/seasonal/grab/curatedSize.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 68 | `sizeCache` | Map cacheKey→size receipt | `sizeFromTorrentUrl` 316 (via `hydrateCuratedUnknownSizes` 374 from pick.js:488), `installCuratedSizeCacheSnapshotForReplay` 207-208, reset 77; read `snapshotCuratedSizeCacheForReplay` 190 | Yes | PER-CONTEXT | high | The per-row snapshot is a replay input (LSA 4197). A shared map adds other shows' entries to it and suppresses traced fetches. |
| 72 | `sizeCacheRevision` | `let` | reset 76, install 206; read 307/316 | Yes | PER-CONTEXT | high | Late-write guard. |

### common/modules/seasonal/grab/episodeMapping.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 489 | `continuousPackPathReadings` | Map path→reading (cap 20k) | `continuousPackPathReading` 560-567 | No | SHARED-SAFE | low | Keyed by name only. This is safe because the `statesSeason` passed in (l.622) is a pure text predicate. |

### common/modules/seasonal/grab/fansubTier.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 59 | `folded` | `let` Set | `apply` 173 (from `ensureFansubGroups` 186), `resetFansubGroupsForTest` 250 | Yes (re-pinned to seed) | SHARED-SAFE | low | Read by `isFansubGroup` 78 (cascadeSearch 1456, variety 624). Only `ensureFansubGroups` changes it, and only client.js:788 calls that; client.js is not in the graph. So it always equals the committed seed. Freeze it and turn the reset into an assertion. |
| 61 | `shows` | `let` object | `apply` 174, reset 251 | Yes | SHARED-SAFE | low | Read by `fansubGroupsForShow` 94 (cascadeSearch 1459). Same reasoning. |
| 62 | `fetchedAt` | `let` | `ensureFansubGroups` 193/212/228/232, reset 252 | Yes | UNUSED | low | Read only by `ensureFansubGroups`. |
| 63 | `fetchPromise` | `let` | `ensureFansubGroups`, reset 253 | Yes | UNUSED | low | Same. |
| 67 | `cacheRevision` | `let` | reset 249 | Yes | UNUSED | low | Read only in `ensureFansubGroups`. |

### common/modules/seasonal/grab/groupAffinity.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 26 | `groupAffinityVersion` | writable | `write` 50 (from `rememberGroup`, client.js only) | No | UNUSED | low | The affinity *data* is in localStorage key `shiru:lastGroupByMedia`, read by `lastGroupFor` 64 (filters.js 145/159); see shiru-node-globals. |

### common/modules/seasonal/grab/hydrateSeeders.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 2 | `requestSequence` | `let` counter | `scrapeSeederCounts` 38 | No | UNUSED | low | Electron-only branch. Under Node, l.27 returns (or `scrape` is injected at l.28). |

### common/modules/seasonal/grab/pick.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 308 | `oversizeProofTargets` | WeakMap target→proof target | `oversizeProofTarget` 322-330 | No | SHARED-SAFE | low | Identity-keyed. |

### common/modules/seasonal/grab/relations.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 21 | `cache` | `let` parsed relations | `ensureRelations` 436/458/470/475, `installRelationsSnapshotForReplay` 392, reset 43 | Yes | PER-CONTEXT | high | Read by `mapEpisode` 494 / `findSourceMappingTo` 530 (resolve.js 2584/2591) and by snapshot export 344. Pinned-artifact rows could share one run-scoped frozen copy; capture rows cannot. |
| 22 | `fetchPromise` | `let` in-flight de-dup | `ensureRelations` 447/481, install 393, reset 44 | Yes | PER-CONTEXT | high | Cross-show de-dup puts the GET in only one show's trace. |
| 27 | `fetchedSourceText` | `let` raw body | `ensureRelations` 437/446/459/471/476, install 394, reset 45 | Yes | PER-CONTEXT | high | Bound to one transport record (`strictRelationsTraceSourceV2`, LSA 4008). |
| 31 | `replayCacheInstalled` | `let` flag | install 395, `ensureRelations` 438/460/472/477, reset 46 | Yes | PER-CONTEXT | high | Disables the TTL. |
| 32 | `cacheRevision` | `let` | reset 42, install 391; read 443/457/466/481 | Yes | PER-CONTEXT | high | Late-write guard. It also reads/writes localStorage `seasonalAnimeRelations` (403/425). |

### common/modules/seasonal/grab/resolve.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 479 | `RESOLVE_CACHE` | WeakMap target→Map(key→verdict) | `resolveReleaseToTarget` 1106/1124-1126 | No | SHARED-SAFE | low | Identity-keyed per show. A verdict can depend on the relations data, which is per show once relations is per context. |

### common/modules/seasonal/grab/titleNormalize.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 737 | `punctuationCache` | Map (cap 1024, FIFO) | `foldPunctuation` 791-792 | No | SHARED-SAFE | low | Pure string memo. |
| 742 | `alnumCache` | Map | `memoTitle` 751 via `foldAlnum` 803 | No | SHARED-SAFE | low | Eviction affects only speed. |
| 743 | `seasonScriptCache` | Map | `memoTitle` via `normalizeSeasonScript` 148 | No | SHARED-SAFE | low | |
| 744 | `seasonWordsCache` | Map | `stripSeasonWords` 1519-1520 | No | SHARED-SAFE | low | Returns copies. |
| 5113 | `MATCH_FORM_CACHE` | Map (cap 4000) | `matchForms` 5176-5177 | No | SHARED-SAFE | low | Returns the cached object by reference; callers must treat it as read-only. |
| 5225 | `looseMatchCache` | Map | `titlesLooselyMatch` 5242-5243 | No | SHARED-SAFE | low | |

### common/modules/seasonal/settings.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 67 | `seasonalSettings` | derived store | derived from `settings` | No | UNUSED | low | It has no subscriber on the benchmark path (only client.js). pick.js uses `getSeasonalSettings` only as a default parameter, and the benchmark always passes settings explicitly. |

### common/modules/util.js

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 106 | `baseFontSize` | readable store | none (DOM ResizeObserver only) | No | UNUSED | low | Never subscribed under Node. |

### scripts/settings-stub.mjs (resolved for `@/modules/settings.js`)

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 13 | `settings` | writable (global app settings) | LSA `strictAutograbCascade` 4138 (set), 4241 (restore) | Partly (set/restore per row) | PER-CONTEXT | high | Read by cascadeSearch 417 (usenet) and 1858 (`adult === 'hentai'` sukebei routing). A concurrent restore flips another show's routing. |
| 14-16 | `sync`, `profiles`, `debugStore` | writables | none | No | UNUSED | low | |
| 17-18 | `alToken`, `malToken` | `export let` | none | No | UNUSED | low | Read only by networking's AniList ping (not reached). |

### scripts/ui-stub.mjs (resolved for `svelte-sonner` / `*.svelte`)

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 26-32 | `nowPlaying`, `files`, `updateState`, `playActive` writables; `TABS`, `platformMap` | stub stores/objects | none | No | UNUSED | low | `toast` (l.21) is a stateless Proxy. |

### scripts/shiru-node-globals.mjs (preload via shiru-node-hooks.mjs → shiru-node-env.mjs:25)

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 35-41 (store 36) | `globalThis.localStorage` + backing `store` Map | global patch + Map | relations 425, fansubTier 214/257, groupAffinity 49, harness-selfcheck 79-81, LSA `resetStrictRuntimeCaches` 3968/3997-3998 and `strictAutograbCascade` 4134/4243 | Partly (3 keys removed/restored per row) | PER-CONTEXT | high | Save/restore races under concurrency. Use a per-show Storage; see §4. |
| 11-33 | `window` alias, `window.dispatchEvent` no-op, `CustomEvent`, `navigator.onLine = true` | global shims | import | n/a | SHARED-SAFE | low | Constant shims with no per-show content. |

### scripts/windows-fs-retry.mjs

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 14-19 | `fs.renameSync` replacement (+ `Symbol.for` flag) | global patch | import (LSA:34) | n/a | SHARED-SAFE | medium | It holds no show data, but `Atomics.wait` (up to ~6 s) blocks the event loop, which shifts every in-flight show's deadlines. Use an async retry in concurrent mode. |

### scripts/ensure-anitomyscript-vendor.mjs (+ generated vendor `index.js`)

| Line | Name | Kind | Mutated by | Reset per row today? | Resolution | Risk | Notes |
|---|---|---|---|---|---|---|---|
| 15 | `packageDir` | `let` set once at import | import | n/a | SHARED-SAFE | low | Boot-time path. |
| 92 (template) | `anitomyModule` in the generated `scripts/vendor-anitomyscript/index.js` | third-party WASM instance | first parse | n/a | SHARED-SAFE | low | Synchronous, stateless parse. The Emscripten glue installs `process.on('uncaughtException'/'unhandledRejection')`; see §4. |

### Loaded modules with no module-level mutable state

These were checked and found to have none:
- harness-selfcheck, probe-gates, strict-benchmark-lock, anilist-auth
- benchmark-verdict, benchmark-scope, benchmark-targeted-scope, benchmark-streaming-io
- shiru-node-hooks, shiru-node-env (boot-time env writes only), shiru-resolve-hook
- client/lib/announceScrape, seederScrape
- electron animetoshoParse, nyaaHtmlParse, providerSeeders, torrentioParse, torznabParse, tsukihimeParse
- anitomyGroup, episodeFromName, releaseLanguage, videoFiles
- library/lists, support, torrentSafety, seasonal/defaults
- grab: animetoshoHosts, baselineOrSearch, candidateInspection, catalogReference, deliveryPlan, episodeField, filters,
  groupFold, hashRematch, listedTrust, mergeByHash, nsfwHosts, nyaaCache, nyaaExistence (its `cache` at l.110 is per
  instance, created per row at LSA:4517), privateAvailability, rankCandidates, reasons, releaseQuality, searchQueries,
  showAliases, simpleSearchQueries, sortEngine, torrentId, torrentPayload, usenetReady, variety, verifiedSelection
- fansubGroups.js (frozen data, never mutated)

### Never-loaded modules (25): all UNUSED

Each of these is reachable only through `networking.js:175` (UI click), `lists.js:147` (`loadLibraryLists`, uncalled)
or the Electron-only branches of hydrateSeeders/enqueue/statusBridge. Every row: Reset No, Resolution **UNUSED**, Risk
low. They are listed so that a later import change that starts loading them gets noticed.

| Module | Line | Name | Kind |
|---|---|---|---|
| anime/anime.js | 761 | `episodeMetadataMap` | Map |
| anime/anime.js | 910 | `concurrentRequests` | Map |
| anime/anime.js | 962 | `aniRateLimitPromise` | `let` |
| anime/anime.js | 964 | `aniFailUntil` | Map |
| anime/anime.js | 966-973 | `aniLimiter` | Bottleneck instance + handler |
| anime/anime.js | 25-43 | `COMMON.onRequestPlay`, clipboard listeners | import-time registrations |
| anime/animedubs.js | 75 | `malDubs` | class instance |
| anime/animehash.js | 6 | `hashes` | writable |
| anime/animehash.js | 10 | `liveSeasonalFileMappings` | Set |
| anime/animeprogress.js | 19 | `animeProgressStore` | writable |
| anime/animeresolver.js | 14 | default `AnimeResolver` | class instance |
| anime/animeschedule.js | 455 | `animeSchedule` | class instance |
| cache.js | 12 | `openDBs` | Map |
| cache.js | 16 | `migrationStatus` | writable |
| cache.js | 48 | `batchWriters` | Map |
| cache.js | 438 | `mediaCache` | `export let` |
| cache.js | 1438 | `cache` | `export let` Cache instance |
| episodes.js | 153 | `episodesList` | class instance |
| lib/clipboard.js | 12 | default EventTarget | class instance |
| navigation.js | 9 | `files` | writable |
| navigation.js | 50-51 | `playPage` + subscribe | writable |
| navigation.js | 251, 259 | `COMMON.onRequestPage/Modal` | import-time registrations |
| navigation.js | 633 | `historyManager` | class instance |
| notification/manager.js | 8-10 | `localNotifications`, `unreadCount` | writable/derived |
| notification/manager.js | 13-26 | `debounceNotify`, `debounceMarkRead`, `debounceAsBatch` | debouncers (timers) |
| notification/manager.js | 16, 30 | `mediaCache.subscribe`, `localNotifications.subscribe` | subscriptions |
| providers/anilist/anilist.js | 20-23 | `date`, `currentSeason`, `currentYear` | import-time wall-clock capture |
| providers/anilist/anilist.js | 1390 | `anilistClient` | class instance |
| providers/fallback/fallback.js | 48 | `fallbackSource` | writable |
| providers/fallback/fallback.js | 445-448 | `fallbackClient` + `status.subscribe` | instance + subscription |
| providers/helper.js | 17 | `Helper.statusName` | static class field |
| providers/myanimelist/myanimelist.js | 385 | `malClient` | class instance |
| rss.js | 240 | `RSSManager` | class instance |
| sections.js | 15-17, 94 | `hasNextPage`, `key`, `search`, `sections` | writables |
| sections.js | 100, 18, 114, 396 | `debounceUpdate`, subscriptions, `window` listener | timers/registrations |
| sections.js | 326 | `mappedSections` | `let` |
| sections.js | 327-328 | `manager` + `mapSections()` | instance + import-time call |
| torrent.js | 19 | `_settings` | `let` |
| torrent.js | 23-24 | `seasonalProofSequence`, `seasonalProofSessionId` | `let` counters |
| torrent.js | 25-26 | `seasonalProofRuns`, `terminalSeasonalProofRuns` | Map/Set |
| torrent.js | 76-80, 119 | `loadingSession`, `loadedTorrent`, `stagingTorrents`, `seedingTorrents`, `completedTorrents`, `torrentPortReady` | writables |
| torrent.js | 82, 143 | clipboard listener, `connectTorrentPort()` | import-time side effects |
| seasonal/grab/localDisk.js | 14 | `localDiskMap` | writable |
| seasonal/grab/localDisk.js | 16-20 | `scanTimer`, `scanning`, `lastCards`, `torrentWatchStarted` | `let` |
| seasonal/grab/notify.js | 15, 17 | `notifiedReady`, `notifiedForeign` | Set |
| seasonal/grab/statusBridge.js | 15-20 | `started`, `syncTimer`, `syncInFlight`, `syncPending`, `stores` | `let` |

The remaining never-loaded modules have no module-level mutable state: notification/util, providers/fallback/normalize,
providers/lib/mutationqueue, seasonal/grab/enqueue (constants only).

### Third-party state that matters (not walked)

- **anitomyscript**: one shared WASM instance (vendor `anitomyModule`). Parsing is synchronous and pure, so SHARED-SAFE.
  Its Emscripten glue registers process `uncaughtException`/`unhandledRejection` handlers.
- **undici (Node global fetch)**: a process-wide connection pool/dispatcher. C2's per-IP egress needs per-egress
  dispatchers chosen from the show context, not a global `setGlobalDispatcher`.
- **simple-store-svelte / svelte/store**: store internals hold the subscriber lists of the stores above.
- **debug**: a global namespace-enable state from `DEBUG`; it carries no show content.
- **webtorrent / memory-chunk-store** (LSA 2254): a client is created per call and destroyed. Its DHT/tracker sockets
  are per client.
- **Pure**: parse-torrent, bencode, uint8-util.
- **bottleneck**: only in never-loaded modules.

## 4. Global patches and how they must resolve the AsyncLocalStorage context

Proposed shape: one `strictContext = new AsyncLocalStorage()`.
- A run context holds the clock, the manifest, the relations artifact and, later, the SeaDex DB.
- Each show context points at the run context and owns:
  - `transport` (its own trace, pending map, breakers and TsukiHime requester);
  - `localStorage` (a fresh Map);
  - `appSettings` (a frozen strict profile);
  - `caches` (seadex, relations, curatedSize, cascade `HOST_BREAKER`);
  - `metadataPacer` (or egress handle);
  - `target`.
- Rule for every patch below: the patch is installed **once** at boot as a stable facade. On every call it does
  `const ctx = strictContext.getStore(); if (!ctx) throw new Error('strict_context_missing:<surface>')`. It never falls
  back to a process default, never "restores" anything per row, and never inspects a global "active run".

| Patch | Where | Today | Required behaviour |
|---|---|---|---|
| `window.seasonal` | transport `install` l.1496 (LSA:119). Captured permanently by `bridge.js:155` when cascadeSearch is imported (LSA:120) | Methods close over the singleton transport and use `activeTrace()` (l.520), which reads the global `activeRunId`; with no run it starts an implicit one | Install a facade whose `searchNyaa/searchNyaaTop/searchAnimetosho/searchTorrentio/searchTsukihime/searchNewznab` call `ctx.transport.seasonal.<m>`. A missing ctx or closed run throws (no implicit run). Because of the import-time capture, the object identity must never change after LSA:119. |
| `globalThis.fetch` | transport `install` l.1494 (`tracedGlobalFetch` l.947) | No active run → raw, **untraced** pass-through (l.954-957); otherwise recorded into the global active trace | Look up ctx. Inside a cascade, record into `ctx.transport`. After `endRun`, throw (late continuation). Post-cascade work keeps using the explicit `ctx.transport.fetchPostCascadeVerification`, gated on *that show's* run state, not the global one (today l.1521 refuses while any run is active). No ctx: throw, except an explicit boot allowlist (see networking). |
| `window.fetch` (networking) | networking.js:55-57, installed before the transport (harness-selfcheck at LSA:75-78) | Pass-through under Node (`location` undefined → `isExternal` false) | Keep it as the inner layer, or bypass it by constructing the transport with an explicit `fetchImpl`. It must never consult the process `status` for strict traffic. |
| networking `status` + startup ping + monitor timers | networking.js:22, 95-97, 241-262 (`setTimeout(checkLoop)` not unref'd), 282 | One untraced ping at import; a failure can set `status='offline'` for the whole process, and SeaDex then returns `[]` (seadex.js:98) | In strict mode, skip the startup ping, or make `status` read ctx (pinned `online`) so the offline gate cannot silently empty a show. Any offline verdict must fail the row loudly, not return empty. |
| `localStorage` | shiru-node-globals.mjs:35-41 (LSA:44-52 is dead) | One Map; LSA removes and restores keys around each row | Replace with a Storage facade: `getItem/setItem/removeItem/clear` → `ctx.localStorage` (fresh per show); throw without ctx. Then delete the save/restore code (LSA 3958-3959, 3968, 3997-3998, 4059, 4134, 4243). The boot-time harness check (harness-selfcheck:79-82) runs inside a boot ctx. |
| App settings store | settings-stub.mjs:13 (`@/modules/settings.js` under Node) | LSA sets it (4138) and restores it (4241) per row | `settings.value` getter → `ctx.appSettings` (frozen strict profile); setter throws in strict mode. Remove the per-row set/restore. |
| Clock | none patched today | `strictRuntimeClock` (LSA:465) feeds `buildTarget`. Production code reads `Date.now()` directly: cascade deadlines, breakers, TTLs, `pick` skip `updatedAt`, `sortEngine.freshnessPoints` and `filters.groupLadderAt` defaults, `seederAvailability` `asOfMs`, transport `now` | Do **not** monkeypatch `Date`. A process-wide override would leak across shows and break libraries. Keep the clock in the run context and pass it explicitly (target fields as today, transport `opts.now`, breaker `now`). If a helper `strictNow()` is introduced, it reads ctx and throws without one. |
| `process.on('unhandledRejection')` | LSA 6989-7002 (removes Emscripten's rethrower, rethrows anything else) | Any stray rejection ends the process | It stays process-wide; ALS context is not reliably available in this handler. Policy: keep the bittorrent-tracker allowlist. For anything else, mark every in-flight show as `deferred/retryable` (never save a partial row) and exit non-zero. Log the shows in flight from a registry the scheduler keeps. |
| Emscripten `process.on('uncaughtException'/'unhandledRejection')` | anitomyscript glue (installed at first parse, in harness-selfcheck before `main`) | `unhandledRejection` is removed by LSA. `uncaughtException` stays (it rethrows) | Same policy as above; fine as process-wide. |
| `SIGINT`/`SIGTERM` | LSA 7062-7063 | Release the benchmark lock, exit 130 | Unchanged (run-level). |
| `process.on('message')` / `process.once('exit')` | benchmark-lanes 52 / 230 | Lane IPC | Unchanged for forked lanes. In-process concurrency should not call `withCascadeToken`'s IPC path. |
| `fs.renameSync` retry | windows-fs-retry.mjs:14-19 | Synchronous `Atomics.wait` backoff | Shared is fine, but blocking stalls all shows' deadlines. Use an async retry, or keep renames off the hot path. |
| Module-level timers | networking.js (ping timer 185, monitor 258, throttle 282) | Only module-level timers in the loaded graph; no `setInterval` anywhere in it | Covered by the networking row. All other timers are per call (cascade, transport, metadata budget). |

Two invariants to test: (a) any `seasonal.*`, `fetch`, `localStorage` or `settings.value` access with no store throws;
(b) two shows started together produce traces that each contain only their own request ids, and run ids derived from
the entry id.

## 5. Ordering- and time-dependent state

- **`nextTorrentMetadataRequestAt` (LSA:222).**
  - Problem: one global "next free slot" for selected-torrent metadata (`TORRENT_MANIFEST_GAP_MS`). It is assigned in
    call order, and `waitForTorrentMetadataSlot` returns false once the wait would exceed the show's budget. With N
    shows, a show's metadata outcome (`fetched` vs deadline manifest) depends on how many other shows queued first.
  - Fix: politeness pacing belongs to the per-egress pacer (C2: each IP 2 in flight / 600 ms gap). Queue wait must not
    be charged against a show's metadata budget, or the budget must be measured in attempts, not wall time.
- **Breakers.**
  - The three breakers are: cascade `HOST_BREAKER` (3 timeouts → 3 min skip, `Date.now`); the transport `hostBreaker`
    (3 failures → 10 min, never reset even today); and TsukiHime `proofs`/`failedControls` (300 s / 60 s, never reset).
  - All three make one show's request set depend on what other shows experienced and when.
  - Fix: per show context, created fresh per show. The two the reset function misses also leak across *serial* rows
    today (row N's trace depends on row N-1); fixing them changes current output, so this is worth a separate note in
    the determinism report.
  - If a run-wide "this host is down" decision is wanted, it must be an explicit run-level verdict recorded in the run
    manifest, not ambient process state.
- **SeaDex / relations / curated-size de-duplication.**
  - `fetchPromise` (relations.js:22) and the memo maps hand one show's response to another without a trace record.
    Under strict rules every runtime input a show uses must be in its own trace or in a run-scoped, hash-pinned
    artifact.
  - Fix: per context. Later, a run-level immutable SeaDex DB (C2) and the pinned relations artifact can be shared
    read-only, provided their hash is cited in each show's receipt.
- **Relations artifact first capture (strict-relations-artifact.mjs).** When no artifact exists, every row is
  `capturing_fresh`. Two concurrent first rows each write an artifact, and `loadRelationsArtifact` then sees two files
  (`loaded.length > 1`) and returns `invalid` for the rest of the run. Fix: capture the relations artifact once in the
  run context before releasing the show pool, or serialise first capture behind a run-level once-promise.
- **Runtime clock (LSA:465).** It is set once per run from the manifest (6876) and validated (6898); `buildTarget` reads
  it. Keep it run-scoped and immutable after install, and reference it from each show context. Production wall-clock
  reads that still affect decisions:
  - `filters.groupLadderAt` (`now = Date.now()`) and `sortEngine.freshnessPoints` defaults. They are safe only if strict
    callers always pass the run clock; worth an assertion.
  - Cascade deadlines (`deadlineAt`), which are wall-clock by design. C3 has to show they do not change decisions under
    randomised latency.
- **Run ids and request ids.** The run id is `strict-${now()}-${++nextRun}` (transport l.495) and depends on time and
  order. Request ids are `trace.requests.length + 1`, so they are per-trace and stable once the trace is per show. Within
  one show, requests started concurrently (curated-size pool, phase-1 hosts) are still numbered in completion-start
  order. `endRun` sorts `runtimeInputs.requestIds` (l.648), but the canonicaliser has to normalise the record order for
  C3.
- **Target mutations.** `cascadeSearch` sets `target.anidbAid` from an AnimeTosho title result (l.1047);
  `strictTargetMutations` (LSA:4270) audits it. The target is a per-show object, so this is per-context already. Keep
  building a fresh target per show and never share a target object (or anything reachable from it) between concurrent
  shows: several identity-keyed memos (RESOLVE_CACHE, benchmarkVerifier WeakMaps) assume one target belongs to one show.
- **Save/restore pairs.** The settings store (4138/4241) and the localStorage keys (3958-3998, 4059/4134/4243) are
  correct only when rows do not overlap. Under ALS they should disappear rather than be made "concurrency-safe".
- **Event-loop stalls.** These are `windows-fs-retry` (`Atomics.wait`) and large synchronous JSON or hash work
  (relations parse, sharedNames index build on first use). They shift other shows' wall-clock deadlines. Build lazy
  shared indexes (`sharedNameIndex`, `sharedOpenings`) at boot, before shows start.

## 6. Appendix: modules visited

Static import graph: 112 nodes. **Loaded at runtime: 87** (85 JS/MJS + 2 JSON):

```
.local/scripts/anilist-auth.mjs
.local/scripts/benchmark-lanes.mjs
.local/scripts/harness-selfcheck.mjs
.local/scripts/library-search-audit.mjs
.local/scripts/probe-gates.mjs
.local/scripts/strict-autograb-transport.mjs
.local/scripts/strict-benchmark-lock.mjs
.local/scripts/strict-relations-artifact.mjs
client/lib/announceScrape.js
common/modules/anime/anitomyGroup.js
common/modules/anime/anitomyParse.js
common/modules/anime/episodeFromName.js
common/modules/anime/releaseLanguage.js
common/modules/anime/seadex.js
common/modules/anime/titleOwnedTokens.js
common/modules/anime/videoFiles.js
common/modules/bridge.js
common/modules/library/lists.js
common/modules/networking.js
common/modules/seasonal/defaults.js
common/modules/seasonal/grab/aliasOwnership.js
common/modules/seasonal/grab/animetoshoHosts.js
common/modules/seasonal/grab/baselineOrSearch.js
common/modules/seasonal/grab/benchmarkVerifier.js
common/modules/seasonal/grab/candidateInspection.js
common/modules/seasonal/grab/cascadeSearch.js
common/modules/seasonal/grab/catalogReference.js
common/modules/seasonal/grab/curatedSize.js
common/modules/seasonal/grab/deliveryPlan.js
common/modules/seasonal/grab/episodeField.js
common/modules/seasonal/grab/episodeMapping.js
common/modules/seasonal/grab/fansubGroups.js
common/modules/seasonal/grab/fansubGroups.json
common/modules/seasonal/grab/fansubTier.js
common/modules/seasonal/grab/filters.js
common/modules/seasonal/grab/groupAffinity.js
common/modules/seasonal/grab/groupFold.js
common/modules/seasonal/grab/hashRematch.js
common/modules/seasonal/grab/hydrateSeeders.js
common/modules/seasonal/grab/listedTrust.js
common/modules/seasonal/grab/mergeByHash.js
common/modules/seasonal/grab/nsfwHosts.js
common/modules/seasonal/grab/nyaaCache.js
common/modules/seasonal/grab/nyaaExistence.js
common/modules/seasonal/grab/pick.js
common/modules/seasonal/grab/privateAvailability.js
common/modules/seasonal/grab/rankCandidates.js
common/modules/seasonal/grab/reasons.js
common/modules/seasonal/grab/relations.js
common/modules/seasonal/grab/releaseQuality.js
common/modules/seasonal/grab/resolve.js
common/modules/seasonal/grab/searchQueries.js
common/modules/seasonal/grab/seederScrape.js
common/modules/seasonal/grab/sharedNames.json
common/modules/seasonal/grab/showAliases.js
common/modules/seasonal/grab/simpleSearchQueries.js
common/modules/seasonal/grab/sortEngine.js
common/modules/seasonal/grab/titleNormalize.js
common/modules/seasonal/grab/torrentId.js
common/modules/seasonal/grab/torrentPayload.js
common/modules/seasonal/grab/usenetReady.js
common/modules/seasonal/grab/variety.js
common/modules/seasonal/grab/verifiedSelection.js
common/modules/seasonal/settings.js
common/modules/support.js
common/modules/torrentSafety.js
common/modules/util.js
electron/src/main/seasonal/animetoshoParse.js
electron/src/main/seasonal/nyaaHtmlParse.js
electron/src/main/seasonal/providerHealth.js
electron/src/main/seasonal/providerSeeders.js
electron/src/main/seasonal/torrentioParse.js
electron/src/main/seasonal/torznabParse.js
electron/src/main/seasonal/tsukihimeParse.js
electron/src/main/seasonal/tsukihimeResponse.js
scripts/benchmark-scope.mjs
scripts/benchmark-streaming-io.mjs
scripts/benchmark-targeted-scope.mjs
scripts/benchmark-verdict.mjs
scripts/ensure-anitomyscript-vendor.mjs
scripts/settings-stub.mjs            (for @/modules/settings.js)
scripts/shiru-node-env.mjs           (preload)
scripts/shiru-node-globals.mjs       (preload)
scripts/shiru-node-hooks.mjs         (preload, --import)
scripts/shiru-resolve-hook.mjs       (loader hook)
scripts/ui-stub.mjs                  (for svelte-sonner / *.svelte)
scripts/windows-fs-retry.mjs
```

**In the static graph but never loaded on the benchmark path (25)**: only reached through `networking.js:175`,
`library/lists.js:147`, or the Electron-only dynamic imports in hydrateSeeders/enqueue/statusBridge/localDisk/torrent:

```
common/modules/anime/anime.js
common/modules/anime/animedubs.js
common/modules/anime/animehash.js
common/modules/anime/animeprogress.js
common/modules/anime/animeresolver.js
common/modules/anime/animeschedule.js
common/modules/cache.js
common/modules/episodes.js
common/modules/lib/clipboard.js
common/modules/navigation.js
common/modules/notification/manager.js
common/modules/notification/util.js
common/modules/providers/anilist/anilist.js
common/modules/providers/fallback/fallback.js
common/modules/providers/fallback/normalize.js
common/modules/providers/helper.js
common/modules/providers/lib/mutationqueue.js
common/modules/providers/myanimelist/myanimelist.js
common/modules/rss.js
common/modules/seasonal/grab/enqueue.js
common/modules/seasonal/grab/localDisk.js
common/modules/seasonal/grab/notify.js
common/modules/seasonal/grab/statusBridge.js
common/modules/sections.js
common/modules/torrent.js
```

**Bare (third-party) specifiers seen, not walked**:
- anitomyscript (redirected to the generated vendor copy)
- bencode
- bottleneck (never-loaded modules only)
- debug
- fast-deep-equal/es6, rfdc, fuse.js, js-levenshtein, lucide-svelte, svelte/easing (never-loaded modules, or util.js imports with no state)
- memory-chunk-store, webtorrent (LSA dynamic)
- parse-torrent
- simple-store-svelte, svelte/store
- uint8-util
- node: builtins

**Not in the graph** (for the record): the Electron main-process providers `electron/src/main/seasonal/nyaa.js`
(`responseCache` l.76), `ledger.js` (`cache`/`loaded` l.19-20), `http.js`, `animetosho.js`, `torrentio.js`,
`tsukihime.js`, `ipc.js`, `index.js`, and `common/modules/seasonal/grab/client.js` (the only caller of
`ensureRelations`/`ensureFansubGroups`/`rememberGroup` outside the harness). The benchmark replaces them with the
strict transport, so their state cannot affect a strict row unless an import is added.
