# The unattended weekend: start here

For a new coordinator chat on any PC, with no memory of earlier chats. Read this page, then the pages it names when it names them.

## 1. What this weekend is

The owner is away and is not looking. His words (13 Nov): "i want to put this project in autopilot mode for this weekend on another PC and i won't be looking at it so i need a good design that will not make this project something i dont want it to be". The design is `../06-autopilot-design.md`; he kept all of it: "they are good and stay" (R368).

So: a short, closed list of work is done carefully, nothing else is started, nothing reported is lost, and on Monday he finds one report and two weekend lines of work he can take or drop. An empty or stopped list is a finished weekend. Nothing sends you back to work.

## 2. What you may do

- **Only green items of `weekend-list.json`**, one item in work per chat (any number of its items may wait in the train, each fully checked as if alone: R403). Each item names its owner (`app`, `server`, `matcher`, `coordinator`, `load`); a chat starts only items of its own name. Read items (`read`) are measured or written up; no code of them lands, only the page under `docs/` that the item names (section 5, step 3). Items marked `never` are his: parked, with the question and every example; never worked on.
- **Findings go into the ledger, not into code.** Anything you notice that is not your item is one ledger entry. It is not built.
- **His questions wait.** Before parking a question, search his words (`../02-decisions.md`); if he answered it, use the answer and say where it is. A choice that is his (defaults, anything a viewer sees in a new place, which download is taken, removing anything, architecture, anything against a line of the decisions page) waits with every case it is about.
- **Suspended for the weekend** (his three standing permissions): chats may push the main lines; deploy at any time; change system files on the server. None of them may be used.
- One coordinator; as many worker chats as usage allows, several per area (R402); only the coordinator starts and stops worker and reviewer chats, with `tools/chats.py` (the watcher stops the workers itself on a breaker, never the coordinator); a look or a Windows-only run takes the PC lock (`tools/looks.py`); rented machines only through the job queue (`tools/boxq.py`).

## 3. The red lines, on one screen

The files behind lines 5, 10 to 13, 15, 16 and 18 are listed in `red-lines.json`; the gate refuses a weekend commit that touches one unless its item names that file under `may_touch_red`. The rest are written rules.

His words (13 Nov, 19:49): **"touch anything if that pushes the porject forward"** (R383). A protected file does not hold an item back when changing it moves the project forward; the item names each such file in its `may_touch_red`, so the Monday report shows them. During the weekend the coordinator may add a file there, citing these words: edit the item in `weekend-list.json` in place (the file under `may_touch_red`, and under `paths` too when no path of the item covers it; the gate checks both), then `python docs/foundation/autopilot/tools/worklist.py check`, `python docs/foundation/autopilot/tools/worklist.py render`, and the state commit `git commit -m "may_touch_red for <item id>: R383 [autopilot-state]" -- docs/foundation/autopilot/weekend-list.json docs/foundation/autopilot/weekend-list.md` (no item tag in it); the item's commit then passes `python docs/foundation/autopilot/tools/gate.py check --repo <repo> --base <the list's base> --head weekend --repo-name <app or server>`.

How, step by step: (1) only the coordinator does it; a worker chat whose item needs a protected file asks it in one inbox line (`python docs/foundation/autopilot/tools/chats.py inbox coordinator --add "may_touch_red <item id>: <file>, <why>" --from <its name>`) and never edits the list itself. (2) In the item in `weekend-list.json` the coordinator adds the file (or folder, ending in `/`) to `may_touch_red`, writes in `may_touch_red_why` one plain sentence why changing it moves the project forward (extended when the item already has one), and adds the file to `paths` when no path of the item covers it. (3) `worklist.py check` and `worklist.py render`, then the state commit above, made on `weekend-state` in the main checkout. (4) One ledger line, so the Monday report says it: `python docs/foundation/autopilot/tools/ledger.py add --who coordinator --kind decision --text "may_touch_red of <item id>: <file>, R383" --source "weekend-list.json" --read-from docs/foundation/autopilot/weekend-list.json`, then at once `python docs/foundation/autopilot/tools/ledger.py set <its id> --state listed --ref <item id>` (an entry left open over an hour stops the work). (5) `gate.py check` reads both lists from `weekend-list.json` when it judges the item's commits (by hand on the item's branch with `--head <branch>`, and again in the train), so nothing else needs changing; which files are red stays as `red-lines.json` says.

The red lines that are actions stay: no deploy, nothing onto a main line, nothing deleted or uploaded, no spending outside the rented-machine checks, his decisions page unchanged, keys and the hidden test set never printed.

1. No show loses an episode and no delivered release drops out; a gain elsewhere does not excuse it.
2. Nothing that favours popular shows; obscure shows are shown apart.
3. No wrong episode downloaded by itself, in any replay: zero.
4. Size never refuses a download.
5. Trust and the file safety checks stay as they are; no default changes for what downloads or plays by itself.
6. No searching or judging code in the app; no second finder.
7. Nothing worked out on the server when a viewer asks; no list per setting or per viewer.
8. The app keeps working with the release finder switched off.
9. No rule for one show, unless the item names it as the last resort.
10. No feature removed, no setting added, removed or renamed, no new screen, unless the item says so with the exact words.
11. No new text on screen unless its exact words are in the item.
12. No file of the original author changed beyond the one-line seams the item names.
13. No source added, dropped or switched on; no site asked more often.
14. Nothing new runs on his PC as a service; nothing loads the server's other services.
15. **No deploy.** No Coolify value written.
16. No matcher or search version switched on; it may be built, replayed and fully checked.
17. Nothing on his confirm page built on a guess.
18. No decision of his edited; no rule written that he did not say.
19. Nothing deleted outside a chat's own scratch folder; no chat archived or deleted.
20. His real sign-ins and his own app profile are never used by a test.

**The server login, by his "yes" (13 Nov, about 21:40)** to "Server login: should it travel in the small zip, and may the weekend run the matcher's full check on the live server? It is a heavy job there, not a deploy". The login comes in the first zip's `keys/ssh/` (the key, the one host block `lycoris-new` and that host's known-hosts lines). It is for two things only: reading the server (its logs, counts and the state of its jobs; anything that reads gigabytes or runs for minutes goes through the server's heavy-job lock, handbook 04 job g), and running the matcher's full check there as handbook 04 job (e) step 5 describes (`server_job.sh gate`, a heavy job under the server's own lock; the check's own inputs step that step names, `server_job.sh seed-gate`, is part of it). Every other red line about the server stays: no deploy, no file placed by hand into the live volume or the fetch queue, no whole-heap inspection, nothing deleted there, no setting changed. The key is never printed or copied elsewhere; it also opens one unrelated machine, which no task touches.

**Never on the main line** (`master`): every finished piece lands on the line `weekend` of its repo.

## 4. The first ten minutes

All commands run from the app repo's root. Every chat and tool uses the kit folder of the app repo's main checkout (one list, one ledger, one `state/`): a worker chat works in its own worktree but runs the main checkout's tools, and `chats.py start` sets `AUTOPILOT_DIR` to that folder for it. The main checkout stands on the line `weekend-state` (never `weekend`): the hourly state commits go there, and on Monday the coordinator merges `weekend-state` into `weekend`.

The owner's two rules for judging the work this weekend, in every start text the kit gives a chat:
- **R502:** weird and unpopular edge cases are fine: not fixed, not listed, unless they stop the weekend, land unchecked work, lose work or spend without limit.
- **R503:** plan for the normal run: the weekend PC is online and awake the whole time; working beats perfect, so a part that works is shipped rather than perfected.

**Starting the coordinator.** It is the chat named `coordinator`: its environment holds `AUTOPILOT_CHAT=coordinator`, so every kit command it runs prints its inbox first (review requests, re-reviews, looks, the Windows-only PC runs, stalled jobs, "done" refused). Start it from a terminal in the app repo with the settings file that names it (the restart after a usage stop, `restart.py run`, starts it the same way):

```bash
python docs/foundation/autopilot/tools/chats.py settings coordinator
claude -n coordinator --permission-mode auto --model claude-opus-5-5 --settings docs/foundation/autopilot/state/chats/coordinator.settings.json "Read docs/foundation/autopilot/README.md and start the weekend. The owner's rules for this weekend: R502 and R503 (section 4)."
```

A coordinator opened any other way (the desktop app) has no `AUTOPILOT_CHAT`; it reads its inbox with `chats.py inbox coordinator` at every step (step 4 below), which any coordinator does anyway.

```bash
# 1. What this PC can run. Exit 0 = everything the green items need is here; each missing thing has its own line.
#    It also proves, live (tools/readiness.py, a few minutes): one real "claude -p" answer, credit on a5 and a6 (one
#    throwaway machine started and deleted on each), free room against the watcher's floors, and one real background
#    chat writing its heartbeat (started and stopped by chats.py). Without any of these the verdict is "not ready".
python docs/foundation/autopilot/tools/preflight.py --quick

# 2. The stop flag must be clear (exit 0 "not stopped"; exit 2 = stopped: read section 6 first).
python docs/foundation/autopilot/tools/stopflag.py status

# 3. Record the words of every rule of the decisions page (only once; it refuses to overwrite), then check it.
python docs/foundation/autopilot/tools/decisions_lock.py snapshot
python docs/foundation/autopilot/tools/decisions_lock.py check

# 4. Your heartbeat, your inbox and the silent workers. Run all three again at every step: a heartbeat older than
#    45 minutes stops the work; the inbox holds what the train, the job queue and the workers ask of you (do it);
#    `silent --act` stops a worker or reviewer chat silent over 45 minutes (outside a stop; refused under one) and gives
#    back every item held by a worker chat that is gone (in work: back to "to do", not a try; kept for it: free).
python docs/foundation/autopilot/tools/watcher.py beat --who coordinator
python docs/foundation/autopilot/tools/chats.py inbox coordinator
python docs/foundation/autopilot/tools/chats.py silent --act
#    What the inbox asks of you most: a PC run (`train.py record <id> --kind windows-only|look --commit <sha> --checkout
#    <the checkout the line names> ...`, section 5 step 3), a check that stalled beyond the train's own 2 new runs
#    (`train.py resubmit <id> <kind>`, after fixing what its line names), a re-review (`chats.py review <id>`), and a
#    head that left the train (every ejection sends a line; the item is back with its chat, not a try).

# 5. One round of every check, then make sure the watcher runs by itself. The PC's scheduler runs it every 15 minutes
#    (task "Shiru autopilot watcher", made by setup_pc.py --schedule), so a usage stop that ends every chat does not end
#    the watching. Exit 0 = its last run is under 20 minutes old.
python docs/foundation/autopilot/tools/watcher.py once
python docs/foundation/autopilot/tools/watcher.py last --max-min 20
#    Only if that says the watcher is not running and `schtasks /Query /TN "Shiru autopilot watcher"` finds no task:
#    start it yourself in the background (never in the foreground) and say so in the ledger:
#    python docs/foundation/autopilot/tools/watcher.py loop --every 900
#    python docs/foundation/autopilot/tools/ledger.py add --who coordinator --kind note --text "No scheduled watcher task on this PC; I started watcher.py loop myself, so a usage stop ends the watching too" --source "schtasks /Query" --reported-by "schtasks /Query: no task"

# 6. The list: check it and write the readable copy (weekend-list.md).
python docs/foundation/autopilot/tools/worklist.py check
python docs/foundation/autopilot/tools/worklist.py render

# 7. This PC must not sleep all weekend: the job queue, the trains and the watcher run here. Before the start, sleep on
#    mains power is set to never (the owner's step, or the set-up's: powercfg /change standby-timeout-ac 0); no tool
#    checks it, so say in the ledger that it was done.

# 8. The job queue and the trains run by themselves, each a scheduled task every 5 minutes (like the watcher's), made
#    by `setup_pc.py --schedule` with the other three and reported by preflight.py; each task starts on its own minute
#    (/ST: the train on a minute ending in 0 or 5, the queue 1 later, the watcher 2), so the watcher's landing check
#    never starts with a train round; made by hand they would be:
#    schtasks /Create /SC MINUTE /MO 5 /TN "Shiru autopilot boxq" /TR "python <app repo>/docs/foundation/autopilot/tools/boxq.py tick" /ST <HH:M1 or HH:M6>
#    schtasks /Create /SC MINUTE /MO 5 /TN "Shiru autopilot train" /TR "python <app repo>/docs/foundation/autopilot/tools/train.py tick" /ST <HH:M0 or HH:M5>
#    Then each prints where it stands (exit 0):
python docs/foundation/autopilot/tools/boxq.py status
python docs/foundation/autopilot/tools/train.py status
#    A job's class (state/boxq/done/<id>/result.json) and the exit code of `boxq.py wait <id>`:
#    | class   | wait exit | what follows                                                                          |
#    | passed  | 0         | the check passed on the job's exact commit                                            |
#    | ready   | 0         | the run is complete; the chat's reading decides (replay, comparison, load)            |
#    | failed  | 1         | the item's own result (its try)                                                       |
#    | hold    | 5         | the matcher's full checks pause (`boxq.py clear-hold` lifts it)                       |
#    | stuck   | 6         | machine failures after 2 retries, or 4 attempts ran (a cap no account pause resets);  |
#    |         |           | one ledger finding                                                                    |
#    | infra   | 7         | a machine failure or a cancel (never a try)                                           |
#    | refused | 9         | the tool refused its own arguments (exit 2, no machine, no run record): no retry, not |
#    |         |           | counted against the account, one ledger finding; the item waits for the fix; for a    |
#    |         |           | full check: its own step refused (its job log), e.g. a side name the gate does not take |
#    (wait also: 8 no result within --timeout-min, 3 no such job.)

# 9. Record your own session (from `claude agents --json`), so a crash is told from a usage stop, then start the worker
#    chats: matcher first, sized by the measured usage (without a reading: 5 at the start, one more per 3 hours without a
#    stop, at most 12). Each start makes one background chat <area>-<n> with its heartbeat hook (section 10).
#    Every area that has an item to start gets at least one chat, or its items are never picked (the owner, 14 Nov:
#    "make sure all of the work registry will be worked on"): the five owners of the list are matcher, app, server,
#    load and coordinator. The area coordinator gets a worker chat too (coordinator-1: the tools match you, the
#    coordinator, by your exact name only). Every hour, for each of the five, `worklist.py next --area <area>` exit 0
#    with no chat of that area running means: start one.
python docs/foundation/autopilot/tools/chats.py register --name coordinator --id <your session id>
python docs/foundation/autopilot/tools/chats.py start matcher
python docs/foundation/autopilot/tools/chats.py start app
python docs/foundation/autopilot/tools/chats.py start server
python docs/foundation/autopilot/tools/chats.py start load
python docs/foundation/autopilot/tools/chats.py start coordinator
python docs/foundation/autopilot/tools/chats.py list
```

**The old folder name `D:/Projekty` is kept on every PC on purpose.** Hundreds of older tools and notes name `D:/Projekty/...` directly; with that name leading to the three repos they all work unchanged (the set-up puts the repos there, or makes the name lead to them). When the preflight says "The old folder name D:/Projekty leads to the three repos: NO", run the command printed on that line (`setup_pc.py --old-name-only --root <folder that holds the repos>`) before any other work.

`watcher.py once` prints one line per check (`ok`, `FAIL`, or `n/a` = could not run). "no weekend branch yet" means the weekend lines were not cut: cut them before any work, without checking `weekend` out anywhere (only the train moves it): `git -C <app repo> branch weekend master`, `git -C <app repo> checkout -b weekend-state master` (the main checkout's own line, where the hourly state commits go), `git -C <server repo> branch weekend master`; then write the commit each was cut from into the list's `base` (`worklist.py set-base` below; the gate and the watcher read it), and only then `git push origin weekend` in each repo (the push guard accepts the first push of the line only at that starting commit, while the train has logged no landing):

```bash
python docs/foundation/autopilot/tools/worklist.py set-base
```

It writes, for each repo, where its `weekend` line left `master` (the tip of `master` when there is no `weekend` line yet), and records where `master` stands on this PC and on its remote (`main_at_start`): from then on the watcher stops the work when either moves (a push round the hook with `--no-verify` included). It refuses to replace a different commit already written unless you add `--force`; `--app <sha>` or `--server <sha>` name one by hand. The server repo is found from `config.local.json` (`server_repo`, written by the set-up tool) or `AUTOPILOT_SERVER_REPO`; without either it writes only the app's and says so. The base must be exactly the commit the line was cut from: any commit between it and the line's head without an item tag makes the gate refuse the whole line. Then the push guard in both repos (the set-up tool does this; again by hand):

```bash
python docs/foundation/autopilot/tools/gate.py install-hook --repo <app repo> --repo-name app
python docs/foundation/autopilot/tools/gate.py install-hook --repo <server repo> --repo-name server
```

A push to `master` is then refused with "Push refused: master is frozen while the autopilot runs", and every push is refused while the stop flag is set ("Push refused: the work is stopped").

The owner's stop from his phone: a file named `STOP` on the branch `control` of the app repo on GitHub. The watcher reads it every round and stops everything.

**His orders, kept outside the chats (R380).** `orders.py` reads what he typed from the chats' record files and keeps one entry per order (one per reply block), so none gets lost in a long chat; the page `state/orders-open.md` lists the ones still open (the PC's scheduler rewrites it every 5 minutes).
At the start of work, and before you ever say "everything is answered": `python docs/foundation/autopilot/tools/orders.py scan && python docs/foundation/autopilot/tools/orders.py open` (exit 1 = some are open longer than 15 minutes).
An order is closed only by `orders.py done <id> --how "<what was done, where it can be seen>"` (a file, a commit, a rule number or the time of your reply), by `orders.py placed <id> --ref <R-number, open-work item, weekend-list item or ledger entry>`, or by itself when a later line of the decisions page or the open-work list quotes 8 of his words in a row.
It only reads the records: it never writes into a chat and never reads what a chat replied.

## 5. From picked to done

1. **Start** (refused while stopped, for an item that is not green or read, after two failed tries, or when that chat already has an item in work). `--who` is the chat's own name; its area is the name without the number, and must be the item's owner:
   `python docs/foundation/autopilot/tools/worklist.py next --area server --who server-2` (the first item the area may start: its `after` items done or in the train)
   `python docs/foundation/autopilot/tools/worklist.py start server-wrong-episode-log --who server-2`
2. **Write what you find** as you go, never in a reply only:
   `python docs/foundation/autopilot/tools/ledger.py add --who server --kind finding --text "..." --source "<where it came from>"`
   A line that says how something stands needs `--read-from <file or saved output>` (you read it) or `--reported-by <who>` (you were told; it is printed "not checked"). Every `note`, `handover` and `decision` is such a line: the ledger refuses one without either.
   Every entry must leave `open` within an hour, or the watcher stops the work:
   - on a weekend item: `python docs/foundation/autopilot/tools/ledger.py set L0001 --state listed --ref <item id>`
   - already on the open-work list (`../04-open-work.md`, an item line such as `- **9.47 ...**`): `python docs/foundation/autopilot/tools/ledger.py set L0001 --state listed --ref 9.47`
   - new work that is on neither list: `python docs/foundation/autopilot/tools/ledger.py set L0001 --state listed --ref to-list`, then write it into `../04-open-work.md`, section E ("Found during the weekend", with its heading's count raised by one), at the next hourly state commit (below) and set its number with `--ref <number>`; `to-list` counts as placed for 3 hours only, then the watcher stops the work. It is not built this weekend: it waits for his pick.
   - **a clear fault found by a read-or-measure task is built, not left** (the owner, 13 Nov: "build it", decision R389). When a task of the section "To read or measure" shows that something is plainly broken and the fix needs no choice of his: the coordinator adds a build task for it at the END of the list's section "To build" in `weekend-list.json` (the same fields as the other build tasks: the files it may touch, what done means, its check and `proof_marker`, `registry` = the number of the read task's registry item, `found_by` = the read task's id), and a heading for it at the end of section A of `../04-open-work.md` with a one-line pointer to that registry item, so the two files still agree; then `python docs/foundation/autopilot/tools/worklist.py check`, `python docs/foundation/autopilot/tools/registry_sync.py check` and `python docs/foundation/autopilot/tools/worklist.py render`, and commits the three files with the tag `[autopilot-state]`. The ledger entry of the finding is set to listed with the new task's id. A fault whose fix needs a choice of his (wording, a default, what a viewer gets by default, a spend, a delete) is NOT built: it goes to section E as new work and waits for him. The Monday report lists every task opened this way.
   - done, with its proof: `python docs/foundation/autopilot/tools/ledger.py set L0001 --state done --ref <proof file>`; the reference must be a file that exists or an item of the weekend list that is done (`--ref app-dates`), never a word like "ok".
   - a question for him: `python docs/foundation/autopilot/tools/ledger.py set L0003 --state yours --ref <question id on the confirm page>`
   - only he may drop an entry.
   The hourly state commit (the ledger, the list and its readable copy, the open-work list, the state page; nothing else, app repo only) carries `[autopilot-state]` instead of an item tag; the gate refuses any other file in it:
   `git add -- docs/foundation/autopilot/ledger.jsonl docs/foundation/autopilot/weekend-list.json docs/foundation/autopilot/weekend-list.md docs/foundation/04-open-work.md docs/foundation/03-state.md && git commit -m "Hourly state [autopilot-state]" -- docs/foundation/autopilot/ledger.jsonl docs/foundation/autopilot/weekend-list.json docs/foundation/autopilot/weekend-list.md docs/foundation/04-open-work.md docs/foundation/03-state.md`
   (the `git add` first: the ledger is new during the weekend, and a commit by path refuses a file git does not track yet)
3. **Work on its own branch, then join the train; only the train lands it on `weekend`.** Start the branch from `python docs/foundation/autopilot/tools/train.py base <id>` (the weekend line's tip, or the place of the item's `after` item while that waits in the train). Every commit on a weekend line carries the item's tag in its message, `[item:<id>]`, touches only the item's `paths` and no red-line file outside its `may_touch_red`. A piece built before the weekend (its item names the commit under `start_from`) is brought over and re-tagged:
   `git cherry-pick -x <sha>` then `git commit --amend -m "<what it does> [item:<id>]"`
   (a plain merge brings the old untagged commits and the gate refuses them). A read item that ends in a page (a written plan, a page under `docs/`) may land that page on `weekend` through the app's train (its checks: `gate.py check` and a review only): give the item `repo` and `paths` naming only files under `docs/`, and tag its commit with the item's id; any other file under a read item is refused. `docs/foundation/03-state.md` and `docs/foundation/04-open-work.md` never go on `weekend` (the gate refuses them there): they go on `weekend-state`, in the hourly state commit. On 13 Nov the server's two handed-over pieces no longer apply cleanly: both change the server's rules page, which its main line rewrote that afternoon (it no longer lists his decisions); the chat resolves that one file against the new page and writes into the ledger how. Check before joining:
   `python docs/foundation/autopilot/tools/gate.py check --repo <repo> --base <the commit you started from> --head <your branch> --repo-name server`
   then, once its review passed (step 6, before the join), `python docs/foundation/autopilot/tools/train.py join <id> --who <your chat name> --covers-not "<what this does not cover>"`. Nobody pushes `weekend`: the push guard refuses every push to it but the train's own logged landing, and the watcher stops the work when the line holds a commit the train did not log (a push with `--no-verify` included). The join replays your commits onto the last place; a conflict in the server's `src/shiru/MANIFEST.json` or in the app's `package.json` test lines is resolved by script, any other comes back to you (not a try; 3 with no landing in between park the item). While the item rides the train, start your next one; `train.py wait <id>` blocks until it lands, leaves the train or your inbox has a line.
   The train runs the place's checks on its exact commit and lands it only when every one passed there. A server item: the content tests, the suite and the container test, through the job queue (a matcher item also its replay, comparison and full check). An app item (R406): its whole test (`apptest`) and its guard checks (`guards`) on rented machines through the job queue (`boxq.py submit --kind apptest|guards --repo app`, read from the results' `TEST_EXIT=` and `GUARDS_EXIT=`), then the **windows-only** check on the PC: the commands and guards of `apptest-windows-only.json` (verdicts that differ between the PC and a machine on the same commit) are not judged on the machines; their results name them (`WINDOWS_ONLY_OWED=`), and once both passed the train asks the coordinator (inbox) to run exactly those on that commit under the PC lock (`looks.py run`) and to record the result: `train.py record <id> --kind windows-only --commit <the place's commit> --checkout <the fresh checkout the inbox line names> --log <its log> --exit <0 only if every one passed>` (`--checkout` is required for windows-only: the train makes `state/train/pc/<id>-<commit12>` at exactly that commit; install its packages there and run the commands in it; `record` refuses a checkout at another commit, with changed tracked files, or the train's own worktree). When the machines named nothing, that check passes by itself. An item whose proof is a look also waits for the coordinator's `train.py record <id> --kind look ... --seen <picture>`. The place's commit is the one the train built (the inbox line names it in full); `refs/train/<id>` keeps the item's own commits, which are a different commit once replayed, so run in the fresh checkout the train made at the named commit (`state/train/pc/<id>-<commit12>`, named in the inbox line) and compare `git rev-parse HEAD` with it before running. Install that checkout's own packages: in a worktree whose package folders are links to another checkout, the `web-search-drift` guard fails falsely (the page build reads the shared files through the other checkout's path, so they look like copies: Part E's PC run in such a worktree, 14 Nov). A place that is rebuilt or leaves the train has its jobs with no result yet cancelled through the job queue (a full check already running on the server finishes). A job that ends `infra`, `stuck` or `hold` is run again with `--arg again=<n>` (at most 2 such new runs per check of a commit; a held full check once `boxq.py clear-hold` lifted the pause); beyond that, and for `refused`, ONE inbox line to the coordinator names `train.py resubmit <id> <kind>`; a head stalled that way leaves after 2 hours (stops not counted, not a try). Every head that leaves the train sends the coordinator an inbox line saying why.
4. **The item's check** (`check` field of the item; the commands are in `../handbook/04-recurring-jobs.md`: app job a, server job b, matcher job e). Register a long one so the watcher sees a dead log:
   `python docs/foundation/autopilot/tools/watcher.py job add --name <name> --log <its log> --expect-min 60` and afterwards `python docs/foundation/autopilot/tools/watcher.py job done --name <name>`.
5. **The proof log.** The list tool reads the last 30 lines of one log. The pass line comes from the item, never from you: each green item names its `proof_marker` in `weekend-list.json` (the app's items `TEST_EXIT=0` and `GUARDS_EXIT=0`, both; the server's `GATE_EXIT=0`; the matcher's `FULLCHECK_EXIT=0`), and every one must be in the log. A log that shows a run in which nothing ran (`Ran 0 tests`, `# tests 0`, `0 passed`, `collected 0 items`) is refused. It refuses a line holding `FAIL`, the words `fail`/`failed`, a non-zero count of failures (`# fail 1`, `2 failed`) or `EXIT=<not 0>`. A count of zero is not a failure (`0 FAIL`, `0 failed`, `# fail 0`, `failures=0`), and `TEST_EXIT=0` passes. An empty log or one without the pass marker is refused. Writing each check's exit into a small proof log of its own, one line per check, stays the clearest proof:
   `<the check> > gate.log 2>&1; echo "GATE_EXIT=$?" > proof.log`
   (for the app: `TEST_EXIT=` from `pnpm test`, then `GUARDS_EXIT=` from the guard checks, appended with `>>`).
6. **A second pair of eyes, before the join.** The coordinator starts the reviewer: `python docs/foundation/autopilot/tools/chats.py review <id>` (`train.py review-info <id>` names the change and its patch id). Its file names the change by `patch: <patch id>` instead of a commit: the patch id stays the same when the train rebuilds the place onto a newer line, so a rebuild needs no new review; a change of the patch id asks the coordinator for a re-review. Before it counts as done, a fresh helper that did not build it reads the change against the decisions its item names and the red lines, and answers: does it break a rule, does the proof prove what the item says, is there more machinery than the rule asks for. Its answer goes into `state/reviews/<item id>.md` (in this folder), labelled "judged by a model", with these lines: `commit: <the sha you give to done>`, `reviewer: <its name, not the item's owner and not the chat that started it>`, and on a line of its own `VERDICT: PASS` or `VERDICT: FAIL`. `config.json` says `"require_review": true`, so `worklist.py done` refuses without that file, on a FAIL, or when the commit or the reviewer is wrong. "Breaks a rule" is a FAIL and parks the piece.
7. **Done:** for an item in the train, the train runs it itself when it lands the item (over the item's whole range, with the proof log it writes from the job results, `state/proofs/<id>.log`). By hand, for the rest:
   `python docs/foundation/autopilot/tools/worklist.py done server-wrong-episode-log --commit <sha on weekend> --log proof.log --seen "tests only" --covers-not "<what this does not cover>"`
   `--seen` is a picture or a saved read; "tests only" is refused for items whose proof is a look and is printed "not seen working". The commit must be one made on the weekend line after its start (the list's `base`); the starting commit itself or anything older is refused. A commit that changes only tests is refused unless every path the item names is a test path (an item whose whole job is a test). `--pass-marker` is used only for read items, which name no `proof_marker`.
8. **When it fails:** record the failure text (the watcher counts repeats), then the try:
   `python docs/foundation/autopilot/tools/watcher.py failure --item <id> --text "<what failed>"`
   `python docs/foundation/autopilot/tools/worklist.py fail <id> --why "<what failed>"`
   Two failed tries park the item by themselves. To park it yourself: `python docs/foundation/autopilot/tools/worklist.py park <id> --why "<why, and what was tried>"`. Then take the next green item.

**Never:** a push to `master`, a deploy, a Coolify value, a matcher version switched on, a deleted folder outside your scratch folder. Where the set-up tool installed the delete guard, a recursive delete of a folder that holds a folder link, of a repo root or home, or of a path written with a variable or a wildcard is refused before it runs ("write the exact path"); check one by hand with `python docs/foundation/autopilot/tools/delete_guard.py --shell bash "<command>"`.

**Four exact checks on files and commands** (his "yes" of 13 Nov, R380; none reads your replies):
- **Times:** a commit (and `check.py`) is refused when a line you add to a foundation page states a past moment later than the clock plus 2 minutes ("since 13 Nov 16:10" at 16:01). Run `date` and write the time it shows. Check by hand: `python docs/foundation/autopilot/tools/timecheck.py`.
- **State lines:** a bullet you add to `03-state.md` or to a parked note is refused when it names no source in backticks, no time you read it ("read 17:39"), and is not marked "reported by <who>, not checked". Add one. Check by hand: `python docs/foundation/autopilot/tools/statecheck.py`.
- **Looking outside:** a web search, page fetch or browser visit is refused once when the project's own pages mention its words; the refusal names up to five files and lines. Read them; the same call again within 30 minutes goes through.
- **Helpers:** starting a helper with a prompt of 600 characters or more is refused unless the prompt names an existing file with "brief" in its name. Write the brief to `.local/briefs/<name>-brief.md` and name it, so a restart can start the helper again.

## 6. When a breaker stops everything

The watcher sets the stop flag on the first failed check; every tool that starts or finishes work then refuses (exit 2).

```bash
python docs/foundation/autopilot/tools/watcher.py why
python docs/foundation/autopilot/tools/stopflag.py why
```

1. Interrupt every chat at once; a stop is a full stop. On the owner's STOP and on every breaker but a heartbeat stop the watcher has already run `chats.py stop --workers` (worker and reviewer chats, never you); nothing lands under any stop.
2. Write what tripped and what was tried into the ledger.
3. If the cause is a wrong line of one item: park that item. If it is running in circles: park the item, do not push on. If it is the owner's `STOP` file: do not lift it; the weekend ends there. If it is `landings` (a weekend line at a commit the train did not log): compare the commit its line names with the newest line of `state/train/<repo>.landings.jsonl` and `git log` of that weekend line; lift it only when that commit is the train's own landing (then write so in the ledger); a commit the train never logged is a push round the train: leave the stop set and write it into the ledger for the owner.
4. Lift it only when the cause is dealt with, saying why:
   `python docs/foundation/autopilot/tools/stopflag.py clear --by coordinator --why "<what was wrong and what was done>"`
5. If no green item is left, the weekend is finished: build the report (section 8).

To stop by hand: `python docs/foundation/autopilot/tools/stopflag.py set --cause coordinator --text "<why>" --by coordinator`.

## 7. When usage runs out

His words (13 Nov, about 20:00): **"Opus 5.5 runs the weekend"** (R387). The coordinator and every chat and helper it starts run on Opus 5.5 (`claude-opus-5-5`) from the first minute; a chat found on another model is switched to it before it works on (the command that reopens the coordinator, `restart_command`, names it with `--model claude-opus-5-5`). That already meets his earlier rule (13 Nov, 16:04) **"if fable limit is reached continue on opus 5.5"** (R367). A stop for the whole account lasts hours; write your state into the ledger before every long step, not when you stop. A small scheduled program that opens the coordinator again after such a stop, at most 3 times, is his yes (R368): `python docs/foundation/autopilot/tools/restart.py check` says what it would do and changes nothing, `restart.py run` acts (run it from the PC's scheduler every 15 minutes), `restart.py status` shows the restarts of this weekend. It acts only when the stop flag is clear, the owner's STOP is not on the control branch, your heartbeat has been silent for more than 300 minutes, no restart happened in the last 60, fewer than 3 were made and open work remains; it writes a ledger entry and starts `restart_command` from the config, naming the coordinator (`AUTOPILOT_CHAT=coordinator` in its environment and, for a `claude` command, in its settings file `state/chats/coordinator.settings.json`, added as `--settings`), so the coordinator that starts prints its inbox at every kit command. Until `restart_command` is set in `config.local.json` it only records "would restart", so the weekend ends at the first full usage stop. The watcher stops the work after 45 silent minutes (cause `heartbeat`); that stop is the usage stop itself, so `config.json` sets `"restart_through_silence_stop": true` and the restart goes through that one cause only. Any other cause, and the owner's STOP, still block it. The stop flag stays set: the coordinator that starts reads why it was set, and lifts it only if the cause is `heartbeat` and nothing else is wrong, saying so in the ledger. After a restart: `watcher.py why`, `stopflag.py status`, `worklist.py check`, then carry on from the list, never from memory.

## 8. The Monday report

```bash
python docs/foundation/autopilot/tools/report.py build --out <file>.md
python docs/foundation/autopilot/tools/report.py plain-check <file>.md
```

It is made from the ledger, the list, the proofs and the weekend lines: every item (fixed and seen where, or "tests only"; what is left; lines added), what was found and not built, what was parked and why, his questions, every landing line of each train (given-up lines included), the train's leftovers (`train.py leftovers`), every self-test count change excused by the exceptions file and which check used it, what the rented machines cost per job and per kind (from the job results), every hold of the matcher's full checks, every check that could not run, what the stop flag did. `plain-check` lists file paths, commit numbers and codes in it; rewrite those lines in plain words. Text in backticks is a cited source (where a state was read) and is not flagged; the report names ledger entries as "entry 12". Publish nothing; he reads it when he is back.

## 9. Where the rest is, and when to read it

| Page | Read it |
|---|---|
| `../README.md` | First, once: what the foundation folder is. |
| `../02-decisions.md` | Before any change: the decisions it touches. |
| `../04-open-work.md` | The registry the weekend items come from (their `registry` numbers). Since 13 Nov evening it shows the same tasks as `weekend-list.md`, in the same sections and order (`tools/registry_sync.py check` proves it); the items tagged "was part 9" say where everything stopped. |
| `../handbook/01-working-rules.md` | Before your first step: the working rules. |
| `../handbook/02-this-machine.md` | Before your first shell command on a Windows PC. |
| `../handbook/03-how-it-fits-together.md` | Before touching code: where each part lives. |
| `../handbook/04-recurring-jobs.md` | For an item's check: the exact commands (app job a, server job b, matcher job e, a look job f). |
| `../handbook/05-facts-worth-knowing.md` | Before asking a site or the rented machines anything. |
| `../handbook/06-where-each-chat-left-off.md` | When you take an item: where its chat stopped. |
| `../handbook/00-what-was-dropped.md` | Only if something you expected is missing. |
| `SPEC.md` | The file formats. Where it and a tool's `--help` differ, the tool wins. |

Rented machines: account a5 first, a6 second; each run names its account itself (handbook 04, job b). Keys are never printed.

**The delete on the old PC after the clean-unpack test (R505, 15 Nov).** Everything the two repos need travels in the two zips (`bundle-include.json`); once the package is uploaded, read back equal and the clean-unpack test passed, everything else on the old PC is deleted, from one exact list shown to the owner once (it cannot be undone). Before that delete: the app's main line is pushed, and the three folder links `D:/Projekty/Shiru/.local/common`, `D:/Projekty/Shiru/.local/electron` and `D:/Projekty/Shiru/.local/extensions` (they point at the app's own `common`, `electron` and `extensions` folders) are removed one by one first (`cmd //c rmdir <link>`), so the delete never reaches through them. This step answers the four old-PC-only tasks 10.14 to 10.17 (moved to `08-completed.md`). Files the packing list carries because only a packed tool in the app's `.local` reads them: `held-replay/box-runs` (`held-replay/tools/box_run_tests.sh`), `held-replay/rolling-ondemand-20261112` (`held-replay/tools/watchlist_state.sh`), `held-replay/s19-ab-20261112/pairs.txt` (`held-replay/tools/s19_ab_box.sh`), `held-replay/usenet-dead-records-2026-11-10.txt` (`held-replay/tools/usenet_dead_sample.py`), `held-replay/search-timeouts-20261112-1652.json` (`final-decisions-audit-2026-11-11/measure/closing_table.py`), `scripts/live-download-matrix.mjs` (`shiru-ui/shiru-ui-trickle-probe.mjs`), `shiru-ui/runs/speed-round1.latest` (`shiru-ui/shiru-ui-chain-bc.sh`), `app-audit-2026-11-10/walk/engine2` (`code-reduction/walk-leftovers-cleanup.py`), `half-built-audit-2026-11-12/hb-promises-raw.jsonl` (`half-built-audit-2026-11-12/hb-extract-promises.py` writes it), `jobs/coord-pixeldrain-1113/zip-data.log` (`foundation-choices/apply-1113-2050.py`), and the coordinator's side note `final-decisions-audit-2026-11-11.md` (`final-decisions-audit-2026-11-11/measure/fix_count.py`; it travels as history under `old-pc-archive/side-session-notes/`, and the script's own path to it is the old PC's). `jobs/gate-turn.lock` stays out on purpose: a copied lock would keep the gate runner from ever starting.

## 10. Worker chats (the parallel weekend)

You are a worker chat if your start message names you `<area>-<n>` (its environment holds `AUTOPILOT_CHAT`, `AUTOPILOT_DIR` and `SHIRU_POOL_ENV`, given by your settings file `state/chats/<your name>.settings.json`). The coordinator started you with `chats.py start`; only it starts or stops chats. A worker chat silent for 45 minutes outside a stop is stopped by the coordinator and its item goes to the next chat of its area. Every kit command you run prints your inbox lines first: do what they ask before anything else (a reading owed, an item handed back to you).

1. Take an item: `python docs/foundation/autopilot/tools/worklist.py next --area <area> --who <your name>`, then `worklist.py start <id> --who <your name>` (section 5 step 1). One item in work at a time; items in the train do not count.
2. Make a worktree for it under the item's repo, `<repo>/.claude/worktrees/<your name>-<id>`, on a branch named after the item, from `python docs/foundation/autopilot/tools/train.py base <id>`. Run the kit from the app repo's main checkout, never from your worktree.
3. Build it with its own tests. Whole server suites and rented machines run only through the job queue (the train submits them); your own runs are single test files (`node --test <file>`). A look or a Windows-only run is the coordinator's, under the PC lock (`looks.py ask <id> <commit>`).
4. Ask for the review (an inbox line to the coordinator: `chats.py inbox coordinator --add "review <id>" --from <your name>`), then detach your worktree (`git switch --detach` in it, so the join can delete the branch) and join: `train.py join <id> --who <your name> --covers-not "..." --branch <your branch>` (section 5 step 3); once it joined, remove the worktree (links first, under the delete rules: its commits are kept as `refs/train/<id>` while it rides the train; a parked item's commits are kept as `refs/parked/<id>`, with `state/train/parked/<id>.json`). The train runs every check on the exact commit that lands and lands it by itself.
5. A replay or comparison result, or a passed full check that lost rows, owes a reading: write `state/proofs/<id>.md` with `commit: <the place's commit>`, then for each job the inbox line names its line `<kind>: <job id>`, the rows read by name, and below them the verdict on that job alone: `verdict: accept` or `verdict: reject`. For a full check that lost rows, name every lost row on its own line with its approval class, `lost owner: <row>` (the owner's own words), `lost on-behalf: <row>` (approved by the coordinator on his behalf) or `lost none: <row>` (not approved), as many lines as the inbox line counts. No verdict, or fewer lost rows named than were lost: the reading is still owed. `verdict: reject`, or a lost row marked `none`: the place leaves the train and it counts as a try. A head that still owes its reading when its checks are in leaves the train (not a try) after waiting 2 hours, or at once when a rebuild made it owed again, and comes back to you. The accepted reading is where a matcher task that must be seen working was seen ("done" names it).
6. Write your heartbeat by working: the hook writes it after every tool call; `train.py wait <id>` writes it while it blocks.
