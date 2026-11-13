# Where things stand

First written 2026-11-12 at 23:28; the server part rewritten 2026-11-13 at 08:40 from what was read at that moment (the commit history of both repos, the live server's status page, the files on disk). It is rewritten whenever the main line or the live server changes; a line that is older than the last change is wrong and gets fixed, not trusted.

## The app

- **Main line:** the last change to the app's code is commit `900b2b778`, published to GitHub (4Lajf/Shiru, private) on 2026-11-12 at 23:15. The commits after it that night only add this folder and the root `CLAUDE.md`. Before it was published: the whole test passed (exit 0), the 22 guard checks held, the five attack tools found 0 holes.
- **Installer:** `D:/Projekty/shiru-e45/electron/dist/win-Shiru-v6.8.0-beta.2-installer.exe`, 152,778,858 bytes, built at 22:15 from the commit BEFORE the last one (`3081fba82`). Not signed. Never run on the owner's own installed app. It does not have what the last update added: Android without automatic downloads, "Wrong show…" naming the other files it moves, a hand-picked download recording the server's proof, the 60-day fix for old download records, the Library watch trying again when AniList did not answer, and the "About this version" card back in Settings.
- **Runs on:** Electron 45.2.3 (read from the app's package file).

### Seen working in a built app on 2026-11-12 (on `3081fba82`)
From two checks of that evening (their pictures and reports: `.local/code-reduction/e45-look/out/installer-3081fba8-221055/` and `.local/shiru-ui/runs/q3-1112-222427/`): start; the release window; playback with subtitles; a whole download from a local seeder; the sandbox; both subtitle fonts; a downloaded episode still "downloaded" after a restart; the fork note only after pressing Donate; posters at one size per page on Home, Search and a show's page at three window widths; the Watch Together lobby (29 checks); the second download after three silent minutes (10 checks); "Wrong show…" (10 of 11 checks); the "nothing was downloaded, and why" sentence; a properly named video saved into the Library folder counted without opening the Library.

### Not seen working (known on 2026-11-12)
- The row line "its site removed this download" (looked for, not found; the test or the row is at fault, not known which).
- The button "Support the original author" (not pressed in the check).
- The poster's hover text appearing after about a second (it appeared at once; not explained).
- The changelog page (the fork has no published version).
- Everything in the last update (`900b2b778`): tested, not looked at in a built app.
- Anything on Android: nothing was run on a device.
- The fuller list is part 2 of `04-open-work.md`.

## The server

- **First deploy of 13 Nov, 08:34:** the server's main line at commit `10624255` (the matcher's fix version), deployed at 08:31, new start 08:34:40, healthy at 08:36, one start (no restart by itself this time), the status page did not answer for 27 seconds, the file-serving part never stopped. Before the deploy: the coordinator's check on rented machines (whole suite 1,405 of 1,424 passed, 0 failed; container test 138 passed, 0 failed) and a clean pre-deploy look. Read after it: the publish guard accepts the new version's record (publish ok), the nightly job's account name reads a5, both hold files are in the container.
- **The matcher version on it** (the part that decides which download is the right episode) is the fix version of 13 Nov (`df08a0bf`). The server's full check passed BEFORE it was switched (08:05): against the 12 Nov version 0 downloads lost, 4 single and 40 pack rows gained; 9,291 known rows compared, 0 lost, 0 gained, 0 changed. It verifies again 44 of the 57 downloads the 12 Nov version lost. NOT repaired by it, by name: Hamefura first season; One Piece 436 and 437; Onipan! 2-5 (a loss accepted on 12 Nov); and for 83 One Piece episodes the server still does not search for the season-named packs. The search repair is the next version.
- **Nothing has been judged by this version yet** (read 08:38: the server's own re-judge counters stand at 0 for it). The stored answers are the ones of 9 to 12 Nov: One Piece 207-481 delivers 275 of 275, Bofuri 2 12 of 12, Zom 100 12 of 12, Fullmetal Alchemist Brotherhood 64 of 64, Hamefura 12 of 12; One Piece 1161-1180 0 of 20; iDOLM@STER Cinderella Girls 2nd Season 12 and Beyblade 1 still carry their old, wrong answers. The version's own gains show only when episodes are judged again: by tonight's 04:04 run, or by a hand-started run that is being prepared.
- **Protection while this version is live:** a hold of 95 episodes that deliver today and that this version would judge worse: Hamefura 1-12 and 83 of One Piece. They are left out of the nightly run and out of the list of episodes to judge again. (The hold of 1,558 episodes under the 12 Nov version was seen working in last night's plan: 1,353 of them due and left out.)
- **Second deploy of 13 Nov, live since 08:58:45** (main line at `5e38c483`; the coordinator's check on rented machines: whole suite 1,426 of 1,445 passed, 0 failed, container test 138 passed; healthy at 08:59:41, one start, publish ok): the nightly job sized by the measured rate (one machine per 4,000 due) and merging what it judged when its time limit hits; "deleted means gone" (your ruling R295); the status page's lasting count of removed empty answers. Read right after: 3,974 Nyaa marks and 45 of the adult tracker all wait for their one fresh look, 0 final yet; removed empty answers 0 so far (the daily tidy-up runs about 10:54). None of the three has done its first real work on live yet.
- **Last night's nightly run failed** (07:07, exit code 1): one rented machine for 10,962 episodes, time limit hit at 7,896 judged, nothing merged. Not rerun.
- **The re-judge of 2026-11-12** (8,023 episodes, $0.94): 3,677 answers changed, all stored. In the shows that were watched, 937 episodes gained a download and none lost one: One Piece 207-481 220 of 220; Detective Conan 374 of 415; Saiki K. 80 to 117; Lady Lady!! 21 of 21; Chibi Maruko-chan (1995) 30 to 230; Pokémon (1997) 151 to 187; Kanipan 3 to 31 and its sequel 0 to 21. Not fixed: One Piece 1161-1180 (0 of 20).
- **Release lists were slow** on the version before this one (1.1 to 1.7 seconds each). This version carries the fix (a list judged by an older matcher is made again once in the background). Read on 13 Nov at 05:00 with no viewers on the server: the stored list of 12 episodes arrived in 0.11 to 0.31 s each; the ordered list existed for 2 of the 12 (0.14 and 0.16 s) and was "no such file" for 10. The slow case itself (the server judging rows for a viewer's own settings) has NOT been measured on this version.
- **Freezes on this version (read 13 Nov 05:00):** 9 freezes of 1.1 to 2.5 s in the 5.5 hours after the start. 8 of the 9 fall within 45 seconds after a five-minute clock mark. The goal "no freeze of a second or more" is not met. A side-by-side probe on 13 Nov (05:20 to 06:11) showed the separate file-serving container, which runs none of our code, going slow at the same moments at 5 of 11 five-minute marks and never between them: the machine is slowed for about a second after five-minute marks; it is not the server's code (open work 3.11). The daily rebuild in small pieces ran once (05:59, longest piece 79 ms, no freeze beside it).
- **Episodes without a current ready-made list (read 13 Nov 05:00):** 26,650 by the server's count.
- **Nightly work on the server:** the re-judge at 04:04 and the backup (last backup 13 Nov 04:37). The nightly job's account name reads a5 since the deploy of 08:31 (it was never a server setting: the default in the server's own files was changed).

## Both repos

- Each holds only `master`, on this PC and on GitHub (read 23:27). Worktrees: the app's main checkout and the installer's build folder `D:/Projekty/shiru-e45`; the server's main checkout and the own folders of two stopped chats.
- Work kept outside the main line: eleven bundle files in `D:/Projekty/Shiru/.local/parked-work/` (its README says what each is).
- Every chat was stopped on 2026-11-12 between 22:37 and 23:27; each left a note of what it had open (`.local/coordinator-audit-2026-11-12/parked/`), which `04-open-work.md` gathers.
- Rented machines: every chat reported none left on accounts 4, 5 and 6 (their reports; not listed again for this page).

## Left on disk, not part of either repo
- Three old folders under `D:/Projekty/Shiru/.claude/worktrees/` (`nontv-reprobe`, `online-lobby-1110`, `ui-release-index-6e6d27`) and an empty `D:/Projekty/ari-r28`.
- `D:/Projekty/Shiru-benchmark-seeder-proof` (old data).
- 62 checkpoint references in the app repo made by other tools on 4 November.
