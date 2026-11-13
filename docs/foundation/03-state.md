# Where things stand

Written 2026-11-12 at 23:28 from what was read at that moment (the commit history of both repos, the live server's status page, the files on disk). It is rewritten whenever the main line or the live server changes; a line that is older than the last change is wrong and gets fixed, not trusted.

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

- **Live is the main line's last code change:** commit `c2e76fbe` (the main line is three commits ahead since 13 Nov 07:04, at `a7abf188`: a pointer to this folder in the server repo's `CLAUDE.md`, and the status page's lasting count of removed empty answers, checked with 1,395 tests passed and 138 container checks; not deployed yet), deployed 2026-11-12 at 23:22, running since 23:28:28. It first started at 23:26:49 and was stopped in an orderly way 85 seconds later, then started again by itself; the cause is NOT known (the deploy's own log says "Finished"; while starting, the server answers "not ready" to the health check for about 70 seconds). It has stayed up since (read 13 Nov 05:00: no second restart). Its check before the deploy: full suite 1,391 passed, 0 failed, 18 skipped; container test 138 passed, 0 failed.
- **The matcher version on it** (the part that decides which download is the right episode) is the one of 2026-11-12 (`308d89c8`). Its own check, run after it went live, FAILED. It has four known faults: it refuses packs named after their season for One Piece, Saint Seiya, Fist of the North Star, Hamtaro, Yo-kai Watch and Space Brothers; it refuses a correct Bofuri 2 download; it no longer proves a correct Hamefura download; it refuses two packs (Zom 100, Fullmetal Alchemist Brotherhood). In a replay of all 8,133 episodes of the season-rule shows it still delivered as many episodes as the fix would (reported by the matcher chat, not re-measured).
- **Protection while that version is live:** a hold list of 1,558 episodes that have a download today (those shows plus Bofuri 2 and Hamefura): the server does not re-judge them, neither in the nightly run nor on its own. The hold ends by itself when another matcher version replaces this one. Seen working on 13 Nov in the nightly run's plan: 1,558 held, 1,353 of them due and left out.
- **The fix** for three of the four faults is built and not shipped: `.local/parked-work/server-matcher-fix-version.bundle`. Its last proof and its server check were not run.
- **The re-judge of 2026-11-12** (8,023 episodes, $0.94): 3,677 answers changed, all stored. In the shows that were watched, 937 episodes gained a download and none lost one: One Piece 207-481 220 of 220; Detective Conan 374 of 415; Saiki K. 80 to 117; Lady Lady!! 21 of 21; Chibi Maruko-chan (1995) 30 to 230; Pokémon (1997) 151 to 187; Kanipan 3 to 31 and its sequel 0 to 21. Not fixed: One Piece 1161-1180 (0 of 20).
- **Release lists were slow** on the version before this one (1.1 to 1.7 seconds each). This version carries the fix (a list judged by an older matcher is made again once in the background). Read on 13 Nov at 05:00 with no viewers on the server: the stored list of 12 episodes arrived in 0.11 to 0.31 s each; the ordered list existed for 2 of the 12 (0.14 and 0.16 s) and was "no such file" for 10. The slow case itself (the server judging rows for a viewer's own settings) has NOT been measured on this version.
- **Freezes on this version (read 13 Nov 05:00):** 9 freezes of 1.1 to 2.5 s in the 5.5 hours after the start. 8 of the 9 fall within 45 seconds after a five-minute clock mark. The goal "no freeze of a second or more" is not met. A side-by-side probe on 13 Nov (05:20 to 06:11) showed the separate file-serving container, which runs none of our code, going slow at the same moments at 5 of 11 five-minute marks and never between them: the machine is slowed for about a second after five-minute marks; it is not the server's code (open work 3.11). The daily rebuild in small pieces ran once (05:59, longest piece 79 ms, no freeze beside it).
- **Episodes without a current ready-made list (read 13 Nov 05:00):** 26,650 by the server's count.
- **Nightly work on the server:** the re-judge at 04:04 and the backup. The account name the nightly job carries in the server's settings still says "account 4"; it rents on the key that is in place (seen working on 2026-11-12).

## Both repos

- Each holds only `master`, on this PC and on GitHub (read 23:27). Worktrees: the app's main checkout and the installer's build folder `D:/Projekty/shiru-e45`; the server's main checkout and the own folders of two stopped chats.
- Work kept outside the main line: eleven bundle files in `D:/Projekty/Shiru/.local/parked-work/` (its README says what each is).
- Every chat was stopped on 2026-11-12 between 22:37 and 23:27; each left a note of what it had open (`.local/coordinator-audit-2026-11-12/parked/`), which `04-open-work.md` gathers.
- Rented machines: every chat reported none left on accounts 4, 5 and 6 (their reports; not listed again for this page).

## Left on disk, not part of either repo
- Three old folders under `D:/Projekty/Shiru/.claude/worktrees/` (`nontv-reprobe`, `online-lobby-1110`, `ui-release-index-6e6d27`) and an empty `D:/Projekty/ari-r28`.
- `D:/Projekty/Shiru-benchmark-seeder-proof` (old data).
- 62 checkpoint references in the app repo made by other tools on 4 November.
