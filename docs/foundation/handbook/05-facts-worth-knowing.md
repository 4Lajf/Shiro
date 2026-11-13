# 05. Facts worth knowing

Things about the sites, the catalogue, the accounts and the tools that are still true (as far as could be checked on 2026-11-13) and
that a chat would otherwise find out the hard way. Taken from the old chats' memory notes of kind "project" and "reference" (they
stay on the old PC, under `C:/Users/4Lajf/.claude/projects/D--Projekty-Shiru/memory/`). The owner's decisions are not repeated here:
they are in `02-decisions.md`.

Each fact has its date, where it came from, and a mark:
- **CHECKED TODAY** (13 Nov 2026), with how: a file read, a script's constant, a command run. No request was made to the live server
  or to any outside site for this page, so a fact about a site's behaviour can be checked only as far as our own code or docs encode it.
- **CARRIED OVER, NOT RE-CHECKED**: true when the note was written; nobody looked again.

`<app>` = the app repo, `<server>` = the server repo. No key, token, password, login or private address is written here.

## Nyaa and Sukebei

1. **The RSS search (`?page=rss&q=`) is not a plain text search.** Bare words are prefix matches (`Dan` matches `Dancing`); `(A B C)`
   is an OR of prefix words, not a phrase; `"A B C"` is a phrase that ignores punctuation (`"fate stay night"` matches `Fate/stay
   night`) but not a hyphen inside a word (`"Tamashii-hen"` ≠ `"Tamashii hen"`); a space between two groups is AND; a group made only
   of phrases with nothing after it returns 0 rows; quotes inside parentheses break the query; a padded `01` matches `- 01`, `[01]`,
   `01~12` but not `S02E01`; a phrase's last word is still a prefix (`"magi"` returns Magilumiere); a standalone ` - ` breaks a phrase.
   Writing the episode into the phrase (`"Dr. STONE - 01"`) is what reaches older seasons. 2026-07-29 / 08-02, measured on the live
   site (note "nyaa-query-semantics"). CARRIED OVER, NOT RE-CHECKED.
2. **The RSS feed returns at most 75 rows, newest first, and ignores sorting and paging** (`&s=seeders&o=desc`, `&p=2` change nothing).
   The HTML search (`/?f=0&c=1_2&q=…&s=seeders&o=desc&p=N`) does honour both, 75 rows a page. A response of exactly 75 rows is the only
   sign of a cut list. Using both and joining the results found 7% more groups with no regressions. 2026-07-30, same note.
   CARRIED OVER, NOT RE-CHECKED.
3. **Query length:** about 1,900 encoded characters work, about 2,500 give HTTP 400, more give 502. Long OR queries (575+ characters)
   sometimes answer 400 with an Elasticsearch read time-out and 200 on a later try (15 of 21 by the third try, 2026-11-03).
   CHECKED TODAY for the handling: `<server>/src/shiru/SOURCE.md` (local changes table) records the retry, at most 3 tries
   (`NYAA_ES_TIMEOUT_MAX_ATTEMPTS`). The site's behaviour itself: CARRIED OVER.
4. **Per-address limit: at most 2 requests in flight and 600 ms between starts.** CHECKED TODAY: `<server>/src/live/polite.mjs`
   (`'nyaa.si': { inFlight: 2, gapMs: 600 }`). The whole 10-address proxy pool served 15.83 requests a second with no refusal
   (2026-11-06, from the server; `<server>/docs/coolify.md`): CARRIED OVER. Nyaa's search backend, not the per-address rate, is the
   real limit: about 30 heavy searches a second over 20 addresses already drew 5xx (2026-11-03). CARRIED OVER.
5. **Sukebei stopped answering this PC** after about 2,500 requests in 75 min from two runs side by side (2026-11-11 20:40; Nyaa kept
   answering at the same pace; the server's own address was not affected). How long the block lasts: not measured. Keep one asker,
   3 s apart, well under 1,000 requests; big re-checks belong to the server's own paced fetcher. Note "sukebei-rate-limit".
   CARRIED OVER, NOT RE-CHECKED.

## Anime Tosho

6. **The original animetosho.org stopped taking in releases on 2026-05-09**; its frozen archive is still readable at
   `animetosho.org/feed/json?eid=|aid=` (planned to end May 2027) and holds releases the new site lacks. The new site's address is
   `animetosho.net` (since 2026-09-27; `.xyz` redirects); its Torznab feed needs no key (`feed.animetosho.net/api?t=tvsearch&malid=…&ep=…`).
   Its AniDB matching is imperfect by its own words: evidence for finding, never proof. Note "animetosho-domains-and-dump".
   CHECKED TODAY that our code uses the `.net` feed (`feed.animetosho.net` in `<server>/src/live/atnew-poll.mjs`, `egress.mjs`,
   `mirrors.mjs`); the dates and the archive: CARRIED OVER.
7. **One request per address every 2 s** for Anime Tosho. CHECKED TODAY: `<server>/src/live/polite.mjs` (`inFlight: 1, gapMs: 2000`
   for every Anime Tosho host). About 1,100 requests at 2 s never drew a refusal from this PC (2026-11-11): CARRIED OVER.
8. **A dump of the old site's database exists only on the old PC** (`<app>/.local/at-data/…`, 2.7 GiB compressed, 11.7 GB of SQL,
   snapshot of 2026-05-08; file lists with hashes per file). It is not in git and does not travel. CARRIED OVER, NOT RE-CHECKED.

## The catalogue (AniList, ani.zip, MyAnimeList, Japanese listings)

9. **ani.zip's "absolute" number for a first season's episode 1 is often not 1** (Cowboy Bebop 4, Terra Formars 3, Fate/Grand Order
   Babylonia 5, Guilty Crown 2, …), and Cowboy Bebop's row even says episode 14 for episode 1. Never treat the absolute number as
   evidence on its own. 2026-08-19, measured live (note "anizip-absolutes-are-not-one"). CARRIED OVER, NOT RE-CHECKED.
10. **MyAnimeList ids to AniList ids: ask AniList itself with `idMal_in`, 50 ids a request** (10,000 ids = 200 requests); ani.zip only
    for the leftovers. Note "mal-direct-not-jikan". CARRIED OVER, NOT RE-CHECKED.
11. **Jikan (a MAL proxy) goes down while MAL is fine.** On 2026-08-15 every Jikan list route said "MyAnimeList may be down" for over an
    hour while MAL served normally. Check MAL itself before believing Jikan. The app reads MAL's own episode page first, Jikan only as
    the backup. CHECKED TODAY that `<app>/common/modules/malEpisodesDirect.js` exists; the outage: CARRIED OVER.
12. **MAL's terms forbid automated access faster than a person and collecting its content for use elsewhere**; its robots.txt allows
    `/anime` pages; MAL's official API has no episode lists. Checked against the terms of 2025-12-16 on 2026-11-01. CARRIED OVER.
13. **cal.syoboi.jp (Japanese TV listings) blocked this PC for about 15.4 hours** (429 with `retry-after: 55417`) after about 200
    requests in an hour (2026-11-07). Use one `db.php?Command=ProgLookup&TID=a,b,c` for many titles, cached for hours; honour
    retry-after; map AniList to its ids with the arm list (github.com/kawaiioverflow/arm), not its title search.
    CHECKED TODAY that the app's code knows it: comment at `<app>/common/modules/seasonal/syoboi.js:83`. The block itself: CARRIED OVER.
14. **AniList refuses this PC by day at times, and a 429 makes the app hold every AniList request.** A look's stand-in must never pass a
    request on to the real AniList (2026-11-12, note "cdp-fetch-omits-long-post-bodies"). CARRIED OVER, NOT RE-CHECKED.
15. **animeschedule.net's token must stay out of the app's code**: its terms say to keep application secrets out of public code, and
    the app's original is public. The server fetches the timetables with the token and serves a small delay list
    (`/schedule/delays.json`, cached by Cloudflare per `<server>/docs/coolify.md`). 2026-11-07/08. CHECKED TODAY that the path is in the
    Cloudflare rule list of `coolify.md`; the token's place on the server: CARRIED OVER.

## Usenet

16. **ameNZB: 100 NZB downloads and 10,000 API requests per UTC day per key**, reset 00:00 UTC; the server keeps the owner's reserve of
    20 and 500 back, so it uses 80 / 9,500. ameNZB answers `anime_id=` but not `info_hash=`, and lists single split parts as releases.
    CHECKED TODAY: `<server>/src/live/amenzb-ledger.mjs` (`OWNER_RESERVE = { api: 500, nzb: 20 }`, caps in its header). The search
    behaviour (2026-10-31): CARRIED OVER.
17. **NZBFinder's free account has no API** ("You need to be a premium member", error 102, on every keyed call; 2026-11-01). CARRIED OVER.
18. **The three public Usenet search sites (binsearch, NZBKing, nzbindex) are asked by default.** CHECKED TODAY: `<server>/docker-compose.yml`
    `RI_BINSEARCH`, `RI_NZBKING`, `RI_NZBINDEX` default `1`.

## The server, Cloudflare and the machine

19. **Cloudflare answers 403 to a client with Python's default User-Agent** (a zone setting). The app's desktop and node user agents
    pass. CHECKED TODAY by reading `<server>/docs/coolify.md` and every coordinator script (each sets `shiru-coord-check`); not
    requested today.
20. **Per-caller limits of the live server:** `/status` 120 a minute, burst 10; episode reads 120 a minute, burst 240; `POST /requests`
    20 a minute, burst 40; `POST /rank` 20 a minute, burst 20. CHECKED TODAY: `<server>/scripts/vps-server.mjs` lines 330-357 and the
    same defaults in `docker-compose.yml`. One `/status` read a second therefore draws 429s: seen in the deploy watch logs of 13 Nov
    (`<app>/.local/jobs/coord-deploy*-1113/gap.log`).
21. **A deploy: the episode files never stop answering; `/status` is down 26-35 s around the new start.** CHECKED TODAY in the three
    deploy watch logs of 13 Nov. Those logs print times in UTC.
22. **Seeder counts are refreshed by the release's age:** under 3 h every 15 min, under a day hourly, under 7 days daily, under 30 days
    every 2 days, under 90 days weekly, older every 30 days. CHECKED TODAY: `<server>/src/cloud/swarm.mjs` `BANDS`.
23. **The server image runs with `SHIRU_BENCHMARK_NETWORKING_STUB=1`**, which swaps the app's `networking.js` for a stub; a static
    import graph that ignores it wrongly shows the server loading the app's screen modules. CHECKED TODAY: `<server>/deploy/coolify/Dockerfile`
    line 10. The import-graph trap (2026-11-10): CARRIED OVER.
24. **What gives out first under many viewers is Coolify's proxy, not the server:** 13,000 viewers at once held, 14,000 started trouble,
    16,000 failed (2026-11-11); with four labels on the web service, at least 18,000 held after a lower step (4 of 4, 2026-11-12).
    The machine pauses for about a second at clock marks with or without load (2026-11-12/13; cause not proven; the owner decided not
    to ask the provider or pay for a higher tier). Note "server-limit-test-2026-11-11" and the load chat's note. CARRIED OVER.
25. **Over SSH, `a && nohup job &` backgrounds the whole list and keeps the SSH call open until the job ends**; write `a; nohup job … < /dev/null &`.
    `tail -f | grep --line-buffered | cut` shows nothing (cut buffers). 2026-11-11. CARRIED OVER.
26. **A timed start script that was stopped from the chat's side can stay alive on the PC** and wake later (2026-11-12: it took the
    server's heavy-job lock at 10:10). Before every armed start and at every end, list your own bash/ssh/node processes and end them
    by id. CARRIED OVER.

- **Moving files off a machine: the owner's pixeldrain storage, with the project's own tool.** CHECKED TODAY (13 Nov, files and records read; no upload made today). The server repo's `scripts/pixeldrain-copy.mjs put --file <file> --to <folder/name> [--piece-mb N] [--remove-file]` uploads one file to his pixeldrain storage, reads it back and compares the checksum; it counts as a copy only when they are equal, and `--remove-file` removes the local file only after that. The key is read from the environment (`RI_PIXELDRAIN_KEY`); on the server it is in the index container's settings; on the old PC it is the file `<server>/data/cloud/pixeldrain-key` (ignored by git): hand it to the tool through the environment, never print it, never put it on a command line. Done before: 10 Nov from the PC (8 archives read back equal), 12 Nov from the server (the wrappers `pixeldrain_archive.sh` and `pixeldrain_file.sh` under the app repo's `.local/held-replay/tools/`, record `.local/held-replay/pixeldrain-archives-20261112.md`), and every night the server's own backup (`scripts/backup-pixeldrain.mjs`, 03:30). On 12 Nov a 4.46 GB archive sent as one piece was killed at the container's 2 GB memory limit: send large files in pieces. The owner, 13 Nov, when the coordinator instead read pixeldrain's public pages about the free plan: "dont care about it just upload it to our filesystem like you've done many times". Links to the files are private: write the place, size and checksum into a record file, never into a commit message.

## Rented machines (Daytona)

27. **Accounts and their state:** a1 capped (the rest is the owner's GPU money), a2, a3, a4 out of credit, a5 and a6 in use.
    CHECKED TODAY: `<server>/tools/daytona/shiru_bench/pool.py` `KEY_FILES` (a1..a6), `<server>/data/harness/local/daytona/pool/budget.json`
    (`prefer` a5, a6, a4, a3, a1, a2; a1 cap $38.99) and `pool/suspended.json` (a2, a3 on 11 Nov 18:50, a4 on 12 Nov 09:11, each with
    "Organization is suspended: Depleted credits"). No call to the provider was made.
28. **An account that answered "suspended" is left out for 6 hours, also after credit is added** (`SUSPEND_HOLD_S = 6 * 3600`). CHECKED
    TODAY: `pool.py` line 58. Remove the account's entry from `pool/suspended.json` when the owner says credit is in.
29. **These accounts' machines have no outside internet** (a4 measured 2026-11-11: the provider's own 403 "Internet is restricted on
    Tier 1 and Tier 2" for every outside address; only git hosts, package registries and model providers pass). Everything a machine
    needs is uploaded from the PC or baked into the image. A machine is capped at 4 cores, an account at 100; one machine cannot reach
    another. Note "daytona-a4-no-internet"; a5 and a6 assumed the same in their notes. CARRIED OVER, NOT RE-CHECKED.
30. **Images are per account**: a new account needs the bench image and the lean post image built on it first
    (`tools/daytona/py -m shiru_bench.image [--post --lean]` with `SHIRU_POOL_ACCOUNTS=a<n>`; 189 s for the bench image on a4,
    2026-11-08). a4 allowed at most 10 GB disk per machine, so the 30 GB post image was refused there. CARRIED OVER.
31. **The tools need the durable venv, not plain `python`** (plain python has no `daytona` module): `<server>/tools/daytona/py` runs
    `D:/Projekty/anime-release-index/.local/daytona/venv`. CHECKED TODAY: read the wrapper and ran three launchers' `--help` through it.
32. **The nightly run's machine sizing:** one machine per 4,000 due episodes, at most 24 machines, at most 40,000 episodes a night,
    30 min wait for a machine, default account a5. CHECKED TODAY: `<server>/deploy/coolify/rolling-rejudge.sh` (`PER_BOX=4000`,
    `RI_ROLLING_BOXES_MAX` 24, `RI_ROLLING_MAX_PAIRS` 40,000, `RI_ROLLING_WAIT_MIN` 30, `RI_ROLLING_DAYTONA_ACCOUNT` a5).

## The app's build and tools

33. **`matroska-metadata@1.0.12` and `ebml-iterator@1.0.5` are vendored** because both were unpublished from npm after the original
    project's DMCA takedown (2026-07-15); npm holds only placeholders (`1.0.13` and `1.0.7`, whose code is `// placeholder`), and
    `^1.0.5` would resolve to the placeholder. Do not switch them back to npm or rewrite them on `matroska-subtitles` (no chapters; tried
    and dropped). If `vendor/` is lost, pnpm's store on the old PC (`D:\.pnpm-store`) still has the files; hashes are in old
    `pnpm-lock.yaml`. CHECKED TODAY: `<app>/vendor/` holds both and `vendor/matroska-metadata/package.json` pins
    `"ebml-iterator": "file:../ebml-iterator"`. The npm state: CARRIED OVER.
34. **pnpm's recorded store is `D:\.pnpm-store\v10`** (`<app>/node_modules/.modules.yaml`). CHECKED TODAY. The old note said a plain
    `pnpm install` aborts wanting to empty `node_modules` because of a store mismatch and to pass `--store-dir`; whether that still
    happens: not measured.
35. **ESLint 10.6.0 is installed, but the repo's config is the old `.eslintrc` format**, which ESLint 10 no longer reads, and
    `eslint-plugin-n` is a broken install. What works: a flat config outside the repo that loads `eslint-config-standard`'s rules minus
    the `n/*` ones, run with `--no-config-lookup --config <path>`, and only the changed lines counted (old files carry ~76 old
    violations). CHECKED TODAY: the installed version (`node_modules/eslint/package.json`). The rest (2026-08-12): CARRIED OVER.
36. **The app's default download folder is `<drive of the working folder>:\tmp\webtorrent` when that drive has a `\tmp` folder**, else
    `webtorrent` in the system temp folder. On the old PC `D:\tmp` exists and holds real episodes, so looks must start the app from
    their own temp folder. CHECKED TODAY: `<app>/client/lib/defaultDownloadDir.js` lines 6-16, and `D:\tmp` exists.
37. **An app worktree must sit under `D:/Projekty/Shiru/.claude/worktrees/`**: a build of one elsewhere opens no window (the main
    process finds a package only by walking up to the main checkout's `node_modules`; 2026-11-13). CHECKED TODAY that
    `<app>/.local/scripts/new-worktree.ps1` creates them there; the failure itself: CARRIED OVER.
38. **A worktree whose `node_modules` is linked to the main checkout's builds the main checkout's `common/`** (webpack resolves
    `common/` through the package link), while `main.js`/`preload.js` come from the worktree. Grep the build for a string unique to the
    change. 2026-10-29. CARRIED OVER, NOT RE-CHECKED.
39. **Electron 45.2.3 is the pinned version.** CHECKED TODAY: `<app>/electron/package.json`. Every start of a development build
    re-registers the `shiru://` and `magnet:` handlers to that build (export both keys with `reg export` from PowerShell first:
    from Git Bash, MSYS turns `/y` into a path and the export fails silently). CARRIED OVER.
40. **A browser-tool stand-in in a look does not see long POST bodies** (`request.postData` is left out; read `postDataEntries` or
    `Network.getRequestPostData`), must answer `OPTIONS` itself, and must answer the rest with a 404 the app stores nothing for.
    In look scripts written as template strings, `\s` loses its backslash: write `\\s`. 2026-11-12. CARRIED OVER.
41. **The files shared with the server are the server's**: 19 files, 2 waiting for the server, 2 with the same name but different
    modules. CHECKED TODAY: `<app>/scripts/shared-with-server.json`.
42. **The fork point of the app is `e5c17df6`**; an original file is one that exists there. The original's update merge of 10 Nov
    conflicted in 79 files and 343 places (215 commits since the fork). CHECKED TODAY that the commit exists (`git cat-file -t`); the
    conflict counts: CARRIED OVER.
43. **The whole test and the guards alone took about 8 min on 12 Nov**; under load 20 min or a failure. On 13 Nov the coordinator's
    batches took 13-16 min for the whole test, the guards and the attack tools. CHECKED TODAY (the 13 Nov figure) from the
    `coord-batch38..40` log times; the 12 Nov figure: CARRIED OVER.
44. **The gate's old input files are still read**: the server's v2 gate (`tools/daytona/gate/gate.sh`) reads `round30/fixF/sf.txt` and
    `gate_all.py` counts sets from old `hunt-*`/`review5wa` case files. "Old by date" is not "unused" (2026-11-06: a clean-up deleted
    them and a gate died). CARRIED OVER, NOT RE-CHECKED.

## Dropped as stale

| Note | What it said | Why dropped |
|---|---|---|
| lint-via-flat-config-bridge | "`node_modules/.bin` is empty" | `<app>/node_modules/.bin` holds 285 entries today. The rest of the note is fact 35. |
| matroska-metadata-vendored | the store is recorded as `D:\.pnpm-store\v11\v10` | `.modules.yaml` reads `D:\.pnpm-store\v10` today (fact 34). |
| worktree-app-build-uses-main-common | unzip Electron 42.3.0 from the cache to run a build; fresh profiles default to "play the best one" after 5 s | Electron is 45.2.3 since 12 Nov (`cdp.mjs`, `electron/package.json`); autoplay is off on a new install since 13 Nov (R349, `app.md` part 1). |
| daytona-account-3, daytona-account-4 | a3 / a4 carry the gates, first in `prefer` | Both out of credit; `prefer` starts with a5 (fact 27). |
| index-on-vps-decisions | no SSH config to the server on the PC; a naive name-search fallback in the app | The tools SSH to the server daily; the fallback was superseded (the note says so itself). |
| nzbindex-nzbking-in-index-default-on, amenzb-caps-and-report | the sites default off; "nzbindex stays out" | Default on (fact 18). |
| episode-title-sources-research | measure episode-title sources for the server | Superseded in the note itself: titles stay in the app. |
| registry-2026-11-05, handoff-2026-11-06 | start from the registry / the hand-off notes | Replaced by `docs/foundation/`. |
| foundation-start-here | 280 rules, 271 items, the checklist under `.local` | 368 rules today (`check.py`), and the checklist moved to `docs/foundation/owner-rules-checklist.md`. |
| custom-web-ui-planned | the live web page breaks when the server moves to a real domain | The domain move happened; whether the page still reads the right address was not checked (see "could not settle" in the report). |
| owner-decisions-2026-11-11-code-reduction | `scripts/original-files-unused-selftest.mjs` fails on an import of the five originals | That file is not in `<app>/scripts/` today; the check is the guard `original-files-unused` (seen holding in the 13 Nov guard log). |
| `<server>/docs/coolify.md` "Still to do" | change the app's default address, then close the direct address | Done: `RELEASE_INDEX_DEFAULT_URL` is `https://anime.anithing.moe`; the direct address stopped serving on 13 Nov (`03-state.md`). |

## Left out on purpose (true, but not about the project)
Notes about the old PC's own Claude setup and chat history: `claude-desktop-3p-setup`, `cursor-agent-transcripts-location`,
`worktree-sessions-filed-separately`, `memory-index-is-a-session-start-snapshot`, `behavior-bench`, `owner-messages-extractor` (its
tool is named in `04-recurring-jobs.md` (i)), `import-graph-tool` and `worktree-archives-under-local` (single-copy data in `.local` on
the old PC). The owner's decisions in `owner-decisions-*`, `finder-only-in-api`, `reorder-in-the-app` and similar notes are in
`02-decisions.md`.
