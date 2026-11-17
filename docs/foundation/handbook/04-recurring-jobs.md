# 04. The recurring jobs, step by step

How each job that comes back again and again is done today, with the commands as they work on 2026-11-13. Every command was checked
by reading the script it calls; where a run changes nothing, it was also run (marked **ran**). A command marked **not run by me**
was only read. `<app>` = the app repo root, `<server>` = the server repo root. Times are the owner's local time; durations come from
the timestamps of the logs under `<app>/.local/jobs/` and the chats' own logs, read on 13 Nov.

**Before any job on a new PC:** most tools below live in `.local/` folders that are not in git, and in `D:/Projekty/shiru-guards`
(a local git repo with no remote). A clone of the two repos does not bring them. The table at the end lists every hard-coded path.

## Rules that hold for every job
- Before stating a count or what runs where (weekend tasks, open items, queued jobs, rented machines, branches not on
  `master`, a chat's age), run `python -I docs/foundation/autopilot/tools/status.py` (read-only, about 6 s on 14 Nov) and
  quote its lines: each names its source and the time it was read. Its first lines say when a chat in use (a record in the last 10 min) should be
  replaced by a fresh one (over 24 h old, or compacted twice). A practice run's queue is read only when its kit folder is
  given with `--queue <folder>`. Exit 1 names each source it could not read.
- One heavy run on the PC at a time (whole test, build, look, guard run). Before one, list running node processes
  (PowerShell `Get-CimInstance Win32_Process` filtered on `--test|webpack|selftest`). A red run that passes alone was load first.
- Long jobs run in the background; never wait in the foreground. Read the log's own exit line, not the shell's exit code.
- One working branch per chat; it and its worktree are deleted in the turn its work is on `master` (checked by content:
  `git merge-tree --write-tree master <branch>` gives master's own tree).
- The server is not in production (owner, 12 Nov): merge and deploy fast, check after, report the result. Except: a new matcher
  version passes the server's full check first (R311), and during the unattended weekend of 14-15 Nov nobody deploys (R361, R368;
  `01-working-rules.md` rule 9.1).

---

## (a) Merging an app piece

**Prerequisites:** a hand-over = one branch and one commit id that passed its own tests; the app's main checkout `<app>` on `master`;
the guard repo at `D:/Projekty/shiru-guards`; the attack tools at `<app>/.local/untrusted-security-audit-2026-11-11/tools/`; nothing
heavy running on the PC.

**Steps**
1. In `<app>` (on `master`): `git merge --no-ff <branch>` (or the hand-over's commit). Look at the diff for files listed in
   `scripts/shared-with-server.json` `files`: those must not be edited in the app.
2. Run the coordinator's batch check in the background (**not run by me**; script read):
   ```bash
   bash .local/jobs/coord-app-batch.sh coord-batch<NN>
   ```
   It records the commit, then runs one after another: `pnpm test` → `whole-test.log`; `node D:/Projekty/shiru-guards/run-guards.mjs D:/Projekty/Shiru`
   → `guards.log`; the five attack tools (`secaudit-name-attack`, `-store-attack`, `-bringin-attack`, `-bringin-types`, `-round3`) →
   `attack-*.log`. Each log ends with a `*_EXIT=` line; the script ends `BATCH_BAD=0` (exit 0) or `BATCH_BAD=1`. It also fails if
   `HEAD` moved during the checks. It publishes nothing.
3. **What a pass looks like** (from `coord-batch40`, 13 Nov 15:12-15:25):
   - `whole-test.log`: last line `WHOLE_TEST_EXIT=0`.
   - `guards.log`: `22 guards run against D:\Projekty\Shiru in 95.4 s: 22 held, 0 failed, 0 could not run`, `VERDICT PASS`, `GUARDS_EXIT=0`.
   - Each `attack-*.log`: `holes: 0` (or `holes (...): 0` on every part) and `ATTACK_<name>_EXIT=0`.
   - Last line of the script: `BATCH_BAD=0`.
4. If the piece changes a screen: a look at it in a built app (job f) before publishing. "Done" means seen there.
5. Publish only after reading `BATCH_BAD=0` in the logs: `git push origin master` (**not run by me**).
6. Delete the branch and its worktree (links first: list them with `find <dir> -type l` and PowerShell
   `Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>` (`dir /AL` has missed links), remove only the links with `rmdir`,
   then the folder; `02-this-machine.md`, "Links, junctions and deleting"). Correct any line of `docs/foundation/` the piece made wrong, in the same commit.

**Verified:** `node D:/Projekty/shiru-guards/run-guards.mjs` with no argument prints its usage and exits 2 (**ran**);
`node .local/jobs/coord-run-all-tests.mjs` with no argument exits 2 with its usage (**ran**).

**How long:** 13 Nov batches 38-40: whole test 11.4 / 12.1 / 14.0 min, all steps 13.0 / 15.0 / 16.0 min. On 11-12 Nov the whole test
alone took 5-24 min (the `pnpm-test-batch*` folders, leaving out two that stopped within 4 min; the long ones ran beside other
chats' builds). The guards take about 95 s, 91 s of it the web page build.
**Cost:** none (all on the PC).

**How it has failed before**
- Red from load, not code (12 Nov: a crash with exit 3221226505, a lobby test whose wait raced, an app look that did not answer in
  15 s): rerun alone before blaming the code.
- A test elsewhere pinned a sentence the piece reworded (three merges on 12 Nov). `pnpm test` stops at the first failure; to see
  every failing command in one run: `node .local/jobs/coord-run-all-tests.mjs <repo> <out folder>` (about 110 commands; `failures.txt`,
  last line `DONE n commands, m failed`; exit 0/1/2). It is a finding tool; the push still needs a real `pnpm test` exit 0.
- A wrapper printed exit 0 for a failed run (10 Nov). Always read the `*_EXIT=` lines and `BATCH_BAD=`, never `cmd; echo $?`.
- Trap seen in today's pass: `attack-round3.log` prints `could not run: remoteLoads not found in this tree` and still exits 0. That
  part of the attack check is not running.
- Two Watch Together faults reached `master` with green tests (12 Nov) because a stand-in for a library did not copy its shape (was
  rule 12.5): where the code depends on object identity, number of calls or order, read the library's source and copy that shape;
  when what a viewer types or pastes changes shape, test it through the page's own input field.

---

## (b) Merging a server piece

**Prerequisites:** a hand-over commit; the server's main checkout `<server>` on `master`, clean; the rented-machine python at
`<server>/.local/daytona/venv` (used by `tools/daytona/py`); a key file for an account with credit (`<server>/.local/daytona/key-5`
or `key-6` today); node for the three content tests.

**Steps**
1. In `<server>`: `git merge --no-ff <branch>`.
2. Start the check on rented machines in the background, on the exact merged commit (**not run by me**; script read):
   ```bash
   cd D:/Projekty/anime-release-index
   SHIRU_POOL_ACCOUNTS=a5 RI_GATE_OUT=D:/Projekty/Shiru/.local/jobs/gates bash tools/daytona/gate-commit.sh <full sha>
   ```
   It refuses (exit 3) unless the sha is a full commit id equal to this worktree's `HEAD` with no uncommitted changes, and unless the
   three content tests pass on the PC first (`test/no-shiru-paths`, `test/no-committed-secrets`, `test/env-example`). Then:
   the suite (`run_selftests.py --boxes 2 --index-tests --max-spend 1`: every matcher self-test against its frozen counts, plus this
   repo's own `node --test` suite on box 0), decided by `tools/daytona/gate_verdict.py`; then the container test
   (`coolify_compose_test.py --max-spend 2`: builds the images on a machine with Docker, starts the compose, 138 checks). While the
   provider has no room it retries every 5 min for up to 90 min. Output: `<RI_GATE_OUT>/gate-<sha8>-<start time>/`.
   - **Set `SHIRU_POOL_ACCOUNTS` yourself.** The script's own default is `a4`, which is out of credit since 12 Nov.
   - The coordinator's wrapper `.local/jobs/coord-gate-retry.sh <worktree> <full sha> [max minutes]` retries a try that never ran a
     test; it sets `RI_GATE_OUT` but not the account (exit 0 clean, 10 not clean, 4 gave up, 5 refused).
3. **What a pass looks like** (gate of `158be03a`, 13 Nov 15:12-15:29): the folder's `result` file reads
   `suite: selftests 155/158 passed, check rc 0; suite 1464/1483 pass, 0 fail, 0 cancelled; compose 0`; `compose/report.txt` ends
   `DONE 138 PASS, 0 FAIL` with `PASS GET /status code: the image's codeDigest is this commit's`. "155/158" and "19 skipped" are the
   known state; any `fail` above 0 or a compose code other than 0 is not a pass.
4. Publish exactly the checked commit: `git push origin <the checked full sha>:master`, never `git push origin master`: another chat may commit on `master` while the check runs (14 Nov 16:57: a rules-file commit landed on top of the checked `74f4045e` and went out with a plain push; only `CLAUDE.md` differed, its three content tests passed afterwards). A push does not deploy (the Coolify resource is on manual deploys).
5. Delete the branch and worktree. Deploy is job (c), usually together with other pieces.

**Verified:** `bash tools/daytona/gate-commit.sh notasha` refuses with exit 3 (**ran**). `tools/daytona/py tools/daytona/run_selftests.py --help`
and `coolify_compose_test.py --help` print their options (**ran**).

**How long:** 66 gate folders of 10-13 Nov: suite + container test 12.6-23.3 min in most; 35.9 and 47.9 min when the provider had no
room or a container test had to be repeated; a suite alone 1.8-7.8 min. **Cost** (the logs' own figures): suite about $0.044, container
test about $0.031-0.033.

**Account:** whichever account has credit and its box images; on 13 Nov the coordinator ran on `a5`, and moved to `a6` after three
container tests on the first account hung (below).

**How it has failed before**
- 13 Nov about 13:10: three container tests on one account (two of the matcher's version, one control of the live version) all stopped
  at the first start of the built image; the same test on account `a6` passed (`compose3-a6-3c1a80d3`, 716 s, $0.033). Cause not
  looked for (open item 9.31). Rerun on another account and compare with a control of the live version.
- "no Daytona account can take this box" / "Total CPU limit exceeded": the launcher waits; the account may also be jammed or out of
  credit (job h).
- A content test failing only on a box was invisible until 11 Nov (a PC path in a comment); that is why the launcher runs them on the
  PC first. A move-only commit once broke the secret scan's commit count (11 Nov); the launcher now excludes such commits.
- `delete …: DaytonaConflictError: … Sandbox state change in progress` at the end of a suite log is a late delete, not a failure;
  list the job's machines afterwards (job h).
- 12 Nov, every start crashed: a line of the start script read `env` 34 lines above `const env = process.env`; only the container
  test caught it (was rule 13.10). A change to `scripts/vps-server.mjs`, `deploy/coolify/entrypoint.sh` or anything they run at load
  is handed over only after the whole suite on a rented machine (it holds `test/server-starts.test.mjs`, which runs the real script
  to its last line) and the container test, both named in the hand-over. `node --check` says nothing about a top-level script.
- 12 Nov, a test passed every PC run and turned a gate red: its child process loaded the real network code and, on a machine with no
  internet, printed nothing for 240 s (was rule 13.11). A test that starts a child loading the matcher passes `cwd` set to the repo
  and `SHIRU_BENCHMARK_NETWORKING_STUB: '1'` (copy the start from `test/usenet-untrusted.test.mjs`), and the child sets an offline
  `fetch`. Changed test files run once on a rented machine before the hand-over. Tests count, never time: no assertion on milliseconds.
- 12 Nov, three live faults in one day passed the tests: a header read back as nothing; a fill that waited on its own queue and
  stopped every lane for 17 minutes; every answer empty from 05:57 to 09:40 while the counters said "it judges" (was rule 13.9).
  Before a hand-over, run every server entry point that reaches the changed code once for real, with a time limit that reports
  "never returned" (`test/answer-path.test.mjs` is the pattern); check anything that queues for being called from inside its own
  queue; a counter fed by hand in a test does not test its wiring. After the deploy: job (c) step 6.

---

## (c) A deploy

**Prerequisites:** `master` pushed and gated (job b); the owner's go or the standing "merge and deploy fast"; an SSH login to the
server that can run `docker` (the login is in `HOST` of `<app>/.local/scripts/predeploy_check.py`); someone signed in to Coolify.

**Steps**
1. **Pre-deploy check** (**not run by me**: it opens SSH to the live server):
   `python D:/Projekty/Shiru/.local/scripts/predeploy_check.py`. It lists every process in the live `index` container besides the
   server itself and reads the host's heavy-job lock. **Exit 0** nothing else runs and the lock is free; **exit 2** a job runs or the
   lock is held: do not deploy (a deploy replaces the container and kills every job in it, 10 Nov: a matcher check died this way);
   **exit 1** it could not look. A clean answer ends `nothing else runs in the live container` / `heavy-job lock: free`.
   To wait for a clean answer: `python -I .local/coordinator-audit-2026-11-13/coord-wait-predeploy.py <max minutes>` (0 clean, 3 still
   busy, 4 the check failed three times). To press just after a clock mark: `coord-wait-until.py HH:MM:SS` (runs the check once at that time).
2. Note the current `startedAt` from `/status` (job g). Start the outside watch in the background before pressing:
   `python D:/Projekty/Shiru/.local/scripts/deploy_gap.py <old startedAt> <out.json>` (reads one episode file and `/status` every
   second; prints the down stretches once the new start settles; exit 0 measured, 3 no new start within 30 min).
3. **Press Redeploy** in Coolify (the release-index resource). There is no tool for this: a person does it, or a chat in a browser
   signed in to Coolify (the owner allowed the coordinator to press it). Never on top of a running job (step 1).
4. Wait for the new start: `python -I .local/coordinator-audit-2026-11-13/coord-wait-deployed.py <old startedAt> <max minutes>` (**not
   run by me**): exit 0 new start and healthy (prints the version, `publish ok`, the served build), 3 not within the limit, **5 it
   started more than once** (a restart by itself: report it).
5. Reads after it (light GETs; **not run by me**): `python D:/Projekty/Shiru/.local/scripts/post-deploy-reads.py [expected startedAt-after]`
   (start time and build, `publish ok`, a few named episodes, the scoreboard file); `coord-delivered-check.py` (lanes deliver rows;
   exit 3 = the pipeline rebuilt itself). Then confirm `code.commit` equals the pushed commit and `publish.ok` is true, and rewrite the
   server part of `03-state.md` from what was read.
6. Read what was DELIVERED, by hour, right after the start and again about an hour later (after the first metadata job has ended;
   what was rule 13.9, now job (b) "How it has failed before"): on the server host, `python3 pool0_count.py <answers file> <start time in UTC, ISO>` over
   `live/episode-answers.jsonl` on the data volume (the tool is `<app>/.local/held-replay/tools/pool0_count.py`, copied to the host;
   read-only, counts only: answers, delivered, "no result" with an empty pool, and episodes that delivered before and now stand empty).
   **Not run by me**; the tool and the file name were read on 13 Nov. "0 delivered in an hour while answers are made" is an alarm
   whatever other counters say. A speed-up read on live is reported only after the output was shown to be the same size and right.
   Within five minutes of the start, the lanes' `asked` counters (`/status` `ops.lanes`) must move: all at zero means stuck.

**How long** (13 Nov, from `coord-deploy3/4/5-1113/wait.log` and the press times in the load chat's note): pressed 13:00 / 14:02:58 /
14:31:33, new start 13:03:57 / 14:06:23 / 14:34:39, healthy 13:05:50 / 14:07:37 / 14:35:53: about 3.1-3.5 min to the new start and
4.3-5 min to healthy. The episode files never stopped answering; `/status` did not answer for 26-35 s around the start (502/525).
**Cost:** none.

**How it has failed before**
- A deploy killed a job running in the container (10 Nov) → step 1 exists.
- A restart by itself after the 12 Nov 23:26 deploy (cause not found); every deploy since is watched for a second start.
- The nightly run waiting for machines blocked the pre-deploy check for up to 180 min (12 Nov); since 13 Nov it gives up after 30 min
  (exit 7). A deploy over a job that only waits for machines loses nothing, but the check still says 2.
- `deploy_gap.py` prints its times in UTC and shows many `429` lines: one `/status` read a second is over its limit (120 a minute,
  burst 10). The 429s are the watcher's own, not the server failing.

---

## (d) A hand-started nightly run and reading its result

**Prerequisites:** SSH login to the server; the deployed image has the nightly script with the sizing by 4,000 and the partly-judged
ending; the account's key set in Coolify (`RI_DAYTONA_KEY`, the owner's) and that account with credit; no other rolling run alive;
free disk (the job wants 6 GB).

**Steps** (the held-replay chat's launcher; **not run by me**, script read)
1. Check: `ssh <login> 'bash -s -- check' < D:/Projekty/Shiru/.local/held-replay/tools/nightly_hand_host.sh` → live commit, matcher
   version, the account name (`RI_ROLLING_DAYTONA_ACCOUNT`, default `a5`), whether the key is set (never the key), free MB, lock, alive.
   Exit 0 ok, 2 a check failed, 4 a run is already going.
2. Start: same with `start [max pairs|-] [spend cap $]` (e.g. `start - 5`). It runs the image's own `deploy/coolify/rolling-rejudge.sh`
   inside the live container, detached, holding the heavy-job lock until the machines are launched. Logs:
   `/root/held-replay-aff/rolling-hand.log` (last line `the rolling run ended: exit N`) and `/data/rolling/<stamp>/job.log`.
   Named extra episodes: a file of `id episode` lines in `RI_ROLLING_ALSO_PAIRS`; to leave some out: `RI_ROLLING_SKIP_PAIRS`.
3. Wait: `bash D:/Projekty/Shiru/.local/held-replay/tools/wait_hand_run.sh launched|end` (asks every 120 s; 0 happened, 5 ended before
   launch, 6 job log unchanged 40 min, 3 no answer five times, 4 over 240 min), or from outside
   `python -I .local/coordinator-audit-2026-11-13/coord-wait-nightly-end.py <max minutes>` (0 ended, 3 still running).
4. Read the result:
   - `job.log`: `due:` (the plan's counts), `frozen:`, `… ready in …` (machines), `run done` (with the bill), `merged:` (counts, and the
     line `cap / candidates / replaced / waiting`), and the note. A note starting `PARTLY JUDGED` = exit 11 (merged what came back; the
     rest is due again). A note starting `fetch queue list NOT updated` = the hand-over to the fetch queue failed.
   - `/status` `ops.scheduledTasks.rolling`: `lastExit.code` and `note`, `lastOkAt`, `lastPartlyAt`, `late`, `why`, and `lostByVerdict`
     (episodes a night replaced with nothing, by show).
   - The import of the changed answers: `/status` `ops.rollingImport`. Wait with
     `python -I .local/coordinator-audit-2026-11-13/coord-wait-import-done.py <max minutes>` (exit 0 when `state` reads `idle` twice in a
     row). `waiting for requests` is a pause between batches, not the end.
   - Exit codes: `<server>/docs/rolling-rejudge.md` "Exit codes".

**How long and what it cost** (from `03-state.md` and the server chat's note): 12 Nov evening 8,023 episodes, $0.94; 13 Nov 09:00-10:40
20,488 episodes on 6 machines, 78 min of judging, $2.41, then the server's import of 28,719 changed answers ran until about 12:53;
13 Nov 14:41 run 12,557 episodes on 4 machines, machines ready 14:51, 5,113 done at 15:21, still running at 16:00 (the coordinator's
waiter log `coord-deploy5-1113/wait-run-end2.log`); its own worst case $3.72, cap $5. Plan and pack: started 14:41:07, plan 14:42:38,
pack frozen 14:48:11.

**How it has failed before**
- 13 Nov 04:04: one machine for 10,962 episodes hit its time limit at 7,896 and nothing was merged (exit 1). Fixed the same day: one
  machine per 4,000 and the partly-judged merge (exit 11).
- 12 Nov night: the provider was jammed; the job waited 180 min, judged nothing and blocked a deploy. Now 30 min (exit 7).
- A machine that finished but left no exit-code file made the tool end with 1 and the night was called partly judged although all
  20,488 were merged (13 Nov); the count of merged answers now decides.
- Account out of credit: exit 8 with the provider's words in the note; only the owner adds credit.

---

## (e) A matcher change

The matcher's own procedure, as the matcher chat ran it for version `638ff2cf` on 13 Nov (`<server>/.local/matcher/state.md`, lines
1636-1745). All tools named `tools/…` here are in `<server>/.local/matcher/tools/` (not in git) unless the path says otherwise.

**Prerequisites:** a worktree under `<server>/.claude/worktrees/<name>` with `src/shiru/node_modules` junctioned to the main checkout's
(unlink it with `rmdir` before removing the worktree); the durable venv; an account with credit and its box images; the frozen replay
inputs on the PC (`<server>/data/rebuild/rebuild-1109/frozen`, `<server>/data/parity27`, `<server>/data/pack-frozen/inputs-r9`; not in git).

**Steps**
1. **Own tests.** One test file per rule under `<server>/test/` (e.g. `test/season-label-counted-on.test.mjs`); run it and its
   neighbours on the PC: `node --test test/<file>.test.mjs`. Never change an existing test of the live version.
On the weekend PC steps 2-5 go only through the job queue (`pool.py` there refuses a machine unless `BOXQ_JOB` names a
   running queue job), as below; on a weekend place the train submits them itself (`train.py tick`). `<kit>` is
   `<app>/docs/foundation/autopilot/tools`. Each `submit` prints the job id as its last word; `python <kit>/boxq.py wait <id>`
   blocks until its result `<kit>/../state/boxq/done/<id>/result.json` (class passed, failed, infra, hold, stuck, ready or refused (a tool refusing its own arguments: no retry);
   machine failures are rerun by the queue, never a try). The accounts come from `pool.env` (a5 and a6).
2. **Self-tests and suite on a rented machine:** `python <kit>/boxq.py submit --kind suite --repo server --commit <sha> --item <item>`
   (`run_selftests.py --index-tests` on the commit's exact tree, the tool itself from the pinned tools commit
   `boxq_tools_commit`; when its matcher code differs from its pin, a throwaway pin is laid
   over the machines' archive, never committed (`--arg overlay=off` runs without it); `--kind selftests` for the self-tests alone; `--kind content` for the three content
   tests on the PC and `--kind compose` for the container test). Pass: class passed. A changed assert count is excused only by an
   exact entry of `state/train/server-frozen-exceptions.json` (test, pass state, assert count, piece); otherwise it is named and
   re-frozen with the version (step 6). A red is rerun once on fresh machines (only the failing tests) before it counts. About
   $0.032-0.034.
3. **A replay** of the episodes the change is about, before and after, on the same recorded inputs:
   `python <kit>/boxq.py submit --kind replay --repo server --commit <arm sha> --item <item> --control <control sha>` (the pairs
   file and the frozen inputs from the weekend settings `boxq_replay_pairs` and `boxq_replay_frozen`, or `--arg pairs=<file>
   --arg frozen=<dir>`; `--arg machines=N` per arm). The queue runs the tracked `tools/daytona/weekend/ab.sh`; results
   `<server>/data/rebuild/ab/bq<id10>-ctl`, `-arm`, `bq<id10>.report.txt` (gains, losses, changed picks). Class ready: read every
   changed row by name (`tools/daytona/weekend/ab_diff.py`, `changed_detail.py`, `changed_lean.py`); the result's `rows_hash` names
   the changed rows read. A replay cannot fetch file lists that were not recorded. Costs seen: $0.04-0.96 per replay.
4. **The comparison of the 9,291 known rows:** `python <kit>/boxq.py submit --kind parity --repo server --commit <sha> --item <item>`
   (the pack and the frozen inputs from `boxq_parity_pack` and `boxq_parity_frozen`, or `--arg pack=<dir> --arg frozen=<dir>`;
   6 machines, deadline 90 min). After a crashed machine its shards rerun once, and the result's `out` is a joined folder (the first run's whole result files and the rerun's, listed in its `merged.json`, no run.json). Class ready: read row by row: `python tools/parity_rows_by_name.py <base run> <new run>`; classes
   `python <server>/scripts/owner-approval-classes.py`. Every differing row must be approved, by class or by row, into the version's
   parity record (`tools/pin_parity_approve.py`). Costs seen: $0.82-0.93.
5. **The server's full check** (started on the server by the queue; holds the server's heavy-job lock):
   ```bash
   python <kit>/boxq.py submit --kind fullcheck --repo server --commit <sha> --item <item> --prev <last landed matcher commit>
   ```
   (the previous side is that commit's passed check's side, or `--arg prev_side=<side>`; with none landed yet, the setting
   `boxq_first_prev_side`; the tools from `boxq_tools_commit`). The queue starts `RI_HEAVY_MAX_MIN=250 server_job.sh gate` as job
   `gate-<sha8>-<n>`, side `s<sha8>_<n>` (the gate takes letters, digits, `_` and `.` in a side), and reads `server_job.sh status <job>` (exit.json, the steps, job.out); wait with
   `boxq.py wait <id>`. Pass = class passed (verdict PASS, 0 new real and 0 new unclear wrong rows, recall PASS on single episodes
   and packs, NZB and file-proof stages PASS); a passed check whose result says `reading_owed` waits for a reading of its lost rows
   by name. Took 65 and 68 min on 13 Nov (10:33-11:38, 11:45-12:53). Needs the gate inputs on the server volume (`server_job.sh seed-gate`).
6. **The version files**, in one commit: `config/pin-hold/<sha>.txt` (episodes that deliver today and that this version would judge
   worse: kept from being judged again; `#` lines say why), `config/pin-affected/<sha>.jsonl` (the episodes to judge again first:
   `tools/affected_next.py`), `config/pin-parity/<sha>.json` (the approved comparison), the re-frozen self-test counts
   (`node scripts/shiru-selftests-frozen.mjs --freeze <results.json> --run <name>`), then the switch:
   `node scripts/pin-index-commit.mjs --commit <sha> --certified-by "<check, comparison, replays>"` (appends the version to `certified`
   and makes it the current one). Run the content tests and the pin tests on the PC; hand the one sha over.
7. The coordinator merges (job b) and deploys (job c). The new version's answers appear only when episodes are judged again: its
   affected list comes first in the next nightly run or a hand-started one (job d). Then read the named episodes on live (job g).

**Verified:** `bash tools/ab.sh` with no argument stops at its first required argument (**ran**, exit 1);
`tools/daytona/py tools/daytona/run_pipeline_rebuild.py --help` and `run_pipeline_parity.py --help` (**ran**); `bash tools/daytona/server_job.sh`
prints its usage, exit 2 (**ran**). Everything else in this job: **not run by me**.

**How it has failed before**
- A replay showed a change wrong before any hand-over (13 Nov, One Piece: 37 episodes lost their curated pack): read every changed row.
- A defect showed only in the 9,291-row comparison (13 Nov: a new search step stopped later steps; 3 rows lost): never skip step 4.
- `tools/gen-arm.sh` still points at `D:/Projekty/ari-runner` (gone) and account `a4` (out of credit); use `ab.sh` or set `RUNNER` and
  the account.

**Lessons of past matcher work** (were rules 13.1 to 13.8; the server repo's `CLAUDE.md` and the coordinator's notes of 10-12 Nov)
- **The hidden test set stays hidden in every printout** (13.1). Every per-show line a tool prints, a file lists, a page shows or a
  message names goes through the hidden-set filter first, in the tool that makes the printout; only the count of dropped lines is
  shown. Lists used only as job input may hold those shows but are never printed. Before publishing a page:
  `python <app>/.local/scripts/holdout-page-check.py <files>` (counts only; its `anidb` and `named` counts must be 0). The tools:
  `05-facts-worth-knowing.md`, "The hidden test set and the matcher's tools". On 11 Nov the first filter tested AniList ids against a
  file of AniDB ids, and one chat's unfiltered samples had named 362 hidden shows. `holdout_ids.py` stops if the set's sizes change.
- **A cause is "found" only from a run of the pipeline itself, with the count it explains** (13.2). A reading of code, stored rows or
  a standalone probe is sent as "suspected", with the run that would settle it. A fix to the per-file check is probed through the
  delivery plan (`manifestInspection` in `src/shiru/common/modules/seasonal/grab/candidateInspection.js`, as
  `test/lib/native-scene-year-run.mjs` does), because the plan picks files before the check sees them (12 Nov: "worth up to 80
  episodes" in a probe, 0 in the pipeline).
- **"Candidates exist" is not a number** (13.3). Count distinct downloads, not episodes; read whether the matcher tried each and why
  not; hand-read about 40 sampled rows by name; until then "not measured" (12 Nov: 98 % of a "300 to 1,200 episodes" lever was never
  tried for other reasons).
- **Before changing what a field means, read who writes and who reads it** (13.4). Grep every reader of a returned field; when
  anything decides on it, add a new field for display. Before reporting what a result field means, quote the two things its code
  compares. Before adding a field to a stored record, look for hashes over the whole record. (10 Nov: a wording fix to `reason`
  switched off the Usenet step, `NZB_FALLBACK_ENDINGS` in `verifiedSelection.js`, display field now `shownReason`; one field added to
  the AniList query would have marked all ~22,666 entries changed, `entryHash` in `src/live/metadata-overlay.mjs`.)
- **A fix round starts from a read sample of real failures** (13.5): about 60 answers of the failure bucket, spread over popularity
  and over single episodes and packs, bucketed with counts and one example each before building (`tools/unproven_triage.py`,
  `refused_sample.py`). On 10 Nov half of an apparent loss of 22,000 episodes was not real.
- **Before a before-and-after replay, the whole suite on every branch the change lands on** (13.6): `node --test test/*.test.mjs` in a
  worktree pinned at the commit, plus the tests importing every touched module. A check decided by the new rule itself is
  self-certified.
- **Reading a replay** (13.7, beside rule 1.8): count "another download" rows per show and read by name the shows where a whole family
  of downloads stopped being tried; a change that can only refuse is measured on every stored answer delivered by the route it
  narrows; a change to how an entry's season is read gets a probe on that entry's season-named packs before it is merged (12 Nov: 0
  One Piece losses in a replay while every season-named One Piece pack was refused).
- **A speed change keeps the same answers, proven** (13.8): profile first and count calls (PC wall times vary by about 30 %); key
  anything kept between calls by content, never by array identity; hand out frozen results, not copies; then the file-check tests,
  self-tests and suite on a rented machine, and a replay with 0 changed rows. The speed change is its own commit
  (`test/file-check-reuse.test.mjs` guards the 12 Nov case).

---

## (f) A look at the app in a build

**Prerequisites:** nothing else heavy on the PC; a worktree **under `D:/Projekty/Shiru/.claude/worktrees/`** (a build of a worktree
elsewhere opens no window: Electron's main process finds one package only by walking up to `D:/Projekty/Shiru/node_modules`).

**Steps**
1. Worktree with its four package links: `powershell -File D:/Projekty/Shiru/.local/scripts/new-worktree.ps1 -Name <name> -Branch <branch> [-Base master]`
   (**not run by me**; it prints `junctions bad: 0` when the links are right).
2. Build: `node D:/Projekty/Shiru/.local/shiru-ui/shiru-ui-build-only.mjs <worktree>` → `<worktree>/.local/smoke/build`, last line
   `BUILT <sha> of <worktree> in N s` (exit 0) or `BUILD FAILED` (exit 1). Measured "built in" times in the look runs: 10-276 s.
3. Look: a script that drives the build imports `file:///D:/Projekty/Shiru/.local/scripts/cdp.mjs` (`launch`, `connect`, `maxRunTime`:
   every call has a time limit; the 10 Nov two-window check hung 86 min without one). Existing looks in `<app>/.local/shiru-ui/`, e.g.
   `node .local/shiru-ui/shiru-ui-settings-look.mjs --build <build dir> --shots <dir>`. The app check `pnpm smoke` builds and opens the
   main screens: exit 0 PASS, 3 NOT JUDGED (AniList answered "too many requests" twice), else FAIL.
4. **Test profiles:** every look starts a new temp profile. Never the owner's profile or his sign-in; a signed-in look uses the app
   check's made-up account (`<app>/scripts/smoke-fixture.json`) with AniList stood in for. A copy of his app data (was rule 7.3):
   before its first start its AniList sign-in is made invalid and queued list changes are dropped, and the run refuses to start while
   the sign-in is still valid (the old PC's `.local/shiru-ui/shiru-ui-defuse-profile.mjs`; carried over, not re-checked). Never a real
   token, password or key in a test profile, fixture or brief. On 10 Nov speed runs started all day with his real, valid sign-in.
5. **Its own download folder:** start the app with its working folder in its own temp folder on C:, e.g.
   `launch(BUILD, { cwd: OWN_TMP, env: { TMP: OWN_TMP, TEMP: OWN_TMP } })`. Otherwise the download folder is `D:\tmp\webtorrent`, which
   holds real video files on this PC, and every test profile's Library lists them. Check with `window.common.defaultDownloadFolder()`.
6. Installer and packaged app: `bash .local/shiru-ui/shiru-ui-installer-run.sh <full sha> <run folder>` in `D:/Projekty/shiru-e45`
   whose detached `HEAD` must already be that commit (exit 0 ok, 1 a look missed something, 3 refused, 4 build failed, 5 packaging failed).

**How long:** a build 10-276 s (warm folder and idle PC fastest; 10 Nov median 218 s over 50 builds); a look a few minutes (the
scripts cap themselves at 13-14 min). **Cost:** none.

**How it has failed before**
- A worktree outside `.claude/worktrees` built but no window opened, 6 min of silent failures (13 Nov).
- A worktree whose `node_modules` is linked to the main checkout's built the MAIN checkout's `common/` (new UI strings missing):
  grep the build for a string unique to the change.
- A real file in `D:\tmp\webtorrent` counted as a second file of the look's episode (12 Nov, three failed runs).
- An AniList stand-in in a look must read long request bodies another way (the browser tool leaves them out), answer the browser's
  `OPTIONS` itself, and never pass requests on to the real AniList (by day it refuses this PC; a 429 makes the app hold everything).
- 11 Nov, the logo drew at half the screen on `master` after markup moved into its own Svelte component; a text check passed it (was
  rule 12.4). Svelte scopes a parent's styles, so moved markup loses them: list every class it uses, copy what matches, and compare
  a picture before and after.

---

## (g) Reading the live server

- **Address:** `https://anime.anithing.moe` (the app's own default; Cloudflare in front). The old direct address stopped serving on
  13 Nov. Episode file: `/anime/anilist/<AniList id>/<episode>.json` (its `answer` holds `pass`, `reason`, `attempts`, the version
  that judged it). Status: `/status`. Health: `/healthz` (server), `/web-healthz` (the web front alone).
- **User-Agent:** send one. Cloudflare answers 403 to Python's default name (`<server>/docs/coolify.md`). The coordinator's scripts send
  `shiru-coord-check`.
- **Limits per caller** (`<server>/scripts/vps-server.mjs` 330-357, defaults): `/status` 120 a minute, burst 10; episode reads 120 a
  minute, burst 240; `POST /requests` 20 a minute, burst 40; `POST /rank` 20 a minute, burst 20. Past them: 429 with Retry-After.
- **Read-only tools** (all **not run by me**): `.local/coordinator-audit-2026-11-13/coord-live-reads.py <out.json>` (named shows and
  ranges: delivered or not, by which version), `coord-why-tries.py <id>/<ep> …` (what was tried for an episode), `coord-status-find.py
  <saved status.json> <word> …` (find a field in a saved copy), `.local/jobs/coord-delivered-check.py`.
- **On the machine itself** (SSH): only light probes (the status page, logs, process readings from the host); anything that reads
  gigabytes or runs for minutes goes through the heavy-job lock (`/root/ri-heavy/ri-heavy run|take …`, `status`). Never a heap walk
  or snapshot on the live process; they run on a copy (8 and 11 Nov: a "read-only" object count froze the server for about 5 min;
  was rule 9.3). Changing a system setting of the server is the owner's own click, even after his yes.
- **A big read-only analysis** (a core or about a gigabyte: the swarm state, the build's show files, the release database) runs in a
  throwaway container with the volume mounted read-only, never as `docker exec` inside the live `index` container:
  `docker run --rm -v <volume>:/data:ro node:22 …` at low priority, under the heavy-job lock (was rule 13.16; carried over from the
  coordinator's rule of 10 Nov, **not run by me**). A script that computes on the server checks the lock itself and exits unless it is
  free. One scan of the answers writes one line per row with every field, so follow-up questions are answered on the PC. A script run
  against the live image is checked against the live image's code, not the branch's. After stopping a local job that ran over SSH,
  list and stop its remote processes too (an SSH command without a terminal keeps running; 12 Nov).
- **Never record or print command lines on the host** (was rule 13.13). Container events only for start and die; no capture of every
  program's arguments; before printing a raw line of a host-wide record, print counts first and cut to the leading fields. On 12 Nov
  a recorder stored the command lines of Coolify's deploy helper, which carry a GitHub token for an hour, and one grep printed a
  still-valid token into a chat. A secret found in a file of yours: rewrite the file without it at once and tell the owner what it
  was and how long it stays valid; only he can revoke it.

---

## (h) Rented machines (Daytona)

- **Accounts by number** (`<server>/tools/daytona/shiru_bench/pool.py` `KEY_FILES` = a1..a6; key files `<server>/.local/daytona/key-<n>`,
  copies in `<app>/.local/daytona/`, never in git, never printed). State read on 13 Nov from `<server>/data/harness/local/daytona/pool/budget.json`
  and `suspended.json`:

  | Account | State |
  |---|---|
  | a1 | Capped at $38.99 in `budget.json`: the rest is the owner's GPU money. Not used. |
  | a2, a3 | Out of credit ("Organization is suspended: Depleted credits", recorded 11 Nov 18:50). |
  | a4 | Out of credit since 12 Nov 09:11. |
  | a5 | In use; the nightly run's default account. |
  | a6 | In use since 12 Nov 19:38 (100 cores, 200 GiB memory, 300 GB disk, read that evening). |

- **How a tool picks one:** `SHIRU_POOL_ACCOUNTS=a5` (a comma list) if set; otherwise `budget.json` `prefer` (today a5, a6, a4, a3, a1,
  a2) minus an account at its cap or one that answered "suspended" in the last 6 hours (`SUSPEND_HOLD_S`, recorded in
  `pool/suspended.json`). `SHIRU_POOL_KEYFILES=a5:key-5` points at a key file directly. Several scripts set their own account
  (`gate-commit.sh` defaults to a4, `fix1113-*.sh` a6, `ab.sh` a5): set it yourself.
- **What "out of credit" looks like:** creating a machine fails with `Failed to create sandbox: Organization is suspended: Depleted credits`.
  The hours before it on a4 (12 Nov) showed creates timing out at 600 s, a 502 on the machine list, deletes refused with "Sandbox
  state change in progress", working machines listed as DESTROYING, and then every machine removed at once. Only the owner adds
  credit; no chat enters payment details. When credit is back, remove that account's entry from `pool/suspended.json`.
- **Limits:** no outside internet on these accounts (inputs are uploaded from the PC or baked into the image); 4 cores per machine,
  100 per account; images are per account (`tools/daytona/py -m shiru_bench.image [--post --lean]` with `SHIRU_POOL_ACCOUNTS=a<n>`).
- **Before a fan-out or a long run** (was rule 8.2): estimate its cost from the last comparable one, shrink it (fewer machines or
  agents, a cheaper model for mechanical work) if it does not fit, and read the account's credit before each launch. On 4 Nov one
  night spent $160.81 against a $90 alert line.
- **List and delete only your own machines, by exact label** (was rule 8.4; on 4 Nov a prefix match deleted 7 machines of three
  other chats):
  `SHIRU_POOL_ACCOUNTS=a5 tools/daytona/py D:/Projekty/Shiru/.local/coordinator-audit-2026-11-13/coord-list-box-by-label.py <job label>`
  (read-only), then `… coord-delete-my-boxes.py <job label> <id prefix of 8+ characters> …` (deletes only machines carrying that job
  label and this project's owner label), or `python D:/Projekty/Shiru/.local/scripts/daytona_delete_box.py <id> <job label>` (refuses
  when the label differs). Never by a date or commit prefix alone: those match other chats' machines. Labels: `owner=ari-bench` (bench
  tools) or `owner=release-index` (the container test), `job=<tag>` (`--job-tag`/`ARI_JOB_TAG`). All **not run by me** (they call
  the provider).
- **Machines left by a stop:** the matcher's seeder-line runs and its comparison (13 Nov) delete themselves; check by label afterwards.

---

## (i) The foundation's own check and the rules list

- `python -I docs/foundation/check.py` (from `<app>`). **Ran** on 13 Nov 16:00: `checklist rules 368 | page entries 368 | missing 0 |
  doubled 0 | on the page only 0`, exit 0. Exit 1 = a rule missing, doubled or only on one side (each printed); 2 = a file unreadable.
- A new decision of the owner: one line in `docs/foundation/02-decisions.md` carrying `· R<id> · STATE: …` with his words and the
  date, numbered above the highest so far. Since R417 (14 Nov) no row in `docs/foundation/owner-rules-checklist.md` is needed; the
  check allows a page line newer than the checklist and still fails on a doubled or unknown number. Then run the check.
- Before claiming a complete list of his rules: read his raw messages,
  `python D:/Projekty/Shiru/.local/scripts/extract-owner-messages-full.py <out.jsonl>` (reads every transcript under
  `C:/Users/4Lajf/.claude/projects`; on a new PC those transcripts are not there).

---

## (j) Moving old data off the server or the PC (pixeldrain)

Added 13 Nov evening from the server project's note "archive-to-pixeldrain-then-delete" and his decisions R156 (server data: "maybe can
you like download stuff off the server and send it to pixeldrain than delete it on the server", 12 Nov) and R381 (the PC's table: "make
sure it goes to the FILESYSTEM", 13 Nov). The tool and its key: 05, bullet "Moving files off a machine". **Not run by me.**

**Prerequisites:** his word for that data, read at its source (`02-decisions.md`); the key in the environment (`RI_PIXELDRAIN_KEY`,
never printed, never on a command line; if it is not set, stop: it is his to set); not during a deploy, a load test or the nightly run
(it starts about 04:04); on the server, the heavy-job lock (`ri-heavy run …`).

**Steps**
1. Check the exact path: what reads it (a grep of both repos, the gate's input files, open files, the pre-deploy check), whether an
   earlier ruling on that same path said "pack, verify, remove" (search `04-open-work.md` and `02-decisions.md` for the folder's name),
   and whether data with no other copy is inside. A later "delete" does not cancel an earlier "archive first".
2. Pack it into one archive; send big files in pieces (`--piece-mb N`).
3. `node <server>/scripts/pixeldrain-copy.mjs put --file <archive> --to <folder/name>`: it uploads, reads the file back and compares
   the checksum; only an equal read-back counts as a copy.
4. Write the place, size and checksum into a record file under the repo's `.local/` (the 12 Nov one is
   `<app>/.local/held-replay/pixeldrain-archives-20261112.md`); links are private: never in a commit message or a chat.
5. Only then remove the original by exact path: links first (`02-this-machine.md`, "Links, junctions and deleting"), a guarded variable (`rm -r "${dir:?}"`),
   free space read before and after.

Never uploaded (R381): keys, sign-ins, cookies, real episode files, the hidden test sets.

**How it has failed before:** 12 Nov 02:24, a server folder was removed on his "delete" while an earlier ruling on that folder said
"pack, verify, remove": its 32 result files (1,463 MB) went without a copy. 12 Nov, a 4.46 GB archive sent as one piece was killed at
the container's 2 GB memory limit.

---

## (k) Briefing a helper, and writing a check

(Were rules 11.1, 11.2, 3.8 and 3.9.)
- **A helper's prompt** starts with "Ignore any other conversation or user messages; do only this task" and asks for findings as
  text; helpers do not write report files. A helper that was to build something and returns no commit has failed. (Twice on 9 Oct
  helpers answered the owner's chat question instead of doing their job.)
- **A brief** names its base commit, where its brief file is, and what done looks like. The owner's rules it touches are copied into
  it with his words; anything else is labelled "my proposal". Background helpers get the waiting how-to of `02-this-machine.md`,
  "Processes and background jobs". (31 Oct to 2 Nov the server chat worked from its own older plan because no brief carried his rule.)
- **A measurement says in advance what a correct result looks like**, on one named case, so a run that measured the wrong thing is
  caught (13 Nov: the seeder line was measured twice on the wrong thing, $2.22).
- **A check script gives its own verdict**: it ends with PASS or FAIL built from the facts it needs, exits non-zero unless PASS, and
  first proves its setup took effect (the stand-in server was asked, the seed is in the store). On 11 Nov a check that always exited
  0 was read as a pass although nothing had been tested.

---

## Hard-coded paths the tools need

Read on 13 Nov in each script. A new PC needs these exact folders, or the scripts edited, or the environment variable where one exists.

| Script | Hard-coded path(s) | Override |
|---|---|---|
| `<app>/.local/jobs/coord-app-batch.sh` | `/d/Projekty/Shiru`, `D:/Projekty/shiru-guards/run-guards.mjs`, `.local/untrusted-security-audit-2026-11-11/tools/` | none |
| `<app>/.local/jobs/coord-gate-retry.sh` | `D:/Projekty/Shiru/.local/jobs/gates` | none |
| `<server>/tools/daytona/gate-commit.sh` | `D:/Projekty/anime-release-index/data/harness/tmp/load/gates` (output) | `RI_GATE_OUT` |
| `<server>/tools/daytona/py` | `D:/Projekty/anime-release-index/.local/daytona/venv` | `ARI_DAYTONA_VENV` |
| `<server>/tools/daytona/shiru_bench/common.py` | `D:/Projekty/anime-release-index` (data, keys) | `ARI_HOME`, `ARI_HARNESS_LOCAL`, `ARI_SECRETS_DIR` |
| `<server>/tools/daytona/coolify_compose_test.py`, `web_ui_build.py` | `D:/Projekty/Shiru` (the app checkout the web page is built from) | `--shiru` |
| `<server>/deploy/coolify/seed-data.sh` | `D:/Projekty/anime-release-index/data/harness/local/at-data/anizip` | its variable |
| `<server>/scripts/owner-approval-classes.py` | `D:/Projekty/anime-release-index` | none |
| `<app>/scripts/release-index-rank-selftest.mjs` (in the whole test) | `file:///D:/Projekty/anime-release-index/src/live/prefs.mjs` | falls back to a copied key list when absent |
| `<app>/.local/scripts/predeploy_check.py`, `<server>/tools/daytona/server_job.sh`, held-replay `wait_hand_run.sh`, `nights_dry_run.sh` | the server's SSH login | `RI_SERVER_SSH` (server_job.sh only) |
| `<app>/.local/coordinator-audit-2026-11-13/coord-wait-predeploy.py`, `coord-wait-until.py`, `<app>/.local/jobs/coord-wait-host-free.py` | `D:/Projekty/Shiru/.local/scripts/predeploy_check.py` | none |
| `<app>/.local/scripts/daytona_list_boxes.py`, `daytona_delete_box.py`, `daytona_box_by_prefix.py` | `D:/Projekty/anime-release-index/tools/daytona` | none |
| `<app>/.local/scripts/new-worktree.ps1` | `D:\Projekty\Shiru`; appends to `.local/app-audit-2026-11-10/walk/junctions-to-unlink.txt` | none |
| `<app>/.local/scripts/cdp.mjs` and every look in `<app>/.local/shiru-ui/` | `D:/Projekty/Shiru/electron/node_modules/electron`, fallback `D:/Projekty/Shiru/node_modules/.pnpm/electron@42.3.0/…`; looks import `file:///D:/Projekty/Shiru/.local/scripts/cdp.mjs` | `SHIRU_LOOK_ELECTRON` |
| `<app>/.local/shiru-ui/shiru-ui-installer-run.sh` | `D:/Projekty/shiru-e45`, `D:/Projekty/Shiru/.local/code-reduction/e45-installer-and-look.sh` | none |
| `<app>/.local/shiru-ui/shiru-ui-handover-run.sh` | `D:/Projekty/Shiru/.local/shiru-ui/runs` | none |
| `<app>/.local/scripts/extract-owner-messages-full.py` | `C:/Users/4Lajf/.claude/projects` | none |
| `<app>/.local/scripts/worktree_cleanup.py` | `D:/Projekty/anime-release-index` | none |
| `<server>/tools/daytona/weekend/ab.sh` (tracked; the job queue's replay runs it) and its readers `ab_diff.py`, `changed_detail.py`, `changed_lean.py` in the same folder | its own checkout (`AB_RUNNER`, default the checkout it sits in) | `AB_RUNNER`, `AB_PY`, `AB_OUT`, `AB_DEADLINE_MIN`, `AB_WAIT_MIN`, `SHIRU_POOL_ACCOUNTS` |
| `<server>/.local/matcher/tools/fix1113-parity.sh`, `fix1113-selftests.sh`, `fix1113-heldcopy.sh`, `gate-wait-1113.sh` | `D:/Projekty/anime-release-index`, its `.claude/worktrees/matcher-batch5-64cb80`, `.local/daytona/venv` | `RUNNER`, `SHIRU_POOL_ACCOUNTS` |
| `<server>/.local/matcher/tools/gen-arm.sh` | `D:/Projekty/ari-runner` (**missing on 13 Nov**), account a4 | none |
| `<app>/.local/held-replay/tools/box_run_tests.sh` | `D:/Projekty/ari-wt-usenet` (**missing on 13 Nov**), account a4 | none |
| `<app>/.local/held-replay/tools/nights_dry_run.sh` | `D:/Projekty/Shiru/.local/held-replay`, `<server>/.claude/worktrees/held-replay-346c18` | none |
| pnpm in `<app>` | the package store `D:\.pnpm-store\v10` (recorded in `node_modules/.modules.yaml`) | `pnpm install --store-dir` |
