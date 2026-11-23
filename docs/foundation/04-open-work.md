# 04. All open work, one list

**How this page is arranged (since 13 Nov 2026 evening, your order to make it and the weekend list equal).** The open items stand under the same tasks as the weekend list, in its three sections and in its order: A. To build; B. To build after your answer; C. To read or measure; then D, the set-up before the weekend, which is not weekend work, and E, new work found during the weekend that waits for your pick. Each item keeps its text word for word and ends with the part it stood in before, like "[was part 3a: broken today]"; the old parts' headings and notes are in "What stood around the items in the old parts" below.
`autopilot/weekend-list.md` shows the same tasks in the same order (with each question of section B in short); `python docs/foundation/autopilot/tools/registry_sync.py check` proves that the two agree, and `check.py` runs it.

Written 2026-11-12 23:44 (your local time), after everything was stopped on 12 Nov 2026 and both repos were cleaned down to their main line only.

**Completed items are moved out of this list into `08-completed.md`** (your order of 13 Nov, R378), each with its text unchanged and the reason and proof of its move; on 13 Nov 2026 evening 47 items moved there, on 14–15 Nov 19 more moved, and on 23 Nov 2026 359 completed/closed weekend and setup items moved there (48 items remain open across 31 tasks and 13 Section D post-weekend rollout/cleanup items).

**What this file is.** Every piece of open work that any stopped session, any audit of 10-12 Nov, the shared open list or the coordinator's last log entries left open, merged into one list in plain words. The same item appears in several sources; here it appears once, with all its sources named. Nothing was started, changed or judged while writing it: every state below is what the sources say, not something read from the code or seen in the app.

**The rule (your words of 13 Nov).** "work to make the app 100% in line with the @docs/foundation/02-decisions.md" and "first keep working on things that you have no unclearness about them and they dont need to be made more preciscse and wait for my input and then we will do everything that still neds my input". So: clear work is done, one item at a time in each of the two repos; what needs your word waits in the list below and is not decided for you.

**EVERYTHING IS STOPPED since 13 Nov 15:23, on your order.** Nothing below is in work; the items tagged "was part 9" say where each thing stands and what was left to end by itself. The lines that follow are as they stood when work stopped.

**In work when it stopped.** Rewritten 13 Nov 12:52 after your answers of about 12:40 (they are section 14 of `02-decisions.md`, R333 to R352). Each chat has one brief in `.local/coordinator-audit-2026-11-13/` and works one piece at a time; each piece is merged the moment it is handed over and passes its checks (R336).
- **Server, live (five deploys on 13 Nov):** the matcher's next version since 14:06:23 and, since 14:34:39, "not found means gone" in its simple form (R341) and the nightly plan stopping at a finished show's own count. A hand-started run of everything due (12,568 episodes, the new version's list first) runs since 14:41:07; its results are read when its merge is through. In the coordinator's check, not deployed: the file-list repair (your "so fix it"); it is deployed after that run has finished its work on the server, just after a ten-minute mark. Details: `03-state.md`.
- **The hand-started re-judge of 09:00 to 10:40** (20,488 episodes, all judged and merged, $2.41, 5,805 answers changed): the server was still taking in the changed answers at 12:40 (28,290 of about 28,719). Read on the live server at 12:50: One Piece 1161-1180 delivers 9 of 20 (0 this morning, 2 at 11:30); One Piece 207-481 275 of 275; Bofuri 2 12 of 12; Zom 100, Fullmetal Alchemist Brotherhood and Hamefura unchanged and whole. [CORRECTED 13 Nov afternoon: iDOLM@STER Cinderella Girls 2nd Season 12 delivers the RIGHT file ("[Doki] ... - 25"); only the answer's label names another release (item 8.26). Beyblade 1 was judged again twice (12 Nov evening, 13 Nov morning) and no better download could be proven; it serves a download of the right film.] Airing shows with releases seen and none of their last three episodes delivered: 16 (17 at 06:30; One Piece left the list).
- **Matcher chat:** the next version was handed over at 13:03 (the server's full check passed on it at 12:53: 0 right rows lost against the fix version, nothing newly accepted that is wrong). LIVE since 13 Nov 14:06:23 (the coordinator's check passed: whole suite 1,449 of 1,468, 0 failed; container test 138 passed; healthy 14:07:37, one start). Nothing has been judged by it yet; its list of 252 lines to judge again is next. What it brings, from replays: One Piece 423-457 back on the curated Season 13 pack; JoJo Steel Ball Run 2nd & 3rd STAGE 1-7; 60 once-delivered episodes (Anpanman specials 25, Kono Aozora ni Yakusoku wo 13, Cyborg 009 12, Dou Po Cangqiong 5 and others). One episode loses its download, named: Youkai Watch 201, whose only copy has 0 seeders on Nyaa (read 12:35), so "no working download" is the truer answer. **JoJo and LuluttoLilly Part 2 will not deliver on the day of the deploy:** they need the air dates the server writes once a day, next at about 05:24 on 14 Nov; nothing is placed on the server by hand. Not repaired by this version, by name: Chibi Godzilla Season 4; Hamefura 1-12 and 28 One Piece episodes (518-572, kept by a hold of 40); the later-season cases (PriPara 2nd and 3rd Season, Maarui Kanojo 2nd Season, Oshiri Tantei 2, Dou Po Cangqiong: Nian Fan 4); Holo no Graffiti's 7 episodes (name step repaired, delivery still unproven). After it: the fake-name protections (R335), the cases for the seeder line (R350), the too-big-to-prove curated release. **The table by name of every matcher fault is made (13 Nov 13:06, 40 rows, with a live read of 155 episodes): `D:/Projekty/anime-release-index/.local/matcher/fault-table-1113.md`.** It corrects three lines written here earlier: One Piece 436 and 437 and Onipan! 2-5 are lost rows of the check only; as episodes they deliver on the live server today (One Piece from the Season 13 pack under the hold, Onipan! 12 of 12). Of the 83 held One Piece episodes the next version lifts 55 and keeps 28 held. Still not fixed in any version, by name: Chibi Godzilla Season 4 (0 of the 5 episodes read), Holo no Graffiti 7, 8, 13, 15, 18, 60, 73 (reason read 13 Nov: the right file is selected in the right pack each time and then left unproven, because the packs' names list scattered numbers and the check does not take a file's number as the show's own numbering in such a pack; a rule for it is a lead for the version after, not built), Hamefura first season (held, delivers), the later-season cases, a curated download with many files judged as one episode, and iDOLM@STER Cinderella Girls 2nd Season 12, which the live version repairs but which has not been judged again.
- **Server chat, in this order:** (1) DONE as a read (13 Nov 12:59, counted on the server's files): **nothing fetches the file lists an answer made by the nightly run waits for.** The fetch queue works only the list written beside the 9 Nov data build, which is finished; an episode aired more than 14 days ago is otherwise fetched for only when the server judges it itself (a new upload, seeders appearing, a viewer asking). So the 11 One Piece episodes were judged "no file list" three nights in a row and nothing fetched; the 9 that deliver got their lists today one by one when the server judged them itself. In the same state: 2,000 episodes in 510 shows, with 3,409 downloads never asked for; among airing shows 139 episodes in 5 shows (Tunshi Xingkong 4 77, Meitantei Conan 35, Zhe Tian 15, ONE PIECE 11, one of the hidden test set 1). Episodes aired in the last 14 days in this state: 0. A new upload gets its list within 24 minutes for half of 148 measured, within a day for 123, the slowest after 109 hours. The repair, ruled 13:06, to be built as one piece after (2): each night's merge hands what its answers wait for to the fetch queue, and the queue goes by newest air date across all shows (today it goes by popularity, which is against R330); (2) "not found means gone" in the simple form you asked for (R341); (3) the nightly plan stops at a finished show's own count; (4) how downloads become "stale" (R342, item 0 below holds what was read so far); (5) a place where the server only logs "wrong episode" reports (R346); (6) a report on the AniList data the server holds, for the app's second source (R333).
- **App chat:** on the main line since 13:56 and 14:50, each after the whole test, guards and attack tools: shorter words instead of wrapping (R343); autoplay off on a new install (R349); "Download episode N" working signed out (R348); one part deciding what a show gets by itself (R353); automatic downloads only for airing shows (R347). Seen by the app chat in built apps, not on a packaged app. In work now: a finished download's notice in the Inbox at once, and a file saved into the Library folder noticed without a restart. Then, in this order: one scoring of the Settings page as it is now by three reviewers; dates and the clock by the patterns you set by hand in Windows (R338); the last-used group as a setting with a wait you can set (R334); the UI Kit (R339); signed out: a local history and lists (R344); the Settings page on all tabs toward three 9s (R326, R345).
- **Freezes:** the load chat looks on the machine itself with a read-only recorder beside the outside probe (R340). Nothing on the machine is changed.
- **Six audits ordered by you at about 13:25 on 13 Nov:** all six have reported (13:42 to 14:00) and their findings are the items tagged "was part 8" in this list. A helper is verifying the 25 "not built" items and the six out-of-date goals one by one. What the audits put on your confirm page: the right-click menu's order, three rows of controls, the same release under torrents and Usenet, 10-bit and Dual audio points, the Anime Tosho aim, how much show data the server holds, and what "untrusted allowed by default" should mean.
- **Orders of 13:30 from your "will you fix it" replies.** Server chat, now first: the file lists nothing fetches ("so fix it"), with the outage refusals asked again and the Fate/stay night UBW release as a named case; then Beyblade 1 in the small named run of item 9.1 (no route exists to have one episode judged on request; iDOLM@STER Cinderella Girls 2nd Season 12 needs none: its file is right). Matcher chat, one next version, each change droppable: Chibi Godzilla Season 4; Holo no Graffiti's seven episodes; Hamefura first season; the later-season cases (the 327 episodes: the search asks the earlier title with the running number); a curated download with many files judged as one episode; the switch of the untrusted default. App chat, added: one catching-up path instead of two; a finished download's notice in the Inbox at once; a file saved into the Library folder noticed without a restart. Not ordered, because it cannot be reproduced: the cause of the one restart after the 12 Nov deploy (the four deploys since each started once; every deploy is watched for a second start).
- **Archived on your word at 13:31:** eight finished chats (five audits, the worktree clean-up, "Top band to 100%", "Code reduction"). Where their findings are: `.local/final-decisions-audit-2026-11-11/`, `.local/half-built-audit-2026-11-12/hb-findings.md`, `.local/owner-was-right-audit-2026-11-12/owr-cases.md` (its three rules are clauses of handbook 01 rules 2.5, 3.2 and 3.3 since 14 Nov, R416), `.local/untrusted-security-audit-2026-11-11/security-audit.md`, `.local/owner-rules-audit-2026-11-12/ora-audit.md` (its states are the decisions page), `.local/worktree-cleanup-2026-11-12/`, the server repo's `.local/top-band-100/` (item 5.11), `.local/code-reduction/` (its kept work is in bundle files, part 4). Not archived: "Server limit test" (you pinned it), "Single server API traffic optimization" (stopped with open work: items 4.12 to 4.14), "Remove hook" (your own chat).
- **Closed today:** the cores setting (R313) cannot be switched on: on your machine the module answers "No such device" and the driver reads "none". The account name reads a5 on the live server since 08:34 (R317). The 536 empty answers are removed (R315; none had a download). The first real automatic download was watched to the finished file (R310). The pictures owed to you are made (44; they move into the UI Kit under R339). The read of the 64 unclear rules is finished: 11 remain unclear and are named in the counts of `02-decisions.md`.

**Next, in this order (all clear).**
0. [CHECKED 13 Nov in the stopped state: the numbers and the ruling in this item are of the morning and are REPLACED. Stale now: 1,002 rows, 174 downloads, 930 episodes, 143 shows; 941 of them went stale on 7 Nov, not on 9 Nov. Your word of the afternoon (R356): no delivered release may drop out, so every one is to be found again or given a reason a person would accept: item 9.25.] Server, read-only first: why the search stopped finding 1,026 of the 1,123 "Stale" downloads on 9 Nov (R294; they are of value: the only download for 100 episodes of 43 shows). Corrected 13 Nov 07:33 after reading the app: simply listing them without the tag would change nothing a viewer gets. Automatic downloads take only what the server's answer delivers, and the answer only sees what the search returns; the release window already shows a stale download as an ordinary row once its site confirmed it. So the real fix is either to repair the search, or to offer once-delivered downloads to the search again (through the matcher's full check); which one is ruled on the read's data. **First data, read on the server on 13 Nov 08:13 (nothing built):** in the release window 1,112 of the 1,123 are already ordinary rows today, and all 100 only-download episodes have such a row; what is missing is only the automatic download. Only 36 of the 1,123 carry a receipt of an approved matcher version (1,087 were delivered by older versions no longer on the approved list), so "list those with an approved receipt" would have helped 1 of the 100 episodes. The server's search store knows every one of them; nothing is missing from the data. By the shape of their names: 717 rows are packs or files whose name does not carry the episode number, 341 are packs named with a number range, 63 carry the number. Corrected at 08:25 after reading the matcher's own question builder: "a pack without a number cannot be returned" was too simple. For one episode the matcher asks a ladder of questions, and one of them is the titles alone, for packs that carry no episode number; that question is cut at the 75 newest rows of a title. So: 360 rows stand past the 75th newest row for their title and are cut off there; 352 stand inside the 75 and are not explained by any search gap, most likely because the ladder stops once an earlier question delivered (1,023 of the 1,123 sit beside a delivery); and the 100 only-download episodes are the real cases, where the whole ladder ran and found nothing (36 past the 75th row, 18 inside it, 46 matching none of the show's names as a phrase). Packs with a number range may come back by themselves, because the rule that adds them went live on 12 Nov. **The real matcher traced on five named episodes (13 Nov 08:47, one rented machine, $0.014, the version that is live):** there is no single cause. MISSION-E 10 finds its once-delivered pack again and delivers it; Chibi Maruko-chan 21 delivers with another download of the same group; CONCEPTION 1 finds the old pack and refuses it as the wrong episode while delivering another: so three of five need nothing from us or are a matter of judging, not searching. Two get nothing, and both of their downloads are filed under Nyaa's "Raw" category (an Anpanman special in a 31 GB pack named only "Sore Ike! Anpanman", and Doraemon (2005) 126): the matcher asks its numbered questions in the English-translated category only, and what it asks over all categories has no episode number and is cut at 75 rows. Of the 100 only-download rows 26 are Raw, 52 English-translated, 1 other, 21 could not be matched to a category. Five examples do not carry a ruling, so the same trace is running over all 1,051 episodes that have a stale download (one rented machine, about $0.15). **The count over all 1,051 episodes (13 Nov 09:04, the real matcher on one rented machine, $0.086), and the ruling:** 974 of them deliver under the version that is live, 77 deliver nothing. Of the 1,123 stale rows, 171 are delivered again by themselves at their next judgement; 875 sit beside another delivered download (555 are found and not taken for ordinary reasons, 320 are not found by the search); 77 are an episode's only download and still get nothing. Of the 100 only-download episodes, 23 get a download again with no change of ours (MISSION-E 1-11 among them). The 77 that do not: 43 the search does not return (26 of them Sore Ike! Anpanman specials in one pack filed under Nyaa's "Raw" category, Chibi Maruko-chan 6, Doraemon (2005) 126, and single episodes of seven more shows), 17 found and refused as the wrong episode (Cyborg 009 1-8 and 10-13, Dou Po Cangqiong 6-9 and 12), 17 found and refused as "released before the show aired" (Kono Aozora ni Yakusoku wo 1-13, a 2007 show's DVD pack, which reads like a fault). **Ruled:** offering once-delivered downloads to the search again is NOT built (it would be a special path for 43 episodes, most of which one search change covers). The matcher's next version gets the one named gap, asking by episode number in the "Raw" category when nothing else was found, and reads the three refused shows as named cases. The status page will count episodes whose only download is a stale one, to watch it go down. Still open: 23 not-found only-download rows that are not Raw and have no explanation yet. This replaces what stands before it; a trace of the real judge on five named episodes (MISSION-E 10, Chibi Maruko-chan 21, an Anpanman special, CONCEPTION 1, Doraemon (2005) 126) runs on a rented machine to make it a finding. File: `.local/held-replay/r294-stale-20261113-0630.json`.
1. [DONE for the account name: a5 on the live server since 13 Nov 08:34.] Still open: the 77 approvals re-marked (R303).
3. The matcher: releases that keep counting from an earlier season, part or stage are read as the wrong episode. It leaves three airing shows without any new episode today: JoJo Steel Ball Run 2nd and 3rd stage, Mahou no Shimai LuluttoLilly Part 2, Chibi Godzilla Season 4 (found 13 Nov; item 3.6a). Then the next matcher version, piece by piece through the server's full check: the oversized curated download (R279), the Pokémon packs (R297), the fake-name protections that R306 waits for.
4. [DONE 13 Nov: one real automatic download watched to the finished file, 90 seconds; the 44 pictures made.]
6. The rules marked BROKEN, PARTLY and NOT BUILT, in the order of that page.
7. From the read of the unclear rules on 13 Nov (two helpers, code only), clear faults against your own words:
   - Matcher and ranking, each through the server's full check, after the fix version and JoJo: a resolution picked by hand shows only that resolution (R286, with the app telling the server it was a hand pick); with Usenet on, its posts compete as equals with torrents (R290); a curated best with 1 or 2 seeders gives way to a healthy download (R309); a size preference that curated downloads do not override (R279, R239, R269); the last-used group only preferred on every path (R280, today held when you changed any pick setting); the server skips unreleased and cancelled shows by their state (R242); a group counts as fansub only for shows it subbed (R238); MKV before MP4 in the window too (R266); romaji before mapping titles (R285); crossed-out fansub groups dropped (R272); a row the automatic pick would skip carries a mark (R241). Also server work, found 13 Nov: the server's answer does not say when its pick is in another language or raw, so the app cannot say it in the notice (R244); the pick itself must carry that.
   - [DONE, on the main line since 13 Nov 09:34, seen on the packaged app; "Episode" is now changed again by R343: short where it does not fit.] App, second batch: a pack's row says that only the episode is downloaded (R264); "Episode" instead of "Ep" on poster marks, delay banners and the week schedule (R255); a highlight on Library shows that have downloads (R254); a Settings row that shows the dangerous-file check as always on (R250); the release window's quality menu gets its missing 2160p entry (found 13 Nov: with the setting on 2160p the button reads "Any"). Added 13 Nov: the Library does not count or keep listing a file in the "Folder for Automatic Downloads" when that folder is set to another one than the Download Location (seen as "Library: 0 B" beside a finished 391 MB file).
   - Needs a running app, a look of its own: no two labels saying the same thing and every button answering visibly (R7); every pop-up, warning and error of the first minute on a fresh profile (R174).

**[ANSWERED 14 Nov 18:21: you answered all 104 choices of the page (export `.local/foundation-choices/answers-2026-11-14-1821.json`). Your answers are section 15 of `02-decisions.md` (R419 to R499) and lines marked "Confirmed 2026-11-14 18:21" on older decisions. Every task they answered left section B: to build (A), to read or measure (C), the coordinator's steps (D), or `08-completed.md`. The waiting list below is kept as it stood.]**

**Waiting for your input (nothing here is being decided for you).** Rewritten 13 Nov 12:52. All of it is on one page with every example and a JSON export: `.local/foundation-choices/choices-2.html`.
- The original author's date lines (you asked to see them; R337). There are five, in four files' lines, and they always read in one English order, whatever Windows says: (1) a show's page, the note on an episode that has not aired and has an air time: "will be released on November 14th" (`EpisodeList.svelte` 265); (2) the same note when only the start month is known: "will be released in November 2026" (same line); (3) a show's page, episode rows of a show that has not started, where the air date would stand: "November 2026" (`EpisodeList.svelte` 434 and 450); (4) the update window, the date of the new version: "November 14, 2026" (`UpdateModal.svelte` 177); (5) Settings, Changelog, the date beside each version: "Nov 14, 2026" (`ChangelogTab.svelte` 25). Follow your Windows patterns like our own lines, or leave his lines?
- R319, the update check: a hash alone catches a damaged download; it does not catch a swapped one, because the file and its hash come from the same GitHub release page, so whoever can replace the file there (someone who got into the GitHub account, or a leaked access token) replaces the hash with it. The free key closes that: the note is signed on your PC and the app refuses a note that is not. Hash alone, or the free key (one command from you)?
- R299, the original author's glows: there are four, not three (the fourth is the favourite heart on the big banner and on a show's page). All four are left; say if the heart was not meant.
- Seven places where the code and your words differ (you asked "what in detail"; each is on the page with what the app does today and what each answer would change):
  - R260 (your words of August): the head of the release list always shows Erai-raws and SubsPlease and one of ASW or EMBER. Today the head is picked by what a row offers (most languages; a small size; found nowhere else), which follows your words of 2 Nov; those three groups are usually there, not always. Fixed names, or by what they offer?
  - R232 ("do not straight up reject not-preffered groups just demote them"): Settings, Download choice has "Group Order" with the choices "All equal" and "One after another" ("Shiru waits for the first group, then also accepts the second, and so on", with "Wait Per Group"); under "One after another" a group you did not list is refused for automatic downloads. Remove that choice, or keep it as a deliberate strict mode?
  - R252 (click gestures can be set): the settings for what the clicks on a card do were removed on 10 Nov with the superficial settings. Bring them back, or drop that half of the rule?
  - R257 (nothing about dubs on Seasonal Home): with "Prefer Dubs" on, a poster shows the dub's delay instead of the subtitled episode's. Remove it, or allowed for viewers who chose dubs?
  - R256: every card fades in when it loads (ours). Keep, or remove?
  - R274: the headline number should be counted over the 10,000 most popular MyAnimeList entries of every kind. The nightly scoreboard counts by AniList popularity and leaves music videos out. Rebuild it your way, or is today's count good enough?
  - R273 and R172: the rule names Anime Tosho's mirror of Nyaa, which nothing asks any more; and the Japanese TV listing site is read from each viewer's PC directly, not through the server's proxies. Bring the code in line with the words, or the words in line with the code?
- R326, the Settings page: (i) three reviewers say the tab names "Client" and "Seasonal" (two also "Extensions") do not say what is inside: rename or keep? (ii) card titles are written three ways ("Download choice" and "Fix the search"; "Preferred Resolution"; "Sections And Order"): one way for the whole page, and which? (iii) the three readings the work runs on ("9" is 9 of 10; three fresh AI reviewers count, reported as model-judged; they read code, pictures and a read-out, they do not click).
- R350, "9 seeders untrusted before 1 seeder trusted: yes": where exactly is the line? The cases are on the page since 13 Nov 13:17 (76 episodes on 9 shows in three replays; only BLUE DRAGON 1-9 is proven to be the right download; a line at 3 touches 76, at 5 touches 52, at 10 touches 5). Also there: Dirty Pair: Flight 005, where the trusted download has 4 seeders, so no such line covers it. File: `D:/Projekty/anime-release-index/.local/matcher/trusted-low-cases-1113.txt`.
- Untrusted downloads by default (R335), corrected 13 Nov 13:20: the two fake-name protections are already in the live matcher version (since 12 Nov), not parked as written before. Left: the audit's tools run once against the running server, then the switch of the default in the server and the app together, with a comparison naming every show whose download changes. Being ordered now; nothing here needs your word, it is listed so you know what "allowed by default" will not protect against: a look-alike name, a known group whose uploads carry no trusted flag, a Usenet post under a trusted name, a group on your own trusted list, a fake still up after 14 days. [CORRECTED: it DOES need your word. The measurement of 14:22 showed the plain switch changes 936 episodes, 201 of them towards fewer seeders; what "allowed by default" should mean is question A4 on your confirm page.]
- Fate/stay night UBW's curated 190 GiB release (your "why does it sit in possibly inaccurate"), read 13 Nov 13:20: it is not a size limit. The server has no file list for it (Anime Tosho lists the torrent but did not process one this big, and the server stored no torrent file), so no file could be selected; "too big to prove" is only the label an unproven download over the size band gets. Same family as the file lists nothing fetches (server chat, item 1). [Added 14:00: the server's release store now holds a file list for it (10.6 kB, from a later listing); whether that list is enough to prove episode 1 was not measured. It was never asked for because the episode delivers another download.]
- R347, "only airing shows that are not yet watched": built as "automatic downloads go back by themselves only for airing shows, over their unwatched episodes; a finished show on Watching gets nothing by itself". Say if you meant something else.
- R39, "Archive finished chats: yes": eight finished audit chats of 12 Nov can be archived (named on the page; none has a notes folder; archiving can be undone). The app only lets a chat archive what you agreed to by name. [DONE: archived on your word at 13:31, and four more at about 13:42 (both coverage chats, the registry audit, the app-tests audit). The app-tests audit of 11 Nov was not checked against today's guards.]
- Your machine: the two files in `/etc/cron.hourly` named "free" and "fstrim" do not run today (not marked as runnable). If ever made runnable, "free" would empty the machine's file cache every hour. Leave or delete: yours.

**Counts.** 271 items in parts 1 to 7, as written on 12 Nov (their marks are behind: item 8.1), and 78 items in part 8, added 13 Nov from the audits and the afternoon. Recounted by script on 13 Nov 2026 evening: the page held 417 items (39 + 50 + 37 + 20 + 83 + 27 + 25 + 78 + 58), not 412 as the table read: part 3 has 37, because its five lettered items 3.6a to 3.6e were not counted. 47 were then moved to `08-completed.md` (part 1: 33, part 2: 1, part 3: 3, part 5: 2, part 7: 1, part 8: 6, part 9: 1), so 417 - 47 = 370 are open, as the table says now.

**The sections (counted by script from the weekend list and this page, 13 Nov 2026 evening).** A task is one item of the weekend list; a registry item covered by more than one task is counted once, under the first of them in section order.

| Section | Tasks | Registry items |
|---|---|---|
| A. To build | 2 | 5 |
| B. To build after your answer | 0 | 0 |
| C. To read or measure | 29 | 30 |
| D. Set-up before the weekend, not weekend work | - | 13 |
| E. Found during the weekend, waiting for your pick | - | 0 |
| All | 31 (2 + 0 + 29) | 48 (5 + 0 + 30 + 13) |

**From the old parts to the sections** (registry items; each old part's count = A + B + C + D):

| Old part | Items | A | B | C | D |
|---|---|---|---|---|---|
| 1 (questions waiting for you) | 0 | 0 | 0 | 0 | 0 |
| 2 (on the main line, not seen working) | 2 | 0 | 0 | 2 | 0 |
| 3 (broken today) | 2 | 0 | 0 | 0 | 2 |
| 4 (built, not on the main line) | 2 | 0 | 0 | 0 | 2 |
| 5 (planned, not built) | 5 | 0 | 0 | 1 | 4 |
| 6 (measurement never made) | 0 | 0 | 0 | 0 | 0 |
| 7 (state not known) | 0 | 0 | 0 | 0 | 0 |
| 8 (from the audits of 13 Nov) | 6 | 4 | 0 | 1 | 1 |
| 9 (where work stopped on 13 Nov) | 4 | 1 | 0 | 0 | 3 |
| 10 (named on 14 Nov) | 27 | 0 | 0 | 26 | 1 |
| All | 48 | 5 | 0 | 30 | 13 |

**One late change to know before reading.** The coordinator's log, written at 23:21, says the server's newest main line was not yet switched on. The open list's newest line, written after it, says it was switched on at 23:26 and that the server then restarted once by itself (items 2.1 and 3.8). This file follows the later source. Nothing that went live at 23:26 has been read since.

**How to read an item.** `- **number and plain name** — state and what is left. Size. Depends on. Sources.`
- Size: small = under an hour, medium = hours, large = a day or more. A size comes from the source when it names one; "(my estimate)" marks a size guessed from the description; otherwise "not known".
- "Depends on" names other items by their number.
- Times are your local time. Numbers are the sources' own measurements of 10-12 Nov; none was measured again for this file.
- The tag at the end of an item line, like "[was part 3a: broken today]", names the part and its lettered section the item stood in until 13 Nov 2026 evening.

**Words used.**
- The main line: the one kept version of the app's code, and the one of the server's code. Everything else was removed on 12 Nov.
- Live, running: what the server on the internet runs now. A deploy: switching the server to the newest main line.
- The matcher: the part of the server that decides which download is the right copy of an episode. A matcher version: one fixed state of it.
- To judge an episode: the server decides, for one episode, which download is delivered. The re-judge: doing that again for many episodes; the nightly job does it every night at 04:04 on rented machines.
- A pack: one download that holds many episodes. A list: the ready-made list of downloads for one episode that the release window shows.
- Seeders: people sharing a download. Trusted: marked as trusted by the tracker. Curated: listed by SeaDex as the best or an alternative copy.
- A look: starting the built app and watching the thing happen. A replay: running recorded episodes through a version again and comparing the answers. The server's full check: the test every server version must pass before a deploy; for a matcher version it compares its answers with a reviewed list.
- A batch (app) and a round (server): one group of changes merged and pushed together on 12 Nov. Batch 29 is the last one, pushed at 23:15.
- The hold: a list of delivered episodes the server must not judge again until the matcher's fix is live.

**What the pointers in "Sources" mean.**
- `parked/<name> N`: block N of that session's parking note, in the app repo under `.local/coordinator-audit-2026-11-12/parked/`.
- `open list N`: line N of the shared open list `C:/Users/4Lajf/.claude/open-items.md`. On the other PC: its copy frozen on 13 Nov, `.local/old-open-list/open-items-2026-11-13.md` in the app repo, read-only (look numbers up there; nothing is written to it).
- `HBnn`, `half-built audit`: `.local/half-built-audit-2026-11-12/hb-findings.md`.
- `rules audit Rnnn`: `.local/owner-rules-audit-2026-11-12/ora-audit.md`.
- `nothing-final audit Sn`: `.local/final-decisions-audit-2026-11-11/` (closing table and server cases).
- `security audit`, `server-fix-requests`: `.local/untrusted-security-audit-2026-11-11/`.
- `app audit 10 Nov (...)`: `.local/app-audit-2026-11-10/`.
- `decisions log 65n`: entries 651-654 of `.local/owner-proxy-decisions-2026-11-07.md`.
- `bundle <file>`, `archive-decisions`, `parked-work README`: `.local/parked-work/` and `.local/coordinator-audit-2026-11-12/archive-decisions-2308.md`. The parking notes name old "refs/archive/..." references; those were deleted at 23:09 and the bundle files are what is left of them.

---

## A. To build: 2 tasks, 5 registry items

Clear work: built, checked and landed on the weekend line, one task at a time. Under each task: the registry items it covers.

### server-small-cleanups · The small clean-ups the over-engineering audit called clear

- **8.3 A one-time repair that runs at every server start** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] The repair of wrong "deleted" marks of 11 Nov reads all about 3,970 marks at each start and keeps a ten-minute timer. Remove it after reading whether any start since found anything. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.8 A daily job for a finished 187-item list** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] Asks 25 pages of the adult tracker a day for 187 downloads counted on 11 Nov; its own note says "about a week". Run it out, then remove. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.11 One fault window kept as a permanent mechanism** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] For the 4-hour empty-search fault of 12 Nov (768 episodes). Judge those again once, then remove it. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.14 Hold files of matcher versions that no longer run** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] The 12 Nov version's (1,558 lines) is unused today; the fix version's (95 lines) is in use until the next version is live. Delete each when its version is gone. Small. Server. [was part 8b: from the audits of 13 Nov]

### p9-9-29-wait-pass-build · A one-time pass over the 9 Nov answers that deliver and wait for a better download's file list (built, not run)

- **9.29 Episodes that deliver on an answer of 9 Nov and wait for a better download's file list** — The file-list repair (9.1) queues such a list only when the episode is judged again, which for an answer of 9 Nov can take up to 30 days (Fate/stay night UBW 1 is the named case). A one-time pass over the 9 Nov answers that deliver and wait would reach them all; it would read about 19,000 stored files once. Not counted, not built. Server. [was part 9g: where work stopped on 13 Nov]

## B. To build after your answer: 0 tasks, 0 registry items

Each task waits for a choice of yours and stays parked until you answer; its question is on `autopilot/weekend-list.md` and on the choices page. Empty since 14 Nov 18:21: you answered every choice on the page; each task it held moved to section A or C, to section D (the coordinator's steps), or to `08-completed.md` (dropped or answered with nothing left).

## C. To read or measure: 29 tasks, 30 registry items

Read, measured or prepared only; nothing lands in the code.

### p5-5-27-trickling-downloads · A download that only trickles is never given up: how often it happens

- **5.27 A download that only trickles is never given up** — A little data every 5 minutes keeps it alive, so "my resolution first" and "curated first" at 1-2 seeders can hang an episode. Left: count how often on the 329 affected episodes, then a rule. Size: not known. Depends on: nothing. Sources: parked/shiru-ui 3.6; open list 887. [was part 5b: planned, not built]

### p8-8-7-stale-carry-plan · A plan for the "stale" carry once the stale causes are repaired: which carried rows would stay and which would go

- **8.7 The "stale" carry beside your ruling R294** — A carry file, an hourly sweep, a count, a skip in the app. Simpler: carried rows are ordinary rows. After the stale causes are repaired (8d). Medium. Depends on: 9.25 (p9-9-25-stale-count). [was part 8b: from the audits of 13 Nov]

### p2-2-49-android-tv · Android and TV: every new screen with the arrow keys only and at a phone's width

**Answered 14 Nov 18:21:** U7 (R107): judged by that check when their time comes; Android is in the first release (R321).

- **2.49 Android: the same download hand-over as the desktop, every listener registered, automatic downloads not started or offered there (batch 29)** — Tested with the real Android bridge file on the PC; never run on a phone or an Android build. Size: not known. Depends on: Android being taken up. Sources: parked/code-reduction 10, 12; HB09; open list 1184, 1273. [was part 2c: on the main line, not seen working]

- **2.50 The app on Android and on a TV with a remote** — Never checked on a device (this PC has no Android tools; a build of 283 MB was made on a rented machine and never run). Known: Watch Together on Android shows a row of tabs with a single tab. Size: not known. Depends on: a device or an emulator. Sources: parked/shiru-ui 1.12; open list 722, 860; rules audit R107. [was part 2c: on the main line, not seen working]

### p10-10-38-packing-wait-uses-a-try · A packing re-run that ends "wait" uses up one of the packing tries, and two such pauses hold every full check until cleared

- **10.38 A packing re-run that ends "wait" uses a packing try** — A packing re-run whose result is "wait" counts as one of its tries, and two of those pauses hold all full checks until someone clears them. Read after the weekend, not weekend work (R501, R502). Where: boxq.py about lines 2247 and 2293-2304. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-39-replay-control-crash-counts · A replay whose control side (the earlier version) crashes twice is counted against the task, not against the machine

- **10.39 A replay whose control side crashes twice counts against the task** — When the control arm of a replay crashes twice, the failure is charged to the item being checked. Read after the weekend, not weekend work (R501, R502). Where: boxq.py about lines 841-849. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-40-wait-endings-not-swept · Jobs that end "wait" are neither cleaned away nor limited in number

- **10.40 Jobs that end "wait" are neither swept nor capped** — A job ending "wait" is left as it is: no sweep removes it and no cap limits how many there are. Read after the weekend, not weekend work (R501, R502). Where: boxq.py about line 1667. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-41-look-checkout-optional · Recording a look does not require the checkout it was made in (train.py record --kind look)

- **10.41 A look's --checkout is optional** — For a look, `train.py record` takes `--checkout` but does not require it, so a look can be recorded without saying which checkout was looked at. Read after the weekend, not weekend work (R501, R502). Where: train.py about line 1911. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-42-watcher-stop-coordinator-env · The watcher stops the worker chats with the coordinator's name in the environment, which can mark the coordinator's inbox as read

- **10.42 The watcher stops the workers with the coordinator's name in their environment** — When the watcher runs `chats.py stop --workers`, the environment can carry the coordinator's chat name, so that stop may mark lines of the coordinator's inbox as read before the coordinator saw them. Read after the weekend, not weekend work (R501, R502). Where: watcher.py about line 738 (stop_workers_if_needed) and chats.py inbox reading. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-43-restart-first-cause-only · The restart after a usage stop reads only the first cause of the stop, while the kit README says any cause

- **10.43 The restart reads only the stop's first cause** — restart.py lets a restart through a "heartbeat" stop by the flag's first cause only; the kit README (about line 239) says it looks at every cause. Read after the weekend, not weekend work (R501, R502). Where: restart.py about line 271 and the kit README about line 239. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-44-weekly-report-before-flag · At the weekly limit the report is written before the stop flag is set

- **10.44 The weekly-limit report is written before the stop flag** — When the weekly limit is reached, restart.py writes the weekly-stop report first and sets the stop flag after it, so the report does not show the stop. Read after the weekend, not weekend work (R501, R502). Where: restart.py about lines 393 and 401. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-45-monday-report-allow-list · The proposals for the allow-list are not in the Monday report

- **10.45 The allow-list proposals are missing from the Monday report** — Proposals to add commands to the allow-list made during the weekend do not appear in the Monday report. Read after the weekend, not weekend work (R501, R502). Where: report.py and where the proposals are written. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-46-missing-machine-image · No step says what to do when the rented machines' app image is missing

- **10.46 No step for building a missing app machine image** — Nothing in the kit says how to build the app's image for the rented machines when it is not there. Read after the weekend, not weekend work (R501, R502). Where: the kit README and boxq.py's app job set-up. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 1 (14 Nov), `.local/briefs/council-build-r2-seat1.md`. [part 10: named on 14 Nov]

### p10-10-47-pc-checkouts-never-removed · The fresh checkouts made for the Windows-only checks (state/train/pc/) are never removed during the weekend

- **10.47 The Windows-only checkouts are never removed during the weekend** — Each Windows-only check gets a fresh checkout under state/train/pc/, and none is removed while the weekend runs; at worst the disk fills and the watcher stops the work (nothing is lost; their size was not measured). The fix named by the reviewer: remove one once its place lands or leaves. Read after the weekend, not weekend work (R501, R502). Where: train.py where state/train/pc/<id>-<commit12> is made, and the disk used by that folder after the weekend. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 2 (14 Nov), `.local/briefs/council-build-r2-seat2.md`. [part 10: named on 14 Nov]

### p10-10-48-lasting-hold-rebuilds · A head whose full check ended on a lasting hold leaves after 2 hours, and the places behind it are rebuilt and checked again once

- **10.48 A head held on a lasting hold leaves after 2 hours and the places behind are checked again** — When the first place in the train waits on a full check that ended on a lasting hold, it leaves after 2 hours; the places behind it are rebuilt and checked once more (bounded and rare, by the reviewer's reading). Read after the weekend, not weekend work (R501, R502). Where: train.py, the head's wait limit and the rebuild of the places behind. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 2 (14 Nov), `.local/briefs/council-build-r2-seat2.md`. [part 10: named on 14 Nov]

### p10-10-49-hooks-pycache-ignore · The folder tools/hooks/__pycache__/ is not in the ignore list

- **10.49 tools/hooks/__pycache__/ is not in .gitignore** — Python leaves a __pycache__ folder under the kit's tools/hooks/, and .gitignore does not name it (the packing already leaves it out; cosmetic). Read after the weekend, not weekend work (R501, R502). Where: .gitignore and docs/foundation/autopilot/tools/hooks/. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 2 (14 Nov), `.local/briefs/council-build-r2-seat2.md`. [part 10: named on 14 Nov]

### p10-10-50-replay-comparison-never-live · The replay and the comparison have never run for real through the job queue and the train

- **10.50 The replay and the comparison have never run live through the queue and the train** — The first matcher place of the weekend is their first real run; a wrong call there stalls the place and lands nothing. Read after the weekend, not weekend work (R501, R502). Where: the weekend's job queue log for the first matcher place. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 3 (14 Nov), `.local/briefs/council-build-r2-seat3.md`. [part 10: named on 14 Nov]

### p10-10-51-handback-no-commits-named · An item handed back from a worker that died does not say that its commits are kept in refs/train/<item>

- **10.51 A handed-back item does not name its kept commits** — When a dead worker's item is handed back, the line says nothing about the commits the train keeps in refs/train/<item>, so the next worker may start over. Read after the weekend, not weekend work (R501, R502). Where: train.py and chats.py where a dead worker's item is handed back. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 3 (14 Nov), `.local/briefs/council-build-r2-seat3.md`. [part 10: named on 14 Nov]

### p10-10-52-exceptions-entry-not-tied · An entry in the self-test exceptions is not tied to the item that wrote it

- **10.52 An exceptions entry is not tied to its item** — A forged entry in the exceptions is not checked against its item; it can only excuse a test that passes, so no failing work lands by it. Read after the weekend, not weekend work (R501, R502). Where: boxq.py read_selftests and where the exceptions are written. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 3 (14 Nov), `.local/briefs/council-build-r2-seat3.md`. [part 10: named on 14 Nov]

### p10-10-53-bench2-no-inbox · Benchmark level 2 does not read the coordinator's inbox

- **10.53 Benchmark level 2 does not read the coordinator's inbox** — The simulated weekend (bench level 2) runs a coordinator that never reads its inbox; the bench README says so. Read after the weekend, not weekend work (R501, R502). Where: bench/level2_simulated.py and bench/README.md. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 2, seat 3 (14 Nov), `.local/briefs/council-build-r2-seat3.md`. [part 10: named on 14 Nov]

### p10-10-54-lost-counts-added · The full check's two counts of lost rows (fullpos and pk) are added together, so a row lost in both and named once falls short

- **10.54 The lost-row counts of the two sets are added together** — The train adds the full check's two lost-row counts (fullpos and pk); a row lost in both sets and named once in the reading falls one short, so a correct reading is not accepted and the head leaves after 2 hours (not a try). The fix named by the reviewers: give the count per set in the reading's ask. Read after the weekend, not weekend work (R501, R502). Where: train.py lost_count (about line 944) and reading_ask. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 1 #3 and seat 2 (15 Nov), `.local/briefs/council-build-r3-seat1.md` and `.local/briefs/council-build-r3-seat2.md`. [part 10: named on 15 Nov]

### p10-10-55-lost-rows-where · The ask for a reading of lost rows does not say where the lost rows are listed

- **10.55 The lost-rows ask does not say where the rows are** — Neither the inbox line nor the kit README says that the full check's lost rows are listed in its verdict/ folder (recall-lost-*.jsonl), so the worker has to find them. Read after the weekend, not weekend work (R501, R502). Where: train.py reading_ask (about line 1748) and the kit README section on readings. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 2 (15 Nov), `.local/briefs/council-build-r3-seat2.md`. [part 10: named on 15 Nov]

### p10-10-56-setup-coordinator-start · The set-up's last step starts the coordinator without its name and its settings file

- **10.56 The set-up starts the coordinator without -n coordinator --settings** — The closing list of setup_pc.py prints `claude --model ...` for the coordinator without `-n coordinator --settings <its settings>`, so a coordinator started that way has no AUTOPILOT_CHAT; the kit README section 4 (about line 65) gives the right command, and a coordinator reads its inbox with `chats.py inbox coordinator` anyway. Read after the weekend, not weekend work (R501, R502). Where: setup_pc.py closing_lines (about line 1210) and the kit README section 4. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 2 (15 Nov), `.local/briefs/council-build-r3-seat2.md`. [part 10: named on 15 Nov]

### p10-10-57-lost-count-result-lines-only · The count of lost rows is read only from the result's "lost N rows" lines

- **10.57 The lost-row count is read only from the result's lines** — lost_count reads the number of lost rows only from the result's "lost N rows" lines; with no verdict file there is no count, and a reading can then be accepted without naming any row. Read after the weekend, not weekend work (R501, R502). Where: train.py lost_count (about line 944) and the full check's verdict files. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 3 (15 Nov), `.local/briefs/council-build-r3-seat3.md`. [part 10: named on 15 Nov]

### p10-10-58-replay-hash-one-arm · The replay's changed-rows hash leaves out answers that are in one arm only

- **10.58 The replay's changed-rows hash leaves out one-arm answers** — The hash that lets a replay's reading carry over after a rebuild leaves out answers present in only one of the two arms, so a rebuilt place can carry over a reading although those answers changed. Read after the weekend, not weekend work (R501, R502). Where: boxq.py replay_rows_hash (about line 802). Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 3 (15 Nov), `.local/briefs/council-build-r3-seat3.md`. [part 10: named on 15 Nov]

### p10-10-59-reviews-honour-based · Reviews are honour-based: nothing but the review file shows that another chat read the change

- **10.59 Reviews are honour-based** — A review counts by its file (patch id, reviewer, verdict); nothing proves that a chat other than the worker read the change. As designed; read after the weekend whether any review of the weekend looks written by its own worker. Read after the weekend, not weekend work (R501, R502). Where: worklist.py done and train.py review_ok_for, the weekend's state/reviews/ files. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 3, seat 3 (15 Nov), `.local/briefs/council-build-r3-seat3.md`. [part 10: named on 15 Nov]

### p10-10-60-disk-pause-never-clears · A server disk pause that never clears sends each new matcher head out after 2 hours, and the places behind it are rebuilt each time

- **10.60 A disk pause that never clears keeps sending matcher heads out** — While the server's full checks are paused for disk room and the pause never lifts, each new matcher head waits 2 hours and leaves (not a try), and the places behind it are rebuilt and checked again each time (bounded by the weekend; unlikely by the reviewers' reading: 44.5 GB free against the 30 GB floor). The fix named by the reviewers: refuse matcher joins, or tell the matcher chats to move on, while that pause holds. Read after the weekend, not weekend work (R501, R502). Where: train.py, the head's wait limit for a held full check, and boxq.py's disk pause. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 4, seat 1 and seat 2 #2 (15 Nov), `.local/briefs/council-build-r4-seat1.md` and `.local/briefs/council-build-r4-seat2.md`. [part 10: named on 15 Nov]

### p10-10-61-task-start-minutes · The scheduled tasks start on their own minutes: whether that held on the weekend PC

- **10.61 The scheduled tasks' own start minutes, read on the weekend PC** — The watcher's and the train's tasks were made with no start time, so their rounds could start together. Built on 15 Nov: setup_pc.py gives each task its own start minute (the train on a minute ending in 0 or 5, the job queue 1 later, the watcher 2, the orders 3, the restart 4), and the watcher's landing check holds the train's lock; checked by the kit's tests only, never on a real scheduler. Left: read on the weekend PC the five tasks' next run times and whether the watcher's log shows a landing check that could not run for the lock. Read after the weekend, not weekend work (R501, R502). Where: setup_pc.py task_specs; `schtasks /Query /TN "<task>" /V /FO LIST` on the weekend PC; the weekend's state/watch.log. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 4, seat 1 (15 Nov), `.local/briefs/council-build-r4-seat1.md`. [part 10: named on 15 Nov]

### p10-10-62-hiccup-pushes-matcher-out · A brief network or server hiccup can push a good matcher item out of the train

- **10.62 A brief hiccup can push a good matcher item out** — boxq.py clears a temporary full-check pause only after its wait for "under 40 vCPU of other work" on a5 (the lines that wait return before the clearing); while a5 drains (up to about 155 minutes behind a replay) the train counts the queued full check as stalled, and after 2 hours the head leaves (not a try) and the places behind it are rebuilt and checked again. The fix named by the reviewer: count it stalled only for a final or disk pause, or check and clear the pause before the a5 wait. Read after the weekend, not weekend work (R501, R502). Where: boxq.py about lines 2117-2138 and train.py's stalled-head rule. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 4, seat 2 #1 (15 Nov), `.local/briefs/council-build-r4-seat2.md`. [part 10: named on 15 Nov]

### p10-10-63-gone-worker-branches · The branches of worker chats that are gone still stand, while the branch cap counts only running chats

- **10.63 A gone worker's branch can push the branch count past its cap** — A worker chat that is gone leaves its branch, and the watcher's branch cap counts only the chats running; after two usage stops, the new chats' branches for the handed-back tasks could pass the cap and trip the branch breaker (not probed by the reviewer). The fix named by the reviewer: the next chat reuses the old branch, or the branches of gone chats do not count. Read after the weekend, not weekend work (R501, R502). Where: watcher.py check_branches and chats.py where a gone worker's item is handed back. Size: small (my estimate). Depends on: nothing. Sources: the council on the build, round 4, seat 2 #4 (15 Nov), `.local/briefs/council-build-r4-seat2.md`. [part 10: named on 15 Nov]

## D. Set-up before the weekend, not weekend work: 13 registry items

The coordinator's own work on this PC before the weekend, and since his answers of 14 Nov 18:21 also its steps after the weekend (the live server one step at a time, W1) and the deletes and uploads he answered (W14, Z5, Z6, OD1, OD2, P3, Y1); `autopilot/weekend-list.skipped.json` holds each number with that reason. No weekend task covers them.

- **10.32 What the paid runs of 14 Nov left behind** — On the live server: the side s27bb8b02 left unpacked (free disk 42.5 to 39.1 GB; "the next PASS packs it") and the job folder gate-28842cf1-1; on the account a5: the phantom ledger entry cfc72310 to close (`close_ledger_entry.py --account a5 --id cfc72310-... --seconds-from-job --write`). Sources: the coordinator's notes of 14 Nov (lines 347, 365, 377, 385). [was part 10: named on 14 Nov]

- **9.24 Older record files of the load chat still sit in the server's memory disk** — From its recordings of 10 to 12 Nov. Today's recorders were stopped at 15:22:50, their 33 files (5.9 MB) copied off and their folder removed; checked at 15:23:21 that nothing of that chat runs on the server. The older files are untouched: copy them off and delete them, or just delete them, on your word. From 15:22 on nothing counts freezes from outside. [was part 9c: where work stopped on 13 Nov]
  **[14 Nov 18:21, his answer: Y1 (R436): the load chat's older record files are copied off, then deleted on the server (the coordinator's step). Y3 (R438): both chats are left (9.33 closed). Not weekend work; was under task never-delete-archive.]**

- **3.32 "Nothing kept on my PC" is not met** — Runs on rented machines still start from this PC and the PC holds a data copy of about 31 GB; a 291 MB answers pack kept on the PC waits to be uploaded, checked and removed. Size: medium (my estimate). Depends on: a slot for the upload. Sources: open list 412, 977; parked/held-replay 3.4; rules audit R2. [was part 3d: broken today]
  **[14 Nov 18:21, his answer: P3 (R2 and R381): everything goes off this PC to your pixeldrain storage, each copy read back equal, then the original is deleted (the coordinator's step). Not weekend work; was under task p3-3-32-nothing-on-pc.]**

- **4.13 The one-time conversion: making that file for all 268,325 episodes** — One run on rented machines, then an import on the server. Without it the app has no file to read for almost every episode. Measured on 1,000 random episodes: about 5.3 hours on 24 machines, about $43 (range $39-47; cap $50), about 16.8 GB on the server (35.7 GB were free at 19:43 on 12 Nov; read again before the import). The import was tried on this PC over those 1,000: 1,000 placed, 0 bad. NOT launched. Size: large (5.3 h of machines plus the import). Depends on: 4.12 points (a)-(c); 4.1 running. Sources: parked/capacity 2; open list 1259, 1247, 1248; decisions log 651. [was part 4c: built, not on the main line]
  **[14 Nov 18:21, his answer: W1 (R450): after the weekend, in its place in the order, after its own check: the one-time run on rented machines and its import on the live server (the coordinator's step). Not weekend work; was under task p4-4-13-conversion.]**

- **3.10 About 23,300 episodes have no current ready-made list** — A viewer who opens one waits while it is made. The background job that fills them made 49 in an hour and gave up 42 as too slow; at that pace it takes weeks. Old shows' first episodes had no list file at all when read on 12 Nov. A slow lane holds 7 shows whose lists take over 2 seconds (3,347 lists waiting). Nothing more to build here; the one-time conversion fills them (4.13). Size: see 4.13. Depends on: 4.13. Sources: parked/capacity 6, C; open list 824, 714, 1044; rules audit R24. [was part 3b: broken today]
  **[14 Nov 18:21, his answer: W1 (R450): after the weekend, in its place in the order, after its own check: the one-time run on rented machines and its import on the live server (the coordinator's step). Not weekend work; was under task p4-4-13-conversion.]**

- **4.20 Two old trial bundles with nothing to pick up** — Trial merges of earlier candidates of tonight's matcher version, marked "not for merge", kept only so nothing was thrown away (server-matcher-nextpin-on-master-try.bundle, server-matcher-nextpin-on-r10-try.bundle). Also kept as a patch file only: a test-runner option that was dropped. Left: delete them when you say so. Size: small. Depends on: nothing. Sources: parked/matcher 6; parked/held-replay 2.2; parked-work README. [was part 4d: built, not on the main line]
  **[14 Nov 18:21, his answer: W14 (R463): deleted after the weekend (the coordinator's step). Not weekend work; was under task p4-4-20-old-trials.]**

- **5.52 Old data on the server: archive, check, then delete** — Your rule. About 12 GB of old job folders (your "delete" of 12 Nov), the 80.5 MB of thin lists kept to 19 Nov, and a list of other kept copies; one big archive is done and checked. Each needs upload, read back, compare, delete by exact path; two folders need the matcher's keep list. One listing of the check's folder is also owed. Size: medium (my estimate). Depends on: a server window. Sources: parked/held-replay 3.3; open list 976, 803, 1244. [was part 5h: planned, not built]
  **[14 Nov 18:21, his answer: R192 and OD1 (R381): archived, checked and deleted by exact path after the weekend (the coordinator's step). Not weekend work; was under task p5-5-52-old-server-data.]**

- **5.54 Splitting the server into an answering process and a working process** — A proposal only; whether it is still wanted was to be decided from the viewer-limit test. With it: removing older limits and lanes once lists are measured fast for a day. Size: large (my estimate). Depends on: 5.55. Sources: parked/capacity C; open list 508, 147. [was part 5h: planned, not built]
  **[14 Nov 18:21, his answer: W30 (R479): decided after the next viewer-limit test (the coordinator's step after the weekend). Not weekend work; was under task p5-5-54-split-server.]**

- **5.55 How many viewers the server holds at once (your order: as high as possible)** — [13 Nov, from the audits: OUT OF DATE: the kernel comparison did run, on 12 Nov 17:00 to 17:54, with no gain; "at least 20,000" was withdrawn; the climb stopped after two rounds without gain; the reference is "at least 18,000 after a lower step". Next measurement: the same test once 4.12 is live.] Reference so far: at least 18,000 direct viewers; lists made to a viewer's own settings fail at about 0.2 a second. The climb is not finished: one reference run, the kernel comparison that did not run, and a rerun after ordering moves into the app. Separate limits for viewers from different addresses are proven by reading only, never from two networks. Size: large (my estimate). Depends on: 4.14; you at the keyboard for the kernel step. Sources: parked/capacity C; open list 1074, 1003, 893. [was part 5h: planned, not built]
  **[14 Nov 18:21, his answer: W1 (R450): last in the order after the weekend, once the list file is live (the coordinator's step). Not weekend work; was under task p5-5-55-viewer-limit.]**

- **5.74 Folders left on disk after the clean-up** — Three old working folders in the app repo, one empty server folder held open by a process, one folder of old data; your stop of that command left them. Also the server repo's three working folders (the main one and two chats' own). Size: small. Depends on: your word. Sources: decisions log 654; open list 753, 1058, 1236. [was part 5l: planned, not built]
  **[14 Nov 18:21, his answer: W14 (R463) and Z5 (R446): deleted by exact name; the app's three work folders now, before the weekend (Z5), the rest after it (the coordinator's step). Not weekend work; was under task p5-5-74-leftover-folders.]**

- **9.37 The waiting file lists of two earlier runs of 13 Nov (03:04 and 08:00) were never handed to the fetch queue** — Hand them over once, like the 14:41 run's (item 9.1). Small. Server. [was part 9h: where work stopped on 13 Nov]
  **[14 Nov 18:21, his answer: W1 (R450): each after the weekend, one at a time, in the order, after its own check (the coordinator's step). Not weekend work; was under task p9-9-1-live-actions.]**

- **8.47 Matcher cases Kobo-chan 59 and Tokyo Pig 61** — [VERIFIED 13 Nov 14:20 against the code and the live server: the description was wrong. Kobo-chan's "& 4" misreading is fixed since 10 Nov, but the live answers are still those of 9 Nov: Kobo-chan 58 and 59 say "nobody sharing"; Tokyo Pig 1, 60 and 61 all say the kind of work is wrong, so the whole show fails. Both need judging again under the live version, then a read.] Kobo-chan: "1-63 & 4 specials", the "& 4" read as a season; Tokyo Pig: a pack with no stored file list. Sent to the matcher chat 13 Nov. [was part 8e: from the audits of 13 Nov]
  **[14 Nov 18:21, his answer: W1 (R450): each after the weekend, one at a time, in the order, after its own check (the coordinator's step). Not weekend work; was under task p9-9-1-live-actions.]**

- **9.48 Helper files of the coordinator: audit, then removal (your R372)** — Done on 13 Nov at 16:30 for 1,516 files (231 MB): scan scripts, hit lists, raw reads, one-off patch scripts, before-edit copies of pages, old check logs, a scratch copy of the app's source. They are in one archive, `.local/removed-helper-files-2026-11-13.zip` (67 MB, every packed file checked against its original before the original was deleted); the archive does not travel; say the word and it is deleted too. The audit's list is inside the archive. Left on this PC on purpose (129 files): the audits' result pages, the four chats' stop notes, your choice pages and exports, the tools the handbook names, the only full copy of your typed words from both Claude Code and Cursor (`audits/history-owner-words/all.jsonl`, 25 MB). Still to do: (1) the packing list drops what was removed and carries only the result pages of the audits (in work); (2) 26 files held back go when their users finish: 17 scratch files of running helpers, 5 of the waiting deploy, 4 in another chat's scratch folder (not the coordinator's to delete); (3) two notes the audit could not place are kept: `.local/coordinator-audit-2026-11-12/provider-ticket.md` (the unsent text for the server provider about the 1 to 2 second stops, part 2 item 3.11) and `.local/coordinator-audit-2026-11-12/cloudflare-rule-for-owner.md` (a change in your Cloudflare account, yours to make: add `/airing-arrivals.json` and `/scoreboard.json` to the rule that lets Cloudflare answer from its own copy; item 1.37 records the first as seen working on 13 Nov 05:35; whether the second was added is not checked). [was part 9h: where work stopped on 13 Nov]
  **[14 Nov 18:21, his answer: Z6 (R447): uploaded to your pixeldrain storage, read back equal, then deleted here (the coordinator's step). Not weekend work; was under task p9-9-48-cloudflare-archive.]**

## E. Found during the weekend, waiting for your pick: 0 registry items

New work found on the way that no task of the weekend list covers is written here, one item each (`- **N.M Title** — ...`), and is not built until you pick it. Empty so far.

## What stood around the items in the old parts

Until 13 Nov 2026 evening this page was arranged in nine parts by the state an item was in. Their headings (here in bold) and the notes that are not items stand here as they were; the items are in the sections above, each tagged with its old part. A note that a task covers is under that task and named here.

**PART 1. Questions waiting for you**

Each is one question. "Running meanwhile" is what happens until you answer. Since 2026-11-13 each also has an answer given on your behalf in `07-answered-for-you.md`, which you confirm or change on the page `.local/foundation-choices/choices.html`; nothing is built from those answers.

**1a. Questions**

**1b. Answers and corrections owed to you (nobody has given you these yet)**

**PART 2. On the main line but not seen working**

These are already in the app's or the server's main line. Nobody has seen them working where you would see them. Each line says what to look at and how.

**Readings of 13 Nov, 05:00 (read-only, from the live server's status page and 24 timed requests)**

Taken once, with no viewers on the server (0 list-ordering requests in the last 24 hours by its own counter). The saved status pages are in `.local/coordinator-audit-2026-11-13/`. None of these closes an item; each says what the reading shows and what is still owed.

- **2.1, 3.8 (the restart):** the server has run without a break since 12 Nov 23:28:28; no second restart. The cause of the one restart is still not known.
- **2.2 (the hold): seen working in the nightly plan, read 13 Nov 07:20.** The plan of the 04:04 run lists 1,558 held episodes and left out the 1,353 of them that were due; six held episodes looked for by hand (One Piece 250 and 435, Hamefura 3, and one each of three more held shows) are not in the list of episodes it judged. (That run itself failed later for another reason, see 2.20.) Not seen: the server's own re-asking leaving them alone; the status page has no count for it. Earlier reading of 05:00: The status page shows no count of held episodes under any name; 8,934 episodes carry the current matcher version's stamp and 257,966 the previous one's. The nightly run that started at 04:04 was still running at 05:00, so its plan could not be read either.
- **2.3, 3.7 (list speed):** the stored list of 12 episodes (old and airing shows) arrived in 0.11 to 0.31 s each. The ordered list was asked for the same 12: 2 arrived (0.14 and 0.16 s), 10 answered "no such file". This does not repeat the slow case of 12 Nov (a request that makes the server judge rows for a viewer's own settings); that case was not measured.
- **2.6 (the daily 1.2-second freeze): seen working once.** The piece-by-piece rebuild ran after the nightly show-data run at 05:59:20: 40 pieces, 0.8 s in all, the longest piece 79 ms, and the server's freeze list has no entry beside it. One night; read again after the next one before the item is closed.
- **2.9 (wrong links repaired):** still 0 reports. **3.6 (empty answers asked again by the app):** still 0 asks.
- **2.12 (airing episodes judged again when a checked download was up):** 191 found, 191 judged again, 54 now deliver.
- **2.13 (downloads whose "0 people sharing" decided an empty answer):** 503 episodes handed over since the start, 119 now deliver, 384 still watched.
- **2.21 (seeder counts by age):** the status page has 5 age bands (1 day, 7 days, 30 days, 1 year, older), not your 6. Confirmed as a gap; which band is missing was not looked up.
- **2.5 (a better download that had nobody sharing it is checked again daily): seen in the nightly plan.** 253 such episodes listed, 250 taken into the 04:04 run. Whether they deliver the better download after being judged is not known, because that run failed.
- **2.20 (nightly):** the backup ran at 04:37 (857 MB). The nightly run started at 04:04 and was still running. **It ended at 07:07 with a failure (exit code 1), 183 minutes after its start, and the status page shows nothing of it imported.** 10,962 episodes were due. Why, read from its own log at 07:15: the job gave all 10,962 episodes to ONE rented machine with 4 processors, which had judged 7,757 when its time limit hit (171 minutes, $0.93); the run then counts as failed. Its partial result was downloaded to the server and then not used: read in the job's script (`deploy/coolify/rolling-rejudge.sh:220-225`), a run that does not finish ends before the step that merges answers, so the 7,757 judged answers are dropped and all 10,962 are due again. The same script plans one machine for every 11,000 episodes; measured this night, one machine manages about 7,900 in the time limit. The machine is gone (0 found by its label on accounts 4, 5 and 6). The evening run of 12 Nov finished because it had fewer episodes. This is a fault of how the nightly job sizes itself. **The fix is built and handed over (13 Nov 08:15, not live):** one machine per 4,000 due episodes; a run cut by its time limit merges what it judged, leaves the rest due and ends as "partly judged", never as a good night; a result file cut off in the middle no longer stops the merge. Its whole suite passed on a rented machine (1,404 passed, 0 failed), 13 planted faults caught. The worst-case cost of a night like this one rises from $0.93 to $2.80; the money actually spent stays about the same. A replay of the dropped result, read-only: it held 7,896 answers; merging it would have given 759 episodes of 326 shows a download they lack, and, by a first count, taken a delivered download from 3. Corrected at 08:42 after running the import step's own test on them: NONE of the three would be lost. The server already keeps a served download when the night's answer only ran out of tries or could not fetch a file (Meitantei Conan 219, Ima kara Atashi... 1, Kowaremono: Risa PLUS THE ANIMATION 1 all keep theirs). What can replace a download with nothing is a real verdict of the matcher, and that must stay possible. From the evening merge of 12 Nov, as far as stored data shows: 30 episodes that delivered before serve nothing now. 10 of Mighty Orbots rightly (their download is deleted on Nyaa); 7 of Holo no Graffiti because the 12 Nov matcher judged a pack that is still there the wrong episode (a named case for the matcher); and 13 whose answer says "delivered" while the page shows nothing (Mu Shen Ji 74 and 86, Tokyo Loop 2 and 14, Kiratto Pri Chan 84 and 103, GANTZ 22, and others). Traced at 09:14 over the whole server: 605 episodes in 72 shows are in that state, all for one reason: the episode number is past the show's own episode count on AniList, and the server never serves such an episode, by a rule made on purpose on 10 Nov (the catalogue counts three seasons of Kiratto Pri Chan as one show of 153, AniList's entry has 51; Minami Kamakura has 12 on AniList and a 13th in the catalogue). The app never asks for those numbers. So it is not a fault of the page; the open question is whether the AniList entry that continues the show delivers the same episodes. Being counted, read-only: for each of the 72 shows, what the continuing entry delivers, and by name every show where the server holds a download no viewer can reach. Being added: the nightly note names every show where a night turned a delivered download into nothing. Until the next good run the hold (2.2), "Usenet post kept" (2.4), "better seeded" (2.5) and the other readings that waited for this run stay unread. No rerun was started: the next nightly run is at 04:04, by then under the fixed matcher version.
- **2.24 (first picks nobody counted go to the seeder refresher first):** 237 handed over by 05:00 and 273 by 06:44 since the start, so it is working; the item asked for two readings a day apart, of which this is the first pair.
- The line "2.R303" is now under the task p2-r303-remark-approvals above.
- **3.10 (episodes without a current ready-made list):** 26,650 left by the server's count; 3,871 made since the start (5.5 hours), 171 given up as too slow; the slow lane holds 39 shows with 4,912 lists waiting. At that pace the rest takes about 38 hours of running, if the pace holds (guess from this one reading).
- **3.11 (freezes of a second or more): worse than recorded, and partly our own code.** 10 since the start: one at the start (2.5 s) and 9 after it in 5.5 hours, 1.1 to 2.5 s each (23:40:05, 00:00:07, 00:00:21, 00:00:43, 00:16:03, 01:30:13, 02:00:27, 02:50:03, 04:00:02). 8 of the 9 fall within 45 seconds after a five-minute mark, as before. In 6 of them the server's memory clean-up is recorded with 0.4 to 1.2 s, and at 00:00:07 two answers from the server's helper threads arrived 1.2 and 1.8 s after they were sent. Neither proves the server's own code is at fault: both timers also grow when the whole machine is paused (the same was seen on 9 Nov: clean-ups of 1.0-1.3 s exactly when all processors were paused), and nothing in the server's code or its container runs on five-minute clock marks (looked for on 13 Nov: no scheduled job, no timer on the clock). So the reading fits "the machine pauses a few seconds after five-minute marks", as the load chat concluded, but does not prove it. A first version of this line said "partly our own code"; that was more than the data shows. **Measured on 13 Nov, 05:20 to 06:11** (a probe asking the server and its separate file-serving container side by side, 1,613 pairs of requests; file `.local/coordinator-audit-2026-11-13/freeze-probe-0520.jsonl`): the file-serving container, which runs none of our code, went slow by 0.7 to 1.3 s at 5 of 11 five-minute marks (05:20:05, 05:30:02, 05:45:03, 06:00:09 and :13, 06:10:03), each time together with the server, and never in the ten windows between marks. So something stops or slows the whole machine for about a second a few seconds after five-minute marks; it is not the server's code. From outside, the machine cannot be told from the network path to it, but the server's own freeze list (which is not about the network) shows the same clock pattern. In that hour the server itself recorded one freeze of a second (05:39:02). Not explained: at 06:09:50 the server's health answer took 3.1 s four times in a row while the file container answered in 0.07 s, and the server's freeze list has no entry for it; and five single answers of 0.8 to 1.1 s from the server alone. One window (05:57:30) is left out: both failed for 30 seconds, which was this PC's own connection. A likely reason for the server-only slow answers, read in the code on 13 Nov and not measured: the health and status addresses do not answer from the main thread alone; for every request they wait for a helper thread that reads the status files from the disk (`scripts/vps-server.mjs:268`), so when that helper is busy writing, a health answer waits although nothing is frozen. Viewers' list requests do not go through that helper. If that is the reason, those 3-second health answers are not freezes a viewer would notice; to show it, the helper's own busy time would have to be put beside the probe. The cores setting (R313, yours to run) is cheap to try, but nothing shows it touches a stop of a second. Counted by the load chat's watch: 16 freezes of a second or more on the version live from 23:28 to 08:34 (worst 2.5 s), and 5 in the first 2 hours 42 minutes of the version live since 08:58 (09:41:24, 09:55:01, 10:40:04, 10:45:07 with 2.7 s, 11:12:04). **Read on the machine itself on 13 Nov 11:45 (read-only, names only), set beside 29 freezes of the last 14 hours and 200 since 10 Nov:** the pattern is the top of the hour and the ten-minute marks, not five-minute marks (a freeze in the 30 seconds after a full hour in 7 of 14 hours; after :X5 marks about what chance gives). The only thing the machine runs on those marks is its usage-statistics collector (sysstat), and it does not fit the timing: in 5 of 12 cases the freeze came before it started. So for the hourly and ten-minute pauses what is left is the provider's host or a schedule inside another service's container (13 containers of other services run there); neither can be told apart from names. A second, smaller pattern: 5 freezes sit in the first 15 seconds of minute 17 (chance would give 0.8). Two hourly scripts named "free" and "fstrim" sit in the machine's hourly folder for that minute, but they do NOT run (read 11:50: they are not marked as runnable, so the hourly runner starts and runs nothing); so nothing on the machine explains minute 17. Corrected the same hour: the statistics collector does its real work only on the ten-minute marks, which is where the freezes pile up, so it fits the marks better than first said; the timing against it stands (the freeze came before its start in 5 of 12 cases). [CORRECTED 13 Nov 15:13 by the load chat: the sentence that stood here, "the provider's host takes 0.7 to 0.85% of processor time, up to 5.65% of one ten-minute stretch", was WRONG. Those figures were the disk-wait share, read from the wrong column. The counter for time taken by the host reads 0 on all 8 cores since the machine was started on 9 Nov and 0.00 on every stored day: this rented machine is told nothing about time taken from it, so the counter can show nothing either way. Disk wait is 0.63 to 1.09% on a day's average.] [INTERIM RESULT of the recording on the machine itself (your order "SSH into the server and find the cause"; 13 Nov 13:09 to 15:09, 22 five-minute marks; nothing on the machine was changed; the deploy minutes left out; a second set runs to 15:42): (1) the server's own freeze list shows no freeze of a second in those two hours outside the three starts; (2) processor cores wake late around the clock marks: 79.3 late wakes a minute in the windows around five-minute marks against 18.3 elsewhere; seconds in which 6 or more of the 8 cores were 200 ms or more late: 22 around marks, 0 in 25 control windows; the longest 858 ms at 15:00; (3) it starts on the clock second: 0 to 8 late wakes in each of the 15 seconds before a mark, then 63, 83, 145, 168, 137, 193 in seconds 0 to 5, back to the usual level by about second 30; (4) it does not follow our load: the machine is about 1.5 to 2 of 8 cores busy across a mark, and the late wakes are MORE when it is less busy; (5) in 45% of the late wakes around marks the core was idle and simply not woken in time, which work inside the machine cannot cause; (6) on the machine in those seconds disk wait and memory wait are small and no packets are dropped; (7) from outside, slow answers cluster on the marks (worst: 15:00, the server 3.79 s). READING SO FAR, not a verdict: the pattern fits stops that come from outside this machine on a five-minute clock; nothing recorded on the machine starts in second 0. Only the provider's own load graphs for those seconds could settle it. Also seen: right after the 14:34:39 start the health answer took 3.1 to 3.8 s six times while the file container answered in 0.1 s; that is a 3-second wait in the server's own code (`src/live/status-files.mjs:55`), the same shape as the unexplained case of 06:09:50, and is ours to fix.]. No cause is shown: this is timing only. Not ours to build; what could narrow it is yours (see the waiting list).

**Seen and found on 13 Nov during the first real automatic download (app chat, 05:57)**

- The line "2.seen-first-download" is now under the task p2-2-26-real-runs-left above.
- The line "2.seen-two-at-once" is now under the task p2-fresh-profile-looks above.
- The line "2.seen-inbox" is now under the task p2-fresh-profile-looks above.
- The line "2.seen-library-0b" is now under the task p2-library-looks above.
- The line "2.seen-airing-three" is now under the task p2-airing-three-read above.

**2a. Switched on by the server's deploy of 12 Nov 23:26, nothing of it read since**

**2b. Running on the server since 12 Nov, not seen working**

**2c. In the app's main line, not seen in the running app**

**PART 3. Broken or half working today**

Faults known in what is running on the server or in the app's main line. Each says what a viewer notices.

**3a. Finding the right download (the running server)**

**3b. Speed of the running server**

**3c. In the app**

**3d. Your rules the running code keeps only partly (rules audit of 12 Nov; not re-read since)**

**PART 4. Built, not on the main line**

All branches were removed on 12 Nov at 23:09. The work worth keeping lives as eleven bundle files (a bundle: one piece of work saved as a file that can be turned back into a branch) in the app repo's folder `.local/parked-work/`, plus two patch files. Anything a source describes as "on a branch" that is not listed here was either merged or deleted; where the sources do not say which, it is in Part 7.

**4a. The matcher's fix version and what must go with it**

**4b. The next matcher version (server-matcher-next-version.bundle, 12 changes)**

**4c. Ordering in the app (your decision of 12 Nov 19:21)**

**4d. Other kept pieces**

**PART 5. Planned, not built**

One line each, by area. "Planned" means a source names it as wanted, found or designed; nothing of it is built unless the line says so.

**5a. Finding the right download**

**5b. Automatic downloads**

**5c. Release window**

**5d. Home, cards, labels**

**5e. Library, player, Watch Together**

**5f. Settings and updates**

**5g. Safety of downloads**

**5h. Server speed and cost**

**5i. Server places that still remember something for good (5 of the 8 open ones; the other three are 3.6, 4.15, 6.8)**

**5j. Android**

**5k. The original project's updates**

**5l. Tools and tests**

**5m. Other projects on the same list (not Shiru)**

**5n. From the comparison with Hayase (13 Nov; your "can we do the same in shiru? add them to the feature list")**

Written down while everything is stopped; none of it is picked or built. Checked in this app's code on 13 Nov: media keys (play, pause, next, previous, seek) are already there (`common/routes/player/PlayerPage.svelte` 1166-1172); so are pausing when the window is hidden ("Pause On Minimize", the same file 527-535) and seek previews on the desktop.

**PART 6. Measurements and checks never made**

Reads and counts that were promised or needed and did not happen. Most are read-only.

**6a. After the evening's re-judge and tonight's matcher version**

**6b. Server: counts and limits**

**6c. App**

**PART 7. State not known**

The sources do not say whether these are done, still wrong, or gone. Each needs one look before it can be sorted into a part above. Nothing here was judged by reading code.

**7a. Server**

**7b. App**

**7c. The app audit of 10 Nov: findings with no later word (13 or more app batches were merged since)**

**PART 8. From the six audits of 13 November**

Ordered by you on 13 Nov at about 13:25, run read-only on Opus 5.5, reported 13:42 to 13:55. Each audit's full findings, with file and line, are in `.local/coordinator-audit-2026-11-13/audits/<name>/RESULT.md`. A line here says what the audit found; "read by the helper" means the coordinator did not re-read it. The sixth audit (failing cases reported and then forgotten) reported at about 14:00 and is section 8h.

**8a. This list itself**

**8b. Over-engineering (`over-engineering/RESULT.md`; 21 findings, code read only; the server's two largest files were not covered)**

**8c. Reason codes (`reason-codes/RESULT.md`; of 157 not-downloaded episodes of airing shows at least 49 show a reason that is not the real cause; you: "okay wil lyou fix it?": yes, split between the server chat and the matcher chat, ordered 13 Nov, not built)**

**8d. How downloads go stale (the server chat's table of 13 Nov, `.local/held-replay/stale-table-20261113.txt`; R342)**

**8e. Called "not built" and in no item (`not-built/RESULT.md`; found by the helper in the chat records, checked by it against this list and the code; a second helper is verifying each on 13 Nov)**

**8f. Goals that were dropped without a line (`abandoned-goals/RESULT.md`)**

**8g. Rules marked KEPT that the live server or the newest pictures contradict (`kept-seen-working/RESULT.md`; of the 156 KEPT rules: 64 seen working in the last three days, 29 shown by a live read on 13 Nov, 1 seen earlier and not since, 57 not seen anywhere, 5 contradicted)**

**8h. Failing cases that were reported and then forgotten (`failing-forgotten/RESULT.md`; five forgotten, a lower bound; 27 named cases read fixed on the live server on 13 Nov; about 35 correctly in this list)**

**8i. Found on the way on 13 Nov afternoon**

**PART 9. Where everything stopped on 13 November (your order of about 15:22)**

Your words: "can you write all of that to the registry, answer my questions and stop all of the work for now?" Every chat was told to stop at 15:23, to commit what it had on its one branch and to write a note of what it left: `.local/coordinator-audit-2026-11-13/parked/` (`matcher.md`, `server.md`, `app.md`, `load.md`). Nothing new is started until you say so. This part is the list to pick from when work resumes; it repeats nothing that parts 1 to 8 already hold, it points at them.

**9a. What was left to end by itself, and why**

- Its lines ("9a") are now under the task read-tonight-runs above.

**9b. Built and checked, waiting for a deploy (nothing is deployed until you say)**

**9c. Ordered, in work or not started when work stopped (each chat's note says how far)**

**9d. Measurements you asked to be run again on Opus 5.5 (your "so re run these on Opus 5.5"; ordered, NOT run: the stop came in the same message)**

**9e. Added on your word, not to be run yet**

**9f. Waiting for you**

**9g. Added in the stopped state (13 Nov, after 15:30): your word on lost releases, and lines the coordinator had promised and not written**

**9h. Found by the check of the stopped state (13 Nov, after 15:40): things that were in none of the lists**

## RECONCILIATION

**The sections and the old parts (13 Nov 2026 evening).** The 370 open registry items were in nine parts by state; they now stand in four sections:
- A. To build: 124 registry items in 89 tasks = part 1: 2 + part 3: 16 + part 4: 11 + part 5: 27 + part 8: 36 + part 9: 20 + part 10: 12.
- B. To build after your answer: 87 registry items in 76 tasks = part 1: 2 + part 2: 7 + part 3: 7 + part 4: 5 + part 5: 35 + part 6: 3 + part 7: 1 + part 8: 12 + part 9: 14 + part 10: 1.
- C. To read or measure: 175 registry items in 146 tasks = part 1: 2 + part 2: 42 + part 3: 11 + part 4: 4 + part 5: 19 + part 6: 24 + part 7: 23 + part 8: 24 + part 9: 15 + part 10: 11.
- D. Set-up before the weekend: 17 registry items = part 9: 8 + part 10: 9.
- In all: 403 = 124 + 87 + 175 + 17. Tasks: 311 = 89 + 76 + 146 (the weekend list; 13 Nov evening the two wrong-episode tasks became one, and 6.19 and 6.23 moved from C to B because each needs your word).
- The right-hand column of the table below counts items by their sources; moving items between sections changes none of it.

How each source was carried into this file. "Open items" is what the source itself holds as open; "entries here" is how many distinct items of this file name that source. One item usually has several sources, so the right-hand column does not add up to 271. On 13 Nov 2026 evening 40 items of parts 1 to 7 moved to `08-completed.md`; each figure of the right-hand column is lowered by the moved items whose Sources name that source (counted by script over the moved lines), and the arithmetic stands in the cell.

| Source | Open items it contained | Distinct entries here that name it |
|---|---|---|
| A. The seven parking notes | 179 blocks and bullets (capacity 33, code-reduction 25, final-audit 22, held-replay 37, load-under-1s 16, matcher 16, shiru-ui 30) | 149 (168 on 12 Nov, less 19 moved to `08-completed.md`) |
| B. Kept work outside git (the README's 11 bundle files, the 6 "keep" decisions, 2 patch files) | 11 bundles = 10 pieces of work (two bundles are one pair of old trials) | 13 (14 on 12 Nov, less 1 moved to `08-completed.md`) |
| C1. Rules audit | 51 rules not kept in full (7 broken, 34 partly, 5 not built, 4 that cannot be checked from the code, 1 not re-checked), 9 planned items to change, 7 two-way pulls in your own words | 44 (49 on 12 Nov, less 5 moved to `08-completed.md`) |
| C2. Half-built audit | HB01-HB24, plus 6 "unsure", 3 "waiting for a ruling", 5 "smaller, never recorded" | 22 (24 on 12 Nov, less 2 moved to `08-completed.md`) |
| C3. "Nothing final" audit | 97 places: 89 in their end state (the app's 53 unseen in the running app), 8 server places open | 9 |
| C4. Security audit and its list of server checks | 10 findings open at its last full state, about 14 limits named after it, 6 live checks (all answered "as fixed") with 2 parts not run | 8 (10 on 12 Nov, less 2 moved to `08-completed.md`) |
| C5. App audit of 10 Nov | 51 top findings, 13 "not started" lines of its coordinator notes, 8 levers and 11 promise points of the alignment paper | 11 |
| D. The shared open list | 350 lines starting `- [ ]` read (349 when first read; line 1283 was added about 23:30 and is included), plus 13 question lines that start `- OWNER?` without a box | 185 (215 on 12 Nov, less 30 moved to `08-completed.md`) |
| E. Decisions log, entries 651-654 | what landed and what was stopped on the evening of 12 Nov | 22 (24 on 12 Nov, less 2 moved to `08-completed.md`) |

**The open list, line by line.** All 363 lines (350 + 13) are named in the Sources of at least one item; this was checked by a script over the finished file. Since the move of 13 Nov 2026 evening, 31 of those line numbers are named only by items now on `08-completed.md` (61, 62, 63, 67, 100, 101, 834, 844, 850, 886, 891, 943, 963, 1006, 1032, 1038, 1047, 1050, 1051, 1055, 1071, 1079, 1091, 1112, 1125, 1142, 1152, 1229, 1231, 1240, 1281); they are still placed, on that page. 23 of them are in item 5.73: a later source shows them finished and nobody ticked them. Open-list lines not placed: none.

**Source items shown as finished by a later source, so not listed as work** (kept here so they are not lost):
- Parking notes, blocks with nothing left: final-audit 7 (your "re-ordering in the app" decision written into the rule files), 10 (two old copies of work that is in the main line) and 22 (an emptied dependency folder, repaired by the coordinator); load-under-1s 2 (the test that really starts the server: in the main line, live since 23:26), 8 (earlier freeze fixes seen working) and 10 (measuring tools, dropped); held-replay 1.17 (status counters moved off the main thread); code-reduction 13 (a test, pushed with batch 29) and 17 (a leftover branch, removed with all branches); shiru-ui section 0 (eight things seen on 12 Nov) and 2.4 (looks and tools outside the app); capacity "found tonight", fourth point (a doubled import that stopped the server from starting: fixed before the deploy).
- Rules audit: R188 (the second download beside a silent one: now in the main line and seen); its planned item 2 (two branches never to merge: deleted with all branches) and 3 (a ruling replaced by your decision to order in the app).
- Half-built audit: HB19 (closed by its own later reading: three keys, room on every tier).
- App audit of 10 Nov, 16 of the 51 findings: library-player 1, 2, 4, 9 and settings-shell 1, 2, 9 and seasonal 1, 2, 6 (merged that night by the coordinator's notes); repo-health 1 (the same as library-player 2), 3 (an automatic check of the built app exists), 4 and autograb 8 (the server is reached over a secure address); autograb 3 (the Usenet dead-end: HB04); search-downloads 4 (you chose to keep the built-in Usenet downloader). Of its "not started" lines: the Usenet cut (decided otherwise) and the secure address (done).
- Decisions log 651-654: batches 22-29 and rounds 11-13b are in the main lines; the clean-up of branches and working folders is done except the folders named in Part 5.

**Source items I could NOT place:** none.

**What I could not read or do.**
- The open list was read as a digest: the first 340 and the last 200 characters of each open line (the lines average about 1,590 characters), and the 21 question lines at 1,300 characters. A state written only in the middle of a long line may be missing here.
- The rules audit's table was read for the rows that are not "kept" (51 rows), at the first 260 characters of each row's evidence; the app audit of 10 Nov was read by its finding headlines, its coordinator notes and the last half of its alignment paper, not line by line. The security audit was read from its "state of every finding" on; its first 387 lines were not read.
- `final-decisions.md` itself (the 97 places one by one) was not read; its state comes from the closing table of 22:57 and the server cases status.
- Sizes marked "(my estimate)" are guesses from the descriptions.
- No server, app, test, build or command of either repo was run; no file other than this one was changed.
