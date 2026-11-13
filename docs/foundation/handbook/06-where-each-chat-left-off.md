# 06. Where each chat left off: start briefs

Everything was stopped on the owner's order of 13 Nov 2026, about 15:22 ("can you write all of that to the registry, answer my
questions and stop all of the work for now?"). Each of the four working chats wrote a stop note:
`<app>/.local/coordinator-audit-2026-11-13/parked/app.md`, `server.md`, `matcher.md`, `load.md` (not in git; they stay on the old
PC). This page turns each into a one-page start brief for a NEW chat that never saw the old one. Branch states were re-read on
13 Nov at 16:12 with `git log`; nothing on the live server was read for this page, so every "live" line below is as of the stop
(`03-state.md`). Read `README.md`, `02-decisions.md` and the items tagged "was part 9" in `04-open-work.md` first; a brief here does not replace the owner's
pick of what is worked on.

`<app>` = the app repo, `<server>` = the server repo. "Main line" = `master` on GitHub.

---

## 1. The app

**What is live / published.** The app's main line on GitHub contains `257f22a1d` (checked 16:12: it is an ancestor of `origin/master`).
On it, each after the whole test, the guards and the attack tools: shorter words instead of wrapping (R343), "Play the Best One
Without Asking" off on a new install (R349), "Download episode N" working signed out (R348), one part deciding what a show gets by
itself (R353), automatic downloads only for airing shows (R347), a finished download's notice in the Inbox at once, a file whose name
no show has remembered as "matched nothing". Seen by the app chat in built apps, **not** on a packaged app. **No installer has been
built from this code**; the newest installer (`D:/Projekty/shiru-e45/electron/dist/…`) is from `67f26db98`, older than all of it.

**On a branch.** `claude/short-words-1113` (worktree `D:/Projekty/Shiru/.claude/worktrees/short-words-1113`), one commit ahead of the
main line: `1e15d022c` "Dates and the clock follow the patterns set by hand in Windows (R338)", 17 files. Its three tests pass;
**never built, never looked at, not handed over.**

**Next three steps**
1. Rebase `claude/short-words-1113` onto the current `master` and build it once (job (f) of `04-recurring-jobs.md`). Done = `BUILT …`
   line for the rebased commit.
2. Look at it in the build, twice: the walk step B31 with the first set of patterns
   (`node .local/shiru-ui/shiru-ui-owed-pictures-walk.mjs … --only B31 --dates iso24`), and again with the environment value
   `SHIRU_DATE_PATTERNS` and `--dates dmy12` (a second set of patterns without touching Windows). Done = pictures where clock times
   follow the time pattern (17:30), dates in words follow the long-date order, a date alone in a column follows the short date
   (2026-11-14), and the original author's three date lines are unchanged.
3. Hand it over (one sha) with the app chat's two choices put on the owner's confirm page: the year is shown only when it is another
   year; the raw list's Date column always reads like "2026-01-22 05:11" (item 9.36). Done = merged through job (a), branch deleted.

**Then, in the order given:** the last-used group as a setting with a wait he can set, default 1 hour (R334, not started); the UI Kit
(R339, not started: one kit exists, `common/routes/showcase/`, eight scenes, development builds only; first step is the list of every
kit and every state no kit shows); signed out, a local history and lists (R344, a short plan to the coordinator first); the Settings
page toward three 9s (R326, R345). Two wait on a server piece (R333, R346).

**Reads owed**
- The Settings scoring round again, on the model the owner names: three fresh reviewers, at most two at a time, with the fixed rubric
  and prompt (`.local/shiru-ui/settings-r326/shiru-ui-settings-rubric.md`, `shiru-ui-settings-reviewer-prompt.md`). The 58 pictures and
  read-out of `.local/shiru-ui/runs/small-piece-1113-145547/settings/` still match the main line's Settings page, if it has not changed
  since. The two answers of the stopped round (both 7) are model-judged and must not be used.
- Nothing of the afternoon's app code was checked on a packaged app or with the installer.

**Traps**
- An app worktree must be under `D:/Projekty/Shiru/.claude/worktrees/`, or its build opens no window.
- His own installed app keeps "Play the Best One Without Asking" ON (ruled: no one-time change).
- Found and not built (each is a line in `04-open-work.md`): a download whose one file is named for another episode is dropped a
  second after it starts, with no word to the viewer; the app asks AniList for a FOLDER's name as a show (9.27); the private-tracker
  lock on a poster says its words only on hover (9.22, against his no-hover-only rule); an episode removed by hand still holds its show
  at that episode for the timed check (9.34); with automatic downloads off, a finished show on Watching no longer gets its "can be
  downloaded now" notice (9.35, against R291: his to rule).

---

## 2. The server

**What is live** (since the last deploy before the weekend, 13 Nov 17:38:44): server code `f4bed580` (at the stop it was `7e833c43`, started 14:34:39); matcher version `638ff2cf`; served base build
`pipeline-20261109-275bddf2`. It holds "not found means gone" in its simple form (R341) and the nightly plan stopping at a finished
show's own episode count.

**On the main line and DEPLOYED on 13 Nov at 17:38 (as `f4bed580`, which is `158be03a` plus the rules pages):** It adds (i) the file-list repair `85016383`: every merge of judged answers
hands what they wait for to the fetch queue, and the queue goes by newest air date, never popularity (R330); (ii) the way back for a
torrent wrongly marked gone `365249db`: the site's own listing showing it again clears the mark. Both passed the coordinator's check
(whole suite 1,459 of 1,478 and 1,464 of 1,483, 0 failed; container test 138 passed). One deploy carries both.

**On a branch:** `claude/server-answers-1113` (worktree `<server>/.claude/worktrees/held-replay-346c18`, clean), two commits on top of
`master`:
- `7a2bb380`, the server's log for "wrong episode" reports (R346): it writes one short line per report and changes nothing a viewer
  gets. Suite and container test passed on rented machines; handed over at 15:24; **not merged, not checked by the coordinator.** The
  app's half does not exist.
- `097108b1`, the six reason-code fixes (an answer carries its real cause). Its whole suite on a rented machine ended 15:35: 1,498
  tests, 1,479 pass, 0 fail, 19 skipped; self-tests 155 of 158 "same as frozen"; about $0.04 (`<app>/.local/held-replay/reasons-097108b1/suite.log`).
  No container test (it does not change the start script). **Not handed over.** Replayed on 39,235 stored answers: 2,651 would show
  another reason.

**Still running at the stop, left alone:** the hand-started re-judge of 14:41 (folder `rolling/20261113-1341` on the server volume;
12,557 episodes, four machines, worst case $3.72, cap $5). The coordinator's waiter log shows it still busy at 16:00
(`<app>/.local/jobs/coord-deploy5-1113/wait-run-end2.log`). It runs the live script, which does NOT yet hand its waiting lists to
the fetch queue.

**Next three steps**
1. Read how that run ended (job (d) of `04-recurring-jobs.md`): `job.log` lines `run done` (the bill), `merged:` (counts and
   `cap / candidates / replaced / waiting`), the note; `/root/held-replay-aff/rolling-hand.log` last line; `/status`
   `ops.rollingImport` until `idle`; and that none of its machines is left (labels in `rolling/20261113-1341/box-labels`). Done = the
   bill, the merged counts and "no machine left" written into `03-state.md`.
2. Merge and check `7a2bb380` and `097108b1` (job b), then, only when the owner is back and says so (no deploy during the unattended weekend, R361), deploy them in one deploy (job c), after the import is idle
   and the pre-deploy check is clean. Done = live `code.commit` is the new main line, one start, `publish.ok`.
3. Hand the waiting lists of that run to the fetch queue, once:
   `ssh <login> 'bash -s -- check 20261113-1341' < <app>/.local/held-replay/tools/nights_add_host.sh`, then `add` (tell the coordinator
   before, and what it added). Same for the two earlier kept runs of 13 Nov (03:04 and 08:00), item 9.37. Done = the step's own line
   with its counts.

**Then (ordered by the coordinator, not built):** a small named run (Fate/stay night UBW 19603 ep 1; Kobo-chan 19585 eps 58, 59; Tokyo
Pig 2280 eps 1, 60, 61; Beyblade 1670 ep 1; state its count and cost first); the read of the fetch queue's new order
(read-only, needs a finished run; tool named below); the nightly plan's order (longest since its last judgement first, ties by
newest air date) and the list of undelivered episodes opened to every show at the end of the plan (two commits; the 40,000 cap stays);
the 3-second wait in the health answer after a start (`src/live/status-files.mjs:55`, `waitMs = 3000`, item 9.9).

**Reads owed (nobody is set to make them):** tonight's first "not found" pass (about 22:47; its counts and the 34 episodes whose only
download is marked: `<app>/.local/held-replay/tools/r295_after_live_run.sh`); the 04:04 night (the first with the new sizing); the
count of 9 Nov answers that deliver and still wait for a file list (`RI_BUILD=1 <app>/.local/held-replay/tools/rc_replay_run.sh`, a
9.9 GB read under the server's lock, never run). The read of the fetch queue's new order is `<app>/.local/held-replay/tools/nights_dry_run.sh`.

**Traps**
- A deploy kills every job in the container. The hand-started run must be finished (or only waiting for machines) before a deploy.
- The decisions this chat made on the owner's behalf are entries #163-#166 of `<app>/.local/held-replay/held-replay-decisions.md`.
  That file (present, checked 13 Nov) is the server chat's whole log of questions it decided for him since 7 Nov, each with its data
  and how to undo it (#1-#64 by 10 Nov). Those are the chat's decisions, never his words; under R332 new unclear questions wait for him
  instead (server note "held-replay-decisions-log-location").
- The run started at 14:41 is called 12,557 episodes in the server chat's note and 12,568 in `03-state.md` and `04-open-work.md`:
  read the real count in its `job.log`.

---

## 3. The matcher

**What is live:** matcher version `638ff2cf` (version commit `665b48ae`, merged as `3c1a80d3`, live since 14:06:23). Nothing is owed on
its code. Its hold: 40 episodes (Hamefura 1-12 and 28 of One Piece 518-572); its judge-again list: 252 lines; its files are
`<server>/config/pin-hold/638ff2cf….txt`, `pin-affected/638ff2cf….jsonl`, `pin-parity/638ff2cf….json`. Its gains show only as
episodes are judged again.

**On a branch, NOT finished:** `claude/matcher-after-1113` (worktree `<server>/.claude/worktrees/matcher-batch5-64cb80`, based on
`3c1a80d3`). Head `370e7ee3` is work in progress (Tottoko Hamtarou 106-193): untested, do not hand it over as it is. The last tested
commit is `ab5887ce`. Each piece can be dropped on its own:

| Piece | Commits | Replayed | Result | Left |
|---|---|---|---|---|
| Chibi Godzilla Season 4 | `fee99390`, `eeae46ce` | first yes; second probe only | +1 (ep 16), 0 lost | replay `eeae46ce` on the airing-table episodes (Pan no Akachan, Tanuki to Kitsune) |
| Holo no Graffiti | `bde5a087`, `5d82dee5` | yes, 377 episodes | 139 → 151 delivered, 0 lost | 15, 16, 31, 32 not repaired |
| Hamefura first season | `11382a6a` | yes, 9 shows | 0 changes; 12 of 12 same as live | its 12 held episodes can be lifted at the next version |
| Later seasons asked by the run's own name | `765b613b` | yes, 324 episodes | +1 (PriPara 3rd Season 49) | the 9,291-row comparison must show it ends no search early |
| One Piece curated season packs | `5c174949`, `164f0982`, `ab5887ce` | first: WRONG (37 lost); fix: yes, 1,185 episodes, read only in its first lines | 1,045 same, 140 another download, all trusted to trusted | read the whole result; Detective Conan apart; `ab5887ce` has tests only |
| Switch for untrusted downloads | none | measured only | plain "Allowed" moves 753 of 844 changed episodes from trusted to untrusted | waits for the owner's pick |
| Tottoko Hamtarou 106-193 | `370e7ee3` | no | probe: the pack still does not prove | finish or drop |

**Finished while parked, NOT read** (log tails read 16:12, every one "boxes with problems 0"): the 9,291-row comparison of `164f0982`
(`<server>/data/parity27/run-np27-after1113-164f098`, ended 15:43, ~$0.88); the seeder-line measurement, third try
(`<server>/data/rebuild/ab/heldline2-1113-n3`, `-n5`, `-n10`, ended 15:32-15:37, ~$0.11-0.14 each; controls `airing1113-h2b`,
`stale1113b-h2`, `seasonsearch1113-h2`). On disk and unread or partly read: `after1113-onepiece-arm2`, `named-1113-head`, `f23-1113-head`.

**Next three steps**
1. Read what finished, with no new run: the comparison row by row (`tools/parity_rows_by_name.py <base> <new>`, every lost row by name),
   the One Piece result in full (`.local/matcher/after-onepiece2-1113.txt`, `.jsonl`) with Detective Conan apart, the named cases
   (`named-1113-head`). Then the seeder-line arms: if this third try again measured something other than the owner's line (9 seeders
   untrusted before 1 seeder trusted, R350), stop and describe the rule instead of a fourth run. Done = a written read per result.
2. Decide `370e7ee3`: finish it with a test and a replay, or drop it. Done = the branch head is a tested commit.
3. One certifying round on the final head (job (e)): self-tests and suite, the comparison, the airing / once-delivered / season replays,
   the server's full check, then the version files (Hamefura's 12 lifted; the 28 held One Piece episodes stay held unless a measurement
   shows the new pick is better) and one sha to the coordinator. Done = the hand-over.

**Reads owed on live** (after the hand-started run is merged): One Piece season packs, the once-delivered gains, Hamefura, the cases
of `<server>/.local/matcher/tools/live_named_read.py`; What's Wrong with My Big Brother (141880) ep 1; the episodes the replay could
not settle (cases file `<server>/.local/matcher/stale-only-cases-1113.json`). JoJo Steel Ball Run and LuluttoLilly Part 2 only after the
server's daily air-date file is written (about 05:24 on 14 Nov).

**Not covered by any piece** (ordered, not built): Odekake Kozame Season 2 29-31, PetitCure Season 4 5-7, Cang Yuan Tu 3 32-34, Dou Po
Cangqiong: Nian Fan 4 48/60/61, Girls und Panzer: Motto Love Love Sakusen desu! 6, Jueshi Zhan Hun 2 21-23; and the small candidates
(a raw single stating another number still tried; the TIGER & BUNNY pilot pack; Saki Biyori; a zero-padded number like "087").

**Traps**
- A replay runs on recorded search results of 9 Nov and cannot fetch file lists that were not stored: "no file list" in a replay is
  not a verdict on live.
- The matcher chat's own running notes: `<server>/.local/matcher/state.md` (append-only; the last block is "13 Nov 15:32"). It gets
  one line before every long step (what runs, where its log is, what comes next). After any restart read its last lines, then each
  log's last-write age and the process list, before saying anything runs. Replays are resumable: the same command into the same out
  folder runs only the shards with no `done-<k>.json`; a new job needs a new out folder (server note "matcher-state-file-and-resume",
  10 Nov; carried over, not re-checked).
- `tools/gen-arm.sh` points at a folder that no longer exists and an account out of credit; use `tools/ab.sh`.
- Never open or print the hidden test set (`<server>/data/holdout/frozen.json`).

---

## 4. The freezes (the load chat)

**Goal:** no freeze of 1 s or more of the live server, apart from starts. **Not met; no cause proven.** The work was the owner's order
of 12:40: "SSH into the server and find the cause". Nothing on the server was changed, installed or restarted by it. No branch exists.

**State at the stop:** all recorders on the server stopped at 15:22:50; their folder was copied off (33 files, 5.9 MB, sizes compared)
and removed; nothing of the chat runs on the server or the PC (checked 15:23:21). **Still on the server, in memory (`/dev/shm/`):** the
chat's older record files of 10-12 Nov (`cg-cpu.txt`, `docker-events.txt`, `io-sec.txt`, `fixed-work.txt`, about twenty
`main-watch-until-*.txt`, folders `old-*`). Copy off and delete, or delete: the owner's word (item 9.24).

**Where the data is:** `<server>/.local/load-under-1s/` (not in git): `ssh-1113/raw-final/` (everything copied from the server, 12:53 to
15:22:50), the per-second, per-core and per-container records, the outside probe files, the server's own freeze lists per version,
results so far (`ssh-1113/table-a.txt`, `why-a.txt`), the tools (`sec_rec.py`, `net_rec.py`, `ssh_merge.py`, `ssh_table.py`,
`ssh_why.py`, `freeze_calendar.py`) and the chat's running record `state.md`. Older records in the same folder (since 10 Nov; server
note "load-under-1s-records-location"): the climb log `hillclimb-load-under-1s.md`, the freeze watch files `live-stalls-<sha>.jsonl`,
the outside timing `viewer-wait-<sha>.jsonl`, and `freeze_report.py` (one command per check-in: `python freeze_report.py --started
<server startedAt> live-stalls-*.jsonl`). The folder, the climb log, `state.md` and `freeze_report.py` exist (checked 13 Nov). Times in `vcpu-gaps`, `cg-cpu` and `main-watch` files are
UTC (add one hour).

**The interim result (13:09 to 15:09, with its limits):** the server's own list holds no freeze of 1 s or more outside the three starts;
cores wake late around five- and ten-minute clock marks, starting on second 0 (79.3 late wakes a minute in the windows around marks
against 18.3 elsewhere; 22 seconds with 6+ of 8 cores 200 ms late in mark windows, 0 between); it does not follow our load (busier minutes
had fewer late wakes). Reading, not a verdict: stops coming from outside the machine on a clock. Limits: two afternoon hours, no
night, and not one freeze of 1 s happened in them; a stop of the provider's host cannot be told apart from inside; the host-time counter
reads 0 on all cores since boot.

**A correction that must reach the foundation:** the morning's figure "the host takes 0.69-0.85% of processor time, up to 5.65%" was
the disk-wait column read by mistake (`sar-steal-1113.txt` is mislabelled: its columns are system, disk-wait and busy shares). The true
daily disk-wait averages are 0.63-1.09%.

**Next three steps** (no server needed for the first)
1. Read what is recorded: `ssh_merge.py` over `ssh-1113/raw-final` with the three probe files, then `ssh_table.py` and `ssh_why.py` over
   13:09-15:22, leaving out the stretches listed in `load.md` part 1 (deploys 13:00, 14:02:58, 14:31:33 each plus the start and two
   minutes; other chats' jobs) and taking 13:40 and 14:10 out of the clean marks. About ten minutes on the PC. Done = the final table.
2. Settle the 14:50 and 15:00 marks with the re-judge's step seconds. They are in the server chat's note (`server.md` part 2): started
   14:41:07, plan 14:42:38, data pack frozen 14:48:11, upload from 14:48:18, machines ready 14:50:56-14:51:07. Done = 11 or 12 clean
   ten-minute marks named.
3. Write the final table for the owner, with a draft question to the provider (the seconds and per-core numbers in plain words; what
   happened on the host then; can the machine move to another host) that he sends only if he wants. Done = the table and the draft.

**Only if the owner wants more:** one night's recording across midnight and several tops of the hour (where the freezes of a second
were seen), with the packet counter from the start (real requests on the mark, or time billed while a core stood still), and deploys
and other jobs kept off the marks. The recorders cost about 12% of one core.

**Also found, not followed up:** the health and status answers wait up to 3,000 ms for a file read on another thread
(`<server>/src/live/status-files.mjs:55`; six answers of 3.1-3.8 s after the 14:34:39 start, one at 15:00:00); 1.4 GB in swap and 13 s
of the server's container waiting for memory (08:58-12:54); no container has a memory or processor limit; 20 kernel warnings in four
days of a core held over 10 ms, 6 of them within 25 s after a ten-minute mark.

**Traps**
- The machine is a KVM guest; the provider is guessed from its name, not confirmed.
- On 12 Nov the owner said no provider ticket (it would mean a higher tier). Asking to be moved to another host is a different request
  and his call.
- Everything on the server is read-only for this work. Heavy reads go through the server's heavy-job lock.
