# The weekend list

Made by worklist.py render from weekend-list.json. Do not edit by hand. The registry of open work (`docs/foundation/04-open-work.md`) shows the same tasks in the same sections and the same order; `tools/registry_sync.py check` proves that the two agree.

Started from: app not given, server not given.

**310 tasks in three sections:**
- To build: 122. Clear work: built, checked and landed on the weekend line, one item at a time.
- To build after your answer: 0. Each waits for a choice of yours and stays parked until you answer; the question is under the item.
- To read or measure: 188. Read, measured or prepared only; nothing lands in the code.

## To build (122)

### app-dates · Dates and the clock by the patterns set by hand in Windows (written, not built)

Repo: app. Area: app. Registry: 9.23, 9.13, 9.36.
Done means: Dates and times in the app follow the patterns set by hand in Windows, seen in a built app with two sets of patterns.

### app-last-group · The last-used group as a setting with a wait you can set (default 1 hour)

Repo: app. Area: app. Registry: 9.13, 8.19.
Done means: The setting works both ways with its words (X9) and the wait of 1 hour holds; "One after another" is folded into it (C2); seen in a built app.

### app-error-after-add · The unexplained error a few seconds after a download is added

Repo: app. Area: app. Registry: 9.8, 8.72.
Done means: Adding a download no longer logs an error, seen in the app's log.

### app-poster-lock · The lock on a poster says its words only on hover

Repo: app. Area: app. Registry: 9.22.
Done means: The poster says "Also on ... (private)" without hovering, seen in a built app.

### app-deleted-episode · An episode deleted by hand blocks its show's automatic downloads

Repo: app. Area: app. Registry: 9.34.
Done means: A show whose episode was deleted by hand still gets its next episode by itself, seen in a run of a built app.

### app-reason-words · The app half of the reason-code fixes

Repo: app. Area: app. Registry: 9.12, 8.22, 8.24, 8.26, 8.27, 8.28.
Done means: An episode that was not downloaded says the real reason in words already agreed, seen in a built app.

### server-wrong-episode-log · The server's log for "wrong episode" reports (handed over)

Repo: server. Area: server. Registry: 9.3, 8.38.
Done means: The server writes down "wrong episode" reports and changes nothing for viewers; its checks pass. Not live.

### server-reason-codes · The six reason-code fixes of the server (built, unchecked)

Repo: server. Area: server. Registry: 9.12, 8.20, 8.21, 8.25, 8.28.
Done means: An answer's reason is the real cause; its checks pass and the named episodes read right before and after. Not live.

### server-nightly-order · The nightly plan's order and its opening to every show

Repo: server. Area: server. Registry: 9.11, 8.33, 3.26.
Done means: The nightly plan goes by time since last judged and asks every show's missing episodes in the room left; checks pass. Not live.

### server-start-wait · The 3-second wait in the health answer after a start

Repo: server. Area: server. Registry: 9.9.
Done means: The health answer comes at once after a start; checks pass. Not live.

### server-small-cleanups · The small clean-ups the over-engineering audit called clear

Repo: server. Area: server. Registry: 8.3, 8.8, 8.11, 8.14.
Done means: The start-time repair (8.3, when the read shows no start found anything) and the 12 Nov version's hold file (8.14) are gone; checks pass. Not live. Waiting, not this weekend: the daily job for the 187-item list (8.8) until its list has run out, about 18 Nov by its own note; the fault window of 12 Nov (8.11) until its 768 episodes have been judged again once, which only a read on the live server can say; the fix version's hold file (8.14, df08a0bf) until a newer matcher version is live. The app part (8.17) is the item app-late-subs-fallback.

### app-late-subs-fallback · The small clean-up of the late-subtitles fallback (the app half of the clean-ups the over-engineering audit called clear)

Repo: app. Area: app. Registry: 8.17.
Done means: The fallback that reads every episode file when the server's one file is missing is gone (your rule: no backwards compatibility); the "later than usual" banner reads only the server's one file; checks pass. Not live.

### matcher-next-version · The matcher's next version to the end of its full check, not switched on

Repo: server. Area: matcher. Registry: 9.4, 8.77, 9.10, 3.6c, 4.10, 8.41, 8.57.
Done means: The next matcher version passes its full check and loses no episode and no delivered release; not switched on.

### matcher-later-seasons · Then the later-seasons piece (later seasons that AniDB keeps as one show)

Repo: server. Area: matcher. Registry: 9.5, 8.76, 8.55, 3.6d.
Done means: Later seasons get their episode list; full check passed, the 52 shows read by name; not switched on.

### p1-1-16-wrong-episode-report · A "wrong episode" mark is also sent to the server's log (the app's half of your R346)

Repo: app. Area: app. Registry: 1.16, 9.13.
Done means: Marking a download "wrong episode" sends one report to the server's log; nothing else changes. Not live until the server's half is deployed.

### p1-1-27-played-file-in-library · A file only played from the release window is listed in the Library by its episodes too (your R325)

Repo: app. Area: app. Registry: 1.27, 8.42.
Done means: A played (not queued) multi-episode file shows in the Library as its episodes, seen in a built app.

### p2-r303-remark-approvals · The three older comparison records stop saying "by: owner" for approvals a chat gave (your R303)

Repo: server. Area: server. Registry: 2.R303.
Done means: The three older records mark the chats' approvals "approved by the coordinator on your behalf" (72, 79 and 81 rows read on 13 Nov); the publish guard still accepts them; checks pass. Not live.

### p3-3-6b-deleted-still-delivered · An answer stops naming a download as delivered once its site deleted it

Repo: server. Area: server. Registry: 3.6b.
Done means: For the 34 named episodes (Kinnikuman: Kinnikusei Oui Soudatsu-hen 1-13 and 15-23, Sekai Douwa Anime Zenshuu 1-5 and 7-9, Pocket Monsters Sun & Moon 117, 122, 126, one hidden-test episode) the stored answer no longer names the deleted download as delivered; checks pass. Not live.

### p3-3-13-two-full-stops · The Library's message after deleting an episode ends its first sentence with one full stop

Repo: app. Area: app. Registry: 3.13.
Done means: The message reads "Episode 3 removed. Shiru will not ..." with one full stop, seen in a built app.

### p3-3-14-site-removed-line · "Its site removed this download." shows on a finished or paused download whose release was removed

Repo: app. Area: app. Registry: 3.14.
Done means: The row says "Its site removed this download.", seen in a built app; or the look's set-up named as the fault.

### p3-3-15-seeders-dash · Downloads shows a dash, not a made-up "of 0", before any tracker has answered

Repo: app. Area: app. Registry: 3.15.
Done means: An unknown seeder count reads "—", seen in a built app.

### p3-3-16-extension-not-loaded · An extension left switched on from before is not loaded while Shiru's own source is on

Repo: app. Area: app. Registry: 3.16.
Done means: No other extension is loaded or checked at start while the default source is on, seen in a built app's log.

### p3-3-17-full-card-menu · The full show card gets the same right-click menu as every other card

Repo: app. Area: app. Registry: 3.17.
Done means: A right-click on the full card opens the same show menu as other cards, seen in a built app.

### p3-3-19-other-files-unloaded · A finished download that is no longer loaded still lists its other files

Repo: app. Area: app. Registry: 3.19.
Done means: An unloaded finished download lists its other files, seen in a built app.

### p3-3-22-size-never-refuses · Size never refuses: an oversized row that cannot be file-checked is not skipped where the same row inside your size preference stays

Repo: server. Area: matcher. Registry: 3.22.
Done means: The path that skips an oversized unchecked row orders it instead; full check passed, every changed pick read by name; not switched on.

### p3-3-25-proxy-only · The two Chinese sites are asked through the paid proxies only, like the other sites

Repo: server. Area: server. Registry: 3.25.
Done means: Requests to the two Chinese sites go through the proxies; checks pass. Not live.

### p3-3-30-usenet-repair · The built-in Usenet downloader repairs a damaged download with its repair data

Repo: app. Area: app. Registry: 3.30.
Done means: A damaged Usenet download through the built-in downloader is repaired from its repair data, shown by tests with recorded damaged files. Not seen against a real provider (needs 2.40).

### p3-3-1-curated-many-files · A curated download with many files is judged file by file, not as the one episode its first file names

Repo: server. Area: matcher. Registry: 3.1.
Done means: A curated download with many files is judged file by file; ONE PIECE 423-457 get the Season 13 pack by that path too; full check passed; not switched on.

### p4-4-4-parked-version-pieces · Two pieces of the parked matcher version brought onto today's: Pokemon's big season-folder packs and exact single episodes past the try limit

Repo: server. Area: matcher. Registry: 4.4, 4.5, 4.7.
Done means: Pokemon's first series and Monogatari Series Second Season 6 deliver in a replay of the version built on today's; full check passed; not switched on.

### p4-4-6-oversized-curated · A curated download that is far too large is not taken by itself while another download exists, and is taken when it is the only one

Repo: server. Area: matcher. Registry: 4.6.
Done means: Built on today's version with both halves of your rule held by tests; the release window's order and reasons unchanged; the ten examples written; full check passed; not switched on.

### p4-4-8-joined-short-episodes · Files that hold several short episodes each (Onipan!: 60 episodes in 12 files) are read by each file's own length

Repo: server. Area: matcher. Registry: 4.8.
Done means: The file records read off the server, the 316-episode replay read by name, full check passed; not switched on.

### p4-4-11-list-maker-given · The list maker can be handed everything it reads from outside (first server step towards ordering in the app)

Repo: server. Area: matcher. Registry: 4.11.
Done means: The list maker takes what it reads as an argument; every list the same as before; checks pass. Not live.

### p4-4-12-list-file · One complete list file per episode, so the app can order and filter it by itself (server side)

Repo: server. Area: server. Registry: 4.12, 8.4, 8.5, 8.37, 8.51, 9.40, 3.9.
Done means: The server writes one complete list file per episode; the choice from the file alone equals the server's own on 300 episodes for five settings, the 9 differing counts explained; checks pass. Not live, not converted.

### p4-4-14-app-reads-list-file · The app reads the episode's list file and orders and filters it itself (wired into the release window and the automatic download)

Repo: app. Area: app. Registry: 4.14, 3.23.
Done means: Both callers read the file and order it in the app; the two requests it replaces and the 10-minute kept reply are gone; checks pass with stand-in files.

### p4-4-16-deleted-leaves-pool · A release its site confirms deleted also leaves an episode's stored candidates

Repo: server. Area: server. Registry: 4.16.
Done means: A confirmed-deleted release is in no stored candidate pool (or the read shows today's server already does this, written with file and line); checks pass. Not live.

### p4-4-17-screens-out · The server's copy of the app's code loses the app's screens (less code to carry; nothing a viewer sees)

Repo: server. Area: matcher. Registry: 4.17.
Done means: The screens and shell are out of the copy; every answer of the 9,291-row comparison the same; checks pass. Not live.

### p5-5-1-curated-under-allowed · Under "Allowed", a curated best gives way only when it has 1 or 2 seeders and a healthy download exists (your answer, built)

Repo: server. Area: matcher. Registry: 5.1.
Done means: Your rule R309 holds in the version built on today's: the 1,203 sampled lists read again, every list where an untrusted download still passes a curated best named; full check passed; not switched on.

### p5-5-2-huge-pack-speed · No episode of a huge pack takes over 15 seconds to judge

Repo: server. Area: matcher. Registry: 5.2.
Done means: Every one of the 95 measured Pokemon collection-pack episodes judged in under 15 seconds on the replay machine, answers unchanged; full check passed; not switched on.

### p5-5-4-upscale · An upscaled 1080p is not treated as a real 1080p, in the automatic pick and in the release window

Repo: server. Area: matcher. Registry: 5.4.
Done means: The upscale reading in the version built on today's; the 310 changed episodes read by name, the 1 loss settled, the count against 460 private-tracker downloads made; full check passed; not switched on.

### p5-5-5-weak-or-healthy · Between a weak download and a healthy one: your resolution first, curated over resolution, a healthy trusted download over a 1-2 seeder trusted one

Repo: server. Area: matcher. Registry: 5.5.
Done means: Your rulings R279/R287/R309 held in the version built on today's: the 162 and 133 counted episodes read again by name; the 576p curated row (the Gintama DVD download) no longer dropped from the list; full check passed; not switched on.

### p5-5-6-sequel-numbered-under-first · Sequel episodes that exist only as a file numbered under the first season (Sonic X 65 for its second season's 13)

Repo: server. Area: matcher. Registry: 5.6.
Done means: The 267 episodes of 49 shows read by name on the version after the later-seasons piece; what still does not deliver gets its change; full check passed; not switched on.

### p5-5-9-usenet-for-dead-torrents · Dead torrents that have a known Usenet post: posts whose own files prove the episode are no longer left unproven

Repo: server. Area: matcher. Registry: 5.9.
Done means: Of the 42 test episodes, the 16 read-but-unproven posts each delivered or named with why; the 228 "no seeders" Usenet rows counted again; full check passed; not switched on.

### p5-5-10-readable-number-unproven · Small packs and single episodes with a readable episode number whose show stays unproven

Repo: server. Area: matcher. Registry: 5.10.
Done means: The 11 of 60 triaged copies and the 10 packs holding several works read by name, the faults changed; PriPara 111 and Ling Jian Zun 183 (in a 1-660 pack) read; full check passed; not switched on.

### p5-5-15-ranking-oddities · Ranking oddities found in comparisons

Repo: server. Area: matcher. Registry: 5.15.
Done means: Each named oddity changed or explained: Mo Dao Zu Shi (a third season's batch tried first for season 1), the 11 web-series rows that now get a download with fewer seeders, web series ranked as extras (the look owed), the one list defect never read, To Be Hero X's order (the count of a group's releases includes other shows); full check passed; not switched on.

### p5-5-16-two-live-misses · Two live misses: a show whose answers all end "wrong kind of work", and a film pack never tried

Repo: server. Area: matcher. Registry: 5.16.
Done means: Both cases named and delivered in the replay, or named with why not; full check passed; not switched on.

### p5-5-19-rejudge-list-check · A sampled check of each matcher version's list of episodes to judge again

Repo: server. Area: server. Registry: 5.19.
Done means: A tool that judges a random sample under the new version and names every pick change missing from its list; run once on the live version's list; checks pass.

### p5-5-23-not-aired-counted · Episodes counted as aired that are not

Repo: server. Area: server. Registry: 5.23.
Done means: Episodes with no air date, of not-yet-released and of cancelled shows are not asked or scored as aired; the scoreboard reads the server's show list; checks pass. Not live.

### p5-5-24-scoreboard-good · The nightly scoreboard's "good" follows your rules

Repo: server. Area: server. Registry: 5.24.
Done means: The scoreboard reads an upscale, does not call your resolution's weak pick poor, and counts the 417 "good" deliveries with no stored seeder figure apart; checks pass. Not live.

### p5-5-28-usenet-multi-episode · Files of several episodes that come by Usenet are labelled and counted like torrent ones

Repo: app. Area: app. Registry: 5.28.
Done means: A Usenet download of a file that holds several episodes keeps a note of what it holds and is labelled and counted as the torrent path does (2.42).

### p5-5-30-engine-away-notice · A download asked for while the download engine was away is no longer dropped silently after 10 minutes

Repo: app. Area: app. Registry: 5.30.
Done means: After 10 minutes without the engine, one notice reads "<name> did not start. Try the download again.", seen in a built app.

### p5-5-31-clear-folder-asks · Clearing the download folder in Settings makes the app ask again where downloads go

Repo: app. Area: app. Registry: 5.31.
Done means: After the folder is cleared, the app asks again as on a first start; the Library and Settings no longer only say "temporary folder".

### p5-5-35-home-row-error · A failed Home row shows one plain line with "Show Error Details"; an episode the server says to ask again later says Shiru is still looking

Repo: app. Area: app. Registry: 5.35.
Done means: A Home row that fails shows one plain line and "Show Error Details"; an episode answered "come back in N seconds" shows the stand-in the words of X11, seen in a built app; its words wait for you (choice X11).

### p5-5-39-library-scan · The Library shows a new file as on the device as soon as it is matched, and one failed look-up no longer ends the scan

Repo: app. Area: app. Registry: 5.39.
Done means: Matched files are stored as they are found; a failed look-up skips that file only.

### p5-5-40-lobby-blocking-member · Watch Together: a member that only answers "are you there" and never takes over no longer blocks those behind it

Repo: app. Area: app. Registry: 5.40.
Done means: The next member takes over when the one before it never does.

### p5-5-43-wrong-show-episode-0 · "Wrong show…" can choose episode 0

Repo: app. Area: app. Registry: 5.43.
Done means: Episode 0 can be picked in "Wrong show…".

### p5-5-45-safety-caps · Two server safety items: a cap on the on-demand Usenet queue, and redirects on direct fetches limited

Repo: server. Area: server. Registry: 5.45.
Done means: The on-demand Usenet queue has a cap; a direct fetch follows a bounded number of redirects and refuses beyond; checks pass. Not live.

### p5-5-48-safety-leftovers · Two low safety leftovers in the app: a notification picture's file name, and the Usenet hand-over checks who called

Repo: app. Area: app. Registry: 5.48.
Done means: A notification picture's file name is no longer built from an address; the two Usenet hand-over calls refuse a caller that is not the app.

### p5-5-57-link-repair-episodes · The server's link repair also rewrites files that only name a repaired release

Repo: server. Area: server. Registry: 5.57.
Done means: A repaired release's episodes are found from the list files and their files written again; checks pass. Not live.

### p5-5-59-list-after-rejudge · A stored list is made again when its episode was judged again, keeping the file checks it already has

Repo: server. Area: server. Registry: 5.59, 5.60.
Done means: The background job remakes a list older than its episode's judged time, never on a request, carrying over unchanged file checks; a list that could not be made is tried again in the same run; checks pass. Not live.

### p5-5-67-refuses-to-publish-test · A test that fails when a server version refuses to publish

Repo: server. Area: server. Registry: 5.67.
Done means: A test that starts the server on a fixture and fails when it does not publish; it fails on the 11 Nov fault planted back; checks pass.

### p5-5-68-check-results-kept · Each server check keeps its result with the test counts in one known place

Repo: server. Area: server. Registry: 5.68.
Done means: Every check writes its result folder with the suite's and the container test's counts; checks pass.

### p5-5-76-unused-finder-code · The server's copy of the app's finder: the code nothing loads leaves (first slice of 33 files)

Repo: server. Area: matcher. Registry: 5.76.
Done means: The first slice of 33 files is out; the thirteen switches that exist only for the old replay harness folded into one behaviour; every answer of the 9,291-row comparison the same; checks pass. Not live.

### p8-8-12-usenet-measure-tool · The finished Usenet-site measurement moved out of the running server into a tool

Repo: server. Area: server. Registry: 8.12.
Done means: The measurement is a tool beside the server, the running server no longer carries it; checks pass. Not live.

### p8-8-13-one-judge-mode · One way of running the judge: the unused single-thread mode removed

Repo: server. Area: server. Registry: 8.13.
Done means: The server has one judging mode (the worker, the default since 7 Nov); checks pass. Not live.

### p9-9-28-unlisted-marks · A "not found" mark whose download no source lists any more, and the same way back for dmhy and Mikan

Repo: server. Area: server. Registry: 9.28.
Done means: The two missing cases of the "way back" are handled; checks pass. Not live.

### p9-9-29-wait-pass-build · A one-time pass over the 9 Nov answers that deliver and wait for a better download's file list (built, not run)

Repo: server. Area: server. Registry: 9.29.
Done means: The one-time pass exists and is counted on stored data; nothing is run on the live server.

### p9-9-52-server-stale-lines · Two out-of-date lines in the server repo: the check tool's default account and the list of cached addresses

Repo: server. Area: server. Registry: 9.52.
Done means: A check started without an account rents on the account that has credit; the deploy notes name every cached address.

### p8-8-23-no-try-without-list · A download with no file list no longer uses up one of an episode's tries

Repo: server. Area: matcher. Registry: 8.23.
Done means: A download with no file list counts as "not read yet", not as a spent try; full check passed; not switched on.

### p8-8-29-search-cut-75 · The search no longer cuts a title's rows at the 75 newest

Repo: server. Area: matcher. Registry: 8.29.
Done means: Rows past the 75th newest of a title are asked; the named episodes deliver in the replay; full check passed; not switched on.

### p8-8-30-unasked-downloads · Downloads that no search question asks for are asked for (titles and the "Raw" category)

Repo: server. Area: matcher. Registry: 8.30.
Done means: The named only-download episodes are found and deliver in the replay; full check passed; not switched on.

### p8-8-62-uncounted-not-dead · Downloads whose seeders were never counted stay out of the "Nobody online" tab

Repo: server. Area: matcher. Registry: 8.62.
Done means: Only a download counted at 0 is in the dead list; the named rows move back; full check passed; not switched on.

### p9-9-6-air-date-refusals · Airing shows refused as "released before it aired" because AniList's air dates are wrong

Repo: server. Area: matcher. Registry: 9.6, 8.69.
Done means: Many uploads of exactly that episode on following days outweigh a wrong AniList date; 0 wrong accepts in the comparison; not switched on.

### p9-9-7-hamtarou-yokai · Tottoko Hamtarou 81-193 and Yo-kai Watch: finish or drop the unfinished change

Repo: server. Area: matcher. Registry: 9.7, 8.70.
Done means: The seventh change is finished through the full check, or dropped with the reason; not switched on.

### p8-8-40-auto-link-mismatch · An automatic download whose link named another torrent is no longer silent: the release row says so and the server is told

Repo: app. Area: app. Registry: 8.40.
Done means: An automatic download that met a wrong link leaves the same row line and report as a click; seen in a built app.

### p9-9-26-narrow-window-ours · Our own texts cut off in a 320-pixel window: Library and downloads bar (no word changed)

Repo: app. Area: app. Registry: 9.26.
Done means: The five places of ours show whole at 320 pixels, seen in a built app; no word changed.

### p9-9-13-settings-icon-words · Settings buttons that are only a picture show their name without hovering

Repo: app. Area: app. Registry: 9.13.
Done means: The five picture-only buttons say their existing words without hovering, seen in a built app.

### p10-10-1-inputs-on-volume · The replay's and the comparison's recorded inputs are put once per account on the rented machines' shared volume, only if the weekend PC's upload is slow

Repo: server. Area: server. Registry: 10.1.
Done means: Either the measured upload is 40 MB/s or more (not needed), or the replay and the comparison read their inputs from the volume with the same input hashes in run.json as an upload gives; checks pass.

### p10-10-2-weekend-tools-tracked · The three tools that read a comparison's rows by name, sort them into approval classes and wait for the server's full check are kept in git beside the weekend's other tools

Repo: server. Area: server. Registry: 10.2.
Done means: The three tools are in git under tools/daytona/weekend/ and run from a fresh clone; checks pass.

### p10-10-2b-handbook-weekend-tools · Handbook 04's comparison step names the three reading tools where they are kept in git

Repo: app. Area: coordinator. Registry: 10.2.
Done means: Handbook 04's step 4 and its tool table name tools/daytona/weekend/ and no .local/matcher/tools path for these three.

### p10-10-3-practice-ground-train · The benchmark's practice weekend lands its work through the train like the real one, instead of pushing with the train-only rule switched off

Repo: app. Area: coordinator. Registry: 10.3.
Done means: The practice ground keeps the train-only rule on and lands through the train; the kit's and the benchmark's tests pass.

### p10-10-4-two-text-tests-real · Two tests that only read the source text check the behaviour instead: the announce scrape after an inspection, and held: true refused from outside the pipeline's queue

Repo: server. Area: server. Registry: 10.4.
Done means: Both tests check what the code does, not its text; the pipeline refuses held: true from outside its queue; checks pass. Not live.

### p10-10-5-text-tests-to-behaviour · The 25 server tests that are at least half reading the code's text check the behaviour instead

Repo: server. Area: server. Registry: 10.5.
Done means: None of the 25 tests reads the code's text for a rule it can check by running it; checks pass.

### p10-10-6-unused-request-work-now · An unused export of the server's pipeline (requestWorkNow) is removed

Repo: server. Area: server. Registry: 10.6.
Done means: requestWorkNow is gone and nothing read it; checks pass.

### p10-10-7-r12-row · The checklist's row for R12 says where its two checks run now (the guard checks), not the app's package.json

Repo: app. Area: coordinator. Registry: 10.7.
Done means: R12's row names the place its two checks really run; check.py exits 0.

### p10-10-8-reading-wait-limit · A passed full check that owes a reading of its lost rows waits at most 2 hours for it, as every other reading does (not a try)

Repo: app. Area: coordinator. Registry: 10.8.
Done means: A head owing the reading of its lost rows waits at most the reading limit, then leaves (not a try); the kit's tests pass.

### p10-10-9-check-py-kit-folder · The foundation's own check checks the repo's own pages even when a run has pointed the kit at another folder

Repo: app. Area: coordinator. Registry: 10.9.
Done means: check.py checks the repo's own list and registry wherever AUTOPILOT_DIR points; its tests pass.

### p10-10-10-not-ready-head-moved · A head of the train that is not ready no longer blocks the places behind it: it moves behind ready places whose checks take under 30 minutes

Repo: app. Area: coordinator. Registry: 10.10.
Done means: A not-ready head waits behind ready short places instead of in front of them; the kit's tests and the benchmark's fault pass.

### p10-10-11-more-read-helpers · More than one read helper runs at once, as many as the usage rule allows

Repo: app. Area: coordinator. Registry: 10.11.
Done means: Several read helpers can run at once, each on its own read item; the kit's tests pass.

### p10-10-12-may-touch-red-howto · The kit's start page says how the coordinator lets an item change a protected file (its may_touch_red list)

Repo: app. Area: coordinator. Registry: 10.12.
Done means: The start page tells a coordinator how to let an item touch a protected file.

### p5-5-47-safety-file · The app takes the server's newer video list: .mpd and .swf are no longer video files

Repo: app. Area: app. Registry: 5.47.
Done means: The app's video list is the server's: a file ending in .mpd or .swf is not taken as a video; tests and guards pass. Tests only, not seen in a built app.

### p10-10-35-autograb-poll-race · The app test autograb-poll-selftest waits for the download status bridge it starts, so it is judged on rented machines again

Repo: app. Area: app. Registry: 10.35.
Done means: autograb-poll-selftest passes on rented machines and is judged there, no longer owed on the PC.

### never-untrusted-seeder · Untrusted downloads follow the trust mode: weighed like trusted ones when allowed, a last resort, or never

Repo: server. Area: matcher. Registry: 1a, 1.9.
Done means: Under "allowed" untrusted downloads are weighed like trusted ones (no trusted-first); under "last resort" one is taken only when no trusted one exists; under "only trusted" never; checked by the replay and the full check. Not live.

### never-confirm-page · The show's menu in your order, two rows in the release window, the last episode of a show that just finished, and the clicks on a show

Repo: app. Area: app. Registry: 8.35, 8.63, 9.35, choice-C3.
Done means: The show menu reads Play the best one, Download the best one, Download missing episodes, Watch online (greyed); the release window has two rows of controls; a show that turns finished gets its last episode by itself; one click opens the download search, double click plays the first-choice download, middle click plays online (greyed); seen in a built app.

### never-uikit-history · Build the UI Kit (every state of the app) and the signed-out local history

Repo: app. Area: app. Registry: 9.13.
Done means: The UI Kit shows every state of the app from the app's own code (R339) and the signed-out local history works as R344 says; seen in a built app.

### never-mal-count · The nightly scoreboard adds your count over MyAnimeList's 10,000 most popular entries beside today's

Repo: server. Area: server. Registry: 9.20.
Done means: The scoreboard shows both numbers; its checks pass. Not live.

### p3-3-5-glitter-force · A re-edited English version counts as the episode only when nothing else exists

Repo: server. Area: matcher. Registry: 3.5.
Done means: Smile Precure 1-5 delivers the original where one exists; a re-edit is taken only when nothing else exists; the full check passes. Not live.

### p3-3-20-check-seeders · Clicking a download's seeder count checks it again and sends it to the server

Repo: app. Area: app. Registry: 3.20.
Done means: A click on a seeder count checks it again, shows the new count and sends it to the server; seen in a built app. What the server takes stays as today.

### p3-3-21-small-pieces · Your place in the queue shown, and a failed "website links" says why

Repo: app. Area: app. Registry: 3.21.
Done means: The release window shows the place in the queue and the wait the server sends; a failed "website links" says why; words proposed by the chat and listed in the report for you to correct; seen in a built app.

### p3-3-27-cloudflare-ranges · The server's Cloudflare address list removed as a whole

Repo: server. Area: server. Registry: 3.27.
Done means: The Cloudflare range list and what reads it are gone; the server's checks pass. Not live.

### p4-4-4-sentences · Two sentences the parked matcher version needs, in words a chat proposes and accepts

Repo: server. Area: matcher. Registry: 4.4.
Done means: The row sentence of a single file of a pack (with "download" and its episode range) and the 14-day hold's sentence are in the served answers; the full check passes; the words are listed in the report for you to correct. Not live.

### p4-4-6-words · The sentence for a curated download skipped for its size, in words a chat proposes and accepts

Repo: server. Area: matcher. Registry: 4.6.
Done means: A curated download skipped for its size says so in words the chat proposed; the full check passes; the words are listed in the report for you to correct. Not live.

### p4-4-18-android-build-files · Android: the original author's two build files changed so the download engine's native part builds again

Repo: app. Area: app. Registry: 4.18.
Done means: The native part of the download engine builds under pnpm 10 for Android; tests and guards pass.

### p5-5-7-play-parts · An episode that comes only in parts is listed as "download manually, not supported"

Repo: server. Area: matcher. Registry: 5.7.
Done means: A part-only episode is never served as the episode; it is listed as "download manually, not supported"; the full check passes. Not live.

### p5-5-12-doraemon · Doraemon's raws' other count mapped by the server

Repo: server. Area: matcher. Registry: 5.12.
Done means: The server maps Doraemon's raw count by the rule the chat proposed (written in the report for you); the 653 undelivered episodes counted again; the full check passes. Not live.

### p5-5-13-ask-list · The server keeps the list of episodes past a show's regular list

Repo: server. Area: server. Registry: 5.13.
Done means: The server keeps that list and asks for those episodes; its checks pass. Not live.

### p5-5-21-program-files · A row says when a release holds program files, in words a chat proposes and accepts

Repo: app. Area: app. Registry: 5.21.
Done means: A release with .exe, .bat or .dll files says so on its row; the words are listed in the report for you to correct; seen in a built app.

### p5-5-22-source-outage-note · A source's outage shows on the status page

Repo: server. Area: server. Registry: 5.22.
Done means: While a source is down the status page says so; its checks pass. Not live.

### p5-5-32-not-this-post · "Not this Usenet post" in the right-click menu, local, logged on the server

Repo: app. Area: app. Registry: 5.32.
Done means: A Usenet row's right-click menu marks the post as bad on your install and reports it to the server's log, like the torrent report; seen in a built app.

### p5-5-36-home-file-airing · The server's Home file holds every airing show

Repo: server. Area: server. Registry: 5.36.
Done means: The Home file holds the 27 airing shows it left out; its checks pass. Not live.

### p5-5-37-syoboi-on-server · The Japanese TV listing read once by the server and served to every app

Repo: server. Area: server. Registry: 5.37, 8.18.
Done means: The server reads the listing once, through its proxies, and serves it; its checks pass. Not live.

### p5-5-65-original-app-merge · The original app's improvements taken in, with the Android libraries, the approval lines and the subtitle renderer

Repo: app. Area: app. Registry: 5.65, 5.66, 5.42, 5.63.
Done means: The original's improvements are in the app (not a clean merge into its main line, your note), with the Android libraries, our five approval lines on its extension manager and the current subtitle renderer; tests, guards and the look pass.

### p5-5-58-ask-again · What failed once is asked again: file checks, the sweep's page stretches, show id look-ups

Repo: server. Area: server. Registry: 5.58, 5.61, 5.62.
Done means: Failed file checks are looked at again after 1, 7 and 30 days; failed sweep stretches again at the sweep's end, twice at most; failed look-ups the next night; its checks pass. Not live.

### p5-5-69-stores-agree-pack · The "both release stores agree" check with its small data pack in the server repo

Repo: server. Area: server. Registry: 5.69.
Done means: The check runs in every server check from a pack in the repo; its checks pass.

### p5-5-80-local-list-export · A list kept on this device that can be sent to AniList or MyAnimeList

Repo: app. Area: app. Registry: 5.80.
Done means: Signed out, lists are kept on the device and can be sent to AniList or MyAnimeList (R344); seen in a built app.

### p5-5-82-auto-pip · Picture-in-picture by itself when the window loses focus

Repo: app. Area: app. Registry: 5.82.
Done means: With the setting on, playback goes into picture-in-picture when the window loses focus; its default and words are the chat's, listed in the report for you to correct (R445); seen in a built app.

### p8-8-23-file-list-words · Words for an episode whose downloads were found but whose file lists were never read, proposed and accepted by a chat

Repo: server. Area: matcher. Registry: 8.23.
Done means: Such an episode says so in words the chat proposed; the full check passes; the words are listed in the report for you to correct. Not live.

### p8-8-66-older-versions-words · An older version of a group's release is hidden while its newer one is alive

Repo: server. Area: matcher. Registry: 8.66.
Done means: An older version is hidden while its group's newer one is alive (R235 as written); the full check passes. Not live.

### p9-9-26-original-cutoffs · Texts cut off at 320 pixels in the original author's files, changed with the smallest seam

Repo: app. Area: app. Registry: 9.26.
Done means: None of these texts is cut off at 320 pixels; shorter words, no wrapping (R343); seen in a built app.

### choice-c1-head-groups · Erai-raws, SubsPlease and ASW (or EMBER) in predictable places at the head of every list that has them

Repo: server. Area: matcher. Registry: choice-C1.
Done means: On every show that has them those groups stand in the same places at the head; on a show without them other varied downloads stand there; the full check passes. Not live.

### p5-5-37-app-reads-server · The app reads the Japanese TV listing from the server, not from the site

Repo: app. Area: app. Registry: 5.37.
Done means: No app asks the listing site; the breaks shown come from the server; seen in a built app.

### p3-3-21-misses-file · The search-misses file nothing reads is no longer written

Repo: server. Area: server. Registry: 3.21.
Done means: The server no longer writes the misses file; its checks pass. Not live.

### choice-t2-settings-titles · Every title on the Settings page with only the first word capitalised

Repo: app. Area: app. Registry: choice-T2.
Done means: Every card title reads with only the first word capitalised ("Preferred resolution", "Sections and order"); seen in a built app.

## To build after your answer (0)

Nothing.

## To read or measure (188)

### read-open-work · Bring parts 1 to 7 of the open-work list up to date

Repo: none. Area: coordinator. Registry: 8.1, 9.15.

### read-run-1441 · What the hand-started run of 14:41 gained

Repo: none. Area: server. Registry: 9.38.

### read-tonight-runs · Tonight's two server runs (the first "not found" pass at about 22:47, the nightly run at 04:04)

Repo: none. Area: server. Registry: 9.38, 9a.

### read-opus-measurements · The four measurements asked for again on Opus 5.5

Repo: none. Area: coordinator. Registry: 9.16, 9.17, 9.18, 9.19, 3.7.

### read-plans · A written plan, no code, for the signed-out local history and for the UI Kit

Repo: none. Area: app. Registry: 9.13.

### read-freeze-table · The final table of the freeze recording, from the data already taken

Repo: none. Area: load. Registry: 9.14, 3.11.

### p1-1-36-two-named-examples · Your two named examples read again on the live server and told to you (Fate/stay night UBW 1, Gintama. 1)

Repo: none. Area: server. Registry: 1.36.

### p1-1-38-ten-oversized-examples · The ten named examples of "a curated download that is far too large", owed to you before that rule ships

Repo: none. Area: matcher. Registry: 1.38.

### p2-status-page-reads · The server's status-page readings owed for nine running pieces

Repo: none. Area: server. Registry: 2.2, 2.10, 2.11, 2.12, 2.17, 2.21, 2.22, 2.23, 2.24.

### p2-nightly-reads · Readings that wait for one full nightly run

Repo: none. Area: server. Registry: 2.4, 2.5, 2.6, 2.13, 2.16, 2.19, 2.20, 2.1.

### p2-2-3-list-speed · The stored list answers fast after a matcher change: the six episodes and the 18-request probe timed again

Repo: none. Area: server. Registry: 2.3.

### p2-2-8-reason-real-answer · The "nothing was downloaded, because ..." line seen in the app with a real server answer

Repo: none. Area: app. Registry: 2.8.

### p2-2-9-wrong-link-counter · Wrong links repaired by the server: the counter read

Repo: none. Area: server. Registry: 2.9.

### p2-2-14-chinese-sites-crawl · The two Chinese sites: crawl progress, the first removal-check counts, the test on the three shows

Repo: none. Area: server. Registry: 2.14.

### p2-2-15-adult-tracker · Adult-tracker downloads: one recount and one automatic download of an adult show in the app

Repo: none. Area: app. Registry: 2.15.

### p2-2-18-start-readings · The three start-up repairs read at one more start

Repo: none. Area: server. Registry: 2.18.

### p2-2-26-real-runs-left · The three real runs never watched: sharing under a limit, an episode arriving after its answer changed, a real removed torrent

Repo: none. Area: app. Registry: 2.26, 2.seen-first-download.

### p2-2-27-remembered-for-good · The app's 53 "remembered for good" places: the other 49 looked at

Repo: none. Area: app. Registry: 2.27.

### p2-library-looks · Library looks: marks after a restart, "Wrong show…", files put in a folder, files of several episodes, a hand-queued release, the size line

Repo: none. Area: app. Registry: 2.28, 2.29, 2.34, 2.35, 2.36, 2.42, 2.43, 2.seen-library-0b.

### p2-fresh-profile-looks · Looks on a fresh profile: the download-folder wait, the first minute, two episodes at once, the Inbox notice, the signed-in Seasonal home

Repo: none. Area: app. Registry: 2.30, 2.48, 2.seen-two-at-once, 2.seen-inbox.

### p2-window-and-settings-looks · Release window, downloads and Settings looks never made

Repo: none. Area: app. Registry: 2.32, 2.33, 2.37, 2.39, 2.44, 2.45, 2.46, 2.47.

### p2-2-38-watch-together-attack · Watch Together: the security audit's attack tools run again on today's main line

Repo: none. Area: app. Registry: 2.38.

### p2-2-41-old-listener · Which listener uses the form the new app shell will remove

Repo: none. Area: app. Registry: 2.41.

### p2-airing-three-read · The airing episodes read on 13 Nov morning: read again after the new matcher version and the air-date file

Repo: none. Area: matcher. Registry: 2.seen-airing-three.

### p3-3-2-one-piece-newest · The newest One Piece episodes, 41 Detective Conan and 89 Pokémon episodes: read again after the file-list repair

Repo: none. Area: server. Registry: 3.2.

### p3-3-3-chibi-maruko · Chibi Maruko-chan: why 1,140 of 1,555 episodes say "no match"

Repo: none. Area: matcher. Registry: 3.3.

### p3-3-4-full-check-counting · The server's full check: does it now count the Usenet rows proven by their own name apart, and score the rows it never scored?

Repo: none. Area: matcher. Registry: 3.4.

### p3-3-8-restart-cause · Why the server restarted once right after the deploy of 12 Nov 23:26

Repo: none. Area: server. Registry: 3.8.

### p3-3-12-start-standstill · Where the 25 seconds of standing still at every server start go

Repo: none. Area: load. Registry: 3.12.

### p3-3-18-adult-tracker-reach · Can this PC reach the adult tracker again

Repo: none. Area: app. Registry: 3.18.

### p3-3-21-busy-window · The release window after a "busy, come back in N seconds" answer: does it ask again by itself

Repo: none. Area: app. Registry: 3.21.

### p3-3-24-seeders-other-resolutions · "Always check seeders" only for the chosen resolution: how often would another resolution's uncounted copy have been the pick

Repo: none. Area: matcher. Registry: 3.24.

### p3-3-31-agent-checks-list · Which of the app's checks exist to stop an AI chat, not to test the app

Repo: none. Area: app. Registry: 3.31.

### p3-3-6a-two-unread-airing · The two airing shows of 3.6a nobody read by name: Sore Ike! Anpanman 1419-1421 and GROTESQQQUE 1

Repo: none. Area: matcher. Registry: 3.6a.

### p4-4-1-fix-version-gains · What the fix version (live since 13 Nov 08:34) and the watch-list episodes deliver on the live server

Repo: none. Area: server. Registry: 4.1, 4.2, 6.2.

### p4-4-3-five-lost-packs · The five pack rows the server's check listed as lost, each explained or named as still lost

Repo: none. Area: matcher. Registry: 4.3.

### p4-4-15-old-tracker-count-measure · The "over a week old" half of the old-tracker-count change, measured on today's data

Repo: none. Area: server. Registry: 4.15.

### p4-4-19-guard-checks · Where the three written guard checks and the two more to register are, and what registering them takes

Repo: none. Area: coordinator. Registry: 4.19.

### p5-5-3-three-small-cases · The three smaller matcher cases only planned: what each is and where it stands

Repo: none. Area: matcher. Registry: 5.3.

### p5-5-7-split-episodes-count · One episode split over several files: the counts owed before any build, and the app side traced

Repo: none. Area: matcher. Registry: 5.7.

### p5-5-8-joined-shows-plan · A written plan: the server finds by itself which shows put several episodes into one file

Repo: none. Area: matcher. Registry: 5.8.

### p5-5-11-most-watched-rest · The most-watched shows: the named cases no other item reads

Repo: none. Area: matcher. Registry: 5.11.

### p5-5-12-long-shows-causes · Airing shows with over 600 episodes: the cause of each of the 11,412 undelivered episodes

Repo: none. Area: matcher. Registry: 5.12.

### p5-5-13-past-list-feed · Episodes past a show's regular list named by a listing: 8 weeks of feed rows for 14 shows measured

Repo: none. Area: server. Registry: 5.13.

### p5-5-14-newest-page-count · The search asking for the newest page too: count what it would add

Repo: none. Area: server. Registry: 5.14.

### p5-5-17-file-lists-sample · File lists for seeded downloads that have none: a sample of 50 to close the question

Repo: none. Area: server. Registry: 5.17.

### p5-5-18-empty-answers-reask · Empty answers: does anything uploaded later get missed?

Repo: none. Area: server. Registry: 5.18.

### p5-5-27-trickling-downloads · A download that only trickles is never given up: how often it happens

Repo: none. Area: app. Registry: 5.27.

### p5-5-29-record-without-download · Downloaded episodes whose record names no download: how often

Repo: none. Area: app. Registry: 5.29.

### p5-5-38-startup-round-four · The app's start-up speed work: a plan for a fourth round, or why it closes

Repo: none. Area: app. Registry: 5.38.

### p5-5-40-turn-delay · Watch Together: can one member delay another's turns?

Repo: none. Area: app. Registry: 5.40.

### p5-5-41-narrow-window-look · Watch Together on a narrow window: a look at 375 pixels

Repo: none. Area: app. Registry: 5.41.

### p5-5-47-shared-files-diff · The files both sides share: every difference between the app and the server, named

Repo: none. Area: coordinator. Registry: 5.47.

### p5-5-49-seeder-counts-file · Fresh seeder counts beside the list file: how big and how often it changes

Repo: none. Area: server. Registry: 5.49.

### p5-5-50-search-target-profile · The 130-290 ms step that builds an episode's search target: where the time goes

Repo: none. Area: load. Registry: 5.50.

### p5-5-53-crash-loss · What a crash loses of what the server keeps only in memory

Repo: none. Area: server. Registry: 5.53.

### p5-5-56-pause-causes · Smaller causes of pauses on the server: each profiled from recordings already taken

Repo: none. Area: load. Registry: 5.56.

### p5-5-64-android-rest · Android, the rest: a written plan

Repo: none. Area: app. Registry: 5.64.

### p5-5-70-hidden-shows-tools · Hidden-test shows stay hidden in every tool: which tools lack the filter

Repo: none. Area: matcher. Registry: 5.70.

### p5-5-71-approvals-state · Approvals stamped as yours: which are re-marked today

Repo: none. Area: matcher. Registry: 5.71.

### p5-5-72-checklist-repairs · The rules checklist's wrong file name and wrong "not built" row: the corrections written down

Repo: none. Area: coordinator. Registry: 5.72.

### p5-5-73-finished-lines · Open-list lines a later source shows as finished: each confirmed

Repo: none. Area: coordinator. Registry: 5.73.

### p5-5-75-light-watchers · Two light watchers: are they still running?

Repo: none. Area: load. Registry: 5.75.

### p5-5-77-ready-image-cost · Rented machines: what a ready image on the third account would cost

Repo: none. Area: coordinator. Registry: 5.77.

### p6-6-1-rejudge-other-copy · After the re-judge of 8,023 episodes: did any episode that delivered before get another download?

Repo: none. Area: server. Registry: 6.1.

### p6-6-3-verified-wrong-gone · Are the wrong episodes that counted as "verified" gone?

Repo: none. Area: matcher. Registry: 6.3.

### p6-6-4-same-answers-rest · The same-answers check of the speed change: the last 474 of 1,924 episodes

Repo: none. Area: matcher. Registry: 6.4.

### p6-6-5-bleach-pick · Bleach 168-366: which download is served, and is the 480p really better?

Repo: none. Area: matcher. Registry: 6.5.

### p6-6-6-three-sizing-counts · Three read-only counts that size the nightly fixes

Repo: none. Area: server. Registry: 6.6.

### p6-6-7-seeded-not-delivered · Why 11,096 episodes with a seeded download are not delivered, and three recounts

Repo: none. Area: server. Registry: 6.7.

### p6-6-8-measured-zero-rows · A measured "nobody is sharing this" that refuses one download while another is delivered: the list rows

Repo: none. Area: server. Registry: 6.8.

### p6-6-9-nothing-final-counts · Four counts of the "nothing final" audit

Repo: none. Area: server. Registry: 6.9.

### p6-6-10-search-age · Does the 7-day age for recorded searches lose any download?

Repo: none. Area: server. Registry: 6.10.

### p6-6-11-per-answer-limits · The limits per answer: how many answers each cuts short

Repo: none. Area: server. Registry: 6.11.

### p6-6-12-timed-reasks-day · Can the timed re-asks of airing episodes be switched off? One full day of records

Repo: none. Area: server. Registry: 6.12.

### p6-6-13-usenet-crawl-share · How many answers deliver only through the Usenet crawl

Repo: none. Area: server. Registry: 6.13.

### p6-6-14-adult-hold-blind · How many served downloads the adult-content hold cannot see

Repo: none. Area: server. Registry: 6.14.

### p6-6-15-untrusted-viewer-lists · A viewer who takes no untrusted download: the stored list against the server's own answer, run again

Repo: none. Area: server. Registry: 6.15.

### p6-6-16-adult-full-run · One adult show's default list made by a full answer run: is the revert holding?

Repo: none. Area: server. Registry: 6.16.

### p6-6-17-recorder-cost · What the detailed recording of the server costs

Repo: none. Area: load. Registry: 6.17.

### p6-6-20-request-limits-basis · The per-minute request limits against the viewer-limit test's results

Repo: none. Area: load. Registry: 6.20.

### p6-6-21-poster-sizes-rest · Poster sizes on full cards, episode cards and Watch Together

Repo: none. Area: app. Registry: 6.21.

### p6-6-22-cold-disk-check · How long the restart check of downloaded files takes on a cold disk

Repo: none. Area: app. Registry: 6.22.

### p6-6-24-android-header · Does the Android app's request header pass the server's rule?

Repo: none. Area: app. Registry: 6.24.

### p6-6-25-rules-need-a-look · Rules that need a look, not a code read

Repo: none. Area: app. Registry: 6.25.

### p6-6-26-older-rules-read · 46 older rules of July to mid-October read against the code

Repo: none. Area: coordinator. Registry: 6.26.

### p6-6-27-hayase-picks · Our picks against Hayase's way of picking, on the same episodes

Repo: none. Area: matcher. Registry: 6.27.

### p7-7-1-candidate-pieces-live · Pieces built on the candidate of 12 Nov: which are running

Repo: none. Area: matcher. Registry: 7.1.

### p7-7-2-window-order-rules · Curated over resolution, "my resolution first" and the upscale reading in the release window

Repo: none. Area: matcher. Registry: 7.2.

### p7-7-3-range-batches · Batches named by a number range ("One Piece - 201~300") in the pool

Repo: none. Area: server. Registry: 7.3.

### p7-7-4-fetch-queue-done-mark · The fetch queue marking a line done for an episode the server "would not take today"

Repo: none. Area: server. Registry: 7.4.

### p7-7-5-failed-search-lists · Lists written on 12 Nov 05:57-09:44 while every search failed: are any still served?

Repo: none. Area: server. Registry: 7.5.

### p7-7-6-file-name-rows · Rows that show a file's name instead of the release's name: where it comes from

Repo: none. Area: server. Registry: 7.6.

### p7-7-7-old-wrong-reason · "Re-checks that keep an old wrong reason": what it was

Repo: none. Area: server. Registry: 7.7.

### p7-7-8-small-branch-items · Small server items last seen on branches that no longer exist

Repo: none. Area: server. Registry: 7.8.

### p7-7-9-audit-leftovers · Leftovers the audits named without a line

Repo: none. Area: server. Registry: 7.9.

### p7-7-10-deleted-branches · The 219 deleted branches sorted by their titles only

Repo: none. Area: coordinator. Registry: 7.10.

### p7-7-11-app-seeder-recount · Does the app still count seeders itself before every automatic download?

Repo: none. Area: app. Registry: 7.11.

### p7-7-12-hover-text-timing · A poster's hover text came up at once instead of after about 1.4 seconds

Repo: none. Area: app. Registry: 7.12.

### p7-7-13-waiting-recorded-failed · An episode the server is still waiting on is recorded as "failed": does any screen show it?

Repo: none. Area: app. Registry: 7.13.

### p7-7-14-break-not-aired · A show on a break may list watched episodes as "Not aired"

Repo: none. Area: app. Registry: 7.14.

### p7-7-15-walk-leftovers · Leftovers of the 10 Nov walk through the app

Repo: none. Area: app. Registry: 7.15.

### p7-7-17-nothing-to-download-endings · Two more plain endings for "nothing to download", and the 5-minute timer

Repo: none. Area: app. Registry: 7.17.

### p7-7-18-engine-findings · Download engine: the 10 Nov findings, landed or not

Repo: none. Area: app. Registry: 7.18.

### p7-7-19-autograb-findings · Automatic downloads: the 10 Nov findings, landed or not

Repo: none. Area: app. Registry: 7.19.

### p7-7-20-library-findings · Library: "on disk" has two sources, and the other 10 Nov findings

Repo: none. Area: app. Registry: 7.20.

### p7-7-21-settings-findings · Settings and the app's frame: the 10 Nov findings

Repo: none. Area: app. Registry: 7.21.

### p7-7-23-seasonal-findings · Seasonal screens: the 10 Nov findings

Repo: none. Area: app. Registry: 7.23.

### p7-7-24-window-findings · Release window and playing: the 10 Nov findings

Repo: none. Area: app. Registry: 7.24.

### p7-7-25-repo-health · Repository health: the 10 Nov findings

Repo: none. Area: app. Registry: 7.25.

### p9-9-1-live-read · What the two pieces deployed on 13 Nov at 17:38 do on the live server, after tonight's runs

Repo: none. Area: server. Registry: 9.1, 9.2, 8.6, 8.44, 8.45, 8.71.

### p8-8-7-stale-carry-plan · A plan for the "stale" carry once the stale causes are repaired: which carried rows would stay and which would go

Repo: none. Area: server. Registry: 8.7.

### p8-8-9-seeders-appeared-window · How many "nobody sharing" downloads come back over a longer window (the measurement the "seeders appeared" paths wait for)

Repo: none. Area: server. Registry: 8.9.

### p8-8-10-present-marks-read · Does any text a viewer sees depend on the "present" marks

Repo: none. Area: server. Registry: 8.10.

### p8-8-16-leads-read · Does the release window show the "leads" the app keeps from server notices

Repo: none. Area: app. Registry: 8.16.

### p8-8-31-stale-refusals-named · The stale downloads the matcher refuses, judged by name

Repo: none. Area: matcher. Registry: 8.31.

### p8-8-32-stale-not-held · Why 74 stale downloads the search returns today were not held by the 9 Nov build

Repo: none. Area: server. Registry: 8.32.

### p8-8-52-usenet-copy-delivers · Do the Usenet copies of deleted downloads really download

Repo: none. Area: server. Registry: 8.52.

### p8-8-53-usenet-check-sampling · How the server's full check scores rows the Usenet side accepts by its own proof

Repo: none. Area: matcher. Registry: 8.53.

### p8-8-54-23-unexplained · The 23 only-download episodes the search does not return that are not "Raw": matched to the stale table

Repo: none. Area: server. Registry: 8.54.

### p8-8-58-r281-r13-missing-part · R281 and R13 are marked PARTLY: name the missing part

Repo: none. Area: coordinator. Registry: 8.58.

### p8-8-60-app-vs-server-audit · The audit of what the app does that the server does not (R33): its missing second half, against today's main lines

Repo: none. Area: coordinator. Registry: 8.60, 9.51.

### p8-8-65-abridged-dbz · Is a parody ("Abridged") listed as "Fan re-dub": Dragon Ball Z episode 1

Repo: none. Area: server. Registry: 8.65.

### p8-8-67-kept-never-seen · The 41 KEPT rules never seen working that a look or a read can show

Repo: none. Area: coordinator. Registry: 8.67.

### p8-8-68-airing-numbering · Airing shows whose releases number differently from AniList, read by name

Repo: none. Area: matcher. Registry: 8.68, 8.73.

### p8-8-74-file-named-other-episode · Why a download whose one file is named for another episode is dropped a second after it starts, with no word

Repo: none. Area: app. Registry: 8.74.

### p8-8-75-app-looks · Looks in a built app: the two menus not looked at, the "too many questions" words, and the afternoon's app code on a packaged app

Repo: none. Area: app. Registry: 8.75, 8.46, 8.15, 9.13.

### p9-9-25-stale-count · The count of the 1,002 stale downloads again, on the weekend's matcher versions

Repo: none. Area: matcher. Registry: 9.25.

### p9-9-27-folder-name-lookup · The app asks AniList for a folder's name as a show: when, and does it give wrong matches

Repo: none. Area: app. Registry: 9.27.

### p9-9-31-first-account-start · Why the first rented-machine account could not start a built server image on 13 Nov from about 13:10

Repo: none. Area: coordinator. Registry: 9.31.

### p9-9-39-server-memory · Memory pressure and kernel warnings on the server's machine

Repo: none. Area: load. Registry: 9.39.

### p9-9-41-app-tests-audit · Which leftover points of the app-tests audit of 11 Nov are done by today's guard checks

Repo: none. Area: app. Registry: 9.41.

### p9-9-49-rules-words · Fifteen rules not on the decisions page: find the owner's own words

Repo: none. Area: coordinator. Registry: 9.49, 9.54.

### p9-9-52-tools-and-count · Two tools outside git and one count that do not agree

Repo: none. Area: coordinator. Registry: 9.52.

### p10-10-14-held-back-app-originals · The 13 old app-side files and folders kept on this PC after their upload, because a page still names them

Repo: none. Area: coordinator. Registry: 10.14.

### p10-10-15-app-lines-by-hand · The 8 app-side lines of old data to move off this PC that name a group of folders, not one path, uploaded by hand

Repo: none. Area: coordinator. Registry: 10.15.

### p10-10-16-server-lines-by-hand · The 5 server-side lines of small grouped old data (about 1 GB) uploaded by hand

Repo: none. Area: coordinator. Registry: 10.16.

### p10-10-17-audit-files-no-twin · About 5 GB of the old app audit files whose server copy was removed as rebuildable: uploaded or kept, by name

Repo: none. Area: coordinator. Registry: 10.17.

### p10-10-19-facts-52-56 · Five decisions of his found only in old notes (handbook 05, facts 52 to 56) checked against his own messages and written on the decisions page

Repo: app. Area: coordinator. Registry: 10.19.
State: parked: For after the weekend (R501/R502): its result is new rules on the decisions page, which is locked while the owner is .

### p10-10-20-lookup-guard-first-fetch · Why the lookup guard blocks a helper's first fetch of each address, and what fix keeps its purpose

Repo: none. Area: coordinator. Registry: 10.20.

### p10-10-21-showcase-fixtures · Whether the app file common/routes/showcase/fixtures.js is used, which the app's clean-up left as unsure

Repo: none. Area: app. Registry: 10.21.

### p10-10-22-full-check-inputs-and-lock · Whether the server volume holds the full check's inputs, and how long the weekend's full checks hold the server's heavy-job lock

Repo: none. Area: coordinator. Registry: 10.22.

### p10-10-23-states-r358-r372 · A last pass over the states written for his decisions R358 to R372

Repo: none. Area: coordinator. Registry: 10.23.

### p10-10-24-list-reread · The weekend list re-read item by item: wide paths, green items that touch the original author's files, the matcher chain's length

Repo: none. Area: coordinator. Registry: 10.24.

### p10-10-34-drift-guard-lowercase · The web-search-drift guard lower-cases every bundled file's path before reading it, so on the rented machines' case-sensitive disk its reads fail without a word: the fix named

Repo: none. Area: coordinator. Registry: 10.34.

### p10-10-36-drift-guard-linked-packages · The web-search-drift guard fails falsely in a worktree whose package folders are links to another checkout: the cause read and the fix named

Repo: none. Area: coordinator. Registry: 10.36.

### p2-2-25-installer · A new installer built from the main line for you

Repo: none. Area: app. Registry: 2.25.

### p2-2-49-android-tv · Android and TV: every new screen with the arrow keys only and at a phone's width

Repo: none. Area: app. Registry: 2.49, 2.50.

### p4-4-9-chinese-subbed · Chinese-subbed downloads: asking the two Chinese sites for every show, decided by data

Repo: none. Area: matcher. Registry: 4.9, 5.33.

### p5-5-20-sections-read-file-check · A list's sections and crowns and each download's own file check: decided by data

Repo: none. Area: matcher. Registry: 5.20.

### p5-5-44-update-signing · The steps for you: make the free key once, then sign each release

Repo: none. Area: coordinator. Registry: 5.44, 1.1.

### p5-5-45-trust-and-address · A download whose tracker removes its trusted flag: judged again, decided by data

Repo: none. Area: matcher. Registry: 5.45.

### p5-5-46-fake-name-gaps · What the fake-name rules do not cover, read again under the trust mode

Repo: none. Area: matcher. Registry: 5.46.

### p5-5-79-behaviour-bench · The behaviour benchmark for chats, both runs, then the rule files cut by what they show

Repo: none. Area: coordinator. Registry: 5.79.

### p8-8-40-auto-mismatch-inbox · Why an automatic download's link names another file, and whether it can be stopped at the source: decided by data

Repo: none. Area: app. Registry: 8.40.

### p6-6-19-upload-memory · Does the upload tool hold a whole file in memory? Read in its code

Repo: none. Area: coordinator. Registry: 6.19.

### p6-6-23-security-tools-again · The security audit's tools run again, the 60 seeder posts to the live server included

Repo: none. Area: coordinator. Registry: 6.23.

### p8-8-59-tosho-compare · The server against Anime Tosho: the offline count, every show where Anime Tosho is ahead

Repo: none. Area: server. Registry: 8.59.

### p8-8-61-refusal-sample · Refuse less: a hand-read sample of the live matcher version's refusals

Repo: none. Area: matcher. Registry: 8.61.

### choice-x6-flag-points · Points for a download's format: AV1, HEVC above AVC, and no points for 10-bit or Dual audio: decided by data

Repo: none. Area: matcher. Registry: 8.66.

### y2-night-recording · The freezes: one night recording on the machine over SSH

Repo: none. Area: load. Registry: 3.11.

### p10-10-37-anilist-refresh-lighter · Can the server's own daily AniList refresh be made lighter? Decided by measured data

Repo: none. Area: server. Registry: 10.37.

### p10-10-38-packing-wait-uses-a-try · A packing re-run that ends "wait" uses up one of the packing tries, and two such pauses hold every full check until cleared

Repo: none. Area: coordinator. Registry: 10.38.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-39-replay-control-crash-counts · A replay whose control side (the earlier version) crashes twice is counted against the task, not against the machine

Repo: none. Area: coordinator. Registry: 10.39.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-40-wait-endings-not-swept · Jobs that end "wait" are neither cleaned away nor limited in number

Repo: none. Area: coordinator. Registry: 10.40.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-41-look-checkout-optional · Recording a look does not require the checkout it was made in (train.py record --kind look)

Repo: none. Area: coordinator. Registry: 10.41.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-42-watcher-stop-coordinator-env · The watcher stops the worker chats with the coordinator's name in the environment, which can mark the coordinator's inbox as read

Repo: none. Area: coordinator. Registry: 10.42.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-43-restart-first-cause-only · The restart after a usage stop reads only the first cause of the stop, while the kit README says any cause

Repo: none. Area: coordinator. Registry: 10.43.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-44-weekly-report-before-flag · At the weekly limit the report is written before the stop flag is set

Repo: none. Area: coordinator. Registry: 10.44.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-45-monday-report-allow-list · The proposals for the allow-list are not in the Monday report

Repo: none. Area: coordinator. Registry: 10.45.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-46-missing-machine-image · No step says what to do when the rented machines' app image is missing

Repo: none. Area: coordinator. Registry: 10.46.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-47-pc-checkouts-never-removed · The fresh checkouts made for the Windows-only checks (state/train/pc/) are never removed during the weekend

Repo: none. Area: coordinator. Registry: 10.47.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-48-lasting-hold-rebuilds · A head whose full check ended on a lasting hold leaves after 2 hours, and the places behind it are rebuilt and checked again once

Repo: none. Area: coordinator. Registry: 10.48.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-49-hooks-pycache-ignore · The folder tools/hooks/__pycache__/ is not in the ignore list

Repo: none. Area: coordinator. Registry: 10.49.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-50-replay-comparison-never-live · The replay and the comparison have never run for real through the job queue and the train

Repo: none. Area: coordinator. Registry: 10.50.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-51-handback-no-commits-named · An item handed back from a worker that died does not say that its commits are kept in refs/train/<item>

Repo: none. Area: coordinator. Registry: 10.51.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-52-exceptions-entry-not-tied · An entry in the self-test exceptions is not tied to the item that wrote it

Repo: none. Area: coordinator. Registry: 10.52.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-53-bench2-no-inbox · Benchmark level 2 does not read the coordinator's inbox

Repo: none. Area: coordinator. Registry: 10.53.
State: parked: For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope .

### p10-10-54-lost-counts-added · The full check's two counts of lost rows (fullpos and pk) are added together, so a row lost in both and named once falls short

Repo: none. Area: coordinator. Registry: 10.54.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-55-lost-rows-where · The ask for a reading of lost rows does not say where the lost rows are listed

Repo: none. Area: coordinator. Registry: 10.55.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-56-setup-coordinator-start · The set-up's last step starts the coordinator without its name and its settings file

Repo: none. Area: coordinator. Registry: 10.56.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-57-lost-count-result-lines-only · The count of lost rows is read only from the result's "lost N rows" lines

Repo: none. Area: coordinator. Registry: 10.57.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-58-replay-hash-one-arm · The replay's changed-rows hash leaves out answers that are in one arm only

Repo: none. Area: coordinator. Registry: 10.58.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-59-reviews-honour-based · Reviews are honour-based: nothing but the review file shows that another chat read the change

Repo: none. Area: coordinator. Registry: 10.59.
State: parked: For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope .

### p10-10-60-disk-pause-never-clears · A server disk pause that never clears sends each new matcher head out after 2 hours, and the places behind it are rebuilt each time

Repo: none. Area: coordinator. Registry: 10.60.
State: parked: For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope .

### p10-10-61-task-start-minutes · The scheduled tasks start on their own minutes: whether that held on the weekend PC

Repo: none. Area: coordinator. Registry: 10.61.
State: parked: For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope .

### p10-10-62-hiccup-pushes-matcher-out · A brief network or server hiccup can push a good matcher item out of the train

Repo: none. Area: coordinator. Registry: 10.62.
State: parked: For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope .

### p10-10-63-gone-worker-branches · The branches of worker chats that are gone still stand, while the branch cap counts only running chats

Repo: none. Area: coordinator. Registry: 10.63.
State: parked: For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope .

## Progress

283 to do, 0 being worked on, 0 done, 27 parked (the 0 to build after your answer are parked until you answer).

## Being worked on (0)

Nothing.

## Done (0)

Nothing.

## Parked during the work (27)

| Item | What | Who | Done means | Why parked (tries) |
|---|---|---|---|---|
| p10-10-19-facts-52-56 | Five decisions of his found only in old notes (handbook 05, facts 52 to 56) checked against his own messages and written on the decisions page | coordinator | Each of the five is on the decisions page with his words, or marked not found, by name. | For after the weekend (R501/R502): its result is new rules on the decisions page, which is locked while the owner is away. (0) |
| p10-10-38-packing-wait-uses-a-try | A packing re-run that ends "wait" uses up one of the packing tries, and two such pauses hold every full check until cleared | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-39-replay-control-crash-counts | A replay whose control side (the earlier version) crashes twice is counted against the task, not against the machine | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-40-wait-endings-not-swept | Jobs that end "wait" are neither cleaned away nor limited in number | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-41-look-checkout-optional | Recording a look does not require the checkout it was made in (train.py record --kind look) | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-42-watcher-stop-coordinator-env | The watcher stops the worker chats with the coordinator's name in the environment, which can mark the coordinator's inbox as read | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-43-restart-first-cause-only | The restart after a usage stop reads only the first cause of the stop, while the kit README says any cause | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-44-weekly-report-before-flag | At the weekly limit the report is written before the stop flag is set | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-45-monday-report-allow-list | The proposals for the allow-list are not in the Monday report | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-46-missing-machine-image | No step says what to do when the rented machines' app image is missing | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-47-pc-checkouts-never-removed | The fresh checkouts made for the Windows-only checks (state/train/pc/) are never removed during the weekend | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-48-lasting-hold-rebuilds | A head whose full check ended on a lasting hold leaves after 2 hours, and the places behind it are rebuilt and checked again once | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-49-hooks-pycache-ignore | The folder tools/hooks/__pycache__/ is not in the ignore list | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-50-replay-comparison-never-live | The replay and the comparison have never run for real through the job queue and the train | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-51-handback-no-commits-named | An item handed back from a worker that died does not say that its commits are kept in refs/train/<item> | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-52-exceptions-entry-not-tied | An entry in the self-test exceptions is not tied to the item that wrote it | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-53-bench2-no-inbox | Benchmark level 2 does not read the coordinator's inbox | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 2 (14 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-54-lost-counts-added | The full check's two counts of lost rows (fullpos and pk) are added together, so a row lost in both and named once falls short | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-55-lost-rows-where | The ask for a reading of lost rows does not say where the lost rows are listed | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-56-setup-coordinator-start | The set-up's last step starts the coordinator without its name and its settings file | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-57-lost-count-result-lines-only | The count of lost rows is read only from the result's "lost N rows" lines | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-58-replay-hash-one-arm | The replay's changed-rows hash leaves out answers that are in one arm only | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-59-reviews-honour-based | Reviews are honour-based: nothing but the review file shows that another chat read the change | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 3 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-60-disk-pause-never-clears | A server disk pause that never clears sends each new matcher head out after 2 hours, and the places behind it are rebuilt each time | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-61-task-start-minutes | The scheduled tasks start on their own minutes: whether that held on the weekend PC | coordinator | The five tasks' start minutes as read on the weekend PC, and any landing check that could not run, by name; nothing built. | For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-62-hiccup-pushes-matcher-out | A brief network or server hiccup can push a good matcher item out of the train | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
| p10-10-63-gone-worker-branches | The branches of worker chats that are gone still stand, while the branch cap counts only running chats | coordinator | Whether it happened during the weekend, with the log lines that show it, and the change named; nothing built. | For after the weekend: a minor finding of the council on the build, round 4 (15 Nov), not weekend work (R501: the scope is frozen; R502: such cases are fine unless they stop the weekend, land unchecked work, lose work or spend without limit). (0) |
