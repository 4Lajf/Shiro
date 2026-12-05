# 03. How it fits together

What each part of the two repos does, at the level a new chat needs so it does not break things. Every path below was read on
2026-11-13 (the files at that day's `master`). `<app>` is the app repo (this one, GitHub `4Lajf/Shiru`), `<server>` is the server
repo (GitHub `4Lajf/anime-release-index`). History is left out on purpose: for why something is as it is, see `02-decisions.md`.

## The two repos in one picture

| | The app (`<app>`) | The server (`<server>`) |
|---|---|---|
| What it is | The desktop player (Electron), a fork of the original author's Shiru. Shows what you follow, lists downloads, downloads, plays. | The release finder. For every show and episode it searches, decides which download is the right one, proves the file, counts seeders, and publishes one ready list per episode. |
| Where it runs | On the viewer's PC (Android build exists, `capacitor/`, nothing run on a device recently). | One Docker Compose resource in Coolify on the owner's rented server; heavy runs on rented machines (Daytona). |
| How they talk | The app reads the server's files and a few routes over `https://anime.anithing.moe` (Cloudflare in front). | The server never calls the app. |
| Who owns shared code | The app keeps byte-for-byte copies of 19 files the server owns (name parsers, file safety, test hooks). | Owns them, under `<server>/src/shiru/`. |

The rule behind the split (owner's): finding, judging and proving happen only on the server; the app only re-orders and filters the
one complete list the server publishes for an episode, and downloads and plays. The app keeps no copy of the judging code; a guard
(`finder-moved`) fails if it comes back.

## The app

### Folders that matter
| Folder | What is in it |
|---|---|
| `<app>/common/` | The screens (`routes/`, `components/`, `modals/`) and the app's logic (`modules/`). Built into the desktop app by webpack (`common/webpack.config.cjs`). |
| `<app>/common/modules/seasonal/` | Our biggest addition: the "Seasonal" home, delay notices, air dates, automatic downloads. `grab/` inside it is everything that talks to the server and acts on its answers. |
| `<app>/electron/` | The desktop shell. `electron/src/main/` is the main process (downloads engine wiring, Usenet, IPC); `electron/package.json` pins Electron (45.2.3 today). |
| `<app>/client/` | The torrent side (`client/lib/`, e.g. `defaultDownloadDir.js`). |
| `<app>/web/` | The public web search page; the server builds it from an app commit (`<server>/scripts/web-ui-sync.mjs`) and serves it at `/`. |
| `<app>/vendor/` | `electron-libmpv`, vendored N-API native addon bridging `libmpv` into Electron 45 `sharedTexture` zero-copy rendering (replaces the deleted HTML5/JASSUB/`matroska-metadata` stack). |
| `<app>/scripts/` | The test files of the whole test, the app check (`smoke.mjs`), and the shared-file tools. |
| `<app>/docs/foundation/` | This folder. |
| `<app>/.local/` | Not in git (`.gitignore` line 25). The coordinator's tools, job logs, look tools and old data. **It does not travel with a clone.** See the path table at the end of `04-recurring-jobs.md`. |

### What talks to the server
- `<app>/common/modules/seasonal/grab/releaseIndexClient.js`: the one client. `RELEASE_INDEX_DEFAULT_URL = 'https://anime.anithing.moe'`
  (line 22), 8 s time-out, a 10-minute gap before asking the same episode again, 70 s for an own-settings list.
- `<app>/common/modules/seasonal/grab/servedDelivery.js`, `servedChoiceCore.js`, `rankedModal.js`: read the served answer and the
  episode's list, and pick what an automatic download takes.
- `<app>/common/modules/seasonal/grab/releaseIndexSearch.js`, `possiblyInaccurate.js`, `privateAvailability.js`: how the served rows,
  the "Possibly inaccurate" rows and the private-tracker rows are turned into the release window's sections.
- `<app>/common/modules/seasonal/grab/byItself.js`: the one part that decides what a show gets by itself (merged 13 Nov, R353).

### Our code beside the original author's
- The fork point is commit `e5c17df6` (exists in this repo). A file that existed there is the original author's: check with
  `git cat-file -e e5c17df6:<path>`. New work goes into files of our own; an original file gets the smallest seam (one call, one
  import). Do not reformat or reword original code without a behaviour reason.
- Five original files are kept although nothing uses them (`TorrentResults.svelte`, `TrailerModal.svelte`, `NotificationCard.svelte`,
  `NotificationCardSk.svelte`, `torrentManager/components/TorrentCard.svelte`), so the original's updates merge cleanly. The guard
  `original-files-unused` fails if anything imports them. Our replacements: ReleaseSearch, ShowVideos, NotificationRow,
  NotificationRowSk, DownloadRow.
- Measuring how much of ours sits in original files: `<app>/.local/code-reduction/upstream-surface.py` and `conflict-kinds.py`
  (not in git).

### Where settings' defaults and user-facing texts live
- General settings defaults: `<app>/common/modules/util.js`, `export const defaults` (line 639). Loaded and merged by
  `<app>/common/modules/settings.js`.
- Seasonal settings defaults: `<app>/common/modules/seasonal/defaults.js` (`DEFAULT_SEASONAL`).
- A changed default never reaches a stored setting. Older installs are moved once by `<app>/common/modules/settingsMoves.js`
  (an id per move, recorded in each account's settings under `settingsMovesDone`).
- Words the viewer reads: our messages go through `<app>/common/modules/plainWords.js` (no technical terms; the original's files call
  it through one-line seams). Dates through `<app>/common/modules/humanDate.js`. Several tests pin exact sentences
  (`<app>/scripts/plain-words-selftest.mjs` and others): rewording a sentence can turn the whole test red elsewhere.

### Files shared with the server
- `<app>/scripts/shared-with-server.json`: 19 `files` (the server's, copied byte for byte), 2 `waitingForServer` (the app's copy is
  right, the server takes it at its next matcher version), 2 `notShared` (same name, different module: `usenetIndexers.js`,
  `seasonal/defaults.js`).
- Never edit a listed file in the app. Change it in the server repo, then `node scripts/shared-from-server.mjs <server checkout> [<commit>]`.
  `scripts/shared-with-server-selftest.mjs` (in the whole test) and the guard `shared-with-server` fail on any difference.

### The app's checks
- The whole test: `pnpm test` = seven groups (`test:seasonal`, `test:catalog-reference`, `test:verified-selection`,
  `test:autograb-delivery`, `test:providers`, `test:modules`, `test:modules-2`), read from `<app>/package.json`. They test behaviour;
  they never build or start the app.
- The app check: `pnpm smoke` (`<app>/scripts/smoke.mjs`) builds the app, starts it on a throwaway profile and opens the main screens.
- The guard checks live OUTSIDE both repos: `D:/Projekty/shiru-guards` (22 guards; a local git repo with no remote). The five attack
  tools live in `<app>/.local/untrusted-security-audit-2026-11-11/tools/` (not in git). Both must be copied to a new PC by hand.

## The server

### Folders that matter
| Folder | What is in it |
|---|---|
| `<server>/scripts/vps-server.mjs` | The server process: the API, the 60 s poll loop, the lanes. Rate limits at lines 330-357. |
| `<server>/src/live/` | The running server's parts (about 150 files): `pipeline.mjs` (runs the matcher for one episode), `rejudge.mjs` (the re-judge lane), `needs-lane.mjs` (the fetch queue), `rolling-import.mjs` (takes in a night's changed answers), `publish-guard.mjs` (which matcher versions may serve), `pin-hold.mjs`, `status-files.mjs`, `polite.mjs` (per-site request limits), `egress.mjs` (the proxy pool), `ops.mjs` (health). |
| `<server>/src/shiru/` | The server's copy of the app's matcher code (below). |
| `<server>/src/cloud/` | Writes the published files (`site.mjs`) and counts seeders (`swarm.mjs`, `BANDS` = how often a release is re-counted by its age). |
| `<server>/config/` | `shiru-commit.json` (the matcher version file), `pin-hold/`, `pin-affected/`, `pin-parity/` (one file per version), plus small rule lists. |
| `<server>/deploy/coolify/` | `Dockerfile`, `entrypoint.sh`, `Caddyfile` (the web front), `rolling-rejudge.sh` (the nightly run), `server-gate.sh` / `server-parity.sh` (the matcher's full check, started on the server), `ri-heavy.sh` (the one-heavy-job lock), `seed-data.sh`, `test/compose-test.sh`. |
| `<server>/docker-compose.yml` | The two services (`web` = Caddy, the one public site; `index` = the server process) and every setting with its default. |
| `<server>/tools/daytona/` | Everything that runs on rented machines. `py` is the launcher's python (the durable venv). |
| `<server>/test/` | The server's own suite (`node --test`), about 1,480 tests. |
| `<server>/docs/` | `coolify.md` (deploying and settings), `server-ops.md` (what runs), `rolling-rejudge.md` (the nightly run), `harness.md`, `ri-heavy.md`, `api.md`, `owner-rules.md`. |
| `<server>/data/` | Not in git: replay inputs, results, gate data on the PC. The live data is in the server's Docker volume (name ends in `ri-data`), mounted at `/data`. |

### The store of releases
Everything the server has seen: the Nyaa and Sukebei listings (crawled continuously, `src/live/list-sweep.mjs` and the crawl in the
index process), Anime Tosho rows, Usenet rows, the release database the live server searches (`RI_RELEASE_DB=1` in the live
container), the torrent file store, existence and deletion marks, seeder counts. It lives in `/data` on the server. Searches the
matcher makes on live are answered from this store first; only what it lacks goes out to the sites.

### The matcher and its version file
- The matcher is the code that decides, for one episode, which download is the right one and proves its file. It is the code in
  `<server>/src/shiru/` run by `<server>/src/live/pipeline.mjs`.
- `<server>/config/shiru-commit.json` names the matcher version: `commit` (today `638ff2cf`), `shiruSource` (the app commit the copy
  came from, `201cc3e0`), `digest` (fingerprint of `src/shiru`, checked at every start by `src/live/shiru-copy.mjs`), `certifiedBy`
  (the check that passed), and `certified` (every version whose answers may still be served, oldest first). `mode: enforce` means the
  publish guard refuses anything else.
- Next to it, per version: `config/pin-hold/<version>.txt` (episodes that serve a download and must NOT be judged again under this
  version; 40 today), `config/pin-affected/<version>.jsonl` (the episodes to judge again first under this version; 252 lines today),
  `config/pin-parity/<version>.json` (the comparison record with every approved difference).
- A version change is made with `node scripts/pin-index-commit.mjs --commit <sha> --certified-by "<text>"`; a bad version leaves with
  `--uncertify <sha> --why "<text>"`.

### The stored answers and the lists
- An answer = what the matcher decided for one episode (the delivered download, or the reason none was), with its receipt (which
  version judged it, when). The served base is the build `pipeline-20261109-275bddf2` (the whole catalogue judged on rented machines
  on 9 Nov); answers made since are layered on top (`episode-answers.jsonl`, the nightly merges).
- A list = the ready, complete list of downloads for one episode, published as a file: `/anime/anilist/<id>/<episode>.json`
  (written by `src/cloud/site.mjs`, served by Caddy straight from the volume, cached by Cloudflare). The app re-orders and filters it.
- Downloads that an earlier answer delivered and a newer one does not find are kept as "stale" rows in `possiblyInaccurate`
  (`src/live/episode-answers.mjs`); a confirmed deletion removes a row.

### The nightly run on rented machines
- `<server>/deploy/coolify/rolling-rejudge.sh`, a Coolify scheduled task in the `index` container (it ran at 04:04 on 13 Nov). It
  freezes a pack of the live data, judges every episode that is due on rented machines (one machine per 4,000 due, at most 24, at most
  40,000 episodes a night), merges the changed answers, and hands what the answers wait for to the fetch queue.
- Due = older than 30 days, never judged, a file arrived, seeders appeared, or on the current version's affected list; held episodes
  are never planned. A finished show is never planned past its own episode count.
- Account: `RI_ROLLING_DAYTONA_ACCOUNT` (default `a5`), key `RI_DAYTONA_KEY` set in Coolify by the owner only.
- Exit codes and what each means: `<server>/docs/rolling-rejudge.md`, "Exit codes" (0 done, 3 no key, 4 lock held, 7 no machine within
  30 min, 8 account suspended, 11 partly judged, ...).

### The fetch queue
`<server>/src/live/needs-lane.mjs`: fetches the torrent files and Anime Tosho records that answers wait for ("needs"), in the order of
newest air date across all shows (never by popularity). Its list is `needs-worklist.jsonl` on the volume. Since the main line of
13 Nov (`85016383`, NOT deployed when work stopped) every night's merge adds what its answers wait for; before that only the 9 Nov
build's list was worked (and it was finished). Status: `/status` `ops.needsLane`.

### The one-heavy-job lock on the server
`/root/ri-heavy/ri-heavy` on the host (source `<server>/deploy/coolify/ri-heavy.sh`, doc `<server>/docs/ri-heavy.md`). Every job that
reads or writes gigabytes or runs for minutes takes it (`run` or `take`/`release`, `--max-min` required); `status` exits 0 free, 2 held.
The pre-deploy check reads it.

### The status page: which fields mean what
`GET https://anime.anithing.moe/status` (not cached by Cloudflare; 120 a minute per caller, burst 10). Read from a saved copy of
13 Nov and the code:

| Field | Meaning |
|---|---|
| `code.commit`, `code.codeDigest` | The server code that is running. The compose test checks the digest equals the commit's. |
| `startedAt` | When the process started (UTC). A deploy changes it; two changes after one deploy = it restarted by itself. |
| `publish.ok`, `publish.refuse`, `publish.reasons`, `publish.pinned` | The publish guard's verdict; `pinned` = the matcher version in force. |
| `ops.build.served` | The served base build (`pipeline-20261109-275bddf2`). |
| `ops.shiruCopy.ok` | `src/shiru` matches the version file's digest. |
| `ops.lanes.{airing,rejudge,backfill}` | Each lane's asked / rows / failed / refused; 0 rows over many asks = empty answers. |
| `pipeline.rebuilds` | 0 on a healthy start. |
| `ops.scheduledTasks.rolling` | The nightly run: `running`, `lastOkAt`, `lastPartlyAt`, `lastExit` (`code`, `note`), `late`, `why`, `keySet`. Also `backup`, `alertCheck`, `scoreboard`. |
| `ops.rollingImport` | Taking in a night's changed answers: `state` (`merging`; `waiting for requests` is a pause, not the end; `idle` is the end), `merged`, `failed`. |
| `ops.rejudge` | The re-judge lane's counters, incl. `lastScan.notAtPin` (episodes not yet judged at the current version). |
| `ops.needsLane` | The fetch queue: its list, lines done and left. |
| `ops.deletionMarks` | "Not found" marks per site: marked, waiting, final. |
| `ops.buildSwitch` | The check after a build switch. |
| `eventLoop.stalls` | The server's own list of freezes (main thread blocked 1 s or more). |
| `crawl`, `egress`, `amenzb` | The listing crawl, the proxy pool's traffic, the Usenet indexer's day budget. |

### The web front and Cloudflare
`web` (Caddy, `<server>/deploy/coolify/Caddyfile`) serves the web page, the episode files, `/latest.json`, `/health.json` from the
volume and passes other routes to `index`. Cloudflare caches `/anime/*`, `/latest.json`, `/health.json`, `/schedule/delays.json` and
the page's own files (`<server>/docs/coolify.md`, "The production domain"); `/status`, `POST /rank` and `/requests` are never cached.
The old direct address no longer serves since 13 Nov 13:03 (`03-state.md`).

## The hidden test set
`<server>/data/holdout/frozen.json` holds shows kept apart so the matcher is not tuned to them. **Never open it, never print its ids
or a per-show result of it**; reports show it only as totals (`<server>/CLAUDE.md`, "Evaluation discipline"). When a list names "one
of the hidden test set", it stays unnamed.

## The server's copy of the app's matcher code
- `<server>/src/shiru/` was copied byte for byte from the app at commit `201cc3e0` (`<server>/src/shiru/SOURCE.md`, `MANIFEST.json`:
  512 files, 160 self-tests). Files keep their app paths so imports work unchanged.
- That copy is now the only matcher. The app's own copy of the judging code was deleted; matcher changes are made in the server repo
  and recorded in the table "Local changes since the copy" in `SOURCE.md`. A re-sync from the app (`scripts/shiru-sync.mjs`) is no
  longer the way; it refuses an app tree that lacks the pipeline's entry points.
- Kept in step by: the digest check at every start (`ops.shiruCopy`), the frozen self-test counts (`<server>/test/shiru-selftests-frozen.json`,
  checked on every gate), and the publish guard (only versions in `certified` serve).
- The other direction: the 19 shared files are the server's; the app copies them (above, "Files shared with the server").
