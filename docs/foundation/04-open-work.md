# 04. All open work, one list

**How this page is arranged (since 13 Nov 2026 evening, your order to make it and the weekend list equal).** The open items stand under the same tasks as the weekend list, in its three sections and in its order: A. To build; B. To build after your answer; C. To read or measure; then D, the set-up before the weekend, which is not weekend work, and E, new work found during the weekend that waits for your pick. Each item keeps its text word for word and ends with the part it stood in before, like "[was part 3a: broken today]"; the old parts' headings and notes are in "What stood around the items in the old parts" below.
`autopilot/weekend-list.md` shows the same tasks in the same order (with each question of section B in short); `python docs/foundation/autopilot/tools/registry_sync.py check` proves that the two agree, and `check.py` runs it.

Written 2026-11-12 23:44 (your local time), after everything was stopped on 12 Nov 2026 and both repos were cleaned down to their main line only.

**Completed items are moved out of this list into `08-completed.md`** (your order of 13 Nov, R378), each with its text unchanged and the reason and proof of its move; on 13 Nov 2026 evening 47 items moved there.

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
| A. To build | 122 | 156 |
| B. To build after your answer | 0 | 0 |
| C. To read or measure | 188 | 224 |
| D. Set-up before the weekend, not weekend work | - | 31 |
| E. Found during the weekend, waiting for your pick | - | 0 |
| All | 310 (122 + 0 + 188) | 411 (156 + 0 + 224 + 31) |

**From the old parts to the sections** (registry items; each old part's count = A + B + C + D):

| Old part | Items | A | B | C | D |
|---|---|---|---|---|---|
| 1 (questions waiting for you) | 6 | 3 | 0 | 3 | 0 |
| 2 (on the main line, not seen working) | 47 | 0 | 0 | 47 | 0 |
| 3 (broken today) | 33 | 20 | 0 | 11 | 2 |
| 4 (built, not on the main line) | 20 | 12 | 0 | 6 | 2 |
| 5 (planned, not built) | 76 | 46 | 0 | 26 | 4 |
| 6 (measurement never made) | 26 | 0 | 0 | 26 | 0 |
| 7 (state not known) | 23 | 0 | 0 | 23 | 0 |
| 8 (from the audits of 13 Nov) | 67 | 40 | 0 | 26 | 1 |
| 9 (where work stopped on 13 Nov) | 52 | 22 | 0 | 17 | 13 |
| 10 (named on 14 Nov) | 61 | 13 | 0 | 39 | 9 |
| All | 411 | 156 | 0 | 224 | 31 |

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

## A. To build: 122 tasks, 156 registry items

Clear work: built, checked and landed on the weekend line, one task at a time. Under each task: the registry items it covers.

### app-dates · Dates and the clock by the patterns set by hand in Windows (written, not built)

**Answered 14 Nov 18:21:** D1 (R422): the original author's five date texts follow your Windows patterns too (short date in rows, long date in sentences). Z7 (R448): the year as the pattern says, and the raw list's Date column too.

- **9.23 The app chat's third piece is written, not built** — Dates and the clock by the patterns you set by hand in Windows (R338): code on its branch, never built or looked at, not handed over. [was part 9c: where work stopped on 13 Nov]

- **9.13 The app's remaining pieces, in the order given** — [CHECKED 13 Nov in the stopped state: also in the app chat's stop note: the Settings page has buttons that carry only a picture and say their name only on hover, against your rule; and no installer and no look at a packaged app exists for any of the afternoon's app code.] Dates and the clock by the patterns you set by hand in Windows (R338); the last-used group as a setting with a wait you can set (R334); the UI Kit (R339); signed out: a local history and lists (R344); the Settings page on all tabs (R326, R345); then the two that wait on a server piece (R333, R346). None started. Depends on: for p1-1-16-wrong-episode-report, 9.3 (server-wrong-episode-log). [was part 9c: where work stopped on 13 Nov]

- **9.36 Two choices the app chat made in its unbuilt dates piece** — The year is shown only when it is another year than this one; the raw list's Date column always reads like "2026-01-22 05:11". Both go to your confirm page when that piece is handed over (item 9.23). [was part 9h: where work stopped on 13 Nov]

### app-last-group · The last-used group as a setting with a wait you can set (default 1 hour)

**Answered 14 Nov 18:21:** X9 (R495): the words of the second proposal. C2 (R426): "One after another" folded into this setting. T2 (R441): the title in sentence case.

- (9.13: full text under app-dates above; here only the part for this task: The last-used group as a setting with a wait you can set (default 1 hour))

- **8.19 Smaller leftovers** — The "pending decisions" store assumes a group waited for without end (R334 makes that one of two choices); eleven in-memory queues saved at stop, most of them for 8.4 and 8.5; the app's side of the "restored" path of 8.2. Each goes with its parent item. [was part 8b: from the audits of 13 Nov]

### app-error-after-add · The unexplained error a few seconds after a download is added

- **9.8 The app logs an unexplained error a few seconds after a download is added** (item 8.72) — Your word: "fix it". Not started. App. [was part 9c: where work stopped on 13 Nov]

- **8.72 The app logs an unexplained error a few seconds after a download is added** — Seen on 12 Nov on two builds; the chat that took it was stopped; in no note. Find which background part and why. Small. App. [was part 8h: from the audits of 13 Nov]

### app-poster-lock · The lock on a poster says its words only on hover

- **9.22 The small lock on a poster says its words only in hover text** — The mark for "downloads only on private trackers" on a poster card; against your rule that no text shows only on hover. Read in the code by the app chat on 13 Nov, not seen. Small. App. [was part 9c: where work stopped on 13 Nov]

### app-deleted-episode · An episode deleted by hand blocks its show's automatic downloads

- **9.34 An episode deleted by hand blocks its show's automatic downloads** — The timed check stays at that episode; and it knows what the app already has only from the newest 100 download records. Said by the app chat on 13 Nov (13:56), not covered by its change. Small. App. [was part 9h: where work stopped on 13 Nov]

### app-reason-words · The app half of the reason-code fixes

- **9.12 The reason codes** (items 8.20 to 8.28) — Split: the server chat takes six (the AniDB line laid over refusals; the commonest refusal of everything found shown as the reason; a delivered answer carrying a failure code; time 0 read as 1970; the sibling code's spelling; the "only part of the file list is known" mark), each read on a real episode before and after; the rest are the matcher's and the app's. The server chat BUILT its six as `097108b1` on its branch at 15:27, just before the stop reached it; a test run of it started on a rented machine at 15:28 and its result is unread; not handed over, not checked. The matcher's and the app's are not started. Not known: whether downloads in another language exist for the 749 answers that would newly read "nobody sharing". Counted by the server chat at 15:23 on the 39,235 answers stored since the 9 Nov build, with nothing changed: its six fixes would change the shown reason of 2,651 answers (1,366 delivered answers lose a failure reason; 496 "not listed yet" become the real refusal; 786 become "nobody sharing" because the episode's own downloads were dead). The 228,809 answers the 9 Nov build itself made were not counted. [was part 9c: where work stopped on 13 Nov]

- **8.22 "Released before it aired" has no words in the app** — Shows "Could not download this episode" (7 of 157; Expelled from Paradise 1: all 47 finds are the 2014 film). Right: "Nobody has uploaded it yet". Small. App. [was part 8c: from the audits of 13 Nov]

- **8.24 "Too big to prove" where the file list is only partly known** — Fate/stay night UBW 1 (the 190 GiB curated release). The "only part of the file list is known" mark never reaches the served answer; the size plays no part. Serve the mark; word it "Shiru does not have this download's full file list yet". Small. Server and app. [was part 8c: from the audits of 13 Nov]

- **8.26 "Seeders unknown ... so it did not download it" is never true** — The app does download that file; and the answer's "winner" names the search's first pick, not the download (iDOLM@STER Cinderella Girls 2nd Season 12: the file delivered is the right one). Small. App and server. [was part 8c: from the audits of 13 Nov]

- **8.27 Viewers with their own settings get raw endings** — Twelve codes have no words in the app and show "Could not download this episode". Code read only, not seen. Small. Server. [was part 8c: from the audits of 13 Nov]

- **8.28 Smaller reason faults** — [CHECKED 13 Nov in the stopped state: two more from the same audit: the server's own copy of the file that holds the reasons' words is older than the app's; and the "pending decisions" banner would show an episode that only waits for file lists as a decision for the viewer, a day after it aired (read in the code, not seen).] An upload time of 0 can still set an episode's first-arrival date to 1970 (the delay note reads it); a tracker that does not answer leaves an old "0 seeders" standing; "Checking it is still on Nyaa" shown for a page never fetched; "No download confirmed" for a download proven to be another episode; "wrong season" for part numbering; a sibling code the app cannot match; twelve more codes with no line in the app. Each small. [was part 8c: from the audits of 13 Nov]

### server-wrong-episode-log · The server's log for "wrong episode" reports (handed over)

- **9.3 The server's log for "wrong episode" reports (R346)** — Built and HANDED OVER by the server chat a few minutes after the stop (`7a2bb380` on its branch; its own whole suite 1,471 of 1,490, 0 failed; its container test 138 passed; 22 planted faults caught). NOT merged, NOT checked by the coordinator, NOT live: the stop came first. What it is: the server accepts one short report per "wrong episode" mark (show, episode, the download, the app's version, the hour; nothing about who sent it), only writes it down, keeps at most 20,000 lines a day and 10 MB, and changes nothing any viewer gets. The app's half does not exist yet. First thing to merge and check when work resumes. [was part 9b: where work stopped on 13 Nov]

- **8.38 A page where you read the "wrong episode" reports** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed not built.] Later; depends on the server's log (R346). [was part 8e: from the audits of 13 Nov]

### server-reason-codes · The six reason-code fixes of the server (built, unchecked)

- (9.12: full text under app-reason-words above; here only the part for this task: The six reason-code fixes of the server (built, unchecked))

- **8.20 "Nobody has uploaded it yet" shown when releases were found and refused** — 21 of 157 (Wu Shen Zhu Zai 429: 100 releases refused; Luo Xiaohei 1; Girls und Panzer 5; Dou Po Cangqiong 59; Duel Masters LOST 2). Right: that line only when nothing was found. Small. Server. [was part 8c: from the audits of 13 Nov]

- **8.21 The commonest refusal of everything found is shown as this episode's reason** — 21 of 157 (Kono Aozora ni Yakusoku wo 1 and 5; LuluttoLilly Part 2 episode 5; Chibi Maruko-chan 1553). Right: the search's own ending. Small. Server. [was part 8c: from the audits of 13 Nov]

- **8.25 A delivered episode that still carries a failure reason** — Gainatamager 4 and 6, Urban Miracle Doctor 220, Umayuru 7, Beyblade 1 (4 of 335 delivered, plus Beyblade). Small. Server. [was part 8c: from the audits of 13 Nov]

- (8.28: full text under app-reason-words above; here only the part for this task: The six reason-code fixes of the server (built, unchecked))

### server-nightly-order · The nightly plan's order and its opening to every show

- **9.11 The nightly plan without popularity** — Your "yes" of 13 Nov (R355). Two changes proposed by the server chat, ordered, NOT built: the order inside the lists and at the merge (longest since its last judgement first; it moves 800 episodes between nights), and the list of undelivered episodes opened to every show, at the end of the plan, in the room a night has left (today it asks only shows that are airing or have an AniList popularity of 20,000 or more: 5,746 episodes of 100 shows; below the bar 118,496 episodes of 8,436 shows). Estimated cost about $4.70 for a full night of 40,000, about five nights after each new matcher version. [was part 9c: where work stopped on 13 Nov]

- **8.33 The nightly plan and the fetch queue order by popularity** — Against R330 (every show equal). ORDERED 13 Nov: the queue by newest air date; the server chat proposes the plan's order first. [was part 8d: from the audits of 13 Nov]

- **3.26 The 30-day re-judge is not guaranteed at day 31** — "Older than 30 days" comes last in the night's order under a cap of 40,000 episodes. Size: not known. Depends on: nothing. Sources: rules audit R93. [was part 3d: broken today]

### server-start-wait · The 3-second wait in the health answer after a start

- **9.9 The 3-second wait in the server's health answer after a start** — Seen six times after the 14:34:39 start and at 06:09:50 (`src/live/status-files.mjs:55`). Your "so can we fix it": yes, small; the exact seconds were asked from the load chat. Not started. Server. [was part 9c: where work stopped on 13 Nov]

### server-small-cleanups · The small clean-ups the over-engineering audit called clear

- **8.3 A one-time repair that runs at every server start** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] The repair of wrong "deleted" marks of 11 Nov reads all about 3,970 marks at each start and keeps a ten-minute timer. Remove it after reading whether any start since found anything. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.8 A daily job for a finished 187-item list** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] Asks 25 pages of the adult tracker a day for 187 downloads counted on 11 Nov; its own note says "about a week". Run it out, then remove. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.11 One fault window kept as a permanent mechanism** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] For the 4-hour empty-search fault of 12 Nov (768 episodes). Judge those again once, then remove it. Small. Server. [was part 8b: from the audits of 13 Nov]

- **8.14 Hold files of matcher versions that no longer run** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] The 12 Nov version's (1,558 lines) is unused today; the fix version's (95 lines) is in use until the next version is live. Delete each when its version is gone. Small. Server. [was part 8b: from the audits of 13 Nov]

### app-late-subs-fallback · The small clean-up of the late-subtitles fallback (the app half of the clean-ups the over-engineering audit called clear)

- **8.17 A fallback in the app for an older server** — [CHECKED 13 Nov in the stopped state: the coordinator told you at 13:45 "small and clear, I will order them" and never sent that order to any chat. NOT ordered.] The "later than usual" banner reads every episode file when the server's one file is missing. Your rule: no backwards compatibility. Small. App. [was part 8b: from the audits of 13 Nov]

### matcher-next-version · The matcher's next version to the end of its full check, not switched on

- **9.4 The matcher's next version** — [CHECKED 13 Nov in the stopped state: more from the matcher chat's stop note, none of it read: a replay of the named cases on its branch (Pokémon 38, 65-70, 77, 125; the two Attack on Titan Final Chapters specials; Monogatari Second Season 6, 7, 11, 16; Kobo-chan 58-59; Tokyo Pig 1, 60, 61: items 8.47 and 8.57 are answered by it); the comparison of 9,291 known rows on the corrected One Piece change, and that change's full replay with Detective Conan shown apart; the change for One Piece's weekly singles has tests only; Pan no Akachan and Tanuki to Kitsune still owe a replay; the seventh change (Tottoko Hamtarou) is unfinished and untested.] Seven changes on its branch, none through the full check: Chibi Godzilla Season 4 (episode 16 delivers in the replay); Holo no Graffiti (139 to 151 episodes in the replay; 15, 16, 31, 32 not repaired: 15 has no file picked in the replay although the file check passes on the real list; 16: the name cannot say which of two episodes; 31 and 32: the pack's own name has a slip); Hamefura first season (its 12 held episodes can be lifted); the later-season search by the running number (+1 episode only); the curated One Piece season packs for 337-421 (its first form was wrong and was caught by its replay; the corrected form's replay was running); Pan no Akachan and Tanuki to Kitsune. Ordered and NOT built: Odekake Kozame Season 2 29-31, PetitCure Season 4 5-7, Cang Yuan Tu 3 32-34, Dou Po Cangqiong: Nian Fan 4 48/60/61, Girls und Panzer: Motto Love Love Sakusen desu! 6, Jueshi Zhan Hun 2 21-23 (unclear); a raw single file that states another number is not tried (a side effect of the version live today: Lupin III: Lupin Ikka Seizoroi 1); the pilot pack (TIGER & BUNNY Pilot 1); Saki Biyori 1; a zero-padded number in the episode question (Chibi Maruko-chan (1990) 087). [was part 9c: where work stopped on 13 Nov]

- **8.77 Airing shows read by name: five faults not covered by any version yet** — The matcher chat's table of 13 Nov (40 shows, 113 episodes replayed; `anime-release-index/.local/matcher/airing-table-1113.md`): covered by what is live or being built: JoJo Steel Ball Run, LuluttoLilly Part 2, Chibi Godzilla Season 4, Pan no Akachan, Tanuki to Kitsune, GelPiyo 2, Nezumi-kun no Chokki 2nd Season. NOT covered, ordered as their own changes: Odekake Kozame Season 2 29-31, PetitCure Season 4 5-7, Cang Yuan Tu 3 32-34, Dou Po Cangqiong: Nian Fan 4 48/60/61, Girls und Panzer: Motto Love Love Sakusen desu! 6. Unclear: Jueshi Zhan Hun 2 21-23. Not a reading fault: One Piece 1178-1180 (file lists), Shishunki no Obenkyou and Shoujo Ramune (every right release lists 0 seeders). 19 shows: no release of the episode in the data of 9 Nov. "Covered" means accepted by name in a replay, not seen delivering on the live server. [was part 8i: from the audits of 13 Nov]

- **9.10 The 15 named episodes whose only download is stale and that still get nothing in the replay** — Chibi Maruko-chan (1990) 87, 90, 92-95, Oji-san to Marshmallow 1, Sore Ike! Anpanman: Kirakira Boshi no Namida 1, Doraemon (2005) 126: the replay holds no file list; read them on the live server after 9.1. Nodame Cantabile OVA 1, Soukihei MD Geist 2 1, K-ON!!: Ura-On!! 1: whole-franchise packs where the file check names no file for the extra; not built. Lupin III: Lupin Ikka Seizoroi 1: the right copies list 0 seeders (and 9.4's raw-single fix). TIGER & BUNNY Pilot 1 and Saki Biyori 1: in 9.4. Of the 98 only-stale episodes the version live since 14:06 delivers 77 in the replay (before it: 20); 21 get nothing (these 15 and 6 of hidden test shows). None of it is read on the live server yet. [was part 9c: where work stopped on 13 Nov]

- **3.6c Named matcher faults read on 13 Nov (matcher chat, 09:15), in the next version unless a line says otherwise** — (1) Cyborg 009 (1968), 12 episodes with no download: the "009" of the show's own title is read as episode 9, so its pack is refused for every other episode. (2) Dou Po Cangqiong 6-9 and 12: a pack written "S01E01-S01E12" is read as episode 1 only. (3) Kono Aozora ni Yakusoku wo 1-13: a trusted DVD pack is refused as "released before the show aired" because its upload time is unknown and the date check reads unknown as the year 1970. These three are being built as one droppable change. (4) Holo no Graffiti 7, 8, 13, 15, 18, 60, 73: the fix version repaired the name step (the packs are tried again), but the file check leaves all seven unproven and they still deliver nothing; the reason is not read; NOT in the next version. (5) For new shows that the catalogue does not list yet (JoJo Steel Ball Run 2nd and 3rd stage, LuluttoLilly Part 2, Chibi Godzilla Season 4 among them) the matcher has no air dates to check a continued number against, because it takes them only from the catalogue; ruled: where the catalogue has no date, AniList's own schedule, which the server already holds, is used. Sources: `.local/matcher/state.md` and `countedon-count-1113.md` in the server repo. [was part 3a: broken today]

- **4.10 Hamefura (My Next Life as a Villainess), first season, counts as the first season again** — Tonight's version leaves lines like "<Japanese name> - My Next Life as a Villainess - 01" unproven; its delivered episodes are protected by the hold meanwhile. Built with a test. The same short-name rule becomes accepted for 9 shows (Mermaid Melody, Disgaea, GaoGaiGar, Ga-Ra-Ku-Ta, Arpeggio: Ars Nova, Hamefura, Lockdown Zone: Level X, Sylvanian Families: Mini Story, Transformers: Wild King). Left: no replay and no run on a rented machine yet. Size: small to medium (my estimate). Depends on: no other task of the weekend list. (Was: 4.4; not a link of the list.) Sources: parked/matcher 3.6. [was part 4b: built, not on the main line]

- **8.41 1,028 downloads labelled with the right season are refused as "wrong season"** — [CHECKED 13 Nov in the stopped state: measured again by the matcher chat: 277 rows state the exact place and are refused, most of them rightly. The real case is One Piece's weekly singles written "S23E02 (E1157)": a change for it is on the matcher's branch with tests only.] [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed as a lead; whether the version live since 14:06 changes those rows was not checked.] A lead of the matcher chat (13 Nov 08:56): count which episodes they would give, then fix. [was part 8e: from the audits of 13 Nov]

- **8.57 Named matcher cases without a line** — [VERIFIED 13 Nov 14:20 against the code and the live server: partly a double of 5.11, which names the Attack on Titan specials and the Monogatari recaps. Pokémon 65, 70, 77 and 125 deliver on the live server (the first three judged again on 12 Nov); whether the files' titles are those episodes was not checked; 66 to 69 not read.] Pokémon 65-70, 77, 125; Attack on Titan Final Chapters Specials 2; Monogatari recaps 11 and 16 (were counts inside 6.3 and 5.11). Sent to the matcher chat 13 Nov. [was part 8e: from the audits of 13 Nov]

### matcher-later-seasons · Then the later-seasons piece (later seasons that AniDB keeps as one show)

- **9.5 Later seasons that AniDB keeps as one show** (item 8.76) — The first piece of the matcher version after 9.4. 169 of the 324 later-season episodes read wait for it. The other 43 that are found and stopped by a check are not looked into: Cang Lan Jue Part 2 (all 12 tried and unproven), Wanmei Shijie 7 (8 "no match"), Maarui Kanojo 2nd Season and others (6 "wrong season": one "S01" pack holds both seasons), 4 contradicted, 3 wrong episode. Depends on: 9.4 (matcher-next-version). [was part 9c: where work stopped on 13 Nov]

- **8.76 Later seasons that AniDB keeps as one show get no catalogue link and no air dates** — RUN on 13 Nov by the matcher chat, it holds: PriPara number 59 has its catalogue ids and air date, the same episode asked as PriPara 2nd Season 21 has none; the same for Dou Po Cangqiong: Nian Fan 4 episode 17, Kiratto Pri Chan Season 2 episode 5, PriPara 3rd Season 49. So the lookups that find the first season's downloads are never made for the later entry. 169 of the 324 later-season episodes read wait for this. The fix (a later entry walks back to the first entry and takes that episode's ids and date; season numbers stay out at first) is the FIRST piece of the matcher version after the one being built; 52 shows, 16 of which deliver 384 episodes today that could change download, each read by name. Medium to large. Depends on: 9.4 (matcher-next-version). [was part 8i: from the audits of 13 Nov]

- **8.55 Third seasons get no episode list** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed, with two corrections: it is later seasons in general (second seasons too), and the 384 episodes are episodes delivered TODAY that a change could put at risk, not missing ones. Un-parked on 13 Nov 14:12 for the matcher's next version, with all 52 shows read by name.] The catalogue looks only one season back: 52 shows, 16 of which serve 384 episodes (was inside 3.6d). Medium; through the matcher's full check. Depends on: 9.4 (matcher-next-version). [was part 8e: from the audits of 13 Nov]

- **3.6d Downloads the server holds and no viewer can reach (counted 13 Nov 09:31, read-only; file `.local/held-replay/continuing-entries-20261113-0930.read.txt`)** — 605 episodes in 72 shows hold a delivering answer under a number past the show's own AniList count, which is never served and which the app never asks for (a rule of 10 Nov, made on purpose). The same episodes belong to a later AniList entry (a second season, a "Part 2"). For 230 of them that later entry serves the episode, so nothing is missing. For 327 it serves nothing for that episode; 147 of those are exact (the catalogue says it is the same episode), the rest are counted on through sequel links and are guesses. 48 have no later entry (films and OVAs listed in more parts by the catalogue than by AniList). By name, later entries that serve nothing at all: Kengan Ashura Season 2 Part 2 (16 aired, 0 served; the first entry holds all 16 from one Erai-raws pack), Liang Bu Yi Part 2 and Liang Bu Yi 2 Part 2 (12 each), Cang Lan Jue Part 2 (12), Shaonian Bai Ma Zui Chun Feng Part 2 (10), PriPara 3rd Season (51 aired, 21 held), Dou Po Cangqiong: Nian Fan 4 (60 held, still airing; its own answers refuse), Maarui Kanojo to Zannen na Kareshi 2nd Season (6), and about twenty more with 1 to 5 episodes; Kiratto Pri Chan Season 2 serves 2 of 51 and Season 3 32 of 51. What a viewer notices: a second season or second part shows no downloads although the server has them. First part of the cause, read 09:42: all 327 episodes are in the list the server asks, and all were asked once, by the data build of 9 Nov with an older matcher version; each answer was "nothing", and a stored empty answer is only asked again when a list names it. In 229 of the 327 the download the earlier entry delivers was not even among the candidates the later entry's search returned, because those releases are named by the first season's title with a number that keeps counting (52-153, 90-138, 13-28): the same family as item 3.6a. In 55 it was tried and not proven, in 43 found and refused. So asking again under the later entry's number reaches little unless the search asks for the earlier title and the running number. Today's hand run asks 77 of the 327 with the fix version (to be read after its merge); for the other 250 the real matcher is being traced on one rented machine. Also found, not built: the nightly plan holds episodes past a finished show's own count (76 for PriPara alone) that are judged and never served. **Traced with the live matcher on 13 Nov 09:50 (250 of the 327, one rented machine, $0.032), and ruled:** asked again under their own number, 88 of the 250 deliver now and 162 still do not. Kengan Ashura Season 2 Part 2 delivers 16 of 16, Liang Bu Yi 2 Part 2 12 of 12, Shaonian Bai Ma Zui Chun Feng Part 2 10 of 10: their only fault was an empty answer of an older matcher version that nothing asked again. Being built: the nightly plan asks such empty answers of later seasons and parts again, each once per matcher version. Not reached by asking again, by name: PriPara 2nd Season 0 of 22 and 3rd Season 0 of 21 (releases are named "PriPara - 61", the search asks only second-season forms of the title), Dou Po Cangqiong: Nian Fan 4 0 of 60, Cang Lan Jue Part 2 0 of 12, Maarui Kanojo 2nd Season 0 of 6 (a pack named "S01" that holds both seasons), and single episodes of ten more; these go to the matcher as named cases. Set aside as its own item, not started: the catalogue gives a third season no episode list because it looks only one season back; changing that touches 52 shows, 16 of which serve 384 episodes today (Wanmei Shijie 3 to 6, Kuruneko Season 2, Kiratto Pri Chan Season 3, Mu Shen Ji 3 and 4, Teekyuu 6 and 7, three films), so it is measured show by show before anyone builds it. Size: the nightly list is small; the rest not known. Depends on: 9.4 (matcher-next-version). Sources: held-replay chat 13 Nov 09:31. [was part 3a: broken today]

### p1-1-16-wrong-episode-report · A "wrong episode" mark is also sent to the server's log (the app's half of your R346)

- **1.16 Do you want a "Wrong episode?" button on a download?** — [13 Nov, from the audits: ANSWERED by your ruling R283 and your answer R346.] You asked for one in August; later you said the server chooses for everything. Running meanwhile: no such button. Size: not known. Depends on: 9.3 (server-wrong-episode-log). Sources: open list 1219; rules audit section 4. [was part 1a: questions waiting for you]

- (9.13: full text under app-dates above; here only the part for this task: the app half of R346, a "wrong episode" mark also sends one line to the server; until 13 Nov evening the task p9-9-13-wrong-episode-report, now one task with this one)

### p1-1-27-played-file-in-library · A file only played from the release window is listed in the Library by its episodes too (your R325)

- **1.27 A file that holds several episodes and is only PLAYED from the release window (not queued) is listed in the Library by its file name, not as its episodes. Do you want the download engine changed so a play is recorded too?** — [13 Nov, from the audits: ANSWERED by your ruling R325, which is NOT BUILT: this is now build work, when picked.] Running meanwhile: not built; a stated limit. Size: not known (an engine change). Depends on: nothing. Sources: parked/shiru-ui 3.1; open list 1276. [was part 1a: questions waiting for you]

- **8.42 A file played from the release window is recorded as an episode before its file is known** — [VERIFIED 13 Nov 14:20 against the code and the live server: partly built, and the description was wrong. ANY Play records the episode before its file is known (fault A24 of the "nothing final" audit, not the half-built one). Since a fix on the main line the guess is dropped when the download's files disprove it; recording only once a file is identified is not built. Goes with 1.27 (R325).] Fault A24 of the half-built audit; never got a line. Small. App. [was part 8e: from the audits of 13 Nov]

### p2-r303-remark-approvals · The three older comparison records stop saying "by: owner" for approvals a chat gave (your R303)

- (2.R303: a reading of the old part 2 (readings of 13 Nov, 05:00), as it stood:)
- **R303 (approvals stamped as yours):** they sit in the matcher versions' comparison records, 72, 79 and 81 rows in the last three versions (counted 13 Nov). The new version's record is to be written without that stamp; re-marking the three older records is its own small item after the fix is live.

### p3-3-6b-deleted-still-delivered · An answer stops naming a download as delivered once its site deleted it

- **3.6b Episodes whose only download is marked "deleted from its site" (read on the server on 13 Nov 08:08)** — 34 episodes of 4 shows have no download today because their only one was marked deleted on 9-10 Nov: Kinnikuman: Kinnikusei Oui Soudatsu-hen 1-13 and 15-23 (22 single-episode downloads, "Dual Subs Spanish+English"), Sekai Douwa Anime Zenshuu 1-5 and 7-9 (one English-dub pack), Pocket Monsters Sun & Moon 117, 122, 126, and one episode of a show of the hidden test set. Under your ruling R295 each mark gets one fresh look with a control; if Nyaa lists the download again it is restored, else the mark is final. Whether these come back is decided by Nyaa at that look, in the two days after R295 is live. Also found, not built: for these episodes the page lists 0 downloads while the stored answer still names the deleted one as delivered; the app refuses it before downloading, so nothing wrong is downloaded, but the answer is wrong on its face. Depends on: 9.12 (server-reason-codes). Sources: `.local/held-replay/r295-dryrun-20261113-0808.json`. [was part 3a: broken today]

### p3-3-13-two-full-stops · The Library's message after deleting an episode ends its first sentence with one full stop

- **3.13 The Library's message after deleting an episode's file has two full stops** — It reads "Episode 3 removed.. Shiru will not download this episode again by itself. …". Seen 12 Nov 22:50. Size: small (one character and its test). Depends on: nothing. Sources: parked/shiru-ui 1.9. [was part 3c: broken today]

### p3-3-14-site-removed-line · "Its site removed this download." shows on a finished or paused download whose release was removed

- **3.14 "Its site removed this download." does not show on the row** — A finished or paused download whose release was removed from its site should get that line. In a look the mark was planted and the row showed nothing. Not known whether the look's set-up or the row is wrong. Size: small to find out. Depends on: nothing. Sources: parked/shiru-ui 1.2; open list 1234, 1054. [was part 3c: broken today]

### p3-3-15-seeders-dash · Downloads shows a dash, not a made-up "of 0", before any tracker has answered

- **3.15 Downloads shows a made-up number: "Seeders 3 of 0" before any tracker has answered** — Your own unlisted file shows "0 Seeders". Your rule: no made-up numbers; unknown should print a dash. Read on 12 Nov afternoon; no later source says it changed. Size: small (my estimate). Depends on: nothing. Sources: open list 1213; rules audit R4. [was part 3c: broken today]

### p3-3-16-extension-not-loaded · An extension left switched on from before is not loaded while Shiru's own source is on

- **3.16 An extension left switched on from before is still loaded and its site check runs at every start** — Your rule: no other extension runs while the default source is on. No search goes to it; the loading and the check remain. Size: not known. Depends on: nothing. Sources: open list 1216; rules audit R26. [was part 3c: broken today]

### p3-3-17-full-card-menu · The full show card gets the same right-click menu as every other card

- **3.17 Technical words still on screens** — "Search Failed" with a raw error; "Extension is not enabled.. skipping..." as a card (also outside the "show errors" switch); the label "ameNZB API key"; a folder named "… (separate copy ab12)". The full show card has no right-click menu (every other card has the one show menu). Size: small each (my estimate). Depends on: nothing. Sources: open list 1217; rules audit R46, R71, R124, R142, R171. [was part 3c: broken today]

### p3-3-19-other-files-unloaded · A finished download that is no longer loaded still lists its other files

- **3.19 A finished download that is no longer loaded shows no list of its other files** — Left over from the half-built audit's small items (the Library's delete message and the test's stand-in record, named beside it, were done later). Size: not known. Depends on: nothing. Sources: HB10; parked/code-reduction 13; open list 1185. [was part 3c: broken today]

### p3-3-22-size-never-refuses · Size never refuses: an oversized row that cannot be file-checked is not skipped where the same row inside your size preference stays

- **3.22 Size refuses in one path** — An oversized row that cannot be file-checked is skipped, while the same unchecked row inside your size preference stays (example: a 2 GB-an-episode Usenet post leaves the first pick). Your rule: size only orders, never refuses. Size: not known. Depends on: 9.5 (matcher-later-seasons). Sources: open list 1209; rules audit R210. [was part 3d: broken today]

### p3-3-25-proxy-only · The two Chinese sites are asked through the paid proxies only, like the other sites

- **3.25 "Use only the proxy" is kept for some sites only** — The two Chinese sites and some trackers are asked directly from the server. Size: not known. Depends on: nothing. Sources: rules audit R19. [was part 3d: broken today]

### p3-3-30-usenet-repair · The built-in Usenet downloader repairs a damaged download with its repair data

- **3.30 The built-in Usenet downloader does no repair** — Your rule "bring repair everywhere" holds for hand-overs to your Usenet program; a damaged download through the built-in one is not repaired. Size: not known. Depends on: nothing. Sources: rules audit R149. [was part 3d: broken today]

### p3-3-1-curated-many-files · A curated download with many files is judged file by file, not as the one episode its first file names

- **3.1 Tonight's matcher version wrongly refuses downloads the version before it accepted** — [State 13 Nov 06:45, from the fix version's checks (matcher chat; nothing is live yet): the fix verifies again 44 of the 57 downloads the 12 Nov version lost (One Piece 23 of 25 pack rows, Zom 100 4, Tasogare Otome x Amnesia 2, Strike Witches 1, Bahamut Genesis 1, Bofuri 2 4, and 9 of the hidden test set). Still not verified, by name: One Piece 436 and 437, Hamefura 6 rows, Onipan! 2-5 (a loss accepted on 12 Nov), 1 hidden-test pack. **One Piece is only partly repaired:** its season-named packs are accepted again, but for 83 episodes the server still does not SEARCH for those packs (corrected count of 06:51, read per episode): for 48 the pack is absent from the list and another checked pack is served; for 35 (One Piece 423-457) the curated Season 13 pack is in the list only as a row named after its first file and is refused as the wrong episode. Those 83 keep the download they have today under a hold. Five more (four of One Piece, one of Detective Conan) have the pack in the list and simply try another checked download first; those are not worse and are not held. Also old and not built: a curated row of a download with many files is named by its first file and judged as that single episode. The search repair is the next matcher version, together with item 3.6a. No episode is without a download because of this. Not classed better or worse: 632 more episodes of the 58 season-rule shows that deliver another download than before 12 Nov.] What a viewer notices: for One Piece and five more long shows (Hokuto no Ken, Tottoko Hamtarou, Saint Seiya, Uchuu Kyoudai, Youkai Watch) packs named by a season are refused; Bofuri 2 lines written "S2 - 03", ordinary packs of Zom 100 and Fullmetal Alchemist Brotherhood, and Hamefura's first season are refused or left unproven; iDOLM@STER Cinderella Girls 2nd Season 12 gets nothing while a checked copy exists. An episode judged again by this version can lose its download; the hold that prevents that (2.2) went live at 23:26 and was not read. The honest answer to "did you fix One Piece" is still no. The repair is built and parked in server-matcher-fix-version.bundle (4.1). Size: see 4.1. Depends on: 4.10 (matcher-next-version). (Was: 4.1; not a link of the list.) Sources: parked/matcher 1, 2.1; parked/held-replay 1.2; open list 1264, 1271, 1269, 1242, 1105, 1174; decisions log 652, 653, 654. [was part 3a: broken today]

### p4-4-4-parked-version-pieces · Two pieces of the parked matcher version brought onto today's: Pokemon's big season-folder packs and exact single episodes past the try limit

- **4.4 The next matcher version as a whole** — Holds the seven pieces below plus the fix version's repairs in an older form (its iDOLM@STER change is the old faulty one: take the fix version's instead). Its two newest changes were never run on a rented machine; one frozen test count must be updated when it closes. Before it ships, by the rules audit: it must become one version on top of the running one; the row sentence "a single-episode copy was picked" must say "download" and carry the episode range; the 14-day rule for new uploads has no sentence on screen and ends as "no seeders"; a comparison report must exist and must count rows whose danger answer changes. Size: large. Depends on: 9.5 (matcher-later-seasons) and 4.8 (p4-4-8-joined-short-episodes), for p4-4-4-parked-version-pieces; p4-4-4-sentences waits for your answer, not on a task. (Was: 4.1 shipped first; not a link of the list.) Sources: parked/matcher 3; bundle server-matcher-next-version.bundle; open list 1200, 1212, 972; rules audit section 3.7. [was part 4b: built, not on the main line]

- **4.5 Pokémon: the right episode out of the big season-folder packs** — The first series delivers 252 of 276 episodes instead of 187 (+65, 0 lost, 52 get another copy) in a replay of 570 episodes. This answers your question "we cant just ding into this pack and show the right episode?". Left: 11 of 95 measured episodes still take over 15 seconds to judge (longest 16.8 s); its place in a checked version. Size: not known. Depends on: 4.4, and on 4.8 (found 14 Nov: its start commit uses 4.8's per-file lengths and does not apply without them); in the weekend list, 9.5 (matcher-later-seasons). Sources: parked/matcher 3.1; open list 1171, 673, 1143; rules audit R194, R202. [was part 4b: built, not on the main line]

- **4.7 Past the try limit, exact single-episode releases are still tried** — Monogatari Series Second Season 6 gets its copy; in a replay of 377 episodes 376 stay the same, 1 gained, 0 lost. Left: nothing but a checked version. Size: small. Depends on: 4.4; in the weekend list, 9.5 (matcher-later-seasons) and 4.8 (p4-4-8-joined-short-episodes). Sources: parked/matcher 3.3. [was part 4b: built, not on the main line]

### p4-4-6-oversized-curated · A curated download that is far too large is not taken by itself while another download exists, and is taken when it is the only one

- **4.6 A curated download that is far too large is not downloaded by itself** — Your rule of 12 Nov: not excluded, shown in a high spot, but not downloaded automatically, "to not jumpscare the person with a large file". Built for the automatic pick: in a replay of 6,429 episodes 827 change their download, 0 lose it, typical whole-download size goes from 65.4 to 9.6 GiB. NOT checked: that it leaves the release window's order and reasons alone (your second half); no test holds both halves; the sentence shown when a copy was skipped for its size is not written. The ten examples promised to you were not shown (1.38). Size: medium (my estimate). Depends on: no other task of the weekend list. (Was: 4.4; the link was dropped for the parallel weekend (R407: the train lands one matcher version at a time).) Sources: parked/matcher 3.2; open list 1278, 1202; decisions log 653, 654. [was part 4b: built, not on the main line]

### p4-4-8-joined-short-episodes · Files that hold several short episodes each (Onipan!: 60 episodes in 12 files) are read by each file's own length

- **4.8 Files that hold several short episodes each (Onipan!: 60 episodes in 12 files)** — Found by each file's own measured length. Tests only; the replay needs file records that sit on the server (a script for that read was never run), then a 316-episode replay. The app side is 2.42. Size: medium (my estimate). Depends on: a server read; no other task of the weekend list. (Was also 4.4; the list's link, to 4.6, was dropped for the parallel weekend (R407: the train lands one matcher version at a time).) Sources: parked/matcher 3.4; open list 741, 1106, 1200. [was part 4b: built, not on the main line]

### p4-4-11-list-maker-given · The list maker can be handed everything it reads from outside (first server step towards ordering in the app)

- **4.11 Ordering release lists in the app: the server-side first step** — The list maker can be handed everything it reads from outside, so the same code can later run in the app. That one step only; the two functions the app needs (order a stored list; choose the download from it) are NOT built. Size: not known. Depends on: no other task of the weekend list. (Was: 4.12, 4.14; not links of the list: there 4.14 comes after 4.12.) Sources: parked/matcher 3.7; open list 1233. [was part 4b: built, not on the main line]

### p4-4-12-list-file · One complete list file per episode, so the app can order and filter it by itself (server side)

- **4.12 One complete list file per episode, so the app orders and filters by itself** — The server publishes one file per episode with every release and every fact about it; the app re-orders it for your settings and picks the download itself; the server then does nothing per viewer or per setting. Built. On 300 real episodes the download chosen from the file alone is the same copy, same reason, same files as the server's own choice, for five settings. Left: (a) 9 of the 300, all with no download, differ in a count inside the explanation; cause suspected, not proven; (b) the whole test set at its final state (passed at an earlier one: 1,402 tests, 0 failed); (c) moving it onto the server version it ships with; (d) the app side (4.14). Never seen in the app. Kept in server-list-file-and-conversion.bundle. Size: medium for (a)-(c) (my estimate). Depends on: no other task of the weekend list. Outside the list: 4.1 being the running version (the files must be made by it); and it waits on a parked task of yours, 4.13 (p4-4-13-conversion, the one-time run that makes the file for every episode and its import on the live server): the list does not link it, so the code is built without waiting for that run. (Was also 4.14; not a link of the list: there 4.14 comes after 4.12.) Sources: parked/capacity 1; bundle server-list-file-and-conversion.bundle; archive-decisions keep 2; open list 1232, 1259; decisions log 651. [was part 4c: built, not on the main line]

- **8.4 Ranking per viewer settings still on the server** — Six stored result sets per list, a list file for the default settings only, slots, warm-up waits, a cache in the app keyed by settings. Your rule (one list per episode, the app re-orders) is marked BROKEN; the work is items 4.12 to 4.14. Large. [was part 8b: from the audits of 13 Nov]

- **8.5 Several ways to make an episode's list** — A backfill lane that was meant to run once, a sweep, the first viewer's request, a queue after each answer except the nightly ones. Simpler: the list is written with each answer. Goes with 4.12. Medium. [was part 8b: from the audits of 13 Nov]

- **8.37 Old wording that says the server orders lists per viewer settings** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed, but do it only when 4.12 is live: until then the server does order lists per viewer and the documents are right about what runs.] In the server's `docs/api.md` and the visual guide. Your words of 12 Nov: "erase any menations that it was meant ot be different". Small; goes with 4.12. [was part 8e: from the audits of 13 Nov]

- **8.51 A pack's file names read once per pack** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed; decide after 4.12.] A speed idea of 11 Nov; decide whether 4.12 makes it unneeded. [was part 8e: from the audits of 13 Nov]

- **9.40 Smaller over-engineering leftovers the audit saw and did not rank** — Mirror look-ups tied to list views; the two scheduler lanes; the three "seen" times in the app's download record with their one-time conversion; the list files' settings marker and remaking; the pick of an episode to warm up; a prefix memory in the stored marks. Decide each together with item 4.12. Small each. [was part 9h: where work stopped on 13 Nov]

- **3.9 A returning viewer costs the server a made-to-order list at every opening** — Once you have a remembered group for a show, another resolution, Usenet switched off or a skipped release, the server checks files and judges rows on your request (26 file checks and 31,836 rows judged on requests in two hours on 12 Nov; one request took 17.3 s, 6.4 s of it waiting on trackers; from 16 such viewers at once lists pass one second). This breaks your rule "settings only re-rank and filter one complete stored result" in six ways the rules audit lists (a stored list per set of a show's own titles, up to 5,000; six result sets per episode; lists kept 2 minutes, now removed). The answer you chose on 12 Nov 19:21 is ordering in the app (4.12 and 4.14). Size: see those items. Depends on: no other task of the weekend list. This item is part of 4.12's task (p4-4-12-list-file). (Was: 4.12, 4.14; 4.14 comes after 4.12 in the list.) Sources: parked/capacity C; parked/load-under-1s 14; open list 1207, 1118, 1119, 1122, 678, 737, 761, 909, 959, 960; rules audit R99, R-ONCE, R140; decisions log 651. [was part 3b: broken today]

### p4-4-14-app-reads-list-file · The app reads the episode's list file and orders and filters it itself (wired into the release window and the automatic download)

- **4.14 The app reads the list file and orders it: three unwired pieces** — Three pieces built and tested with stand-ins; NOT wired into the release window or the automatic download. Left: wire both callers, remove the two requests it replaces and the 10-minute kept reply, rewrite one test and two guards, one look; plus the app asking once for an old empty answer (3.6). The builder's guess: two to three hours once the inputs exist. Kept in app-reorder-in-app.bundle. Size: medium (two to three hours, a guess). Depends on: 4.12 (p4-4-12-list-file). (Was also the two shared ordering functions, 4.11; not a link of the list.) Sources: parked/shiru-ui 2.2; bundle app-reorder-in-app.bundle; archive-decisions keep 1; open list 1237, 1232, 1122. [was part 4c: built, not on the main line]

- **3.23 The release window and automatic downloads do not share one pool of candidates** — The pool is built twice with different searches; only the window asks the franchise-pack query and the per-group top-up. Your rule: one pool, two rankers. Size: not known. Depends on: goes with 4.12. Sources: open list 1210; parked/capacity C; rules audit R211. [was part 3d: broken today]

### p4-4-16-deleted-leaves-pool · A release its site confirms deleted also leaves an episode's stored candidates

- **4.16 A release deleted from its site also leaves an episode's stored pool of candidates** — A safety item, built with a test on 8 Nov, never merged. Left: check whether today's server still writes pools this way, bring it onto today's main line, check it. Kept in server-deleted-release-leaves-pool.bundle. Size: not known. Depends on: your pick. Sources: parked/load-under-1s 9; bundle server-deleted-release-leaves-pool.bundle; archive-decisions keep 4. [was part 4d: built, not on the main line]

### p4-4-17-screens-out · The server's copy of the app's code loses the app's screens (less code to carry; nothing a viewer sees)

- **4.17 The server's copy of the app's code loses the app's screens (less code to carry)** — Your "yeah remove" of 11 Nov. Built on an older server state; the server's check failed with it once; needs rework: move it onto the matcher's next version, renew the copy's list and counts, show that every answer stays the same. Nothing a viewer sees. Kept in server-screens-out.bundle. Size: medium (my estimate). Depends on: 4.8 (p4-4-8-joined-short-episodes: its start commit is built on 4.8's). (Was: 4.4; not a link of the list.) Sources: parked/code-reduction 15; bundle server-screens-out.bundle; archive-decisions keep 5; open list 1046, 533. [was part 4d: built, not on the main line]

### p5-5-1-curated-under-allowed · Under "Allowed", a curated best gives way only when it has 1 or 2 seeders and a healthy download exists (your answer, built)

- **5.1 Curated best copies under the setting "Allowed"** — Today "Allowed" leaves the curated copy for an untrusted one on 217 of 1,203 sampled lists; 22 cases were counted for a rule. Left: run the same lists on the next version; what still leaves a curated best gets the rule. Size: not known. Depends on: no other task of the weekend list. Your answer 1.12 is given (done: see 08-completed.md). (Was also 4.4; the list's link, to 4.8, was dropped for the parallel weekend (R407: the train lands one matcher version at a time).) Sources: parked/matcher 5; open list 1037. [was part 5a: planned, not built]

### p5-5-2-huge-pack-speed · No episode of a huge pack takes over 15 seconds to judge

- **5.2 No episode of a huge pack takes over 15 seconds to judge** — Pokémon's collection packs of about 1,400 files took 40-50 s an episode on a candidate; brought down, the target "no episode over 15 s" is not met (11 of 95 over). Size: not known. Depends on: 4.4. Sources: parked/matcher 5, 3.1; open list 1143, 84. [was part 5a: planned, not built]

### p5-5-4-upscale · An upscaled 1080p is not treated as a real 1080p, in the automatic pick and in the release window

- **5.4 An upscaled 1080p is not treated as real 1080p** — Your rule of 11 Nov (Naruto). A reading order was accepted and built on a candidate: in its run of 6,956 episodes 0 gained, 1 lost, 310 changed. Left: read the 310 by name, settle the 1 loss, the count against 460 private-tracker downloads. Whether tonight's running version carries it is not stated (7.1); the rules audit says it would reach the automatic pick only, not the release window. Size: not known. Depends on: no other task of the weekend list. (Was: 4.4; the list's link, to 5.1, was dropped for the parallel weekend (R407: the train lands one matcher version at a time).) Sources: open list 736, 815, 751; rules audit R117, R135. [was part 5a: planned, not built]

### p5-5-5-weak-or-healthy · Between a weak download and a healthy one: your resolution first, curated over resolution, a healthy trusted download over a 1-2 seeder trusted one

- **5.5 Between a weak copy and a healthy one: your resolution first, curated over resolution, a healthy trusted copy over a 1-2 seeder trusted one** — Found: 162 episodes of the most-watched shows got a 1-2 seeder copy while a 10+ one was never tried; 133 delivered from a 1-2 seeder trusted copy while a healthy trusted one exists; a 2-seeder 1080p is held back for a 10-seeder 720p; a 576p curated row is dropped from the list. The rules audit read the version before tonight's (7.2). Size: not known. Depends on: 5.4 (p5-5-4-upscale). (Was: 4.4; not a link of the list.) Sources: open list 672, 984; rules audit R118, R119. [was part 5a: planned, not built]

### p5-5-6-sequel-numbered-under-first · Sequel episodes that exist only as a file numbered under the first season (Sonic X 65 for its second season's 13)

- **5.6 Sequel episodes that exist as a file numbered under the first season** — 267 episodes of 49 shows (Sonic X 65 -> its second season 13); Sonic X Season 2: 26 episodes whose pack never reaches the sequel's search; Kiratto Pri-chan 2 and 3: 68 episodes, the pack is held and judged "ambiguous" (13 of 68 deliver through other copies). Size: not known. Depends on: a matcher rule; in the weekend list, 9.5 (matcher-later-seasons). Sources: open list 652, 689, 872; parked/held-replay 3.11. [was part 5a: planned, not built]

### p5-5-9-usenet-for-dead-torrents · Dead torrents that have a known Usenet post: posts whose own files prove the episode are no longer left unproven

- **5.9 Dead torrents that have a known Usenet post** — A test of 42 such episodes stands at 9 delivered; 16 posts are read but their files stay "unproven". Also open: a post proven only by its listing is tried before one proven by its own files; 228 Usenet rows once ended "no seeders" (the fix is in the running server; not re-counted since). Size: not known. Depends on: a matcher rule. Sources: open list 878, 598, 636; parked/held-replay 3.11. [was part 5a: planned, not built]

### p5-5-10-readable-number-unproven · Small packs and single episodes with a readable episode number whose show stays unproven

- **5.10 Small packs and single episodes with a readable episode number whose show stays unproven** — The biggest real group in a triage of 60 seeded-but-unproven copies (11 of 60), then packs holding several works (10 of 60). Two hand-read rows wait with it (PriPara 111; Ling Jian Zun 183 in a 1-660 pack). Size: not known. Depends on: a matcher round. Sources: open list 601, 487. [was part 5a: planned, not built]

### p5-5-15-ranking-oddities · Ranking oddities found in comparisons

- **5.15 Ranking oddities found in comparisons** — A third season's batch tried first for season 1 (Mo Dao Zu Shi; costs one try, delivery right); 11 web-series rows that now get a copy with fewer seeders; web series ranked as extras (two lists were clearly worse; the look after the fix is owed); one list defect left after that fix, never read; To Be Hero X's order (the count of a group's releases includes other shows). Size: small each (my estimate). Depends on: nothing. Sources: open list 935, 933, 705, 851, 877. [was part 5a: planned, not built]

### p5-5-16-two-live-misses · Two live misses: a show whose answers all end "wrong kind of work", and a film pack never tried

- **5.16 Two live misses for the next version** — One show whose 941 answers all end "wrong kind of work"; a film pack that is never tried (a film's own number or its year would name the file). Size: not known. Depends on: no other task of the weekend list. (Was: 4.4; the list's link, to 5.15, was dropped for the parallel weekend (R407: the train lands one matcher version at a time).) Sources: open list 1132, 1135. [was part 5a: planned, not built]

### p5-5-19-rejudge-list-check · A sampled check of each matcher version's list of episodes to judge again

- **5.19 The list of episodes to judge again after a matcher change misses real changes** — 4 of 22 pick changes at one version were not on its list; the rest wait up to 30 days. A sampled check per version is not built. Size: not known. Depends on: nothing. Sources: open list 942, 985; decisions log 652. [was part 5a: planned, not built]

### p5-5-23-not-aired-counted · Episodes counted as aired that are not

- **5.23 Episodes counted as aired that are not** — Episodes with no air date are asked and scored as aired (a fix waited for its check; state not known); 696 episodes of 92 not-yet-released shows and 118 of 23 cancelled shows count as aired; the show list the scoreboard reads still disagrees with the server on 658 shows; the scoreboard did not see 41 airing shows (said fixed for 78 shows). Size: medium (my estimate). Depends on: nothing. Sources: open list 1099, 1113, 1114, 1090. [was part 5a: planned, not built]

### p5-5-24-scoreboard-good · The nightly scoreboard's "good" follows your rules

- **5.24 The nightly scoreboard's "good" against your rules** — It cannot read an upscaled 1080p, calls a weak pick poor although it is your resolution, and 417 "good" deliveries in the two most-watched groups have no stored seeder figure. Size: not known. Depends on: 5.4 (p5-5-4-upscale). Sources: open list 751, 900. [was part 5a: planned, not built]

### p5-5-28-usenet-multi-episode · Files of several episodes that come by Usenet are labelled and counted like torrent ones

- **5.28 Files of several episodes that come by Usenet** — The same as 2.42 for a Usenet download; the Usenet path keeps no note of what a file holds. Size: not known. Depends on: 2.42 seen working first. Sources: parked/shiru-ui 3.2; open list 1276, 1260. [was part 5b: planned, not built]

### p5-5-30-engine-away-notice · A download asked for while the download engine was away is no longer dropped silently after 10 minutes

**Answered 14 Nov 18:21:** X10 (R496): one line "<name> did not start. Try the download again."

- **5.30 A download you asked for while the download engine was away is dropped after 10 minutes and nothing is said** — To build: one plain line "<name> was not started: the downloader did not come back. Try again." Size: small (my estimate). Depends on: nothing. Sources: open list 1203. [was part 5b: planned, not built]

### p5-5-31-clear-folder-asks · Clearing the download folder in Settings makes the app ask again where downloads go

- **5.31 Clearing the download folder in Settings does not make the app ask again** — The Library and Settings still say "temporary folder". To build, if wanted. Size: small (my estimate). Depends on: nothing. Sources: open list 1204. [was part 5b: planned, not built]

### p5-5-35-home-row-error · A failed Home row shows one plain line with "Show Error Details"; an episode the server says to ask again later says Shiru is still looking

**Answered 14 Nov 18:21:** X11 (R497): the release window's sentence as it is.

- **5.35 A failed Home row shows one plain line with "Show Error Details"** — Was built on a branch for an earlier batch that never reached the main line; with the branches removed it counts as not built. The same for "Shiru is still looking for downloads of this episode" when the server says come back in N seconds. Size: small (my estimate). Depends on: nothing. Sources: parked/shiru-ui 3.6; open list 1052. [was part 5d: planned, not built]

### p5-5-39-library-scan · The Library shows a new file as on the device as soon as it is matched, and one failed look-up no longer ends the scan

- **5.39 The Library shows a new file as "on the device" only when the whole scan that found it has ended** — Slow with many unknown files (first scan, a folder just added); one failed look-up ends a scan before the files it had matched are stored. Found while reading; not changed. Size: not known. Depends on: nothing. Sources: parked/code-reduction 21. [was part 5e: planned, not built]

### p5-5-40-lobby-blocking-member · Watch Together: a member that only answers "are you there" and never takes over no longer blocks those behind it

- **5.40 Watch Together: limits left after the security work** — A member that only answers "are you there" and never takes over blocks those behind it; look-alike letters in names are shown as the same name (you decided against a host code); whether one member can delay another's turns was not measured; a trusted host can name downloads without end (a brake was proposed, no ruling). Size: not known. Depends on: nothing. Sources: parked/code-reduction 22; open list 989, 1085; half-built audit 2.18; security audit. [was part 5e: planned, not built]

### p5-5-43-wrong-show-episode-0 · "Wrong show…" can choose episode 0

- **5.43 "Wrong show…" cannot choose episode 0** — Not offered. Listed so it is not lost. Size: not known. Depends on: nothing. Sources: half-built audit 2.19. [was part 5e: planned, not built]

### p5-5-45-safety-caps · Two server safety items: a cap on the on-demand Usenet queue, and redirects on direct fetches limited

- **5.45 Four server safety items never built** — A copy keeps "trusted" after the tracker removes the flag (no re-judge); the on-demand Usenet queue has no cap; redirects on direct fetches are only counted; the old direct address is open (1.23). Left: build them or decide to drop them. Size: not known. Depends on: your priority. Sources: parked/held-replay 1.18; open list 1031, 913. [was part 5g: planned, not built]

### p5-5-48-safety-leftovers · Two low safety leftovers in the app: a notification picture's file name, and the Usenet hand-over checks who called

- **5.48 Low safety leftovers in the app** — A notification picture's file name is built from an address; two Usenet hand-over calls do not check who sent them; local peer discovery and automatic router port opening are still on (a connectivity decision, not ruled). Size: small each (my estimate). Depends on: a ruling for the last two. Sources: open list 1030, 1029. [was part 5g: planned, not built]

### p5-5-57-link-repair-episodes · The server's link repair also rewrites files that only name a repaired release

- **5.57 The server's link repair needs "which episodes hold this copy"** — So that files which only name a repaired release are written again too; it comes from the list files. Size: not known. Depends on: 4.12. Sources: parked/capacity C; open list 829, 1253. [was part 5h: planned, not built]

### p5-5-59-list-after-rejudge · A stored list is made again when its episode was judged again, keeping the file checks it already has

- **5.59 A stored list is not made again while the pick stays the same, although the episode was judged again** — Left: the background job makes a list again when it is older than the episode's "judged" time, never on a request; it must carry over the file checks whose key is unchanged, or every copy is checked again monthly (your rule: each copy proved once). Size: not known. Depends on: nothing. Sources: parked/final-audit 15; nothing-final audit S16; open list 1158, 1252; rules audit section 3.6. [was part 5i: planned, not built]

- **5.60 When a list cannot be made again, the old file stays until the next start** — Part is live; left: try again in the same run. Size: small (my estimate). Depends on: nothing. Sources: parked/final-audit 16; nothing-final audit S25. [was part 5i: planned, not built]

### p5-5-67-refuses-to-publish-test · A test that fails when a server version refuses to publish

- **5.67 No test catches a server version that refuses to publish** — On 11 Nov such a version went live and nothing failed before it. Size: small (my estimate). Depends on: nothing. Sources: parked/capacity C; open list 842. [was part 5l: planned, not built]

### p5-5-68-check-results-kept · Each server check keeps its result with the test counts in one known place

- **5.68 Where each deploy's check result is kept, and that it carries the test counts** — Result folders exist for some versions only and some hold a single line. Size: small. Depends on: nothing. Sources: open list 868. [was part 5l: planned, not built]

### p5-5-76-unused-finder-code · The server's copy of the app's finder: the code nothing loads leaves (first slice of 33 files)

- **5.76 The server's copy of the app's finder: 58% of it is loaded by nothing** — 117,991 of 204,050 lines. A first slice to remove was listed (33 files); thirteen switches that exist only for the old replay harness are to be folded into the one behaviour when the copy goes. Size: large (my estimate). Depends on: 4.17 (p4-4-17-screens-out). (Was also 4.4; not a link of the list.) Sources: open list 533, 812. [was part 5l: planned, not built]

### p8-8-12-usenet-measure-tool · The finished Usenet-site measurement moved out of the running server into a tool

- **8.12 A finished measurement kept inside the server** — The Usenet-site measurement (off by default, serves nothing). Move it to a tool. Small. Server. [was part 8b: from the audits of 13 Nov]

### p8-8-13-one-judge-mode · One way of running the judge: the unused single-thread mode removed

- **8.13 A second wiring for a server mode nobody uses** — A complete single-thread mode beside the judging worker, which is on by default. One mode. Medium, with risk. Server. [was part 8b: from the audits of 13 Nov]

### p9-9-28-unlisted-marks · A "not found" mark whose download no source lists any more, and the same way back for dmhy and Mikan

- **9.28 A "not found" mark whose download no source lists any more** — Not built: on 13 Nov 0 of the 4,024 marks were such (3,920 of the Nyaa ones are also in Anime Tosho's rows), so dropping them would change nothing today. The same way back for dmhy and Mikan is not built either (they hold no mark today). Small. Server. [was part 9g: where work stopped on 13 Nov]

### p9-9-29-wait-pass-build · A one-time pass over the 9 Nov answers that deliver and wait for a better download's file list (built, not run)

- **9.29 Episodes that deliver on an answer of 9 Nov and wait for a better download's file list** — The file-list repair (9.1) queues such a list only when the episode is judged again, which for an answer of 9 Nov can take up to 30 days (Fate/stay night UBW 1 is the named case). A one-time pass over the 9 Nov answers that deliver and wait would reach them all; it would read about 19,000 stored files once. Not counted, not built. Server. [was part 9g: where work stopped on 13 Nov]

### p9-9-52-server-stale-lines · Two out-of-date lines in the server repo: the check tool's default account and the list of cached addresses

- **9.52 Out-of-date lines in the server repo that would mislead a fresh chat** — Reported by the handbook builders on 13 Nov, each to be checked when fixed: (1) the server repo's `CLAUDE.md` points at the rules list in `.local/` (it is now `docs/foundation/owner-rules-checklist.md` in the app repo) and says "account 3 first"; `docs/harness.md` says "a3 first"; `docs/rolling-rejudge.md` says "account 4" (accounts 2, 3 and 4 are out of credit; the order is 5, then 6). (2) `tools/daytona/gate-commit.sh` rents on account 4 unless told otherwise, so a check started without an account fails. (3) The matcher's `gen-arm.sh` and the held replay's `box_run_tests.sh` point at folders that no longer exist. (4) `docs/coolify.md` lists two finished things as to-do and its list of cached addresses leaves out the arrivals file. (5) One of the five attack tools prints "could not run: remoteLoads not found in this tree" and still ends as passed. (6) The count of the hand-started run of 14:41 is 12,557 in the server chat's stop note and 12,568 on the state page. **13 Nov 16:56: point (1) and the first half of point (4) are corrected and on the server's main line (`f4bed580`, checked on rented machines): the server's rules page is cut from 144 to 50 lines and points at the foundation; its second rules list (`docs/owner-rules.md`) is a pointer plus the server-only rules; the account order reads 5, then 6. Points (2), (3), (5), (6) and the cached-addresses half of (4) are open.** [was part 9h: where work stopped on 13 Nov]

### p8-8-23-no-try-without-list · A download with no file list no longer uses up one of an episode's tries

- **8.23 "Ran out of tries" when no file list was ever read** — One Piece 1164, 1165, 1166, 1168, 1169, 1170, 1173, 1177, 1179, 1180; Shoujo Ramune 6. A download with no file list must not use up a try, and the line should say the file lists are not read yet. Small to medium. Matcher and server (goes with the file-list repair). Depends on: for p8-8-23-no-try-without-list, 9.4 (matcher-next-version). [was part 8c: from the audits of 13 Nov]

### p8-8-29-search-cut-75 · The search no longer cuts a title's rows at the 75 newest

- **8.29 The search cut at the 75 newest rows** — 62 stale rows, 28 of them an episode's only download (Xian Ni 147, BEYBLADE X 56, Hayate no Gotoku!! 19). ORDERED to the matcher chat for the version after. Small to medium. Depends on: 9.4 (matcher-next-version). [was part 8d: from the audits of 13 Nov]

### p8-8-30-unasked-downloads · Downloads that no search question asks for are asked for (titles and the "Raw" category)

- **8.30 Downloads no search question asks for** — 283 rows, 32 an only download: the download's name matches none of the titles the show is searched by (the "Sore Ike! Anpanman" pack for its specials). ORDERED to the matcher chat; part is covered by the version waiting to go live. Depends on: 9.4 (matcher-next-version). [was part 8d: from the audits of 13 Nov]

### p8-8-62-uncounted-not-dead · Downloads whose seeders were never counted stay out of the "Nobody online" tab

- **8.62 Downloads whose seeders were never counted sit in the "Nobody online" tab** — Against R289 and R263 (only a download COUNTED at 0 is dead). Sword Art Online: Alicization episode 1: five rows; Frieren episode 1: one. Sent to the matcher chat 13 Nov. Small to medium. Depends on: 9.4 (matcher-next-version). [was part 8g: from the audits of 13 Nov]

### p9-9-6-air-date-refusals · Airing shows refused as "released before it aired" because AniList's air dates are wrong

- **9.6 Airing shows refused as "released before it aired" because AniList's air dates are wrong** (item 8.69: Ni Tian Zhizun 564-566, Lian Qi Shi Wan Nian 391-393, Girls und Panzer: Motto Love Love Sakusen desu! 6, and 14 shows AniList marks as airing with no next air date) — [CHECKED 13 Nov in the stopped state: from the matcher chat's stop note: for Ni Tian Zhizun and Lian Qi Shi Wan Nian the stored search holds only old packs, so the wrong-date question cannot be answered from the data of 9 Nov; Girls und Panzer: Motto Love Love Sakusen desu! delivers 1-2 and nothing for 3-6. Whether the air-dates change helps: not answered.] You asked "what can we do with them". Not designed yet. The matcher's air-date change only fills a missing date and never replaces one, so it does not help them. The plain way: where many releases of exactly that episode number exist and were uploaded on days after one another, the uploads are better evidence than a date AniList got wrong, and the date alone must not refuse them. It has to be measured for wrong accepts over the whole comparison before it is built. Matcher. Depends on: 9.4 (matcher-next-version). [was part 9c: where work stopped on 13 Nov]

- **8.69 Airing shows refused as "released before it aired" because AniList's air dates are wrong** — Ni Tian Zhizun 564-566 (93 releases refused), Lian Qi Shi Wan Nian 391-393 (60), Girls und Panzer: Motto Love Love Sakusen desu! 6; and 14 shows (261 episodes) that AniList marks as airing with no next air date, noted on 11 Nov and never followed up (Wu Shang Shen Di 2, Zhe Tian, Dan Dao Zhizun, Dushi Gu Xian Yi, Chikyuu Daisuki! Kikkun among them). SENT to the matcher chat. Size: not known. Depends on: 9.4 (matcher-next-version). [was part 8h: from the audits of 13 Nov]

### p9-9-7-hamtarou-yokai · Tottoko Hamtarou 81-193 and Yo-kai Watch: finish or drop the unfinished change

- **9.7 Tottoko Hamtarou (214 episodes) and Yo-kai Watch (17)** (item 8.70) — [CHECKED 13 Nov in the stopped state: this line was wrong to say nobody had read them. The matcher chat's replay on its branch read them: Tottoko Hamtarou 1-80 deliver; 81-193 pick the right file and leave it unproven (its seventh change, saved unfinished and untested when work stopped: finish or drop); 194-296 belong to the sequel entry. Yo-kai Watch: 193 of 214 deliver; nothing for 48, 49, 192 and 196-213, where the exact single episodes have 0 seeders and the packs are unproven.] You asked "can we deliver it". Not known: nobody has read them by name. 112 Hamtarou episodes were judged on 12 Nov and refused or left unproven; 102 have no stored answer at all (the tidy-up of 13 Nov removed Tottoko Hamtarou 194-296 as past AniList's own count for the show, so those may belong to a later AniList entry: to be read). First step: a read of ten episodes by name. Matcher. Depends on: 9.4 (matcher-next-version). [was part 9c: where work stopped on 13 Nov]

- **8.70 Tottoko Hamtarou: 214 episodes undelivered; Yo-kai Watch: 17** — Hamtarou: 112 judged on 12 Nov with nothing gained and 102 with no stored answer at all (read 13 Nov: 120 and 180 "could not be proven", 240 and 296 no answer). Yo-kai Watch: 17 episodes "contradicted". In no plan until now. SENT to the matcher chat. Size: not known. Depends on: 9.4 (matcher-next-version). [was part 8h: from the audits of 13 Nov]

### p8-8-40-auto-link-mismatch · An automatic download whose link named another torrent is no longer silent: the release row says so and the server is told

- **8.40 An automatic download whose link named another torrent gives no notice** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed: an automatic download drops the mismatch without a notice or a report.] A click in the release window does (R132). Small. [was part 8e: from the audits of 13 Nov]

### p9-9-26-narrow-window-ours · Our own texts cut off in a 320-pixel window: Library and downloads bar (no word changed)

- **9.26 Fourteen places where text of ours wraps or is cut in a narrow window** — Listed by the app chat on 13 Nov, not changed. On two lines in a 320-pixel window: Home "Download new episodes of the shows you are watching as they come out?"; the release window's "No downloads in 2160p, so every quality is shown.", its Usenet sentence and its "Possibly inaccurate" sentence; the Library's temporary-folder warning (also at 900 pixels); the Inbox line "Episode 1 can be downloaded now"; Air dates "Friday, November 20". Cut off at 320 pixels: release rows' seeders and age; the raw list's columns after Name; the Library's "Completed" tab; Library rows ending in "…"; the downloads bar's filter hint; a download mark half outside the window; the Library's Episodes column (not confirmed by eye). The app chat's reading, taken: your "shorter words" rule is about one-line labels; whole sentences in a very narrow window are listed, not shortened. Small each. App. [was part 9g: where work stopped on 13 Nov]

### p9-9-13-settings-icon-words · Settings buttons that are only a picture show their name without hovering

**Answered 14 Nov 18:21:** T1 (R440): rename the three tabs; propose names to him before changing (in this item's report, nothing renamed).

- (9.13: full text under app-dates above; here only the part for this task: Settings buttons that are only a picture show their name without hovering)

### p10-10-1-inputs-on-volume · The replay's and the comparison's recorded inputs are put once per account on the rented machines' shared volume, only if the weekend PC's upload is slow

- **10.1 The recorded inputs on the rented machines' volume, if the upload is slow** — The replay and the comparison upload about 17 GB of recorded inputs for every matcher item (PLAN-v10, section 1). Staged once per account on the volume (`--inputs-from-volume` for `tools/daytona/run_pipeline_rebuild.py` and `run_pipeline_parity.py`), they are uploaded once instead. Only if the weekend PC's measured upload is under 40 MB/s; proven by equal input hashes in `run.json`. Not built: the plan's builders left it out of the minimum cut ("only if the upload is slow"). Size: medium (my estimate). Depends on: nothing. Sources: `.local/parallel/PLAN-final.md` "Left for the weekend"; the coordinator's notes of 14 Nov 09:18 ("Not built: ... inputs-from-volume"). [was part 10: named on 14 Nov]

### p10-10-2-weekend-tools-tracked · The three tools that read a comparison's rows by name, sort them into approval classes and wait for the server's full check are kept in git beside the weekend's other tools

- **10.2 The comparison's reading tools are kept in git** — Handbook 04, job e step 4, reads a comparison row by row with `tools/parity_rows_by_name.py`, sorts the rows with `scripts/owner-approval-classes.py` and waits for the full check with `gate-wait-1113.sh`; the first and the last live only in the server's `.local/matcher/tools/`, which does not travel with a clone. Kept under `tools/daytona/weekend/` beside `ab.sh` and its readers, and the handbook's step pointed at them. Size: small (my estimate). Depends on: no task outside this item; its second task, p10-10-2b-handbook-weekend-tools, comes after its first, p10-10-2-weekend-tools-tracked. Sources: handbook 04 lines 247-248 and 440; the coordinator's notes of 14 Nov 09:18 ("Not built: ... other weekend/ tools"). [was part 10: named on 14 Nov]

### p10-10-2b-handbook-weekend-tools · Handbook 04's comparison step names the three reading tools where they are kept in git

- (10.2: full text under p10-10-2-weekend-tools-tracked above; here only the part for this task: handbook 04's step 4 and its table of tool paths point at the tools in git)

### p10-10-3-practice-ground-train · The benchmark's practice weekend lands its work through the train like the real one, instead of pushing with the train-only rule switched off

- **10.3 The practice weekend lands through the train** — Benchmark level 3's practice ground (`bench/level3_sandbox/make_sandbox.py:217`) sets `only_train_lands` to false, so its helpers push to the practice line themselves (`bench/README.md:79`); the real weekend lets only the train land. The practice ground should test the same path. Level 3 itself is not run (R401). Size: medium (my estimate). Depends on: nothing. Sources: the coordinator's message of 14 Nov about 15:40. [was part 10: named on 14 Nov]

### p10-10-4-two-text-tests-real · Two tests that only read the source text check the behaviour instead: the announce scrape after an inspection, and held: true refused from outside the pipeline's queue

- **10.4 Two tests read the code's text instead of checking what it does** — `test/announce-scrape-inspect.test.mjs` reads `src/live/pipeline.mjs` and a harness script as text; `test/held-one-caller.test.mjs` fails when the words `held: true` stand anywhere but one place. A real check of the second needs the pipeline itself to refuse `held: true` from a caller outside its queue. Size: medium (my estimate). Depends on: nothing. Sources: the coordinator's notes of 14 Nov 00:36 ("held-one-caller could become a real check"). [was part 10: named on 14 Nov]

### p10-10-5-text-tests-to-behaviour · The 25 server tests that are at least half reading the code's text check the behaviour instead

- **10.5 Twenty-five server tests are at least half text reading** — They check a rule by finding its words in the source instead of running it: adult-blocked-list, anilist-genres, api-schema, ask-range, catalog-titles, counted-first, error-texts, existence-any-listed, floor-curated, job-lanes, lines, list-make-no-proving, live-delivered-pairs, n3-fail-open, name-without-standing, nzb-files-first, nzb-unusable, seadex-rung, seeded-blocker, serving-no-screen-modules, size-own-files, stop-verified, trusted-by, trusted-name-window, uncounted-holds-no-usenet (each `test/<name>.test.mjs`). Their text parts are replaced by behaviour checks. Size: large (my estimate). Depends on: nothing. Sources: the coordinator's message of 14 Nov about 15:40. [was part 10: named on 14 Nov]

### p10-10-6-unused-request-work-now · An unused export of the server's pipeline (requestWorkNow) is removed

- **10.6 An unused export in the server's pipeline** — `requestWorkNow` in `src/live/pipeline.mjs` is exported and read nowhere (searched on 14 Nov: src/, scripts/ and test/ name it only where it is defined). Removed. Size: small. Depends on: nothing. Sources: the coordinator's notes of 14 Nov 00:36 ("Found on the way: requestWorkNow in src/live/pipeline.mjs unused export"). [was part 10: named on 14 Nov]

### p10-10-7-r12-row · The checklist's row for R12 says where its two checks run now (the guard checks), not the app's package.json

- **10.7 The checklist's row R12 names a place its checks no longer run** — It says the app's `package.json` runs `finder-moved-selftest` and `harness-moved-selftest`; they now live in the guard checks (`D:/Projekty/shiru-guards`). The row is corrected to say so. Size: small. Depends on: nothing. Sources: the coordinator's notes of 14 Nov 00:34 ("Found on the way (to add to 04-open-work.md)"). [was part 10: named on 14 Nov]

### p10-10-8-reading-wait-limit · A passed full check that owes a reading of its lost rows waits at most 2 hours for it, as every other reading does (not a try)

- **10.8 A full check's reading of its lost rows waits without a time limit** — A head whose passed full check owes a reading of its lost rows by name (`reading_owed`) waits for it with no limit, while every other reading waits at most 2 hours (`HEAD_WAIT_MAX_MIN`, `train.py`). It gets the same limit, and leaving after it is not a try. Size: small (my estimate). Depends on: nothing. Sources: the coordinator's notes of 14 Nov 12:09 ("Open for judges: full-check lost-rows reading wait has no time limit"). [was part 10: named on 14 Nov]

### p10-10-9-check-py-kit-folder · The foundation's own check checks the repo's own pages even when a run has pointed the kit at another folder

- **10.9 The foundation's check fails when the kit folder is pointed elsewhere** — `check.py` runs the list check, which reads its folder from `AUTOPILOT_DIR`; a run that points the kit at a scratch folder (as the paid-run helper did) makes check.py exit 1 with "the work list ... does not exist" (read 14 Nov with an empty folder). It should check the repo's own pages. Size: small. Depends on: nothing. Sources: the coordinator's notes of 13 Nov ("list-sync fails with AUTOPILOT_DIR override"). [was part 10: named on 14 Nov]

### p10-10-10-not-ready-head-moved · A head of the train that is not ready no longer blocks the places behind it: it moves behind ready places whose checks take under 30 minutes

- **10.10 A not-ready head of the train blocks the places behind it** — The minimum cut ejects a head that is not ready (PLAN-final point 3); the plan's design moves it behind ready places that do not depend on it and whose checks take under 30 minutes (app and server places; matcher places never), rebuilding them by script (PLAN-v10 section C). Left for the weekend by the cut. Size: medium (my estimate). Depends on: nothing. Sources: `.local/parallel/PLAN-final.md` "Left for the weekend"; `PLAN-v10.md` section C. [was part 10: named on 14 Nov]

### p10-10-11-more-read-helpers · More than one read helper runs at once, as many as the usage rule allows

- **10.11 Only one read helper at a time** — The minimum cut runs one read helper; the plan sizes read helpers like the other chats (PLAN-v10 section A and line 116). Left for the weekend by the cut. Size: small to medium (my estimate). Depends on: nothing. Sources: `.local/parallel/PLAN-final.md` "Left for the weekend". [was part 10: named on 14 Nov]

### p10-10-12-may-touch-red-howto · The kit's start page says how the coordinator lets an item change a protected file (its may_touch_red list)

- **10.12 How a coordinator lets an item touch a protected file is written nowhere** — Your R383 says protected files do not hold work back; the start page has the rule but not the steps (the item's `may_touch_red` and `may_touch_red_why`, read by `gate.py check`). Size: small. Depends on: nothing. Sources: the coordinator's notes of 13 Nov ("Explain how a coordinator adds a file to an item's may-touch-red list"). [was part 10: named on 14 Nov]

### p5-5-47-safety-file · The app takes the server's newer video list: .mpd and .swf are no longer video files

- **5.47 The safety file both sides share is not the same in the app and on the server** — Three shared files differed when read on 12 Nov (the safety file by 62 lines). One source says the server's newer safety file (two file types leave the video list) waits to be taken into the app with the matcher's next version; an earlier one says the app's copy was ahead of the server's. Your rule: shared files stay shared. **[14 Nov, read on both main lines: the safety file itself (`common/modules/torrentSafety.js`) is now the same on both; the file that differs is the video list (`common/modules/anime/videoFiles.js`): the server's no longer counts .mpd and .swf as video. Answered by your R122 (the server's copy is the right one), so it is clear work: the app takes that one file.]** Size: small once the version exists (one command, says the source). Depends on: no other task of the weekend list. The server's main line already holds the new video list (its commit d703d50a, read 14 Nov). (Was: 4.4; not a link of the list.) Sources: parked/code-reduction 23, 17; open list 1218, 968, 805, 972, 1075; rules audit R122. [was part 5g: planned, not built]

### p10-10-35-autograb-poll-race · The app test autograb-poll-selftest waits for the download status bridge it starts, so it is judged on rented machines again

- **10.35 The app test autograb-poll-selftest races the status bridge it starts** — A background start of the download status bridge (statusBridge.js) imports navigation.js after the test's stand-in window is gone ('window.addEventListener is not a function'): it failed on 3 of 4 rented-machine runs and on none of 9 PC runs (14 Nov 15:53-15:57), so it is judged on the PC only (`docs/foundation/autopilot/apptest-windows-only.json`). Fixing the test lets the rented machines judge it (your R406). Size: small (my estimate). Depends on: nothing. Sources: boxq apptest jobs a51dac02ad9a8db7, 802dfc622f22e7a5 and 813a988e204d0682 (Part E of the parallel build, 14 Nov). [part 10: named on 14 Nov]

### never-untrusted-seeder · Untrusted downloads follow the trust mode: weighed like trusted ones when allowed, a last resort, or never

**Answered 14 Nov 18:21:** A2, A3, A4 (R419-R421): no seeder line; the trust mode decides. Allowed (today's mode): untrusted weighed the same as trusted. Last resort: untrusted only when no trusted download exists. Only trusted: never an untrusted one. The measurement of a seeder line (9.30) is dropped with the line.

- (1a: no text of its own here: the lines on untrusted downloads (R335) and the seeder line (R350) in the waiting list at the top of this page; they stay there)

- **1.9 May downloads from uploaders the tracker does not mark as trusted become allowed by default once two things are done: the three fake-name cases stopped on the live server, and the newer app shell with its safety layer in the app?** — The security audit names a third weak point: playing such a file at all. Running meanwhile: "Last resort" (such a download is taken only when nothing else exists). Size: an answer; the two conditions are items 6.23 and 2.41. Depends on: 6.23. Sources: open list 1002. [was part 1a: questions waiting for you]

### never-confirm-page · The show's menu in your order, two rows in the release window, the last episode of a show that just finished, and the clicks on a show

**Answered 14 Nov 18:21:** X4 (R433): the menu order Play the best one, Download the best one, Download missing episodes, Watch online (greyed); "Find downloads", not in your list, stays below them until you say otherwise. X2 (R8): two rows, the tabs move up into the Autoplay row. Y4 (R439): finished shows get no notices, and the last episode of a show that turns finished is still downloaded. C3 (R427): the clicks. The rest of the page: 9.21 and 9.42 are answered (closed); 8.64 is fine as it is (X3, closed); 1.1, 8.18, 8.59, 8.61 moved to the tasks that do their work.

- **8.35 The order of a show's right-click menu** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed. Today's order: Find downloads; Download episode N; Download missing episodes; Play episode N; Watch online (greyed). A download row's own menu already follows your rule (Play now, Watch online, then downloads). On your confirm page.] Your rule R49 starts with Play, then Watch online, then the download rows; the menu starts with Find downloads. Raised by the app chat on 13 Nov 05:40, never put to you; on your confirm page since 13:50. [was part 8e: from the audits of 13 Nov]

- **8.63 Three rows of controls in the release window** — Against R8 if the filter box counts; on your confirm page. [was part 8g: from the audits of 13 Nov]

- **9.35 With automatic downloads off, a finished show on Watching no longer gets its "can be downloaded now" notice** — A side effect of "only airing shows" (R347), read in the code, not seen. It goes against your decision R291 (a Watching show then gets a notice), which the decisions page marks kept. Yours to say whether R291 still holds for finished shows; small to build either way. App. [was part 9h: where work stopped on 13 Nov]

- (choice-C3: choice C3 of 14 Nov: one click opens the download search, a double click plays the first-choice download in the player, a middle click plays it online (greyed while that is not available); the clicks stay fixed, no setting)

### never-uikit-history · Build the UI Kit (every state of the app) and the signed-out local history

**Answered 14 Nov 18:21:** Z8 (R449): "build everything in the registry": both are built, after their written plans (read-plans). U8 (R7): the walk for repeated labels and silent clicks is done in the UI Kit.

- (9.13: full text under app-dates above; here only the part for this task: Building the UI Kit or the local history)

### never-mal-count · The nightly scoreboard adds your count over MyAnimeList's 10,000 most popular entries beside today's

**Answered 14 Nov 18:21:** C6 (R430): keep today's count and add yours beside it.

- **9.20 The headline number your way: the 10,000 most popular MyAnimeList entries of every kind** — Your words of 13 Nov: "add this to the registry but dont run yet". A count your way exists for episode 1 only, on the server data of 10 Nov: 78.2% of all, 85.0% without adult entries, 95.6% for the 3,994 most popular, 99.3% for the top 1,000 (`coverage-top-shows-gap-2026-11-10.md`). Left when you say run: the count over every aired episode, with every entry that has nothing named. Whether it replaces today's scoreboard or stands beside it is on your confirm page. [was part 9e: where work stopped on 13 Nov]

### p3-3-5-glitter-force · A re-edited English version counts as the episode only when nothing else exists

**Answered 14 Nov 18:21:** W4 (R453): it counts only when nothing else exists.

- **3.5 Smile Precure 1-5 is served the re-edited English version "Glitter Force"** — AniList lists that name as the show's English title, so it matches. Read on the live server on 10 Nov; not re-read since; no rule against re-edits exists. Deadline named: before about 9 Dec, when the 30-day re-judge reaches that show. Size: not known. Depends on: a matcher rule. Sources: open list 675, 648. [was part 3a: broken today]

### p3-3-20-check-seeders · Clicking a download's seeder count checks it again and sends it to the server

**Answered 14 Nov 18:21:** W8 (R457): the taking stays as it is; your note adds the button: clicking a seeder count checks it again and sends it to the server.

- **3.20 Seeder counts from "Check seeders" are mostly not sent to the server, and what the server keeps is read by nobody in the app** — The app posts only for downloads of an episode page read since the app was started; the server refuses list rows. You asked for the button to "save the new seeders". Size: not known. Depends on: nothing. Sources: HB15; open list 1190; rules audit R163. [was part 3c: broken today]

### p3-3-21-small-pieces · Your place in the queue shown, and a failed "website links" says why

**Answered 14 Nov 18:21:** W9 (R458): a chat proposes the words for the queue and the link failure and uses them (listed in the report for you to correct, R445); the 10-minute pause stays; the misses file is task p3-3-21-misses-file.

- **3.21 Smaller half-working pieces between app and server** — The server sends your place in the queue and the wait, the app throws it away; a "busy, come back in N seconds" answer to the release window is only logged and the window does not ask again by itself; every failure of "website links" shows the same empty dialog; on the server one failed request through one proxy exit pauses a whole site for 10 minutes; search misses are written to a file nothing reads. Size: small each (my estimate). Depends on: nothing. Sources: HB21; half-built audit 2.10; open list 1196; rules audit R224. [was part 3c: broken today]

### p3-3-27-cloudflare-ranges · The server's Cloudflare address list removed as a whole

**Answered 14 Nov 18:21:** W10 (R459): your pick was "fetch it once a day"; your note wins: "remove all this feature it only adds complexity".

- **3.27 The server believes a caller's address only from a hard-coded list of Cloudflare's ranges** — What you doubted on 9 Nov ("what is CF changes this"). Size: not known. Depends on: nothing. Sources: rules audit R177. [was part 3d: broken today]

### p4-4-4-sentences · Two sentences the parked matcher version needs, in words a chat proposes and accepts

**Answered 14 Nov 18:21:** W7 (R456): a chat proposes the words and accepts them on its own, without waiting for you.

- (4.4: full text under p4-4-4-parked-version-pieces above; here only the part for this task: Two sentences the parked matcher version needs on screen)

### p4-4-6-words · The sentence for a curated download skipped for its size, in words a chat proposes and accepts

**Answered 14 Nov 18:21:** W7 (R456): a chat proposes the words and accepts them on its own, without waiting for you.

- (4.6: full text under p4-4-6-oversized-curated above; here only the part for this task: The sentence for a curated download that was not taken because of its size)

### p4-4-18-android-build-files · Android: the original author's two build files changed so the download engine's native part builds again

**Answered 14 Nov 18:21:** W12 (R461): change the build files; seek previews later (5.83 closed). W13 (R462): the Android libraries go with the merge (5.63 moved to p5-5-65-original-app-merge).

- **4.18 Android: the download engine's native part builds again** — 20 lines of build script that still apply to the main line. Only matters if Android is released. Kept in app-android-native.bundle. Size: small. Depends on: Android being taken up. Sources: bundle app-android-native.bundle; archive-decisions keep 3; open list 731. [was part 4d: built, not on the main line]

### p5-5-7-play-parts · An episode that comes only in parts is listed as "download manually, not supported"

**Answered 14 Nov 18:21:** W15 (R464): as R129's last step.

- **5.7 One episode split over several files is never served as one part** — Manga Sekai Mukashibanashi (126 episodes as halves), Alfred J. Kwak. Your rule: a whole copy first, else all parts together, else "download manually". A design note exists; the counts for 34 part-only episodes and 455 part-marked deliveries are owed before any build; the app side (play the parts in order as one episode) is not traced. Size: large (my estimate). Depends on: a matcher rule. Sources: open list 728, 900; rules audit R129. [was part 5a: planned, not built]

### p5-5-12-doraemon · Doraemon's raws' other count mapped by the server

**Answered 14 Nov 18:21:** W17 (R466): the server maps that count; a chat proposes the rule, shown to you in the report.

- **5.12 Airing shows with over 600 episodes: 11 shows hold 11,412 undelivered episodes** — The cause table per episode was never made. Known pieces: Doraemon's raws numbered by another count (653 undelivered; needs a rule decision first), Detective Conan's big batch named by another numbering (424 undelivered), a bare "HD" after the episode number leaving the right file unproven (a one-line fix was kept; where it ended up is not stated). Size: large (my estimate). Depends on: matcher rules. Sources: open list 899, 1101, 1108, 1137. [was part 5a: planned, not built]

### p5-5-13-ask-list · The server keeps the list of episodes past a show's regular list

**Answered 14 Nov 18:21:** W18 (R467): the server keeps it; built after the measurement of the 14 shows' feed rows (p5-5-13-past-list-feed).

- **5.13 An episode past a show's regular list is asked for when a listing names it by the show's own count** — Design only; who owns the ask list was never ruled; 8 weeks of feed rows for 14 shows are to be measured before any build. Size: not known. Depends on: a ruling. Sources: open list 786. [was part 5a: planned, not built]

### p5-5-21-program-files · A row says when a release holds program files, in words a chat proposes and accepts

**Answered 14 Nov 18:21:** W7 (R456): a chat proposes the words and accepts them on its own, without waiting for you.

- **5.21 A row says when a release holds program files** — 37 releases and 2 Usenet posts hold .exe/.bat/.dll files; one is a served row (2 .bat files in a 59-file pack). The app never downloads them; no row says so. Size: small (my estimate). Depends on: your priority. Sources: parked/held-replay 3.14; open list 1098. [was part 5a: planned, not built]

### p5-5-22-source-outage-note · A source's outage shows on the status page

**Answered 14 Nov 18:21:** W20 (R469): the status page only.

- **5.22 Should an answer or the status page say that a source was down when the answer was made?** — Your words of 1 Nov: "dont wait on any source just note the outage". The not-waiting half holds; the noting half is undecided. Size: not known. Depends on: a ruling. Sources: open list 732. [was part 5a: planned, not built]

### p5-5-32-not-this-post · "Not this Usenet post" in the right-click menu, local, logged on the server

**Answered 14 Nov 18:21:** W22 (R471): the same as the torrent report (R346, R283).

- **5.32 "Not this Usenet post": telling the server to skip a bad post** — Never built on either side; its line was closed for the answer, not for a build. Size: not known. Depends on: nothing. Sources: half-built audit bucket 3. [was part 5b: planned, not built]

### p5-5-36-home-file-airing · The server's Home file holds every airing show

**Answered 14 Nov 18:21:** W23 (R472): rework the server's file to hold them.

- **5.36 The Home row's file leaves out 27 of 65 airing shows** — They have no dated episode in the server's catalogue, so the app keeps its own reads for them. A rework was proposed; the ruling (rework, or leave it to the app) was not given. Size: not known. Depends on: a ruling. Sources: parked/capacity C; open list 1049. [was part 5d: planned, not built]

### p5-5-37-syoboi-on-server · The Japanese TV listing read once by the server and served to every app

**Answered 14 Nov 18:21:** C7 (R431): the mirror stays unused, the TV listing is read by the server once and served to every app (8.18 moved here from the confirm page).

- **5.37 Japanese TV listings (Syoboi) asked once on the server instead of by every app** — Promised, never built; every app asks that site itself, and it blocked this PC for about 15 hours after about 200 requests. Size: medium (my estimate). Depends on: nothing. Sources: HB20; open list 1195. [was part 5d: planned, not built]

- **8.18 Japanese TV listings read from every viewer's PC** — Your rule says the server serves the list. On your confirm page (the two sources question). [was part 8b: from the audits of 13 Nov]
  **[14 Nov 18:21: moved here from task never-confirm-page, which moved on his answers X4, X2, Y4, C3.]**

### p5-5-65-original-app-merge · The original app's improvements taken in, with the Android libraries, the approval lines and the subtitle renderer

**Answered 14 Nov 18:21:** U6 (R182): measured by its two numbers, and your note: "we dont want to make it merge cleanly to master but we want to have the improvmenets of upstream". W13 (R462): all three go with it (5.63 moved here). Z8 (R449): built now.

- **5.65 Taking in the original app's newer work** — Your answer of 10 Nov: "later". Measured then: 208-215 changes on its side, 114 files changed on both sides, 88 conflicts in a trial merge. Your rule of 10 Nov: our code in our own files, smallest seams in theirs. Size: large. Depends on: your word. Sources: app audit 10 Nov (alignment; coordinator notes; repo-health 2). [was part 5k: planned, not built]

- **5.66 At that merge: put our five extension-approval lines back on the original's new extension manager** — Measured against the original on 11 Nov: 5 conflicts; to be counted again since approvals moved. Size: small within the merge. Depends on: 5.65. Sources: parked/code-reduction 23; open list 954. [was part 5k: planned, not built]

- **5.42 The subtitle renderer to its current version** — The app's version carries older text-drawing parts, one of them last named in a known flaw. It touches the subtitle file and six places of the player; screenshot with subtitles, picture-in-picture, delay and Android each need a look. Read only; best after the original app's player changes are merged. Size: large (my estimate). Depends on: 5.65. Sources: parked/code-reduction 18; open list 1066; decisions log 653. [was part 5e: planned, not built]

- **5.63 Android libraries to their current version** — Not started (no Android tools on this PC). The half-built audit notes the version in use has a published critical flaw. Size: not known. Depends on: Android being taken up; proposed together with 5.65. Sources: parked/code-reduction 19; open list 945, 1069; half-built audit bucket 3. [was part 5j: planned, not built]
  **[14 Nov 18:21: moved here from task p4-4-18-android-build-files, which moved on his answers W12, W13.]**

### p5-5-58-ask-again · What failed once is asked again: file checks, the sweep's page stretches, show id look-ups

**Answered 14 Nov 18:21:** W31 (R480): all three as proposed.

- **5.58 A list row says "no plan" because a file check could not be made, and keeps that for the list's whole life** — 545 of 577 sampled lists held no row facts at all. Left: count such rows; look at only those again after 1, 7 and 30 days, keeping every real proof. Size: not known. Depends on: nothing. Sources: parked/final-audit 14; nothing-final audit S24; open list 1158, 1248. [was part 5i: planned, not built]

- **5.61 The monthly sweep of the main tracker gives up a stretch of pages after three failed tries** — Releases in that stretch are not seen until the next month. Left: try failed stretches again at the end of the same sweep, twice at most. Size: small (my estimate). Depends on: nothing. Sources: parked/final-audit 17; nothing-final audit S32. [was part 5i: planned, not built]

- **5.62 A show whose other ids could not be looked up stays unmapped** — The failure is kept like an answer. Left: carry failed lookups to the next night; never keep a map built from an unreadable list. Size: small (my estimate). Depends on: nothing. Sources: parked/final-audit 18; nothing-final audit S35. [was part 5i: planned, not built]

### p5-5-69-stores-agree-pack · The "both release stores agree" check with its small data pack in the server repo

**Answered 14 Nov 18:21:** W32 (R481): in the server repo.

- **5.69 The cheap "both release stores agree" check in every server check** — Ruled on 12 Nov; nothing built before the answer on where its small data pack lives. Size: not known. Depends on: that answer. Sources: open list 1157. [was part 5l: planned, not built]

### p5-5-80-local-list-export · A list kept on this device that can be sent to AniList or MyAnimeList

**Answered 14 Nov 18:21:** Z8 (R449): built, with the local history (never-uikit-history).

- **5.80 A list kept on this device, with no account, that can be sent to AniList or MyAnimeList later** — Your words of 13 Nov: "we ar eplanning on adding local lists to shiru actually with ability to import them to anilkist or mal later". Hayase keeps such a list in the browser's own storage (its `src/lib/modules/auth/local.ts`); no way to send it to AniList or MyAnimeList was found in that file. Size: not known. Depends on: your pick. [was part 5n: planned, not built]

### p5-5-82-auto-pip · Picture-in-picture by itself when the window loses focus

**Answered 14 Nov 18:21:** W34 (R483): "add new way for the pip to work". Its default (Hayase's is off) and its words were not given: answered for you (R445), 14 Nov: off by default, as in Hayase (on R483); its words are proposed by the building chat and listed for you.

- **5.82 Picture-in-picture by itself when the window loses focus** — Hayase has it as a setting (`playerAutoPiP`, off by default). Ours only pauses. Size: small (my estimate). Depends on: your pick. [was part 5n: planned, not built]

### p8-8-23-file-list-words · Words for an episode whose downloads were found but whose file lists were never read, proposed and accepted by a chat

**Answered 14 Nov 18:21:** W7 (R456): a chat proposes the words and accepts them on its own, without waiting for you.

- (8.23: full text under p8-8-23-no-try-without-list above; here only the part for this task: Words for an episode whose downloads were found but whose file lists were never read)

### p8-8-66-older-versions-words · An older version of a group's release is hidden while its newer one is alive

**Answered 14 Nov 18:21:** W40 (R235): hidden, as the page says; the server is changed. The 10-bit and Dual audio points (X6, R435) are the read task choice-x6-flag-points.

- **8.66 "An earlier version is hidden" is not what happens; and 10-bit and Dual audio add points** — R235: older versions are listed, lowered by 120 points (correct the decisions page's words or hide them); R234: +12 and +8 points, on your confirm page. [was part 8g: from the audits of 13 Nov]

### p9-9-26-original-cutoffs · Texts cut off at 320 pixels in the original author's files, changed with the smallest seam

**Answered 14 Nov 18:21:** W41 (R488): change them, with the smallest seam.

- (9.26: full text under p9-9-26-narrow-window-ours above; here only the part for this task: Texts cut off at 320 pixels in the original author's files)

### choice-c1-head-groups · Erai-raws, SubsPlease and ASW (or EMBER) in predictable places at the head of every list that has them

**Answered 14 Nov 18:21:** C1 (R425): by what they offer, and your note: those groups in predictable spots on every show that has them.

- (choice-C1: choice C1 of 14 Nov: the head of the list by what each download offers, with Erai-raws, SubsPlease and ASW (or EMBER) in predictable places on every show that has them)

### p5-5-37-app-reads-server · The app reads the Japanese TV listing from the server, not from the site

**Answered 14 Nov 18:21:** C7 (R431).

- (5.37: full text under p5-5-37-syoboi-on-server; here only the part for this task: the app's part: the app reads the Japanese TV listing from the server, not from the site)

### p3-3-21-misses-file · The search-misses file nothing reads is no longer written

**Answered 14 Nov 18:21:** W9 (R458): the misses file is no longer written.

- (3.21: full text under p3-3-21-small-pieces; here only the part for this task: the server's part: the search-misses file is no longer written)

### choice-t2-settings-titles · Every title on the Settings page with only the first word capitalised

**Answered 14 Nov 18:21:** T2 (R441).

- (choice-T2: choice T2 of 14 Nov: every title on the Settings page with only the first word capitalised)

## B. To build after your answer: 0 tasks, 0 registry items

Each task waits for a choice of yours and stays parked until you answer; its question is on `autopilot/weekend-list.md` and on the choices page. Empty since 14 Nov 18:21: you answered every choice on the page; each task it held moved to section A or C, to section D (the coordinator's steps), or to `08-completed.md` (dropped or answered with nothing left).

## C. To read or measure: 188 tasks, 224 registry items

Read, measured or prepared only; nothing lands in the code.

### read-open-work · Bring parts 1 to 7 of the open-work list up to date

- **8.1 The numbered items of parts 1 to 7 are behind** — They were written on 12 Nov; what you ruled and what was built on 13 Nov is in the top block and on the decisions page, not on the items. By the items' own marks none of the 118 items that carry an earlier audit's findings is done. Known out of date and corrected in place on 13 Nov: 3.29, 1.26, 1.27, 1.16, 1.29, 5.55, 5.11, 5.38, 3.7. Left: go through every item of parts 1 to 7 once against the decisions page, today's commits and the live server, and mark each done, in work or open. Size: medium. Depends on: nothing. [was part 8a: from the audits of 13 Nov]

- **9.15 Verifying this list** (item 8.1) — The numbered items of parts 1 to 7 have not been gone through against today's rulings and commits. [was part 9c: where work stopped on 13 Nov]

### read-run-1441 · What the hand-started run of 14:41 gained

- **9.38 Reads nobody is set to make** — Tonight's first "not found" pass (22:47): its counts and the 34 episodes whose only download is marked deleted. The 04:04 night: the first under the new sizing, its count of episodes left out past a show's own count, the later-season episodes asked again, the note of lost downloads by show. Where One Piece, Tunshi Xingkong 4, Meitantei Conan and Zhe Tian stand in the fetch queue's new order. And what the run of 14:41 gained. All read-only. Server and coordinator. [was part 9h: where work stopped on 13 Nov]

### read-tonight-runs · Tonight's two server runs (the first "not found" pass at about 22:47, the nightly run at 04:04)

- (9.38: full text under read-run-1441 above; here only the part for this task: Tonight's two server runs (the first "not found" pass at about 22:47, the nightly run at 04:04))

- (9a: the old part 9a, "What was left to end by itself, and why", as it stood:)
- **The hand-started run on the server** (12,568 episodes, started 14:41:07, about $1.5 expected, a $5 cap): not killed, because that would throw its work away. It judges, merges and the server takes the results in without any chat. Nothing is started after it. Its results (which shows gained an episode under the matcher version live since 14:06) are NOT read yet.
- **Two checks of work that was already merged on this PC:** the app's small piece (the Inbox notice at once; a file with an unknown name remembered) and the server's "way back for a wrong mark". BOTH PASSED and are on GitHub: the app's main line `257f22a1d` (15:27) and the server's `158be03a` (15:30). Nothing is deployed.
- **Tonight, by themselves on the server:** the first pass of "not found means gone" over the 3,974 older marks (about 22:47) and the nightly run (04:04), and the daily air-date file (about 05:24 on 14 Nov) that JoJo Steel Ball Run and LuluttoLilly Part 2 wait for.
- **Stopped at once:** the recorders on your server (removed, their data kept), the Settings scoring round, every replay and measurement not yet launched.

### read-opus-measurements · The four measurements asked for again on Opus 5.5

- **9.16 Settings page: score the whole page as it is now** — Three fresh reviewers on Opus 5.5, the rubric of the first round; 58 pictures at four window sizes and the read-out of the page as it is on the main line were made on 13 Nov and can be reused. A round on the app chat's own reviewers was running and was stopped. Last numbers: 6.5 / 6 / 6.5 before any fix; 7.5 by one reviewer for our two tabs after round 1. [was part 9d: where work stopped on 13 Nov]

- **9.17 App speed: opening a list and "Continue"** — Never timed; only the start was (10 and 11 Nov). Needs a built app; one heavy run on the PC at a time. [was part 9d: where work stopped on 13 Nov]

- **9.18 Lists made to order for a viewer's own settings: how long they take** — Stored lists answer in 0.11 to 0.31 s (13 Nov); made-to-order ones were never measured on the versions of 12 and 13 Nov. [was part 9d: where work stopped on 13 Nov]

- **9.19 The most-watched shows: the top band of the scoreboard** — Last figures 96.94% and 96.64% (12 Nov). Read it from the nightly scoreboard once a night has run on the matcher version live since 14:06, with every episode that is not good named. [was part 9d: where work stopped on 13 Nov]

- **3.7 A list of downloads took 1.1-1.7 seconds to arrive; the repair went live at 23:26 and was not measured** — [13 Nov, from the audits: READ on 13 Nov: stored lists arrive in 0.11 to 0.31 s. Lists made to order for a viewer's own settings are still not measured.] From 12 Nov 21:28: tonight's matcher made the stored judgements unusable, so every row is judged again on every request (16 of 19 requests over a second; three took 2.4, 4.2 and 17.9 s). Your target is under a second. The repair (2.3) is live since the 23:26 deploy by the open list's newest line; the answer times were not read again. Two of the slow requests (4.2 and 2.4 s at 21:30) are not explained. Size: small. Depends on: nothing. Sources: parked/capacity 5; parked/load-under-1s 13, 15; open list 1266, 1283; decisions log 653; rules audit R203. [was part 3b: broken today]

### read-plans · A written plan, no code, for the signed-out local history and for the UI Kit

- (9.13: full text under app-dates above; here only the part for this task: A written plan, no code, for the signed-out local history and for the UI Kit)

### read-freeze-table · The final table of the freeze recording, from the data already taken

- **9.14 The freezes** (item 3.11) — The recording on the machine gave an interim result (in item 3.11) and was stopped before its second set was read. Left: the final table; the test that tells real requests from processor time billed while a core stood still; a short question for the provider with the exact seconds, for you to send if you want. [was part 9c: where work stopped on 13 Nov]

- **3.11 The server stops for 1-2 seconds a few times a day** — [CHECKED 13 Nov in the stopped state: there are two items numbered 3.11; the other one, in part 2, is the current one and holds the interim result of the recording on the machine. This line's "4 to 11 seconds after a five-minute mark, not looked into" is of 12 Nov. What the three readings say, so they are not mixed up: the server's own freezes of a second or more fell at the top of the hour and the ten-minute marks (200 recorded freezes, 9 to 13 Nov); the recording of 13 Nov 13:09 to 15:09 saw no freeze of a second at all, and saw processor cores waking late around every five-minute mark.] Five freezes of 1.2-2.1 s between 21:40 and 22:35 on 12 Nov, every one 4-11 seconds after a five-minute mark. That points at something that runs every five minutes on the machine or its host, not at our code (0 freezes from our own code on the last two versions). You ruled: no ticket to the provider, no higher tier. Not looked into: what runs every five minutes. Your goal "no freeze of a second or more" is not met while this lasts. Size: not known. Depends on: no other task of the weekend list. 1.7 is done (see 08-completed.md). (Was also 6.17; not a link of the list: 6.17 is a read task of its own, p6-6-17-recorder-cost.) Sources: parked/load-under-1s (head), 11; open list 940, 838. [was part 3b: broken today]

### p1-1-36-two-named-examples · Your two named examples read again on the live server and told to you (Fate/stay night UBW 1, Gintama. 1)

- **1.36 Two of your named examples were never read on the live server after sessions told you the refusals were right** — Fate/stay night UBW (2014) episode 1 and Gintama. (2017) episode 1 with the SeaDex release. **Read on the live server on 2026-11-13 at 04:58 (the server's stored answers, not a download):** Gintama. episode 1 is served from the SeaDex release ([Sylvar] Gintama Season 8 BD Remux, file S08E01), so that refusal is gone. Fate/stay night UBW episode 1 is served from the [HorribleSubs] 1080p batch, file "00" (AniList counts the prologue as episode 1 of 13, so that is the right file); the curated release for it, a 190 GiB remux, is not served and sits under "Possibly inaccurate" as too large and unproven, which is not the "quite high spot" your rule of 12 Nov asks for (item 4.6). Both answers were stored on 9 Nov. What is still owed: telling you this. Size: small. Depends on: nothing. Sources: open list 1223. [was part 1b: questions waiting for you]

### p1-1-38-ten-oversized-examples · The ten named examples of "a curated download that is far too large", owed to you before that rule ships

- **1.38 The ten named examples for "a curated download that is far too large" were promised to you before that rule ships and were not shown** — Your words of 12 Nov about 22:30 set the rule itself (item 4.6). Size: small. Depends on: no other task of the weekend list. (Was: 4.6; not a link of the list.) Sources: open list 1278; decisions log 653, 654. [was part 1b: questions waiting for you]

### p2-status-page-reads · The server's status-page readings owed for nine running pieces

- **2.2 The hold: 1,558 episodes of 8 shows that deliver today are kept away from tonight's faulty matcher version** — (One Piece, Tottoko Hamtarou, Hokuto no Ken, Saint Seiya, Uchuu Kyoudai, Youkai Watch, Hamefura, Bofuri 2.) Built and tested; running since the deploy of 23:26 by the open list's newest line, and not read there. Not covered: 2 affected shows of the hidden test set. To see it: the status page counts held episodes as left alone, and the 04:04 nightly plan shows them left out. Size: small. Depends on: nothing. Sources: parked/held-replay 1.2; decisions log 653; open list 1256, 1283. [was part 2a: on the main line, not seen working]

- **2.10 Five smaller "nothing is remembered for good" fixes on the server** — A damaged saved torrent file is fetched again; unreadable lines in a release list are counted; a wrongly placed "deleted" mark is looked for at every start (seen: ran at the 21:28 start); an episode that refused a copy as deleted is judged again when the mark is taken back; an episode that serves downloads is no longer dropped from the fetch queue. To see the rest: one read of the status page after a full day, and the next nightly plan's count of "mark taken back" episodes (expected 3). Size: small. Depends on: a day of running. Sources: parked/held-replay 1.5; open list 1173, 1065. [was part 2b: on the main line, not seen working]

- **2.11 Six repairs of things that were only half built on the server** — The daily re-check of the adult tracker's "deleted" marks really asks now; Usenet search pages are refreshed for airing shows; the "does this release still exist" check answers for hand-picked downloads too; the retired tracker anirena no longer counts in live numbers; the popularity file (popular shows first) is refreshed; the nightly scoreboard is made on nights without rented machines (seen: made 12 Nov 21:57). To see the others: read the re-check's counts after 23:10 on any day, and the popularity file's date after the next show-data refresh. Size: small. Depends on: nothing. Sources: parked/held-replay 1.6; HB11, HB13, HB14, HB17, HB18; open list 1186, 1188, 1189, 1192, 1193, 1208, 750; rules audit R201. [was part 2b: on the main line, not seen working]

- **2.12 Airing episodes that said "no result" while a checked download had been up for 1-4 days are judged again** — One source lists this as only found (9 of 9 lists looked up on 12 Nov morning). A later reading says the repair runs and was seen: 60 found, 60 judged again, 20 now deliver. Left: a later read of how many deliver. Size: small. Depends on: nothing. Sources: parked/held-replay 1.10; parked/capacity C; open list 1092, 1093. [was part 2b: on the main line, not seen working]

- **2.17 The server refuses an oversized or malformed Usenet index file before its slow reader runs** — Tested; one live read is owed. Size: small. Depends on: nothing. Sources: parked/held-replay 1.16; open list 937. [was part 2b: on the main line, not seen working]

- **2.21 Seeder counts refreshed by age (your six age bands)** — Seen running on the status page, but only 5 band names appear there, not 6; not looked into. Size: small. Depends on: nothing. Sources: parked/held-replay 3.10; open list 1225. [was part 2b: on the main line, not seen working]

- **2.22 The second page of the Usenet index search (your setting of 11 Nov)** — Delivered from page 1: 36, from page 2: 42 at the last read. Left: read it again on 14 Nov and tell you whether page 2 is worth keeping. Size: small. Depends on: nothing. Sources: open list 49. [was part 2b: on the main line, not seen working]

- **2.23 An old request field kept for older app builds** — Counted daily: 0 uses of 24,962 on 11 Nov. Left: read daily, remove the field after 17 Nov if still 0. (The rules audit notes this is backwards compatibility, which you ruled out.) Size: small. Depends on: nothing. Sources: open list 568; rules audit section 3.8. [was part 2b: on the main line, not seen working]

- **2.24 Each resolution's first pick that nobody counted goes to the seeder refresher first** — Live; the two readings a day apart of how many such picks were handed over are owed (0 noted in 312 lists at the one read). Size: small. Depends on: nothing. Sources: open list 939; parked/capacity C. [was part 2b: on the main line, not seen working]

### p2-nightly-reads · Readings that wait for one full nightly run

- **2.4 An episode served by a Usenet post no longer loses it at night** — The nightly job cannot ask Usenet and used to wipe such a post when it found no torrent; episodes only the night judged also never got their Usenet step. Built and tested; how many episodes this touches was never counted. To see it: the first nightly run's note says "Usenet post kept". Size: small. Depends on: one nightly run; in the weekend list, 9.38 (read-tonight-runs). Sources: parked/held-replay 1.7; HB12; open list 1187, 1245. [was part 2a: on the main line, not seen working]

- **2.5 A better copy that had nobody sharing it is checked again every day** — When an episode delivers its second choice because the better copy had 0 people sharing it, the better copy is re-measured daily (up to 30,000). Before, that zero was trusted for up to 30 days. Built, tested; how many episodes are in this state was never counted. To see it: "better seeded" in the nightly plan's line. Size: small. Depends on: one nightly run; in the weekend list, 9.38 (read-tonight-runs). Sources: parked/held-replay 1.8. [was part 2a: on the main line, not seen working]

- **2.6 The once-a-day 1.2-second freeze after the nightly show-data run** — The server now rebuilds what it serves in small pieces between requests. To see it: after the first nightly run (about 05:57), read the status page's count of pieces and the longest piece, and check no freeze sits beside it; take it out if a piece is long. Size: small. Depends on: one nightly run; in the weekend list, 9.38 (read-tonight-runs). Sources: parked/load-under-1s 1; open list 1078. [was part 2a: on the main line, not seen working]

- **2.13 Copies whose "0 people sharing" decides an empty answer are re-measured daily** — Seen in the plan: 25,195 copies on the daily watch, 4,934 episodes listed as "seeders appeared". Never read: how many of those deliver after being judged again. To see it: the next full nightly run's "seeders appeared: judged / delivered". Size: small. Depends on: one full nightly run (04:04); in the weekend list, 9.38 (read-tonight-runs). Sources: parked/held-replay 1.11; open list 916. [was part 2b: on the main line, not seen working]

- **2.16 "Episodes you could not get arrive by themselves": the server's list of changed answers** — Seen: 11 changes since the 21:28 start. Not checked: that its size limit (12,000 entries) and 6-hour window hold after a big nightly import. Size: small. Depends on: one full nightly run; in the weekend list, 9.38 (read-tonight-runs). Sources: parked/held-replay 1.15; open list 873. [was part 2b: on the main line, not seen working]

- **2.19 Two more freeze repairs waiting for their reading** — The nightly look-up that froze the server 4.6 s now runs in slices (read the log line after the nightly run, about 05:48); the hourly count of stored lists took 12.7 s instead of 61 s (seen once, beside another job: one more reading on a quiet hour). Size: small. Depends on: 9.38 (read-tonight-runs). Sources: parked/load-under-1s 3, 4; open list 1077, 1162. [was part 2b: on the main line, not seen working]

- **2.20 Status-page readings owed after the day's four server versions** — Delivered answers after each start, the tidy-up's counts, how many recorded searches aged out, the first nightly check that the two release stores agree, and tonight's 04:04 run (its 30-minute wait and exit code). Size: small. Depends on: one nightly run; in the weekend list, 9.38 (read-tonight-runs). Sources: open list 1140, 1163, 1138, 1244. [was part 2b: on the main line, not seen working]

- **2.1 The server's newest main line went live on 12 Nov at 23:26, and nothing in it has been read since** — It holds two rounds of work that passed their checks: the hold (item 2.2), the nightly fixes (2.4, 2.5), the fast list answers (2.3), the daily 1.2-second freeze fix (2.6) and a test that really starts the server. The decisions log, written at 23:21, still says "not deployed"; the open list's newest line, written later, records the deploy and a restart right after it (3.8). Left: the reads named in the items below. Size: small. Depends on: 9.38 (read-tonight-runs). Sources: open list 1283, 1267; decisions log 654; parked/held-replay 1.2, 1.7-1.9; parked/load-under-1s 1, 2; parked/capacity 7. [was part 2a: on the main line, not seen working]

### p2-2-3-list-speed · The stored list answers fast after a matcher change: the six episodes and the 18-request probe timed again

- **2.3 A list of downloads answers fast again after a matcher change** — A stored list judged by the previous matcher is answered as it is and made again once in the background. Measured on rented machines: a request went from 164 ms to 31 ms. To see it: time the same six episodes and the 18-request probe measured before (0.5 to 7 s then), and read the new counter of lists waiting to be made again. Size: small. Depends on: nothing. Sources: parked/capacity 7; parked/load-under-1s 13; open list 1266, 1279; decisions log 653, 654. [was part 2a: on the main line, not seen working]

### p2-2-8-reason-real-answer · The "nothing was downloaded, because ..." line seen in the app with a real server answer

- **2.8 "Nothing was downloaded" now says why, in words** — The server's answer carries a sentence and, when it is still waiting for something, what for. Seen on the live server's answer for one episode; in the app seen only with a made-up server answer (3 of 3: kept in the episode's record, shown when the pointer rests on the poster's mark). Left: one look in the app with a real answer. A source read at 20:33 says the app keeps only part of that answer (the end of the wait is not kept); not re-read after the later batches. Size: small. Depends on: nothing. Sources: parked/capacity 4; parked/shiru-ui 0; HB16; open list 1191. [was part 2b: on the main line, not seen working]

### p2-2-9-wrong-link-counter · Wrong links repaired by the server: the counter read

- **2.9 A link that downloaded a different torrent is checked and repaired by the server** — When the app reports it, the server fetches that listing's own torrent, learns the right one and rewrites the lists that held it. The counter stood at 0 reports. To see it: one real or test report from the app, then read "repaired / fine / could not check". Not covered by the repair, by the rules audit: the automatic pick added after the repair, stale rows, list files written earlier; the app's own report was itself only on a list of things to send. Size: small. Depends on: a wrong link occurring, or a test report. Sources: parked/held-replay 1.4; open list 1164, 1166, 829, 1052; rules audit R134, R148. [was part 2b: on the main line, not seen working]

### p2-2-14-chinese-sites-crawl · The two Chinese sites: crawl progress, the first removal-check counts, the test on the three shows

- **2.14 Two Chinese sites as sources for shows with no English copy: the crawl and its removal check** — Running; crawl progress and the first removal-check counts were not read, and the test on the 3 shows found only there was not run again. Old partial crawl copies (232 MB) still sit on the server. Size: small. Depends on: nothing. Sources: parked/held-replay 1.13, 3.17; open list 692, 874, 1007, 776. [was part 2b: on the main line, not seen working]
  **[14 Nov 18:21: moved here from task p2-2-14-old-crawl-copies, which became the coordinator's step on his answers W14; W14 (R463): the old partial crawl copies (232 MB) on the server are deleted after the weekend (the coordinator's step)..]**

### p2-2-15-adult-tracker · Adult-tracker downloads: one recount and one automatic download of an adult show in the app

- **2.15 Adult-tracker copies asked on their own site, wrongly "deleted" ones restored** — Seen working on 11 Nov. Left: one recount on the server after the daily sweeps; 19 rows listed on both sites still lack the adult flag until their page is rewritten; nobody has looked at an automatic download for an adult show in the app. Size: small. Depends on: a server read; the app look. Sources: parked/held-replay 1.14; open list 807, 875, 879, 1052. [was part 2b: on the main line, not seen working]

### p2-2-18-start-readings · The three start-up repairs read at one more start

- **2.18 Three start-up repairs seen at one start only** — The two database files are read ahead at a start (the main thread waited on the big file once instead of 115 times); list requests right after a start wait instead of failing (first list after 64 s, none failed); the Usenet queue is saved once more at a stop (tests only). To see them: the same readings at one more start (the start of 23:26 was not read, and the server restarted itself once there: 3.8); take the read-ahead out if the gain does not repeat. Size: small. Depends on: a server start. Sources: parked/load-under-1s 5, 6, 7; open list 1238, 1228, 1235, 1133, 1012. [was part 2b: on the main line, not seen working]

### p2-2-26-real-runs-left · The three real runs never watched: sharing under a limit, an episode arriving after its answer changed, a real removed torrent

- **2.26 An automatic download from its start to the finished file on a real release** — Never run for real, only in tests and looks with stand-ins. The same for: sharing under a limit over some hours (the rarest downloads kept shared), an episode arriving by itself after the server's answer changed, and a real removed torrent. To see it: one real run with a small real release, watched to the end. Size: medium (hours of watching). Depends on: no other task of the weekend list. Your go-ahead, 1.28, is done (see 08-completed.md). Sources: parked/shiru-ui 1.11; open list 849. [was part 2c: on the main line, not seen working]

- (2.seen-first-download: a reading of the old part 2 (seen and found on 13 Nov during the first real automatic download), as it stood:)
- **An automatic download was seen from start to the finished file for the first time (item 2.26, your ruling R310).** Kusuriya no Hitorigoto 3rd Season episode 6: the app started at 05:57:12, queued the download by itself after 12 seconds, and the file (391 MB, Erai-raws 1080p) was finished and being shared 90 seconds after the start, with nothing clicked. Asked from the live server for real; a made-up sign-in. Not covered: it was not played; one show, one fast well-seeded release; Usenet not touched. Folder: `.local/shiru-ui/runs/real-download-1113-055700`.

### p2-2-27-remembered-for-good · The app's 53 "remembered for good" places: the other 49 looked at

- **2.27 The app's 53 "remembered for good" places** — A wrong "no" no longer stays for good (a sign-in is marked "sign in again" only when the site refuses it; an episode you removed is "not wanted" for 30 days, not for ever; and so on). Each has a test; none was seen in the running app. Items 2.28 to 2.32 are the ones named as worth a look first. Size: large for all 53; the named four are small each. Depends on: your pick. Sources: parked/final-audit 1; open list 1172; nothing-final audit (closing table: app 53 of 53). [was part 2c: on the main line, not seen working]

### p2-library-looks · Library looks: marks after a restart, "Wrong show…", files put in a folder, files of several episodes, a hand-queued release, the size line

- **2.28 A downloaded, unwatched episode keeps its mark after a restart** — Before, every restart turned it into "Downloaded, but it may not be this episode" and handed the download over again. To see it: start the app twice with such an episode. Android has no such check. Size: small. Depends on: nothing. Sources: parked/final-audit 2; open list 1160. [was part 2c: on the main line, not seen working]

- **2.29 "Wrong show…" in the Library's episode menu** — You tell the app a file belongs to another show; it stays and can be taken back. One source says every step was seen on 12 Nov (10 of 11 checks, Undo included); another says only the first window was seen. Not seen by anyone: the line that names the other files of the same episode it moves (batch 29). To see it: an episode with two files. Size: small. Depends on: nothing. Sources: parked/final-audit 3; parked/shiru-ui 0, 2.1; open list 1129, 1265. [was part 2c: on the main line, not seen working]

- **2.34 A video put into a Library folder counts without opening the Library** — One source saw it in the Library's stored list 15 seconds later; another says the mark "on the device" itself was not seen. It works only for a file whose name reads as a show with an episode number AniList knows. To see it: a ready 3-minute look. Size: small. Depends on: a quiet PC. Sources: parked/code-reduction 1; parked/shiru-ui 0; HB23; open list 1250. [was part 2c: on the main line, not seen working]

- **2.35 A file the download engine does not hold counts as "on the device", so its episode is not fetched again** — Tests only. To see it: a file in the Library, its episode not downloaded again (the look of 2.34 can carry it). Size: small. Depends on: 2.34. Sources: parked/code-reduction 8; HB05. [was part 2c: on the main line, not seen working]

- **2.36 A Library file whose name could not be looked up is looked up again by itself after 2, 5, 15 and 60 minutes (batch 29)** — Not run in the app. To see it: a look with AniList held back for the first try. Size: small. Depends on: 2.34. Sources: parked/code-reduction 14; decisions log 654; open list 1250. [was part 2c: on the main line, not seen working]

- **2.42 Files that hold several episodes (Saiki K., Onipan!)** — Episode 7 of a show released five episodes to a file is taken, played, labelled ("ep 06 ~ 10"), listed in the Library and counted by what the file holds. Tests only: no live answer said what a file holds when it was read. The evening's re-judge has since made Saiki K. deliver 117 of 117, episode 13 from such a file, so the look can be made. Size: small. Depends on: nothing. Sources: parked/shiru-ui 1.1; parked/held-replay 1.1; open list 1260, 741. [was part 2c: on the main line, not seen working]

- **2.43 A release you queue by hand from an episode's window is recorded as that episode when the server proved its file (batch 29)** — Not seen. To see it: queue a release, look at its record. Size: small. Depends on: nothing. Sources: parked/shiru-ui 2.1; decisions log 653, 654. [was part 2c: on the main line, not seen working]

- (2.seen-library-0b: a reading of the old part 2 (seen and found on 13 Nov during the first real automatic download), as it stood:)
- **Read 13 Nov, a fault, in the app's current batch: the Library's own line read "Library: 0 B" with the 391 MB file finished** (the Library's scan leaves out the folder for automatic downloads when it is set to another folder than the Download Location; a default install is not affected). Sources: app chat 13 Nov 06:02.

### p2-fresh-profile-looks · Looks on a fresh profile: the download-folder wait, the first minute, two episodes at once, the Inbox notice, the signed-in Seasonal home

- **2.30 On a new install an automatic download waits until you chose where downloads go** — The episode says "Waiting for you to choose where downloads go". Not seen. Known gaps: the "Choose folder…" action is reachable only by hovering the poster; Android asks nothing. To see it: a fresh profile. Size: small. Depends on: nothing. Sources: parked/final-audit 4; open list 859. [was part 2c: on the main line, not seen working]

- **2.48 The automatic check of the built app could not judge the signed-in Seasonal home** — "Its content did not show within 45 s" on both builds of 12 Nov, while AniList was refusing this PC; the release-list step was "not judged" for the same reason. Run it once when AniList answers; if it still fails, it is a fault. Size: small. Depends on: AniList answering this PC. Sources: parked/shiru-ui 1.7; open list 1068. [was part 2c: on the main line, not seen working]

- (2.seen-two-at-once: a reading of the old part 2 (seen and found on 13 Nov during the first real automatic download), as it stood:)
- **Read 13 Nov, as built on purpose, on your waiting list: with nothing marked as watched, the app started episode 1 AND episode 2 of a show within 20 seconds** (two parts of the app each take one episode per show; after that one per show every 5 minutes). Settings says automatic downloads take "the next episode you have not watched". Whether two at once is meant was not read. Size: small to read. Sources: app chat 13 Nov 06:02.

- (2.seen-inbox: a reading of the old part 2 (seen and found on 13 Nov during the first real automatic download), as it stood:)
- **Read 13 Nov, no fault: 15 seconds after the download finished, the Inbox still read "No notifications yet"** (notices reach the Inbox in batches 15 seconds after the last one; the look opened it after about 10; the line itself is still to be seen) although download notifications are on by default. Sources: app chat 13 Nov 06:02.

### p2-window-and-settings-looks · Release window, downloads and Settings looks never made

- **2.32 Two rules the code broke, repaired** — "No sharing limit by default" was 2 on Android; a tracker you add back in Settings was taken out again at every start. To see it: add a removed tracker, restart, look at Settings. Android not run at all. Size: small. Depends on: nothing. Sources: parked/final-audit 6; open list 1215; rules audit R104, R125. [was part 2c: on the main line, not seen working]

- **2.33 An episode's 60-day-old record stops holding it back while the app runs (batch 29)** — Before, only after a restart. Tested; seeing it needs an app left running across a record's 60th day. Size: not known. Depends on: nothing. Sources: parked/final-audit 8; open list 1277; decisions log 654. [was part 2c: on the main line, not seen working]

- **2.37 The Changelog page and an anime's description after the update of the part that cleans web text** — The description was seen as plain text; not tested that a picture or script inside a description is not drawn or run. The Changelog page could not be judged: no version of your app is published, so it had nothing to draw. Size: small. Depends on: a published version or a made-up changelog. Sources: parked/code-reduction 2, 3; open list 1030. [was part 2c: on the main line, not seen working]

- **2.39 Your answers about extensions are kept where no extension can rewrite them** — Tested; not seen in a started app (no extension question was answered in the test profile). To see it: answer one extension question, find the stored answer. Size: small. Depends on: nothing. Sources: parked/code-reduction 6; open list 978. [was part 2c: on the main line, not seen working]

- **2.44 "Support the original author" opens the author's page; the card "About this version" is back in Settings (batch 29)** — The note itself was seen (only after pressing Donate, nothing at a start); the button was not pressed and the card not seen. Size: small. Depends on: nothing. Sources: parked/shiru-ui 1.3; open list 1061, 1268; rules audit R151. [was part 2c: on the main line, not seen working]

- **2.45 A download that gets no data for 12 minutes is given up and the next one is tried** — The second download after 3 silent minutes was seen (10 of 10); the 12-minute end was not. To see it: one look that waits 12 minutes. Size: small (about 15 minutes of PC time). Depends on: nothing. Sources: parked/shiru-ui 1.4, 0; open list 887, 1153. [was part 2c: on the main line, not seen working]

- **2.46 Six smaller repairs never looked at in the app** — The release window's row says on how many other places a release is; when AniList refuses, a Home row shows its stored real answer; a download of many episodes where no file matches downloads nothing and says so (the rules audit, reading an earlier version, says every video of the pack downloads); automatic downloads start by themselves when quiet hours end; Home's "Download missing episodes" covers more than today's shows. Size: small each. Depends on: nothing. Sources: parked/shiru-ui 1.5; HB01, HB02, HB06, HB07; open list 888, 762; rules audit R139, R185. [was part 2c: on the main line, not seen working]

- **2.47 Older changes in the main line never looked at in the app** — The one-time settings move screen, the crash dialog, the card-kind fix on Home; a click on a card with a hover text keeps the card's action; menus on a held press and the keyboard's menu key (a TV remote cannot be measured on this PC); the two rounds of plain wording (32 approved texts, the noun "download"); the original author's links pointing at your fork; the download button no longer blocked at the sharing limit; the first screen signed out; a download card's badge on a pack holding two shows. To see them: one walk on a current build. Size: medium. Depends on: nothing. Sources: parked/shiru-ui 1.10; open list 848, 1042, 1061, 1062, 1063, 884, 1226, 603. [was part 2c: on the main line, not seen working]

### p2-2-38-watch-together-attack · Watch Together: the security audit's attack tools run again on today's main line

- **2.38 Watch Together: the host is known by a key, can hand over, names are unique** — One source saw the lobby with three copies on the 22:09 build (29 of 29: member lists, "Make host", a newcomer, a member whose app ended); another, written minutes earlier, says not seen on today's build. Left: the security audit's own attack tools run once more on today's main line (they held with 0 holes on the 19:14 main line), and your answer 1.3. Size: small. Depends on: nothing. Sources: parked/code-reduction 4; parked/shiru-ui 0; open list 989, 1084, 1085, 1120, 1124; security audit (batch 20 re-attack). [was part 2c: on the main line, not seen working]

### p2-2-41-old-listener · Which listener uses the form the new app shell will remove

- **2.41 The graphics part of the app runs inside its safety layer** — Seen on Windows. Linux: on a rented machine the app starts and its page process is fenced in; the graphics layer could not be seen (no graphics card). macOS: not run. Also left from the move to the new app shell: one listener uses a form the new shell says will be removed. Size: not known. Depends on: no other task of the weekend list. Outside the list: a Linux PC with a graphics card; a Mac. 1.14 is done (see 08-completed.md). Sources: parked/code-reduction 9; open list 1068, 1156; security audit (graphics sandbox). [was part 2c: on the main line, not seen working]
  **[14 Nov 18:21: moved here from task p2-2-41-linux-mac, which closed on his answers.]**

### p2-airing-three-read · The airing episodes read on 13 Nov morning: read again after the new matcher version and the air-date file

- (2.seen-airing-three: a reading of the old part 2 (seen and found on 13 Nov during the first real automatic download), as it stood:)
- **Three airing episodes without a download on the live server, read 13 Nov 06:05.** Mazenchu 7 and Pan Dorobou 6: the trackers the server searched hold only earlier episodes (up to 5 and 3), so "nothing yet" looks right. JoJo Steel Ball Run (2nd and 3rd stage, an airing show): **a fault, looked at on 13 Nov 06:10.** Episodes 1, 2, 6 and 7 were read on the live server and none has a download, while Nyaa holds many well-seeded releases (one search: Erai-raws, DKB, Anime Chap and others, up to 524 seeders). The releases keep counting from the first stage, so the show's episode 7 is released as "08" or "S06E08"; the server reads those as the wrong episode or the wrong season and answers "no match". The first stage itself (one episode) is delivered. Not checked: episodes 3 to 5 and whether other shows split into stages the same way are hit. It is a matcher fault and is next in line after the fix version, before the pieces of the next version. Sources: app chat; `.local/foundation-choices/coord-live-why.py`.

### p3-3-2-one-piece-newest · The newest One Piece episodes, 41 Detective Conan and 89 Pokémon episodes: read again after the file-list repair

- **3.2 The 20 newest One Piece episodes (1161-1180) have no download** — [13 Nov, from the audits: OUT OF DATE: 9 of the 20 One Piece episodes deliver (read 13 Nov 12:50); the cause of the rest is that nothing fetches the file lists their answers wait for (top block), not the try limit alone. The 41 Detective Conan and 89 Pokémon episodes were not read again.] All 20 end "ran out of tries" (the try limit: how many downloads the server tries per episode before it gives up). The same for 41 Detective Conan and 89 Pokémon episodes after the evening's re-judge. A change that keeps trying exact single-episode releases past the limit is built in the next-version bundle (4.7); in its replay it gained 1 episode, so whether it fixes these 20 is not shown. Size: not known. Depends on: no other task of the weekend list. (Was: 4.1, then 4.4; not links of the list.) Sources: parked/held-replay 1.1; parked/matcher 2.1, 3.3; open list 1081, 1082. [was part 3a: broken today]

### p3-3-3-chibi-maruko · Chibi Maruko-chan: why 1,140 of 1,555 episodes say "no match"

- **3.3 Chibi Maruko-chan: 1,140 of 1,555 episodes still say "no match"** — The evening's re-judge brought it from 30 to 230 delivered. No fix is named for the rest. Size: not known. Depends on: nothing named. Sources: parked/held-replay 1.1. [was part 3a: broken today]

### p3-3-4-full-check-counting · The server's full check: does it now count the Usenet rows proven by their own name apart, and score the rows it never scored?

- **3.4 The server's full check of tonight's matcher version failed on one show** — [13 Nov 06:45: the full check of the fix version ended without a verdict, for a fault of the check itself. Its torrent part passed (0 lost against the 12 Nov version, 44 rows gained). Its Usenet part re-runs every 50th row the torrent side refused; one such row is delivered by the full Usenet path on the strength of its own file name, the check's script has said since 3 Nov that this is no error, and the counting step never learned it. The same row behaves the same on the 12 Nov version. Coordinator's ruling: that kind of row is counted apart and printed with its case number in every report, a row without that proof stays fatal, a planted fault must still fail; then the Usenet part runs again (about 45 minutes). Also found: rows the torrent side refuses by name but the Usenet picker admits by its own proof are never scored by the check at all; only 1 in 50 is even looked at.] Two rows: the extra episode of Nazo no Kanojo X is taken from the series' pack (right by names and catalogue; the file was not opened). The two lines that record this as reviewed exist on the PC only, not on the server. Five more small pack rows the check listed as lost could not be reproduced (item 4.3). Size: small (a prepared script adds the two lines). Depends on: nothing. Sources: parked/matcher 1.3 step 3, 2.1, 4; open list 1264, 1271; decisions log 652. [was part 3a: broken today]

### p3-3-8-restart-cause · Why the server restarted once right after the deploy of 12 Nov 23:26

- **3.8 The server restarted once by itself right after the deploy of 12 Nov 23:26** — [Read 13 Nov 06:35: the guess below about the health check is ruled out. The server's container is given 30 minutes of grace at a start and five missed checks a minute apart before it counts as unhealthy (`docker-compose.yml`, the index service), so a 70-second start cannot trip it. No second restart in the seven hours since. Still not known: what stopped it; the deploy log's end was not readable from here.] First start 23:26:49, an orderly stop 85 seconds later, second start 23:28:28, healthy since. Cause not known: while starting, the server answers "not ready" to the health check for about 70 seconds, so a health check with short patience may have restarted the slower first start; a slower start could loop. Left: read the end of that deployment's log and the health-check settings. Size: small. Depends on: nothing. Sources: open list 1283. [was part 3b: broken today]

### p3-3-12-start-standstill · Where the 25 seconds of standing still at every server start go

- **3.12 The server stands still about 25 seconds at every start** — Two big files read in one go take 3.3 and 2.4 s of it; the rest is not profiled. List requests wait up to a minute after a start instead of failing. Size: not known (needs a profile first). Depends on: your pick. Sources: parked/load-under-1s 15, 6; open list 905, 1011; rules audit R141. [was part 3b: broken today]

### p3-3-18-adult-tracker-reach · Can this PC reach the adult tracker again

- **3.18 This PC cannot reach the adult tracker since 11 Nov** — It stopped answering this PC after about 2,500 requests from an audit's runs; the server still reaches it. Your app on this PC cannot reach it either. Left: one single check on 13 Nov at 12:00, nothing more. Size: small. Depends on: nothing. Sources: parked/final-audit 20; open list 919. [was part 3c: broken today]

### p3-3-21-busy-window · The release window after a "busy, come back in N seconds" answer: does it ask again by itself

- (3.21: full text under p3-3-21-small-pieces above; here only the part for this task: The release window after a "busy, come back in N seconds" answer: does it ask again by itself)

### p3-3-24-seeders-other-resolutions · "Always check seeders" only for the chosen resolution: how often would another resolution's uncounted copy have been the pick

- **3.24 "Always check seeders" is built for the chosen resolution only** — Uncounted copies of other resolutions stay uncounted before the pick. Left: count how often a copy outside the chosen resolution would have been the pick, then widen it or record the count. Size: not known. Depends on: nothing. Sources: open list 1230; rules audit R100. [was part 3d: broken today]

### p3-3-31-agent-checks-list · Which of the app's checks exist to stop an AI chat, not to test the app

- **3.31 The app still carries checks that exist to stop an agent, not to test the app** — Your rule: the app keeps only tests of its own behaviour; the others move outside. The audit of the tests was started on 11 Nov and its checklist row still says "not met". Size: not known. Depends on: nothing. Sources: open list 866; rules audit R126. [was part 3d: broken today]

### p3-3-6a-two-unread-airing · The two airing shows of 3.6a nobody read by name: Sore Ike! Anpanman 1419-1421 and GROTESQQQUE 1

- **3.6a AIRING SHOWS WITH NOTHING DELIVERED, read on the live server on 13 Nov at 06:30 (your rule R330: every show counts the same)** — [13 Nov, from the audits: OUT OF DATE in two places. "It comes down to one matcher fault that hits three airing shows" and "33 shows with no release seen may be right" are both wrong: seven more airing shows fail the same way and sat among those 33 (item 8.68). And releases DO exist for Pan no Akachan 18 ("[Gecko] Babies of Bread - S01E18"), Da Xia Shou Mu Ren ("S01E16") and Shishunki no Obenkyou 3 ("- 03"); the live server refuses them as wrong episode. The matcher chat reads all of them by name.] All 171 airing shows of the server's Home-row file were read, the last three episodes of each (491 stored answers). 50 shows have none of those episodes delivered. For 33 of them the server saw no release at all for those episodes (mostly long-running children's shows and Chinese series), which may be right. For the 17 below the server did see releases for those episodes and still delivers nothing. This is a list of leads, read by machine: each show needs a look by name before it is called a fault. Three of them show the same thing as JoJo, releases that keep counting from an earlier season or stage (JoJo Steel Ball Run, Mahou no Shimai LuluttoLilly Part 2, Chibi Godzilla Season 4); One Piece and Crayon Shin-chan are known (3.2). What a viewer notices: the newest episodes of these shows never arrive. Size: not known; each show is a small read, the fixes are matcher work through the server's full check. Depends on: the fix version being live; in the weekend list, 9.4 (matcher-next-version). Sources: `.local/coordinator-audit-2026-11-13/airing-undelivered-0630.json` (every answer read) and `coord-airing-undelivered.py`. [was part 3a: broken today]

| Show | Episodes read | What the server answers | Releases seen for those episodes | An example it refused |
|---|---|---|---|---|
| Shoujo Ramune (adult) (AniList 21828) | 6, 7, 8 | nobody sharing | 17, 17, 17 | [Diogo4D] [DVD][480p] Shoujo Ramune - 07 [C4972EB6].mkv |
| Hotaru no Yomeiri: Choitashi (AniList 218938) | 3, 4, 5 | refused as "released before it aired" | 8, 7, 7 | [Judas] Hotaru no Yomeiri (Firefly Wedding) - S01E05 [1080p][HEVC x265 10bit][Mu |
| ONE PIECE (AniList 21) | 1178, 1179, 1180 | ran out of tries | 6, 7, 7 | [A&C] One Piece S10E01 (0337) (WEB HEVC 1080p) [Multi-Audio-Subs] [F161A3B0].mkv |
| Crayon Shin-chan (AniList 966) | 1359, 1360 | could not be proven | 10, 10 | [BuriBuri] Crayon Shin-chan - 0070 [480p][0936CC97].mkv |
| Shishunki no Obenkyou (adult) (AniList 134469) | 2, 3, 4 | read as the wrong episode | 5, 5, 5 | [Eroteca] Shishunki No Obenkyou - 03 ( 3 ) - [SUBS ENG] [720P] |
| Sore Ike! Anpanman (AniList 1960) | 1419, 1420, 1421 | refused as "released before it aired" | 2, 2, 2 | Anpanman: Fluffy Furry and the Land of Clouds (2021) [Sore Ike! Anpanman: Fuwa F |
| Holo no Graffiti (AniList 118123) | 390, 391 | read as the wrong episode | 3, 3 | [TardS] Hololive - Holo no Graffiti 151-166 (WEB 1080p) |
| JoJo no Kimyou na Bouken: Steel Ball Run - 2nd & 3rd STAGE (AniList 210482) | 5, 6, 7 | no match; read as the wrong season | 1, 2, 2 | [RH] JoJo no Kimyou na Bouken Stardust Crusaders - 07-09 (JoJo's Bizarre Adventu |
| Mahou no Shimai LuluttoLilly Part 2 (AniList 209032) | 4, 5, 6 | no match; nobody sharing | 2, 0, 2 | [Seigyoku] Mahou no Shimai LuluttoLilly - 17 (WEB 1080p) [DD121102] / Magical Si |
| Nintama Rantarou (AniList 1199) | 2059, 2060, 2061 | refused as "released before it aired" | 1, 1, 1 | [Tasogaredokijou-Amicus] Eiga Nintama Rantarou [480p] |
| GROTESQQQUE (AniList 178972) | 1 | read as the wrong episode | 3 |  |
| Pan no Akachan (TV) (AniList 212308) | 17, 18, 19 | read as the wrong episode | 1, 1, 1 | [Gecko] Babies of Bread - S01E18 (; Pan no Akachan (TV)) [TVER.WEB-DL 1080P AVC, |
| Da Xia Shou Mu Ren (AniList 214974) | 7, 8, 9 | read as the wrong episode | 1, 1, 1 | [Gecko] The Guardian of Daxia - S01E04 (; Guardian of Xia Mausoleum; Daxia Shou  |
| Tanuki to Kitsune (TV) (AniList 218011) | 4, 5, 6 | read as the wrong episode | 1, 1, 1 | [shincaps] Tanuki to Kitsune (TV) - 02 (ANIPLUS 1920x1080 H264 AAC).ts |
| Chibi Godzilla no Gyakushuu Season 4 (AniList 218008) | 15, 16, 17 | no match | 1, 1, 0 | [Gecko] Chibi Godzilla Raids Again - S01E119 (; Chibi Godzilla no Gyakushuu 4th  |
| JK Dark Summoner to Deki......Dei Nai!? (AniList 218217) | 4, 5, 6 | no match | 1, 1, 0 | [ASW] Dark Summoner to Dekiteiru - Omake Shorts - 01 [1080p HEVC x265 10Bit][AAC |
| Maomao no Hitorigoto 3rd Season (AniList 218532) | 4, 5, 6 | refused as "released before it aired" | 0, 0, 2 | [Piyoko] Sousou no Frieren - Marumaru no Mahou (Mini Anime) - 06 [1080p] [D35738 |

**Looked at by name on 13 Nov, 06:45 to 06:55 (all 17; the refused releases of each read on the live server).** A fault, one family: releases that keep counting from an earlier season, part or stage are read as the wrong episode. Three airing shows: JoJo Steel Ball Run 2nd and 3rd stage (episode 7 is released as "08" / "S06E08"), Mahou no Shimai LuluttoLilly Part 2 (episode 6 is released as "17"), Chibi Godzilla no Gyakushuu Season 4 (episode 16 is released as "S01E119"). Known: One Piece 1178-1180 (ran out of tries, item 3.2). No fault found, no release of that episode exists among what the server searched: Hotaru no Yomeiri: Choitashi and Maomao no Hitorigoto 3rd Season (short spin-offs; only the main shows' releases exist), Holo no Graffiti 390-391, Crayon Shin-chan 1359-1360, Pan no Akachan 17-19, Da Xia Shou Mu Ren 7-9, Tanuki to Kitsune 4-6, JK Dark Summoner shorts 4-6, GROTESQQQUE 1. Read at 06:55, no fault found either: Shoujo Ramune 8 and Shishunki no Obenkyou 4 (adult; releases exist only up to 7 and 3), Sore Ike! Anpanman 1421 and Nintama Rantarou 2061 (only films and other seasons were found). So the list comes down to one matcher fault that hits three airing shows today. **Counted over the whole catalogue by the matcher chat on 13 Nov 08:55 (read-only; file `.local/matcher/countedon-count-1113.md` in the server repo), and the build is ruled:** the three shows fail for narrower reasons than "continued counting is unknown". For finished shows the continued count is already accepted almost everywhere it is right (5,557 of 5,659 right rows). What fails is: an unknown episode count on AniList makes an accepted continued number "unproven" (144 entries); no count exists over the nearest sub-series, such as JoJo's first stage (140 entries, 6 airing); a release that says "season 1" for a later season is refused before its number is read (inside 1,290 entries without a catalogue mapping); and the server stopped asking for a show's catalogue season (1,495 episodes on 6 shows, One Piece 1,175 of them). The "one-off" between the catalogue and the releases that I noted in the table does not exist: settled from air dates, "17" is LuluttoLilly's episode 5 and "S01E120" is Chibi Godzilla's episode 16. Four narrow changes are being built as the next matcher version, each droppable on its own, each keeping the air-date guard; before it goes live the 2,097 wrong rows of that count must stay refused in the server's full check and a replay of the 61 airing and 58 season-rule shows must lose no episode, read by name.

### p4-4-1-fix-version-gains · What the fix version (live since 13 Nov 08:34) and the watch-list episodes deliver on the live server

- **4.1 THE FIX VERSION: repairs what tonight's matcher version broke** — [LIVE since 13 Nov 08:34 (the coordinator's check passed: 1,405 of 1,424 tests, 0 failed, 138 container checks; deployed 08:31, healthy 08:36). Nothing has been judged by it yet: read at 08:38, the stored answers are the old ones and the named shows deliver as before (One Piece 207-481 275 of 275, Bofuri 2 12 of 12, Zom 100 12 of 12, Fullmetal Alchemist Brotherhood 64 of 64, Hamefura 12 of 12; One Piece 1161-1180 0 of 20; iDOLM@STER 12 and Beyblade 1 still wrong). Its gains show when episodes are judged again: tonight's 04:04 run or a hand-started run being prepared. So this item is NOT closed: it closes when the gained downloads are read on the live server. The server's full check passed BEFORE the version was switched (08:05, your ruling R311): against the 12 Nov version 0 downloads lost, 4 single and 40 pack rows gained; the comparison of 9,291 known rows: 0 lost, 0 gained, 0 changed; the Usenet part passed, with 1 row counted apart under the corrected counting and 0 delivered without proof. Against the old baseline the check still lists 23 single and 13 pack rows as lost, the same ones as before this version, named in the matcher chat's hand-over (among them Detective Conan 1, 904, 956; Pocket Monsters 5, 38; Birdy the Mighty Decode 6, 7). With it ship: the hold of 95 episodes (Hamefura 1-12 and 83 of One Piece), a list of 1,310 lines of episodes to judge again, the guard change for approvals given on your behalf (79 rows re-marked, 2 class approvals are your own words), and the account default a5. Not checked: nothing seen on live; of 720 downloads that moved between the two versions, 632 are not classed better or worse. New lines from it, not built: a curated row of a download with many files is named by its first file and judged as one episode (35 One Piece episodes); One Piece 436 and 437: the Season 13 pack's name is accepted but no file is selected; the check's Usenet part never scores rows the Usenet picker admits by its own proof.] Gives the viewer back the season-named packs of One Piece and five more long shows, Bofuri 2, the Zom 100 and Fullmetal Alchemist Brotherhood packs, and iDOLM@STER Cinderella Girls 2nd Season 12 (a checked copy is delivered instead of nothing). Kept in server-matcher-fix-version.bundle, 7 changes. Measured on rented machines: its own tests equal the known counts; in a replay (recorded episodes run through a version again) of 8,133 episodes it delivers 7,670, the same count as tonight, changes 2 episodes back to the right pack and loses 0; a comparison of 9,291 known rows found 1 fault of the fix itself, repaired in its last change. Left, in order: (1) that comparison again on the final state, about 35 minutes and $1, expected 0 differences; (2) a small before/after replay of 153 episodes, stopped unfinished; (3) the two reviewed lines for Nazo no Kanojo X on the server (3.4); (4) the server's full check, about 70 minutes, BEFORE the version is fixed in place, its list of losses read by name; (5) the list of episodes to judge again, never run to its end; (6) the version mark, the hand-over, the deploy, then live reads of One Piece 207-481 and 1161-1180 and five more named cases. Whether the 25 refused One Piece packs are accepted again is shown only by step (4). Owed with it by a ruling of 12 Nov: the counts for "a checked copy instead of nothing", ten named examples for you, and what happens when the stronger copy is checked later. It must first be moved onto the server's main line of the day. Size: medium (several hours, by the steps' own times). Depends on: 4.2 being live before it. Sources: parked/matcher 1; bundle server-matcher-fix-version.bundle; open list 1271, 1269, 1258, 1174, 1242; decisions log 652, 653, 654. [was part 4a: built, not on the main line]

- **4.2 A new matcher's changed shows are never shown with the old matcher's judgements** — Without this, lists made tonight would keep the old judgements for exactly the shows the fix changes. One change; its builder's tests passed with 0 failed and 138 container checks (one source says 1,415 tests, the kept-work list says 1,397 passed); not put through the server's full check. It must be live BEFORE the fix version. Two limits written down: a list the server reads from a published file does not apply the rule; a list two matcher versions old for a show only the in-between version changed is caught by the background job, not on the request. Kept in server-affected-pairs-lists.bundle. Size: small (my estimate: a check and a deploy). Depends on: nothing (it sits on the fast-list change, live since 23:26). Sources: parked/capacity 8; bundle server-affected-pairs-lists.bundle; open list 1279. [was part 4a: built, not on the main line]

- **6.2 The watch-list episodes on the live server** — One Piece 207-481 and 1161-1180, iDOLM@STER Cinderella Girls 2nd Season 12, Beyblade 1, Bofuri 2, Zom 100, Fullmetal Alchemist Brotherhood, the 14 named losses and Pokémon's 42 were to be read on the live server after tonight's version; they were not read after the re-judge. Size: small. Depends on: nothing (again after 4.1). Sources: parked/matcher 2.1, 1.3; open list 1242. [was part 6a: measurement never made]

### p4-4-3-five-lost-packs · The five pack rows the server's check listed as lost, each explained or named as still lost

- **4.3 Five pack rows the server's check listed as lost and nobody could reproduce** — Yofukashi no Uta 2, Tasogare Otome x Amnesia 2, Strike Witches 1, Bahamut Genesis 1, Ima Soko ni Iru Boku 2: one small pack each. Left: read them by name in the fix version's check; each must be explained or named as still lost. Size: small. Depends on: no other task of the weekend list. (Was: 4.1 step (4); not a link of the list.) Sources: parked/matcher 4. [was part 4a: built, not on the main line]

### p4-4-15-old-tracker-count-measure · The "over a week old" half of the old-tracker-count change, measured on today's data

- **4.15 A retired tracker's old seeder count stops deciding which download wins** — A count from a tracker no longer asked, or over a week older than the last ask, no longer counts. Built. First half measured on 762 episodes: none lost its download; 5 episodes switched from a 2-seeder pack to a 1-or-2-seeder single (read afterwards as equal in quality, not healthier; undecided). Left: the "over a week old" half (needs today's data from the server), and a ruling whether a 2-seeder pack should lose to a 1-seeder single. Kept in server-retired-tracker-count.bundle and as a patch file that still applied to the server's main line at 23:25. Size: small to medium (my estimate). Depends on: a server read. Sources: parked/held-replay 2.1; parked/final-audit 12; bundle server-retired-tracker-count.bundle; archive-decisions keep 6; nothing-final audit S19; open list 1254, 1008. [was part 4d: built, not on the main line]
  **[14 Nov 18:21: moved here from task p4-4-15-old-tracker-count, which closed on his answers W11.]**

### p4-4-19-guard-checks · Where the three written guard checks and the two more to register are, and what registering them takes

- **4.19 Three written checks for the guards (download hand-over on both systems, the graphics safety line, the update check's one line) and two more to register** — Written as text files; not found in the separate guards folder at 22:50. Also waiting there: the check that the five kept original files are identical to the original app's, and the poster-size check. Size: small. Depends on: nothing. Sources: parked/code-reduction 16; open list 902, 1272. [was part 4d: built, not on the main line]

### p5-5-3-three-small-cases · The three smaller matcher cases only planned: what each is and where it stands

- **5.3 Three smaller matcher cases only planned** — One comparison row of the hidden test set; the case of the big collection packs (Pokémon) handed over by the most-watched-shows work; the reworked "borrowed seeders" rule. Size: not known. Depends on: no other task of the weekend list. (Was: 4.4; not a link of the list.) Sources: parked/matcher 5. [was part 5a: planned, not built]

### p5-5-7-split-episodes-count · One episode split over several files: the counts owed before any build, and the app side traced

- (5.7: full text under p5-5-7-play-parts above; here only the part for this task: One episode split over several files: the counts owed before any build, and the app side traced)

### p5-5-8-joined-shows-plan · A written plan: the server finds by itself which shows put several episodes into one file

- **5.8 The server finds by itself which shows put several episodes into one file** — Your words of 11 Nov ("make it included shows on its own"). Design note only. Size: not known. Depends on: no other task of the weekend list. (Was: 4.8; not a link of the list.) Sources: open list 1106, 741; rules audit R115. [was part 5a: planned, not built]

### p5-5-11-most-watched-rest · The most-watched shows: the named cases no other item reads

- **5.11 The most-watched shows to 100% (your order of 12 Nov 03:15)** — [13 Nov, from the audits: Last figures: 96.94% (12 Nov 03:17), 96.64% (12 Nov 12:00), 95.18% with airing shows counted. No chat works on it. Next: the top band of the nightly scoreboard after the next matcher version is live.] 437 not-good episodes were worked through group by group and the results handed over for the next matcher version. Named as still open: the two Attack on Titan Final Chapters specials (refused as "wrong part"; low), Monogatari recaps 11 and 16, Monogatari Second Season 7, Pokémon 38, Owarimonogatari 1, three current-season shows with 22 undelivered episodes; the re-check whether 252 downloads of that list still have seeders. Size: not known. Depends on: no other task of the weekend list. (Was: 4.4; not a link of the list.) Sources: open list 997, 1073, 1095, 1111, 1117, 895, 673. [was part 5a: planned, not built]

### p5-5-12-long-shows-causes · Airing shows with over 600 episodes: the cause of each of the 11,412 undelivered episodes

- (5.12: full text under p5-5-12-doraemon above; here only the part for this task: Airing shows with over 600 episodes: the cause of each of the 11,412 undelivered episodes)

### p5-5-13-past-list-feed · Episodes past a show's regular list named by a listing: 8 weeks of feed rows for 14 shows measured

- (5.13: full text under p5-5-13-ask-list above; here only the part for this task: Episodes past a show's regular list named by a listing: 8 weeks of feed rows for 14 shows measured)

### p5-5-14-newest-page-count · The search asking for the newest page too: count what it would add

- **5.14 The search also asks for the newest page** — Your question of 12 Nov ("maybe also ask for newest"). Decided not built for now; left: count the episodes a newest page would still add (97 named), then build it or put the count to you. Size: not known. Depends on: nothing. Sources: open list 1134. [was part 5a: planned, not built]

### p5-5-17-file-lists-sample · File lists for seeded downloads that have none: a sample of 50 to close the question

- **5.17 File lists for seeded copies that have none** — 81,812 copies with 3 or more seeders have no file list anywhere; 2,336 undelivered episodes have such a copy. A fetcher is not built; a sample of 50 was to close the question. Beside it: 554 adult-tracker pages with no "does it exist" answer and 29 copies whose page shows no file list (11 seeded); reading the file list from the people sharing it is something the server does not do. Size: large (my estimate). Depends on: a server read first. Sources: open list 1127, 819, 820; parked/held-replay 3.13. [was part 5a: planned, not built]

### p5-5-18-empty-answers-reask · Empty answers: does anything uploaded later get missed?

- **5.18 A timed second look for empty answers** — Your question of 10 Nov ("if someone uploads something for those episodes won't it miss them?"). Today an empty answer is looked at again only on a matching new upload, on seeders appearing, or after 30 days. Left: a cheap timed re-ask, or the measured reason it is not needed. Size: not known. Depends on: nothing. Sources: parked/held-replay 3.9; open list 1224. [was part 5a: planned, not built]

### p5-5-27-trickling-downloads · A download that only trickles is never given up: how often it happens

- **5.27 A download that only trickles is never given up** — A little data every 5 minutes keeps it alive, so "my resolution first" and "curated first" at 1-2 seeders can hang an episode. Left: count how often on the 329 affected episodes, then a rule. Size: not known. Depends on: nothing. Sources: parked/shiru-ui 3.6; open list 887. [was part 5b: planned, not built]

### p5-5-29-record-without-download · Downloaded episodes whose record names no download: how often

- **5.29 A downloaded episode whose record names no download can be fetched again** — After a restart such a record is dropped unless the Library lists the file. Found by reading; how often a record has no download name was never counted. Size: small to count. Depends on: your pick. Sources: parked/final-audit 21. [was part 5b: planned, not built]

### p5-5-38-startup-round-four · The app's start-up speed work: a plan for a fourth round, or why it closes

- **5.38 The start-up speed work on the app: plan a fourth round or close it** — [13 Nov, from the audits: Only the start was ever timed (round 1 kept, rounds 2 and 3 no change, stopped). Opening a list and "Continue" were never timed; they belong to this item.] Three rounds were made; the next would be Home's rows with a fresh baseline. Size: not known. Depends on: your pick; in the weekend list, 9.16 (read-opus-measurements). Sources: open list 670. [was part 5d: planned, not built]

### p5-5-40-turn-delay · Watch Together: can one member delay another's turns?

- (5.40: full text under p5-5-40-lobby-blocking-member above; here only the part for this task: Watch Together: can one member delay another's turns?)

### p5-5-41-narrow-window-look · Watch Together on a narrow window: a look at 375 pixels

- **5.41 Watch Together on a narrow window (a phone): a pop-up lies over the member list** — Proposal: the trust question as a line at the top of the messages, no pop-up. Needs a look at 375 px wide. Beside it, low: on a debug build one window never got the clip in two runs, cause unknown. Size: small (my estimate). Depends on: nothing. Sources: parked/shiru-ui 3.6; open list 1109, 719; half-built audit 1.5. [was part 5e: planned, not built]
  **[14 Nov 18:21: moved here from task p5-5-41-trust-line, which closed on his answers W25.]**

### p5-5-47-shared-files-diff · The files both sides share: every difference between the app and the server, named

- (5.47: full text under p5-5-47-safety-file above; here only the part for this task: The files both sides share: every difference between the app and the server, named)

### p5-5-49-seeder-counts-file · Fresh seeder counts beside the list file: how big and how often it changes

- **5.49 Fresh seeder counts beside the list file** — Seeder counts change every hour; the list file is made once. A small per-show counts file would let the app show fresh counts. Only planned; its size and how often it changes are not measured. Size: not known. Depends on: no other task of the weekend list. (Was: 4.12; not a link of the list.) Sources: parked/capacity 3. [was part 5h: planned, not built]

### p5-5-50-search-target-profile · The 130-290 ms step that builds an episode's search target: where the time goes

- **5.50 The step that builds an episode's search target takes 130-290 ms of every list request** — Found on the running server on 12 Nov; not profiled. Size: not known. Depends on: nothing. Sources: parked/capacity (found tonight). [was part 5h: planned, not built]

### p5-5-53-crash-loss · What a crash loses of what the server keeps only in memory

- **5.53 A crash (not a normal stop) loses what the server keeps only in memory** — Questions waiting, page writes, a re-judge in flight, link reports. How much is lost was never measured; nothing built. Size: not known. Depends on: nothing. Sources: parked/capacity C; open list 1043. [was part 5h: planned, not built]

### p5-5-56-pause-causes · Smaller causes of pauses on the server: each profiled from recordings already taken

- **5.56 Smaller causes of pauses on the server, each needing a profile first** — Other causes of a whole rebuild of what is served (seen once in a day, under 0.6 s); young memory clean-ups, the biggest single cost on the main thread; waits of 100-500 ms on memory mapping; one unnamed freeze of 11 Nov; a suspected synchronous read of a big file; the delays file answered on the main thread; building the server's image on the server itself (5 freezes of 1.0-1.3 s; backlog by ruling). Your measure "no main-thread disk wait of 100 ms over a day with a heavy job" is not met. Size: not known. Depends on: your pick. Sources: parked/load-under-1s 15; open list 832, 838, 1013, 1016, 1072, 1149, 1014. [was part 5h: planned, not built]

### p5-5-64-android-rest · Android, the rest: a written plan

- **5.64 Android, the rest** — Usenet settings and the release window's Usenet rows are still shown there; downloads started by hand keep no record; the server's file choice is dropped on Android; Library calls have no Android half. Size: large (my estimate). Depends on: no other task of the weekend list. Outside the list: Android being taken up. 1.15 is done (see 08-completed.md). Sources: parked/code-reduction 20; HB09; half-built audit 2.17; open list 1184. [was part 5j: planned, not built]

### p5-5-70-hidden-shows-tools · Hidden-test shows stay hidden in every tool: which tools lack the filter

- **5.70 Hidden-test shows stay hidden in every tool** — 100 of 158 of the matcher's row-printing tools lack the filter; one shared filter and a test are the plan. Also: make sure both users of the exposure count use the latest numbers; say that the two-number restatement covers only rounds 18-26; a ruling on one guard test that was flipped on name evidence was never written down. Size: medium (my estimate). Depends on: nothing. Sources: open list 854, 830, 901, 898. [was part 5l: planned, not built]

### p5-5-71-approvals-state · Approvals stamped as yours: which are re-marked today

- **5.71 Approvals stamped as yours that you did not give** — 63 and later 77 doubtful comparison rows pass on an approval marked "by: owner" that rests on your delegation of 6 Nov. Left: relabel them as approved on your behalf, re-read the rows by hand, and say who may write an owner approval. Size: medium (my estimate). Depends on: nothing. Sources: open list 843, 1211; rules audit R1. [was part 5l: planned, not built]
  **[14 Nov 18:21: moved here from task p5-5-71-who-approves, which closed on his answers.]**

### p5-5-72-checklist-repairs · The rules checklist's wrong file name and wrong "not built" row: the corrections written down

- **5.72 The rules checklist and the open list need repairs** — The checklist names a file the app no longer uses six times and one row says "not built" for something built; 26 older lines of the open list have no checkbox, so the list tool can neither close nor change them. Size: small. Depends on: nothing. Sources: open list 852, 858. [was part 5l: planned, not built]

### p5-5-73-finished-lines · Open-list lines a later source shows as finished: each confirmed

- **5.73 Open-list lines that a later source shows as finished and that were never ticked** — The second download after 3 silent minutes (built, seen, your "yes" recorded); the hover text on a PC (seen); the lost show Kanipan (delivers 31 of 31); the round-9 rollback and the empty answers of 12 Nov morning (repaired); the rounds and batches of 12 Nov (live, pushed); the three audits (final); "merge everything and delete branches" (done); the rules check row by row (done by the rules audit); the new version reaching few episodes (re-judged); status counters moved off the main thread; two measuring tools (dropped); the two "parked" pointer lines. Size: small. Depends on: nothing. Sources: open list 1153, 1154, 1126, 1076, 1097, 1100, 1110, 1121, 1167, 1168, 1175, 1170, 890, 1206, 1241, 1256, 994, 971, 1005, 903, 1015, 1280, 1282; decisions log 654; parked/held-replay 1.1, 1.17; parked/load-under-1s 8, 10; parked/final-audit 7, 10, 22; parked/shiru-ui 2.4; rules audit R188; archive-decisions. [was part 5l: planned, not built]

### p5-5-75-light-watchers · Two light watchers: are they still running?

- **5.75 Two light watchers still run** — On this PC: a freeze watch and a memory record of the live server; on the server: a once-a-second recorder (about 4% of one core) that was to end by itself at the next deploy (the one of 23:26; not checked). They can be stopped at any time. Size: small. Depends on: nothing. Sources: parked/load-under-1s (last block). [was part 5l: planned, not built]

### p5-5-77-ready-image-cost · Rented machines: what a ready image on the third account would cost

- **5.77 Rented machines: what a ready image on the third account would cost** — The only point left of a line about checks waiting for room. Size: small. Depends on: nothing. Sources: open list 1045. [was part 5l: planned, not built]

### p6-6-1-rejudge-other-copy · After the re-judge of 8,023 episodes: did any episode that delivered before get another download?

- **6.1 Did any episode that delivered before the re-judge get a different copy?** — The re-judge of 8,023 episodes changed 3,677 answers; in the recorded shows 937 episodes gained a download and none lost one. Whether an episode that already delivered now serves another copy was not measured. Size: small. Depends on: a server read. Sources: parked/held-replay 1.1. [was part 6a: measurement never made]

### p6-6-3-verified-wrong-gone · Are the wrong episodes that counted as "verified" gone?

- **6.3 Are the wrong episodes that counted as "verified" gone?** — At least 46 Pokémon deliveries were another episode (from dub packs numbered differently) and 23 Saiki K. rows had wrong content; the scoreboard cannot see such cases. Rules for both were merged into the candidate that became tonight's version; nobody read the episodes afterwards. Size: small. Depends on: a server read. Sources: open list 1056. [was part 6a: measurement never made]

### p6-6-4-same-answers-rest · The same-answers check of the speed change: the last 474 of 1,924 episodes

- **6.4 The same-answers check for tonight's speed change: the last 474 of 1,924 episodes** — 1,450 were read with 0 differences. Size: small. Depends on: rented machines. Sources: parked/matcher 5; open list 880. [was part 6a: measurement never made]

### p6-6-5-bleach-pick · Bleach 168-366: which download is served, and is the 480p really better?

- **6.5 Bleach 168-366 stays on the 1080p download** — You asked for proof that the 480p copy is really better; no fact says it is. The pick was to be read on the server once the version with that rule runs; nothing tracks the reading. Size: small. Depends on: a server read. Sources: open list 1222. [was part 6a: measurement never made]

### p6-6-6-three-sizing-counts · Three read-only counts that size the nightly fixes

- **6.6 Three read-only counts on the server that size the nightly fixes** — One Piece copies in the candidate pools; how many episodes "Usenet post kept" and "better seeded" touch; the dry run of the deletion-mark repair. Tools ready, not run. Size: small. Depends on: a server window. Sources: parked/held-replay 3.2; open list 1244. [was part 6a: measurement never made]

### p6-6-7-seeded-not-delivered · Why 11,096 episodes with a seeded download are not delivered, and three recounts

- **6.7 Why 11,096 episodes with a seeded copy are not delivered, and three recounts** — Owed since 12 Nov morning: the reasons for those episodes (tool ready), the recount of finished fetch-queue lines, the recount of 554 adult-tracker pages, and the nightly job's own numbers (no run happened that night). Size: small. Depends on: a server window. Sources: open list 1004. [was part 6a: measurement never made]

### p6-6-8-measured-zero-rows · A measured "nobody is sharing this" that refuses one download while another is delivered: the list rows

- **6.8 A measured "nobody is sharing this" that refuses one download while another is delivered** — Such a zero is trusted for up to 30 days for old releases. First count: 0 of 126,171 delivering answers have a download refused that way, so the place to look is the list rows; that second count was not made. Then decide whether anything needs building. Size: small. Depends on: a server read. Sources: parked/final-audit 13; nothing-final audit S17. [was part 6b: measurement never made]

### p6-6-9-nothing-final-counts · Four counts of the "nothing final" audit

- **6.9 Four counts of the "nothing final" audit of 11 Nov** — (a) 1,731 of 3,968 "deleted from its site" marks were never asked again (2 of the 2,237 asked were wrong); (b) for 48 of 300 sampled empty episodes whose file list downloads today: does the server hold the file; (c) whether three fixes that are live changed the numbers (245 empty episodes behind 92 downloads; 39 of 300 "no seeders" episodes); (d) 140 of 141 "listed nowhere" refusals are known to Anime Tosho, 40 with a file list inside its record: does the server read it. Size: medium (my estimate; (a) and (c) from this PC one request every 3 seconds). Depends on: a server read for (b) and (d); no other task of the weekend list. (Was also 3.18; not a link of the list: 3.18 is a read task of its own, p3-3-18-adult-tracker-reach.) Sources: parked/final-audit 19; open list 1027. [was part 6b: measurement never made]

### p6-6-10-search-age · Does the 7-day age for recorded searches lose any download?

- **6.10 Does the 7-day age for recorded searches lose any download?** — 4,209 recorded questions, twenty named; the comparison on the live server was owed first and not run (tool ready). Size: small. Depends on: a server window. Sources: parked/held-replay 3.1; open list 1139, 1244; rules audit section 3.1. [was part 6b: measurement never made]

### p6-6-11-per-answer-limits · The limits per answer: how many answers each cuts short

- **6.11 The limits per answer were picked, not measured** — "30 pages / 10 files / 60 seeder asks / 5 Usenet index files / 10 records" per answer. Your point of 3 and 6 Nov ("you should have measured them"). Left: measure how many answers each limit cuts short, then set them. Size: medium (my estimate). Depends on: a server read. Sources: parked/held-replay 3.8; open list 1221. [was part 6b: measurement never made]

### p6-6-12-timed-reasks-day · Can the timed re-asks of airing episodes be switched off? One full day of records

- **6.12 Can the timed re-asks of airing episodes be switched off?** — Only once a day of records shows no hidden change; the record runs, one full day was never read (the server restarted too often). Size: small. Depends on: a day without restarts. Sources: parked/held-replay 3.12; open list 876. [was part 6b: measurement never made]

### p6-6-13-usenet-crawl-share · How many answers deliver only through the Usenet crawl

- **6.13 How many answers deliver only through the Usenet crawl** — Never measured; the crawl stays on by your "turn on". Planned: decide keep or off about 18 Nov with a real week of numbers. Size: small. Depends on: a week of numbers. Sources: parked/capacity C; open list 148. [was part 6b: measurement never made]

### p6-6-14-adult-hold-blind · How many served downloads the adult-content hold cannot see

- **6.14 How many served copies the adult-content hold cannot see** — A copy the adult tracker lists when the server's own record of that tracker lacks it. Never counted. Size: small. Depends on: a server read. Sources: parked/capacity C; open list 896. [was part 6b: measurement never made]

### p6-6-15-untrusted-viewer-lists · A viewer who takes no untrusted download: the stored list against the server's own answer, run again

- **6.15 A viewer who takes no untrusted download got a different answer from the stored list on 2 of 571 lists** — Called a known remainder; never rerun on the current main line, no test for the two. Size: small. Depends on: nothing. Sources: parked/capacity C; open list 894. [was part 6b: measurement never made]

### p6-6-16-adult-full-run · One adult show's default list made by a full answer run: is the revert holding?

- **6.16 One adult show's default list made by a full answer run** — A breach of "no full run per viewer" found by a self-audit on 11 Nov; a revert was built; nobody has looked since. Left: one read-only look at that episode's stored answer and list, then close. Size: small. Depends on: a server read. Sources: open list 748. [was part 6b: measurement never made]

### p6-6-17-recorder-cost · What the detailed recording of the server costs

- **6.17 What the detailed recording of the server costs** — Every "it was the machine, not us" call rests on a once-a-second recorder. A measured cost would let the detailed recording run all the time, so each freeze gets a checked answer. Prepared, not run. Size: small (about 12 minutes on the server, the recorder on and off in turns). Depends on: no other task of the weekend list, and no quiet slot: it runs at any time and measures the cost against the load of the moment (your R414: "we dont know when the quiet lsot will be so it might as well be never tbh"). Sources: parked/load-under-1s 12. [was part 6b: measurement never made]

### p6-6-20-request-limits-basis · The per-minute request limits against the viewer-limit test's results

- **6.20 The per-minute request limits are picked numbers** — They were not taken from the viewer-limit test's results. Size: small. Depends on: no other task of the weekend list. It waits on a parked task of yours: 5.55 (p5-5-55-viewer-limit, the next measurement of how many viewers the server holds); the list does not link it, so this read task runs without that measurement. Sources: parked/held-replay 3.16; parked/capacity C; open list 1008. [was part 6b: measurement never made]

### p6-6-21-poster-sizes-rest · Poster sizes on full cards, episode cards and Watch Together

- **6.21 Poster sizes on full cards, episode cards and Watch Together** — Your order of 12 Nov. Home, Search and a show's page were measured at three window widths (one size per page) and the large list cards too; these three were not. Not claimed to be all you saw. Size: small. Depends on: nothing. Sources: open list 1263; parked/shiru-ui 0. [was part 6c: measurement never made]

### p6-6-22-cold-disk-check · How long the restart check of downloaded files takes on a cold disk

- **6.22 How long the restart check of downloaded files takes on a cold disk** — Measured only with the file still in memory (463 MB/s). A file just downloaded is read once at the next start. The message between the app and the download engine has no test of its own. Size: small. Depends on: nothing. Sources: parked/final-audit 2. [was part 6c: measurement never made]

### p6-6-24-android-header · Does the Android app's request header pass the server's rule?

- **6.24 Does the Android app's request header pass the server's rule?** — The desktop sends none; a request marked as coming from "null" is refused by default. Never measured. Size: small. Depends on: an Android device. Sources: parked/held-replay 3.16; parked/capacity C; open list 1008. [was part 6c: measurement never made]

### p6-6-25-rules-need-a-look · Rules that need a look, not a code read

- **6.25 Rules that need a look, not a code read** — Labels that repeat each other on a screen; the warnings and errors that pop up at a fresh start (needs a start with its log open); the extra sources for delays (not re-read). Size: small each. Depends on: nothing. Sources: rules audit R7, R174, R172. [was part 6c: measurement never made]

### p6-6-26-older-rules-read · 46 older rules of July to mid-October read against the code

- **6.26 46 older rules of July to mid-October were never read against the code** — The rules audit listed them and read none. Also not covered by it: Android, the app's main process and the player (word-scanned only); 30 open-list lines it could not judge. Size: large (my estimate). Depends on: your pick. Sources: rules audit sections 1 and 5. [was part 6c: measurement never made]

### p6-6-27-hayase-picks · Our picks against Hayase's way of picking, on the same episodes

- **6.27 Our picks against Hayase's way of picking, on the same episodes** — Your question of 13 Nov: "how does it compare to the app we are building". Never measured. Hayase picks at the click from what its extensions return: downloads you already have first, then ones an extension marked best, then the most seeders above 15; it does not check the episode inside the download before playing (its own wiki lists Episode 00 shifting everything by one, multi-season packs losing the season, shows with the same name mixed up). A fair test: for a fixed set of episodes (airing, long-running, old), apply Hayase's ordering to the releases our server knows and count how often its first pick is a download our server proved to hold the wrong episode or none. Read-only. Size: medium (my estimate). Depends on: your word (work is stopped). [was part 6c: measurement never made]

### p7-7-1-candidate-pieces-live · Pieces built on the candidate of 12 Nov: which are running

- **7.1 Pieces built on the candidate that became tonight's matcher version, never confirmed as running** — A download's size counts only the files that belong to the episode; a Usenet post whose own index file arrived cut off is not delivered on its file list; a group named [AI-Raws] is no longer read as "AI upscale" (91 scoreboard rows should then read 0: recount); a timing self-test that failed once on a slow machine; a guard on second-hand file lists that should switch itself off with the new version. Each line says "on the next-version line, not live"; no later source says they went live with the version of 12 Nov 20:08. Size: small (one read each). Depends on: nothing. Sources: open list 924, 965, 1035, 936, 871, 1105. [was part 7a: state not known]

### p7-7-2-window-order-rules · Curated over resolution, "my resolution first" and the upscale reading in the release window

- **7.2 Curated-over-resolution, "my resolution first" and the upscale reading in the release window** — The rules audit found them broken or not built on the version before tonight's, and said the next version fixes them for the automatic pick only, not for the release window's order. Not re-read on tonight's version. Size: small to read. Depends on: nothing. Sources: rules audit R117, R118, R119, R135 and section 3.7. [was part 7a: state not known]

### p7-7-3-range-batches · Batches named by a number range ("One Piece - 201~300") in the pool

- **7.3 Batches named by a number range ("One Piece - 201~300") reaching the pool of candidates** — The open line says the change was silently off on the running server and waited for its own comparison. The decisions log's title for the server version of 19:07 says it went "with the range rows", and One Piece 207-481 now delivers 220 of 220. Nobody closed the line. A weekend chat may read the one on/off setting on the live server, RI_RANGE_BATCH_ROWS, by name; it writes nothing and prints no other value (your R415: "A chat may read it"). Size: small to read. Depends on: nothing. Sources: open list 1141, 1144; half-built audit bucket 4; parked/held-replay 1.1. [was part 7a: state not known]

### p7-7-4-fetch-queue-done-mark · The fetch queue marking a line done for an episode the server "would not take today"

- **7.4 The fetch queue marking a line "done" for an episode the server "would not take today", without testing that its stored answer is empty** — Named by the rules audit as a must-change before that server version deployed; the version deployed at 19:07 and no source says whether it was changed. An episode with real downloads whose show data is short that day would stop getting its file lists. Size: small to read. Depends on: nothing. Sources: open list 1205; rules audit section 3.1. [was part 7a: state not known]

### p7-7-5-failed-search-lists · Lists written on 12 Nov 05:57-09:44 while every search failed: are any still served?

- **7.5 Lists written on 12 Nov between 05:57 and 09:44 while every search failed** — 7 of 9 sampled files showed one row and no pick where a real request gives 5-15 rows; about 6,800 lists were counted in that window. Whether any are still served was not counted; an archive of them is kept to 19 Nov and its removal needs a separate yes. Size: small (one count). Depends on: a server read. Sources: parked/capacity C; open list 1102, 1107. [was part 7a: state not known]

### p7-7-6-file-name-rows · Rows that show a file's name instead of the release's name: where it comes from

- **7.6 A row that shows a file's name instead of the release's name** — [13 Nov, from the audits: Still wrong on the live server on 13 Nov, two cases: Maken-ki! episode 1 shows "Information - 01.mkv"; Kuroko's Basketball 3 episode 5 shows "Kuroko's Basketball - NG-shuu - 05.mkv".] Kuroko's Basketball 3 episode 5 read "… NG-shuu - 05.mkv" (right content). Both known rows were to be read again after the new version re-judged them. Size: small. Depends on: a server read. Sources: open list 680. [was part 7a: state not known]

### p7-7-7-old-wrong-reason · "Re-checks that keep an old wrong reason": what it was

- **7.7 "Re-checks that keep an old wrong reason"** — Named to you on 11 Nov as "not started"; no line and no trace of what it was; the app half of that pair was found and fixed, the server half stays open. Size: not known. Depends on: finding what it was. Sources: open list 762. [was part 7a: state not known]

### p7-7-8-small-branch-items · Small server items last seen on branches that no longer exist

- **7.8 Small server items last seen on branches that no longer exist** — Two numbering tests that run only on this PC (a 1 KB fixture was made; waited for a check); the rented-machine runner treating a killed worker as still running (a test was added; waited for a check); the check tool reading a result with no "fail" line as clean (a 3-line fix); six small list and file items of which the builder was to say which are still wanted; a worry from one small sample that answers are 8 times slower while lists are being made. Size: small each. Depends on: nothing. Sources: parked/capacity C; open list 642, 701, 761, 625, 967. [was part 7a: state not known]

### p7-7-9-audit-leftovers · Leftovers the audits named without a line

- **7.9 Leftovers the audits named without a line** — The server's old copy of the name check and its eight list slots (security audit); a year-like number inside a show's own name (not tested); the caller limiter at 100,000 addresses (read only); "the stability watch flags answers over a second" (no script does it); a waited-for episode is forgotten once a download was merely queued (closed as a finding; whether that is wanted is yours to say). Size: not known. Depends on: nothing. Sources: security audit (state of every finding; year rule); server-fix-requests ("not checkable"); half-built audit 1.5. [was part 7a: state not known]

### p7-7-10-deleted-branches · The 219 deleted branches sorted by their titles only

- **7.10 The 219 deleted branches that were sorted by their titles only** — 81 app and 138 server branches were classed as not needed by their titles and by whether merging them would change anything; they were not each read line by line. Two more ("one Home for everyone", "delays for every anime") count as "in the main line in a later form" from finding the same behaviour, not from a line-by-line comparison. Their names and ids are kept in lists. Size: not known. Depends on: nothing. Sources: archive-decisions ("What was NOT checked"); decisions log 654. [was part 7a: state not known]

### p7-7-11-app-seeder-recount · Does the app still count seeders itself before every automatic download?

- **7.11 Does the app still count seeders itself before every automatic download?** — The 10 Nov audit called that check costlier than what it protects (the server measures already). A piece of 9 Nov that would have used the server's count was never merged; on 12 Nov it was judged overtaken and deleted, minutes after its builder asked "keep or drop". Whether today's app still re-counts is not stated anywhere. Size: small to read. Depends on: nothing. Sources: parked/shiru-ui 2.3; archive-decisions (not needed); open list 856; app audit 10 Nov (autograb 4; alignment, promise 3). [was part 7b: state not known]

### p7-7-12-hover-text-timing · A poster's hover text came up at once instead of after about 1.4 seconds

- **7.12 A poster's hover text came up at once instead of after about 1.4 seconds** — On the earlier build it took about 1.3 s three times; on the 22:09 build it was up 3 ms and 7 ms after the pointer arrived, twice. Not explained: the app may show it sooner now, or the look found an older text still up. Size: small. Depends on: nothing. Sources: parked/shiru-ui 1.6. [was part 7b: state not known]

### p7-7-13-waiting-recorded-failed · An episode the server is still waiting on is recorded as "failed": does any screen show it?

- **7.13 An episode the server is still waiting on is recorded as "failed"** — Seen in the record (state "failed", reason "waiting for the viewer's group"). Not known whether any screen shows the word "failed" for it. Size: small. Depends on: nothing. Sources: parked/shiru-ui 1.8. [was part 7b: state not known]

### p7-7-14-break-not-aired · A show on a break may list watched episodes as "Not aired"

- **7.14 A show on a break may list watched episodes as "Not aired"** — Seen once with a made-up show (1100 watched, no next episode date). Not checked against a real show on a break. Size: small. Depends on: AniList answering this PC. Sources: parked/shiru-ui 3.4; open list 1261. [was part 7b: state not known]

### p7-7-15-walk-leftovers · Leftovers of the 10 Nov walk through the app

- **7.15 Leftovers of the 10 Nov walk through the app, never confirmed** — Watch Now click feedback, the drawer's long show name, the Library icon, the toolbar, the Library sign-in line, one time format, the sidebar link's focus ring, a show with 300+ episodes. Size: small each. Depends on: nothing. Sources: parked/shiru-ui 3.6; open list 869. [was part 7b: state not known]

### p7-7-17-nothing-to-download-endings · Two more plain endings for "nothing to download", and the 5-minute timer

- **7.17 Two more plain endings for "nothing to download"** — "Only streamed officially" was done; "exists but nobody is sharing it right now, we keep checking" and "no release has ever been found" were briefed on 10 Nov. The server's sentence of 12 Nov (2.8) may cover them; nobody compared. Also from that day's list: the automatic check still runs on a 5-minute timer instead of the server's events. Size: small to read. Depends on: nothing. Sources: app audit 10 Nov (alignment, lever 5 and promise 3). [was part 7b: state not known]

### p7-7-18-engine-findings · Download engine: the 10 Nov findings, landed or not

- **7.18 Download engine: findings handed to a fix that night, landing not recorded** — Three pieces of code decide which files download and undo each other; delete and restart do not match what the screen says; pause is "remove from the engine and file under Completed"; about 450 of the engine's added lines are bookkeeping. Size: small to read. Depends on: nothing. Sources: app audit 10 Nov (search-downloads 1, 2, 3, 6; coordinator notes). [was part 7c: state not known]

### p7-7-19-autograb-findings · Automatic downloads: the 10 Nov findings, landed or not

- **7.19 Automatic downloads: findings handed to a fix that night, landing not recorded** — A download removed in Downloads comes back; failure text is neither plain nor actionable; the record of downloads is not written safely (a crash mid-write empties it); a first check about 10 seconds after start; a wake-up reusing a kept "nothing yet" answer; the debug panel that describes a search that no longer exists. Not started that night: a per-episode wanted list with a next-try time instead of one global sweep that misses or delays episodes; leftovers of the app's own finder. Size: small to read. Depends on: nothing. Sources: app audit 10 Nov (autograb 2, 5, 6, 7 and cheap wins; seasonal 4; coordinator notes). [was part 7c: state not known]

### p7-7-20-library-findings · Library: "on disk" has two sources, and the other 10 Nov findings

- **7.20 Library: "on disk" has two sources that do not agree, and one cannot be played** — Planned that night as one stored index (show, episode, file) with four "which episode is this file" deciders made one; not started then. Beside it: opening the Library does avoidable work; episode rows work by hidden gestures; the show menu is not the only menu; episode titles are assembled in five places; small player differences from the original that buy nothing. Size: not known. Depends on: nothing. Sources: app audit 10 Nov (library-player 3, 5, 6, 7, 8, 10; coordinator notes). [was part 7c: state not known]

### p7-7-21-settings-findings · Settings and the app's frame: the 10 Nov findings

- **7.21 Settings and the app's frame** — Release preferences are filed under "Seasonal" and hidden when it is off; about 35 new controls, several dead or doubled (a settings cut followed on 10 Nov; not re-counted); no shared building blocks, each screen copied its own; clicks wait 280 ms and mean different things per screen; loading, empty and error states differ per screen; settings sprawl on the Seasonal side; smaller ones. Size: not known. Depends on: no other task of the weekend list. 1.29 is done (see 08-completed.md). Sources: app audit 10 Nov (settings-shell 3, 4, 5, 6, 8, 10; seasonal 5; coordinator notes). [was part 7c: state not known]

### p7-7-23-seasonal-findings · Seasonal screens: the 10 Nov findings

- **7.23 Seasonal screens** — Delay banners judge five inputs per poster in the app with one costly read (about 150 requests per opening; serving delays from the server was not started then, see the Syoboi item in 5d); the missed-episode poster card (951 lines) does five jobs; tests shaped to pass. Size: not known. Depends on: nothing. Sources: app audit 10 Nov (seasonal 3, 7, 8; coordinator notes). [was part 7c: state not known]

### p7-7-24-window-findings · Release window and playing: the 10 Nov findings

- **7.24 Release window and playing** — Click to video has avoidable waits (15 empty cards with no words, a 5-second countdown, "No peers found" only at 30 s); the release window's file held work that is not view code (that file has since been replaced); two download cards share little and repeat their right-click menu code three times. Size: not known. Depends on: nothing. Sources: app audit 10 Nov (search-downloads 5, 7, 8). [was part 7c: state not known]

### p7-7-25-repo-health · Repository health: the 10 Nov findings

- **7.25 Repository health** — Old benchmark leftovers and stale documents still tracked; a 138 KB group list ships to draw one label; a debug tool for the old picker ships in Settings; start-up additions and the main process's surface. Size: small each (my estimate). Depends on: nothing. Sources: app audit 10 Nov (repo-health 5, 6, 7 and the two unnumbered sections). [was part 7c: state not known]

### p9-9-1-live-read · What the two pieces deployed on 13 Nov at 17:38 do on the live server, after tonight's runs

- **9.1 The file-list repair (your "so fix it")** — On the server's main line on GitHub (`85016383`), the coordinator's check passed (whole suite 1,459 of 1,478, 0 failed; container test 138 passed). NOT deployed: it waited for the hand-started run to leave the server. After its deploy two things were ordered and are NOT done: handing that run's waiting file lists to the fetch queue once (about 3,409 torrent files, about 34 minutes at the server's own limit towards Nyaa, an estimate), and one small named run for Fate/stay night UBW 1, Kobo-chan 58 and 59, Tokyo Pig 1, 60, 61 and Beyblade 1. One Piece 1163-1180 (11 episodes), Tunshi Xingkong 4 (77), Meitantei Conan (35) and Zhe Tian (15) wait for this. **[DEPLOYED 13 Nov 17:38:44 with the sixth deploy (main line `f4bed580`); the live server's version mark equals the checked build's, healthy at 17:39:41. Not checked: what it does on the live server; it shows when a run next merges answers.]** [was part 9b: where work stopped on 13 Nov]
  **[14 Nov 18:21: moved here from task never-deploy, which became the coordinator's step on his answers W1; W1: after the weekend each piece goes to the live server one at a time, in the proposed order, each only after its own check passed (the coordinator's step)..]**

- **9.2 A mark that was wrong clears when the site's own listing shows the torrent again** — On the server's main line on GitHub since 13 Nov 15:30 (`158be03a`); the coordinator's check passed (whole suite 1,464 of 1,483, 0 failed; container test 138 passed). NOT deployed. It goes out together with 9.1 in one deploy. **[DEPLOYED 13 Nov 17:38:44 with the sixth deploy (main line `f4bed580`); the live server's version mark equals the checked build's, healthy at 17:39:41. Not checked: what it does on the live server; it shows when a run next merges answers.]** [was part 9b: where work stopped on 13 Nov]
  **[14 Nov 18:21: moved here from task never-deploy, which became the coordinator's step on his answers W1; W1: after the weekend each piece goes to the live server one at a time, in the proposed order, each only after its own check passed (the coordinator's step)..]**

- **8.6 The fetch queue tied to one build's list** — ORDERED 13 Nov as the server chat's first build ("so fix it"). [was part 8b: from the audits of 13 Nov]

- **8.44 2,365 file-list lines that ended by running out of passes** — [VERIFIED 13 Nov 14:20 against the code and the live server: ALREADY BUILT, this line was wrong: the one-time reopening of the 2,365 lines is in the server since 12 Nov and runs in the live version; whether it reopened them was not read.] Need one reopening; may join the file-list repair. Small. Server. [was part 8e: from the audits of 13 Nov]

- **8.45 A warning when no episode was delivered for an hour** — [VERIFIED 13 Nov 14:20 against the code and the live server: ALREADY BUILT, this line was wrong: the "nothing delivered for an hour" warning is in the server since 12 Nov; whether the alert job runs on the machine was not checked.] Small. Server. [was part 8e: from the audits of 13 Nov]

- **8.71 What's Wrong with My Big Brother, episode 1** — [CHECKED 13 Nov in the stopped state: it DELIVERS in the matcher chat's replay; the live answer is an old stored one. Read it on the live server after its next judging.] Refused as "wrong season" on the live server; found on 11 Nov and not traced. SENT to the matcher chat. Small. [was part 8h: from the audits of 13 Nov]

### p8-8-7-stale-carry-plan · A plan for the "stale" carry once the stale causes are repaired: which carried rows would stay and which would go

- **8.7 The "stale" carry beside your ruling R294** — A carry file, an hourly sweep, a count, a skip in the app. Simpler: carried rows are ordinary rows. After the stale causes are repaired (8d). Medium. Depends on: 9.25 (p9-9-25-stale-count). [was part 8b: from the audits of 13 Nov]

### p8-8-9-seeders-appeared-window · How many "nobody sharing" downloads come back over a longer window (the measurement the "seeders appeared" paths wait for)

- **8.9 The "seeders appeared" re-judge, built twice** — A live path and a nightly list fed by a daily worklist; its own note: 0 of 2,043 downloads came back within two days. One path, or none beyond the 30-day re-judge. Needs one measurement over a longer window first. Small to medium. Server. [was part 8b: from the audits of 13 Nov]

### p8-8-10-present-marks-read · Does any text a viewer sees depend on the "present" marks

- **8.10 Many ways of asking "is it still on its site"** — Beside the daily and weekly sweeps you ordered: an hourly one, a page fetch for every candidate the matcher looks at, up to 10,000 caller requests a day, and "present" marks that expire after 30 days (91,280 on 12 Nov). Only "deleted" changes what happens. First a read: does any text a viewer sees depend on "present". Medium. Server. [was part 8b: from the audits of 13 Nov]

### p8-8-16-leads-read · Does the release window show the "leads" the app keeps from server notices

- **8.16 A second source of rows for the same episode in the app** — Server notices become "leads" kept three days (up to 5,000) and are added as candidates, although the notice already makes the app read the episode's file again. Simpler: the notice only wakes the check. First a read: does the release window show leads. Small. App. [was part 8b: from the audits of 13 Nov]

### p8-8-31-stale-refusals-named · The stale downloads the matcher refuses, judged by name

- **8.31 Stale downloads refused by the matcher's checks** — "Released before the show aired" 98 rows (13 an only download; partly the unknown-upload-time fault fixed in the waiting version), "no match" 84, "wrong episode" 47 (17 an only download). The matcher chat judges them by name. 224 more were set aside for a stronger release and lose nothing. Depends on: 9.4 (matcher-next-version). [was part 8d: from the audits of 13 Nov]

### p8-8-32-stale-not-held · Why 74 stale downloads the search returns today were not held by the 9 Nov build

- **8.32 74 stale downloads the search returns today but the 9 Nov build did not hold** — 24 were delivered again on 13 Nov. No cause read. Small read. Server. [was part 8d: from the audits of 13 Nov]

### p8-8-52-usenet-copy-delivers · Do the Usenet copies of deleted downloads really download

- **8.52 A stored answer that still names a deleted download as delivered** — [VERIFIED 13 Nov 14:20 against the code and the live server: the description was wrong. Kinnikuman: Kinnikusei Oui Soudatsu-hen 1, Sekai Douwa Anime Zenshuu 1 and Pocket Monsters Sun & Moon 117 list 0 downloads and 1 deleted, and their answers say delivered through Usenet (the same release's Usenet copy) while the page shows no row for it. Whether that Usenet copy downloads was not read.] 34 episodes of 4 shows (was a sentence inside 3.6b). Small; may go with R341. [was part 8e: from the audits of 13 Nov]

### p8-8-53-usenet-check-sampling · How the server's full check scores rows the Usenet side accepts by its own proof

- **8.53 The server's full check scores only 1 in 50 of the rows the Usenet side accepts by its own proof** — [VERIFIED 13 Nov 14:20 against the code and the live server: NOT verified: the check's sampling code was not found.] Was a sentence inside 3.4. Medium. [was part 8e: from the audits of 13 Nov]

### p8-8-54-23-unexplained · The 23 only-download episodes the search does not return that are not "Raw": matched to the stale table

- **8.54 23 only-download episodes the search does not return that are not "Raw"** — [VERIFIED 13 Nov 14:20 against the code and the live server: probably explained by the stale table (items 8.29, 8.30, 8.32); match the 23 to it once, then close.] No explanation yet (was inside the stale read). Small read. [was part 8e: from the audits of 13 Nov]

### p8-8-58-r281-r13-missing-part · R281 and R13 are marked PARTLY: name the missing part

- **8.58 R281 / R13 are marked PARTLY and name no missing part** — [VERIFIED 13 Nov 14:20 against the code and the live server: confirmed: no missing part is named; the rules audit called R13 kept with one limit (a curated row hidden by the resolution filter cannot be placed first).] Name it, or mark them kept. Small. [was part 8e: from the audits of 13 Nov]

### p8-8-60-app-vs-server-audit · The audit of what the app does that the server does not (R33): its missing second half, against today's main lines

- **8.60 Your order of 4 Nov: an audit after every piece of work of what the app does that the server does not (R33)** — Ten audits were written, the last on 6 Nov with its second half missing; its open points (the list comparison on the new matcher version, old code in the server's copy of the app, R66 and R76 to R81) have no line. Cheapest next: that second half against today's main lines, code only. [was part 8f: from the audits of 13 Nov]

- **9.51 The audit of what the app does that the server does not (R33) lapsed after 6 Nov** — You never dropped it. Reported by the handbook builder, not checked by the coordinator. [was part 9h: where work stopped on 13 Nov]

### p8-8-65-abridged-dbz · Is a parody ("Abridged") listed as "Fan re-dub": Dragon Ball Z episode 1

- **8.65 An "Abridged" parody not listed as "Fan re-dub"** — R265: Dragon Ball Z episode 1, one case; the episode has no ready-made list, so what the app lists was not seen. A read first. Small. [was part 8g: from the audits of 13 Nov]

### p8-8-67-kept-never-seen · The 41 KEPT rules never seen working that a look or a read can show

- **8.67 57 KEPT rules were never seen working** — 16 of them cannot be shown by any look (aims, code arrangements, one-time orders). For the other 41 the audit names the shortest look or read; the app ones go into the UI Kit work (R339), the server ones are reads of named episodes. The list by rule is in the audit's file. [was part 8g: from the audits of 13 Nov]

### p8-8-68-airing-numbering · Airing shows whose releases number differently from AniList, read by name

- **8.68 Seven more airing shows get no episode because their releases number differently from AniList** — They keep counting from an earlier season, or restart each season. Read on the live server on 13 Nov, none of the last three episodes of each delivered: PetitCure Season 4 5-7 ("S01E23" to "S01E27" refused as wrong season); Odekake Kozame 2nd Season 29-31 ("S01E86" to "S01E90" refused as wrong episode); Jueshi Zhan Hun 2 21-23; GelPiyo 2 2-4; Nezumi-kun no Chokki 2nd Season 4-6; Cang Yuan Tu 3 32-34; Purple River 2 50-52. Two of them were reported on 7 Nov and the line was closed without a fix. The matcher chat's own list of 13 Nov names 24 airing shows that may fail this way and none was read by name (also Shimajirou no Wow!, BONOBONO, Wu Shang Shen Di 2, Wushen Zhuzai, Dali Si Rizhi 3, Wan Jie Du Zun 3, Shixiong A Shixiong Nian Fan 2, Da Zhu Zai 2, Fanren Xiu Xian Zhuan Di Wu Ji, Luo Xiaohei Zhan Ji, Duel Masters LOST). The version waiting to go live repairs only JoJo. Why it was missed: 3.6a set 33 empty airing shows aside as "no release seen", but "seen" counts only releases the server already matched to the episode. SENT to the matcher chat on 13 Nov: each read by name, faults into its next version. Size: not known. Depends on: 9.4 (matcher-next-version). [was part 8h: from the audits of 13 Nov]

- **8.73 Two leads not settled** — [CHECKED 13 Nov in the stopped state: the Digimon Beatbreak lead is CLOSED: the id belongs to Shixiong A Shixiong Nian Fan 2 and those 68 refusals are right (other shows whose episode title says "Big Brother"). Da Xia Shou Mu Ren stays open.] Digimon Beatbreak 50-52: 68 releases refused as "no match"; Da Xia Shou Mu Ren: an "S01E16" release exists and is refused as wrong episode. SENT to the matcher chat with 8.68. Depends on: 9.4 (matcher-next-version). [was part 8h: from the audits of 13 Nov]

### p8-8-74-file-named-other-episode · Why a download whose one file is named for another episode is dropped a second after it starts, with no word

- **8.74 A download whose one file is named for another episode is dropped a second after it starts, with no word to the viewer** — Seen by the app chat on 13 Nov with a stand-in that served "- 01" for episode 6; its record goes with it. Not looked into. Small. App. [was part 8i: from the audits of 13 Nov]

### p8-8-75-app-looks · Looks in a built app: the two menus not looked at, the "too many questions" words, and the afternoon's app code on a packaged app

- **8.75 Two more menus not looked at for rows on two lines** — The Library's episode menu and a download's "More" menu have their own width limits. A look. Small. App. [was part 8i: from the audits of 13 Nov]

- **8.46 "Too many questions, try in a moment" told apart from "server not answering"** — [VERIFIED 13 Nov 14:20 against the code and the live server: ALREADY BUILT, this line was wrong: since 11 Nov the app waits out a "too many requests" answer and has its own words ("Shiru's search service is busy right now. Try again in a moment."); not seen in a running app.] Small. App. [was part 8e: from the audits of 13 Nov]

- **8.15 Two catch-up paths in the app** — ORDERED 13 Nov; built by the app chat as one deciding part (not yet seen in a build). [was part 8b: from the audits of 13 Nov]

- (9.13: full text under app-dates above; here only the part for this task: Looks in a built app: the two menus not looked at, the "too many questions" words, and the afternoon's app code on a packaged app)

### p9-9-25-stale-count · The count of the 1,002 stale downloads again, on the weekend's matcher versions

- **9.25 No release the server once delivered may drop out (R356)** — Your words of 13 Nov: "yes but we still are losing releases and we shouldnt do that". So the aim is not only the 98 episodes left with nothing: every one of the 1,002 stale downloads (174 downloads in 930 episodes of 143 shows) is to be found and offered again, or have a named reason a person would accept (deleted from its site; nobody sharing). By cause, from the server chat's table: 283 the search never asks for, 62 cut at the 75 newest, 74 the build did not hold, 104 without a file list, 224 set aside for a stronger release, 98 "released before the show aired", 84 "no match", 47 "wrong episode", 26 other. In the replay of the version live since 14:06: 86 are delivered again, 511 found and refused, 363 not returned by the search. Left: the two search repairs (8.29, 8.30), the file lists (9.1), the refusals judged by name (8.31), and afterwards the count again until it is 0 or every remaining one is named with its reason. And the status page's count of stale downloads is the number to watch. Size: large in all. Server and matcher. Depends on: 8.29 (p8-8-29-search-cut-75), 8.30 (p8-8-30-unasked-downloads) and 9.5 (matcher-later-seasons). [was part 9g: where work stopped on 13 Nov]

### p9-9-27-folder-name-lookup · The app asks AniList for a folder's name as a show: when, and does it give wrong matches

- **9.27 The app asks AniList for a FOLDER's name as a show** — For a file in a folder inside the Library, so a folder named like a show can give a file a match its own name does not have. Read in the app's log by the app chat on 13 Nov, not looked into. Small. App. [was part 9g: where work stopped on 13 Nov]

### p9-9-31-first-account-start · Why the first rented-machine account could not start a built server image on 13 Nov from about 13:10

- **9.31 Rented machines of the first account could not start a built server image on 13 Nov** — Three container tests on that account (two of the matcher's version, one control on the version that was live) all stopped at the first start of the built image, from about 13:10; the same test on the second account passed, and later runs on the first account passed again (the server chat's, about 15:10). Cause not looked for. The coordinator ran its checks on the second account for the rest of the day. Small read. Tools. [was part 9g: where work stopped on 13 Nov]

### p9-9-39-server-memory · Memory pressure and kernel warnings on the server's machine

- **9.39 Memory pressure and kernel warnings on the server's machine, never looked at** — Seen by the load chat on 13 Nov: 1.4 GB in swap; the server's container spent 13 seconds in all waiting for memory since 08:58; no container has a memory or processor limit; 20 kernel warnings of a core held longer than 10 ms, 6 of them within 25 seconds after a ten-minute mark. Small read. Load. [was part 9h: where work stopped on 13 Nov]

### p9-9-41-app-tests-audit · Which leftover points of the app-tests audit of 11 Nov are done by today's guard checks

- **9.41 The app-tests audit of 11 Nov was not checked against today's guard checks** — Its chat was archived on 13 Nov; its findings are in `.local/app-tests-audit-2026-11-11/app-tests-audit.md`. A read: which of its leftover points are done. Small. [was part 9h: where work stopped on 13 Nov]

### p9-9-49-rules-words · Fifteen rules not on the decisions page: find the owner's own words

- **9.49 Two decisions of yours that the handbook builder did not find on the decisions page** — "AutoGrab picks the most seamless and consistent release" (1 Nov) and "SeaDex is trusted" (6 Nov; it stands in the server repo's own instructions). Reported by the builder from a keyword search, not checked by the coordinator: look them up in your own messages and add them if they are missing. [was part 9h: where work stopped on 13 Nov]

- **9.54 Thirteen older rules of the server that were not found on the decisions page** — When the server's second rules list was replaced by a pointer (13 Nov), these were not found on `02-decisions.md` by key words and are kept word for word in the server repo's `docs/owner-rules.md` under "To be placed on the decisions page": old 4 (smallest rule set first; evidence by id before title guesses), old 10 (the count is over reachable entries only: "Reachable entries only", 8 Oct), old 16 (runs give the same answer at any speed), old 17 (the nekobt tracker dropped: "can you just drop the nekobt tracker that was so slow", 1 Nov), old 18 (check every plan item before saying done), old 20 (pacing per address; each torrent file fetched once ever), old 22 (the Nyaa cache copy is no replacement for Nyaa), old 32 ("seadex is rather for anime that has been out for awhile", 1 Nov), old 34 (the web page looks like the app, differently skinned), old 38 (three ameNZB keys, ours first), old 40 ("Yes, turn it on" for the announce scrape; "Yes, set 8192" for memory, 5 Nov), old 46 ("Worker + raise cap", 7 Nov; "if you determine we need a bump in hardware tell me"), old 60 (what an answer waits for is fetched, newest air date first, 13 Nov). Each quote has to be looked up in your own messages and then written onto the decisions page; reported by the helper, not checked by the coordinator. [was part 9h: where work stopped on 13 Nov]

### p9-9-52-tools-and-count · Two tools outside git and one count that do not agree

- (9.52: full text under p9-9-52-server-stale-lines above; here only the part for this task: Two tools outside git and one count that do not agree)

### p10-10-14-held-back-app-originals · The 13 old app-side files and folders kept on this PC after their upload, because a page still names them

- **10.14 Thirteen old app-side originals held on this PC after their upload** — Of 97 uploaded originals 84 were removed on 13 Nov; 13 stay because a foundation page, the packing list or the weekend list names them: owner-rules-checklist.md, episode-title-sources-2026-11-04.md, ui-label-audit-2026-11-02.md, deleted-builds-2026-11-07.md, brief-preamble.md, owner-approval-classes-2026-11-06.md, owner-decisions-log-2026-11-07.md, port-audit-10-2026-11-06.md, registry-audit-2026-11-12, worktree-cleanup-2026-11-12, removed-helper-files-2026-11-13.zip (also task p9-9-48-cloudflare-archive), server-limit-test-2026-11-11, fetch-run3-evidence (all under `D:/Projekty/Shiru/.local/`). Also one file in `.local/code-reduction` that could not be deleted. Only on this PC. Size: small. Depends on: nothing. Sources: `.local/jobs/coord-delete-1113/plan-app-3.log`; the coordinator's notes of 13 Nov (lines 175, 279). [was part 10: named on 14 Nov]

### p10-10-15-app-lines-by-hand · The 8 app-side lines of old data to move off this PC that name a group of folders, not one path, uploaded by hand

- **10.15 Eight app-side groups of old data to upload by hand** — The 13 Nov upload took every plain line; 8 lines of the app's list name a group, not one path: `.local/audit-2026-10-10` (files only here, 19.1 GB, with `round40/roots`), `worktree-archives/Shiru-benchmark-*` (nine folders, 3.6 GB), `shiru-ui` (the rest, 2.7 GB), `worktree-archives/` (the 59 other folders, 1.4 GB), `jobs` (the rest), `matcher-map` (all but code-pin), `scripts` (the rest), `untrusted-security-audit-2026-11-11` (the rest). Uploaded by hand with the project's tool (your "just upload it to our filesystem", R373), then removed here. The signed-in link `pixeldrain.com/d/me` works; the direct form with the folder's name is not confirmed. Only on this PC. Size: medium (my estimate). Depends on: nothing. Sources: `.local/coordinator-audit-2026-11-13/audits/old-data/manifest-app.tsv`; the coordinator's notes of 13 Nov (lines 144, 209, 217-218). [was part 10: named on 14 Nov]

### p10-10-16-server-lines-by-hand · The 5 server-side lines of small grouped old data (about 1 GB) uploaded by hand

- **10.16 Five server-side groups of small old data to upload by hand** — Under `D:/Projekty/anime-release-index`: `data/rebuild/ab/` (599 small entries, 1.0 GB), `data/harness/` (5 small entries), `data/harness/local/at-data/` (6), `data/harness/seeder-proof/` (2), `.local/worktree-archives/` (69). The server side's plain lines were all uploaded and confirmed on 13 Nov at 20:40. Only on this PC. Size: small (my estimate). Depends on: nothing. Sources: `manifest-server.tsv` beside the app list; the coordinator's notes of 13 Nov (lines 132, 217, 260). [was part 10: named on 14 Nov]

### p10-10-17-audit-files-no-twin · About 5 GB of the old app audit files whose server copy was removed as rebuildable: uploaded or kept, by name

- **10.17 About 5 GB of old app audit files with no twin left** — When the app's `audit-2026-10-10` twins were deleted on 13 Nov (14.85 GB), 24.1 GB stayed: the 19.1 GB "only here" part (10.15) and about 5 GB whose server twin the first pass had deleted as rebuildable. Those 5 GB are named folder by folder, then uploaded or kept. Only on this PC. Size: small (my estimate). Depends on: nothing. Sources: the coordinator's notes of 13 Nov 19:32 (line 175). [was part 10: named on 14 Nov]

### p10-10-19-facts-52-56 · Five decisions of his found only in old notes (handbook 05, facts 52 to 56) checked against his own messages and written on the decisions page

- **10.19 Five decisions of his known only from old notes** — Handbook 05, facts 52 to 56: AutoGrab best overall and most consistent with what the show already got (2026-11-01); the waste audit of 6 Nov approved as a batch ("Yes, fix them"); old-index releases from before the matcher moved never shown as stale ("Keep them hidden", 2026-11-06); the hidden test set: all 2,105 shows, two scores every time ("yeah", 2026-11-11); a bump in hardware when measurements show it is needed (2026-11-07). Each is checked against his raw messages and put on the decisions page. Parked for after the weekend (R501/R502): its result is new rules on the decisions page, which is locked while the owner is away. Size: small (my estimate). Depends on: nothing. Sources: handbook 05 lines 288-303; the coordinator's notes of 13 Nov (lines 170, 404). [was part 10: named on 14 Nov]

### p10-10-20-lookup-guard-first-fetch · Why the lookup guard blocks a helper's first fetch of each address, and what fix keeps its purpose

- **10.20 The lookup guard blocks a helper's first fetch of each address** — It fired for real on 13 Nov: the helper read the refusal as final and gave up until told to retry. A weakness to fix. Size: small (my estimate). Depends on: nothing. Sources: the coordinator's notes of 13 Nov (line 219). [was part 10: named on 14 Nov]

### p10-10-21-showcase-fixtures · Whether the app file common/routes/showcase/fixtures.js is used, which the app's clean-up left as unsure

- **10.21 One app file the clean-up could not place** — The app's inventory of 14 Nov left `common/routes/showcase/fixtures.js` as unsure. Size: small. Depends on: nothing. Sources: the coordinator's notes of 14 Nov (line 284). [was part 10: named on 14 Nov]

### p10-10-22-full-check-inputs-and-lock · Whether the server volume holds the full check's inputs, and how long the weekend's full checks hold the server's heavy-job lock

- **10.22 The full check's inputs and its hold on the server** — The full check's upload inputs (gatedata `out-i275bddf2`, `side-ie9dbae65`) were never on this PC: not checked whether the server volume has them. And about 22 full checks at about 66 minutes each would hold the server's heavy-job lock for about 24 hours (the coordinator's count, not measured); with R411 the driver stays on the server. Size: small. Depends on: nothing. Sources: the coordinator's notes of 14 Nov (lines 278, 281). [was part 10: named on 14 Nov]

### p10-10-23-states-r358-r372 · A last pass over the states written for his decisions R358 to R372

- **10.23 The states of R358 to R372 were never given a last pass** — Named on 13 Nov as owed before the weekend. Size: small. Depends on: nothing. Sources: the coordinator's notes of 13 Nov (line 90). [was part 10: named on 14 Nov]

### p10-10-24-list-reread · The weekend list re-read item by item: wide paths, green items that touch the original author's files, the matcher chain's length

- **10.24 The weekend list was never re-read item by item** — The list's own note says it was made by three builders and checked by script, "not re-read item by item". Open points named on 13 Nov: wide paths on about 10 items; green items that may touch the original author's files without his words; the matcher chain of 13 versions at about 70 minutes each. Size: medium (my estimate). Depends on: nothing. Sources: the coordinator's notes of 13 Nov (line 137); `weekend-list.json` `_about`. [was part 10: named on 14 Nov]

### p10-10-34-drift-guard-lowercase · The web-search-drift guard lower-cases every bundled file's path before reading it, so on the rented machines' case-sensitive disk its reads fail without a word: the fix named

- **10.34 The web-search-drift guard misses files on Linux without a word** — It lower-cases every bundled file's path (a Windows assumption) and then reads the file by that path, skipping it when the read fails: on the rented machines' case-sensitive disk its hash and name checks see nothing, its own planted-case check fails, and a real copy would go unseen. So it is judged on the PC only (`apptest-windows-only.json`). The fix is in the guard checks folder (`shiru-guards`), a third repo the weekend cannot land in. Size: small (my estimate). Depends on: nothing. Sources: boxq guards job e1ee6412bc0f6752 on 0ca25a241 (14 Nov 15:49); `shiru-guards/guards/web-search-drift.mjs`. [part 10: named on 14 Nov]

### p10-10-36-drift-guard-linked-packages · The web-search-drift guard fails falsely in a worktree whose package folders are links to another checkout: the cause read and the fix named

- **10.36 The web-search-drift guard fails falsely in a worktree with linked package folders** — On the PC, in a worktree whose package folders link to the main checkout, the page build reaches the shared files through the main checkout's path, so the guard reports them as copies (FAIL hash and name); on the main checkout the same code held. A false failure of a check the PC runs for the weekend's app places. The fix is in `shiru-guards`. Size: small (my estimate). Depends on: nothing. Sources: `.local/parallel/partE/pc-guards-0ca25a24.log` and `pc-guards-main-websearch.json` (Part E, 14 Nov). [part 10: named on 14 Nov]

### p2-2-25-installer · A new installer built from the main line for you

**Answered 14 Nov 18:21:** W2 (R451): a new one is built from today's main line first.

- **2.25 The installer for you** — Built from the main line of 22:09 and its unpacked app looked at (start, releases, playback with subtitles, a download, restart keeps "downloaded", posters one size). The installer itself was never run, is not signed, and is one batch behind today's main line (it lacks the "About this version" card and the items marked "batch 29" below). Left: you install it, or a new one is built first. At your first start on such a build two things are to be checked on your own install: the one-time move to "keep files" with a sharing limit of 10, and the adult-tracker rows. Size: small for you; a rebuild not known. Depends on: you. Sources: parked/code-reduction 11; open list 892, 1268; decisions log 653, 654. [was part 2c: on the main line, not seen working]

### p2-2-49-android-tv · Android and TV: every new screen with the arrow keys only and at a phone's width

**Answered 14 Nov 18:21:** U7 (R107): judged by that check when their time comes; Android is in the first release (R321).

- **2.49 Android: the same download hand-over as the desktop, every listener registered, automatic downloads not started or offered there (batch 29)** — Tested with the real Android bridge file on the PC; never run on a phone or an Android build. Size: not known. Depends on: Android being taken up. Sources: parked/code-reduction 10, 12; HB09; open list 1184, 1273. [was part 2c: on the main line, not seen working]

- **2.50 The app on Android and on a TV with a remote** — Never checked on a device (this PC has no Android tools; a build of 283 MB was made on a rented machine and never run). Known: Watch Together on Android shows a row of tabs with a single tab. Size: not known. Depends on: a device or an emulator. Sources: parked/shiru-ui 1.12; open list 722, 860; rules audit R107. [was part 2c: on the main line, not seen working]

### p4-4-9-chinese-subbed · Chinese-subbed downloads: asking the two Chinese sites for every show, decided by data

**Answered 14 Nov 18:21:** W45 (R491): your pick "Chinese works only, as today" with your note "decide based on data": decide by measured data, report the data with the decision.

- **4.9 Chinese-subbed copies for Japanese shows with no English copy (server side)** — Your decision of 11 Nov ("yes in the right section of the modal"). The two Chinese sites are asked for every show; their copies are marked by language and are never the automatic pick where an English copy exists. Built, switched OFF, tests only. Today the running server asks those sites for Chinese works only. Left: a replay on three Japanese shows with no delivery today plus a control list; then the app's section (5.33). Size: medium (my estimate). Depends on: 4.4. Sources: parked/matcher 3.5; HB22; open list 1198, 837; rules audit R133; decisions log 652. [was part 4b: built, not on the main line]

- **5.33 A section for Chinese-subbed copies** — Your "yes in the right section of the modal". The app has no such section. Size: not known. Depends on: 4.9. Sources: parked/shiru-ui 3.6; HB22; open list 883. [was part 5c: planned, not built]

### p5-5-20-sections-read-file-check · A list's sections and crowns and each download's own file check: decided by data

**Answered 14 Nov 18:21:** W19 (R468): your pick "Leave it as today" with your note "i dont know measure and decide on the best option - challange this rule": decide by measured data, report the data with the decision.

- **5.20 A list's sections and crowns read each copy's own file check** — Counted on 300 stored lists: 26.7 percent of rows would move. Parked as a question about the matcher's rules, and for you. Beside it: 8 of 107 viewers whose pick lies outside the list's searched rows have that row built on request (cause not named); a stored answer says "this is the right show" only for the copies its pick ranked. Size: not known. Depends on: 4.12. Sources: open list 1199, 769, 1036. [was part 5a: planned, not built]

### p5-5-44-update-signing · The steps for you: make the free key once, then sign each release

**Answered 14 Nov 18:21:** S2 (R423): the free key. W44 (R490): you sign each release; no floor under updates; macOS and Flatpak as they are. 1.1 moved here from the confirm page: you make the key, then one test update.

- **5.44 The signing step for every release, and a floor under updates** — Once the key exists every release needs a signing step (who does it is not settled). Found by the security audit: an older version you really signed can be offered to someone on a still older one, because a signed note carries no date; on macOS and Flatpak the app only opens the release page and checks nothing. Size: not known. Depends on: 1.1. Sources: open list 980, 1033; security audit (update check). [was part 5f: planned, not built]

- **1.1 Shall the key that signs app updates be made now?** — The app can check every update against your own key; the check is built and switched off because no key exists. Only you can make the key (a session must not). Running meanwhile: updates install as before, unchecked. After your yes: you make the key, then one test update. Size: small for you (the steps are written down); the test update not known. Depends on: nothing. Sources: parked/code-reduction 5 and question 1; open list 980, 1033; rules audit R146; security audit (update check, 0 holes in 26 cases). [was part 1a: questions waiting for you]
  **[14 Nov 18:21: moved here from task never-confirm-page, which moved on his answers X4, X2, Y4, C3.]**

### p5-5-45-trust-and-address · A download whose tracker removes its trusted flag: judged again, decided by data

**Answered 14 Nov 18:21:** W27 (R476): judge it again as untrusted, with your note "where this would happen on what edge case ... make a data backed decision on that": decide by measured data, report the data with the decision. Your question is answered in the report of 14 Nov from the code.

- (5.45: full text under p5-5-45-safety-caps above; here only the part for this task: A download that keeps "trusted" after its tracker removes the flag, and the server's old direct address)

### p5-5-46-fake-name-gaps · What the fake-name rules do not cover, read again under the trust mode

**Answered 14 Nov 18:21:** A4 (R421) answered what this waited on.

- **5.46 What the fake-name rules do not cover** — A look-alike name (a capital I for an l); a known group whose own uploads are not marked trusted (most groups); a Usenet post under a trusted name; a group the viewer added to their own trusted list; a fake still up after 14 days; under "Allowed", a run of untrusted single episodes ahead of a lone trusted one, and a trusted copy with 0 seeders. The file checks in the app still apply: what the viewer gets is a wrong video, never a program. Size: not known. Depends on: 1.10. Sources: security audit; open list 1053. [was part 5g: planned, not built]

### p5-5-79-behaviour-bench · The behaviour benchmark for chats, both runs, then the rule files cut by what they show

**Answered 14 Nov 18:21:** W33 (R482): run both this weekend, then cut the rule files by what they show.

- **5.79 The behaviour benchmark for sessions, and the clean-up of the rule files** — Two runs you asked for on 11 Nov did not run (an account limit); the rule files grew instead of shrinking and were to be cut only after the benchmark shows which rules change behaviour. That session has been idle since 11 Nov. Size: not known. Depends on: nothing. Sources: open list 747, 904. [was part 5m: planned, not built]

### p8-8-40-auto-mismatch-inbox · Why an automatic download's link names another file, and whether it can be stopped at the source: decided by data

**Answered 14 Nov 18:21:** W37 (R485): only the row line and the report to the server, no Inbox notice; your note "this shouldnt happen in the first place like what is this weird edge case": decide by measured data, report the data with the decision. Your question is answered in the report of 14 Nov from the code.

- (8.40: full text under p8-8-40-auto-link-mismatch above; here only the part for this task: An Inbox notice when an automatic download's link named another file)

### p6-6-19-upload-memory · Does the upload tool hold a whole file in memory? Read in its code

**Answered 14 Nov 18:21:** P1 (R498): no upload; only the tool's code is read.

- **6.19 Does the upload tool hold a whole file in memory?** — Suspected: a 4.46 GB archive was killed at a 2 GB limit. Left: measure memory during one upload, else send the file in pieces. Size: small. Depends on: nothing. Sources: open list 1239. [was part 6b: measurement never made] [READ 14 Nov in the coordinator's notes of 13 Nov 21:20 (`.local/coordinator-audit-2026-11-13/coordinator-state-1605.md`, line 239): on 13 Nov the one-file upload of the data zip with the project's tool held the file in memory, 6.45 GB after 36 minutes; the zip then went up as one file with curl (`.local/jobs/coord-pixeldrain-1113/pd_zip_one.sh`). Not measured again since.]

### p6-6-23-security-tools-again · The security audit's tools run again, the 60 seeder posts to the live server included

**Answered 14 Nov 18:21:** P2 (R499): all of it, the 60 posts to the live server included.

- **6.23 The security audit's tools run again on today's app and on the running server** — Owed: the two write-place cases; the download forgotten by its name; the Usenet hand-over with no proven files; the lobby; the fake-name, airing-window and "Allowed" tools against tonight's matcher version on the server (the three fake-name cases failed before the repair); on the live server the 60 seeder posts for the post limit and the case where a checked trusted download is picked instead of "none". Size: medium (my estimate). Depends on: nothing. Sources: open list 1034, 1028, 1089, 1086, 1054, 982, 870; security audit (state of every finding; live server checks). [was part 6c: measurement never made]

### p8-8-59-tosho-compare · The server against Anime Tosho: the offline count, every show where Anime Tosho is ahead

**Answered 14 Nov 18:21:** X5 (R434): still your aim; the comparison is run and shown to you.

- **8.59 Your aim of 26 Oct: "a better search engine than Anime Tosho"** — Measured only on the server's first engine and not met (61.6% right first picks against 88.3%); called "superseded" by a chat's note on 2 Nov without your word; nothing compares today's server with Anime Tosho. On your confirm page. Cheapest measurement: offline, episode 1 of the 9,291 comparison shows. [was part 8f: from the audits of 13 Nov]
  **[14 Nov 18:21: moved here from task never-confirm-page, which moved on his answers X4, X2, Y4, C3.]**

### p8-8-61-refusal-sample · Refuse less: a hand-read sample of the live matcher version's refusals

**Answered 14 Nov 18:21:** U3 (R216): judged by that check.

- **8.61 "Refuse less" (R216): its agreed check has not run since 9 Nov** — A hand-read sample of each matcher version's refusals, counting those a person would take. Cheapest next: 50 refused rows drawn at random from the current version's full check. On your confirm page as a proposed check. [was part 8f: from the audits of 13 Nov]
  **[14 Nov 18:21: moved here from task never-confirm-page, which moved on his answers X4, X2, Y4, C3.]**

### choice-x6-flag-points · Points for a download's format: AV1, HEVC above AVC, and no points for 10-bit or Dual audio: decided by data

**Answered 14 Nov 18:21:** X6 (R435): your note, with "correct me if im wrong and you think it would be better otherwise and do it": decide by measured data, report the data with the decision.

- (8.66: full text under p8-8-66-older-versions-words; here only the part for this task: the points half (X6): AV1, HEVC above AVC, and whether 10-bit, Dual audio and the kinds with their own places get points)

### y2-night-recording · The freezes: one night recording on the machine over SSH

**Answered 14 Nov 18:21:** Y2 (R437): only the night recording; your note "use ssh to investigaste that".

- (3.11: full text under read-freeze-table; here only the part for this task: the night recording (Y2): across midnight and several tops of the hour, on the machine over SSH, read-only, removed afterwards)

### p10-10-37-anilist-refresh-lighter · Can the server's own daily AniList refresh be made lighter? Decided by measured data

**Answered for you (R445), 14 Nov, on R432 (X1):** the server stops serving show data to the app, as you chose, and keeps the AniList data its matcher needs; whether its daily refresh can be lighter is read here.

- **10.37 The server's own daily AniList refresh, measured** — Your words on X1: "I dont think we should hammer the anilist daily refreshing all the data". The server keeps its own AniList copy (22,666 entries, renewed daily) because its matcher reads it. Left: measure on the live server, read-only, how many AniList requests one daily refresh makes and how long it takes, and how many of those entries changed from one day to the next; then a lighter way (for example only airing and changed entries) is proposed with the measured numbers, and nothing is changed before that. Size: small (my estimate). Depends on: nothing. Sources: R432; the coordinator's answer for you of 14 Nov. [was part 10: named on 14 Nov]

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

## D. Set-up before the weekend, not weekend work: 31 registry items

The coordinator's own work on this PC before the weekend, and since his answers of 14 Nov 18:21 also its steps after the weekend (the live server one step at a time, W1) and the deletes and uploads he answered (W14, Z5, Z6, OD1, OD2, P3, Y1); `autopilot/weekend-list.skipped.json` holds each number with that reason. No weekend task covers them.

- **9.43 Guardrails for an unattended weekend ("autopilot")** — Your order of 13 Nov: "prepare a design on how to make strong guardrails for the project so that it won't go astray ... and won't lose anything reported / i want to put this project in autopilot mode for this weekend on another PC". The design is written as a PROPOSAL: `docs/foundation/06-autopilot-design.md` (twelve guardrails, what the other PC lacks today, what would have to be built: about three days, none of it exists). Nothing of it is built or in force. It ends in seven choices for you. **[14 Nov, read 15:48: the kit is built since (`docs/foundation/autopilot/`: its tools, their tests, the benchmark and the set-up tool `tools/setup_pc.py`); on the other PC `setup_pc.py` puts it in force (hooks, settings, scheduled tasks); whether it has run there: not checked.]** [was part 9h: where work stopped on 13 Nov]

- **9.45 The kit does not yet mark what was read against what was only reported (G16, your R369)** — The ledger takes no "read where" field yet and the report does not print the two kinds apart. Small; before the weekend starts. **[BUILT 13 Nov 17:17, checked by its own tests only (the kit: 218 tests pass, run by the coordinator): the ledger takes the two marks, the report prints them apart and refuses a state with neither. Not tried in a real run.]** [was part 9h: where work stopped on 13 Nov]

- **9.46 A benchmark of the guardrail kit (your R370)** — Built and published (`docs/foundation/autopilot/bench/`). Run by the coordinator on 13 Nov on the published kit: its 250 tests and the benchmark's own 19 pass (18:29, 18:30); level 1 "PASS caught 56 of 56 claimed, 0 gaps" (18:39); level 2, the scripted 48-hour weekend through the real tools with the weekend's own settings, "PASS 29 of 29 checks" (twice, 18:59 and 19:05). The 11 gaps the first runs found are closed in the kit. On its first runs it had found real faults (the restart after a usage stop was blocked by the watcher's own stop; a counter kept running while the work was stopped; a log that ran no test counted as a pass; and eight more): those are what was closed. Not done: level 3 (the sealed practice ground with real chats, 2 or 8 hours) has never been run. What the benchmark does not prove: the helpers of level 2 are scripts, not chats, so it tests the tools and the procedure over time, not judgement; nothing in it tests the live server, deploys, rented machines, money or a real usage stop of the chat app. Left to decide: whether a practice run of level 3 is made before the weekend starts. [was part 9h: where work stopped on 13 Nov]
  [14 Nov: level 3 is not run (your R401); levels 1 and 2 are run again on the final kit: set-up item 10.25.]

- **9.53 What a fresh PC cannot get from GitHub, beyond the `.local` folders** — Reported by the handbook builder: the guard checks (`D:/Projekty/shiru-guards`) are a local repository with no copy on GitHub; the five attack tools live under the app's `.local`; the app's whole test reads a path inside the server checkout (it falls back to a copied list when that is absent). The packing list has to carry the first two. **[14 Nov, read 15:48: it carries both (`autopilot/bundle-include.json`: the guard checks with their history as a git bundle, which `setup_pc.py` clones back, and the five attack tools in its base part).]** [was part 9h: where work stopped on 13 Nov]

- **9.55 Can the old data on this PC be deleted, or moved to pixeldrain (your R373)** — The audit runs since 13 Nov 18:10, read-only. Known before it: of the weekend's 13 work items, 11 need none of that data; the two matcher items need three folders of recorded inputs, about 19.8 GB together (measured), which are NOT in the packing list: whether they travel to the other PC, or the two matcher items are left out there, is yours to say. **[14 Nov, read 15:48: settled by R374 (the zip carries the heavy files); the packing list now carries the matcher's recorded inputs (`autopilot/bundle-include.json`, its part "registry-data", 44.3 GB measured in all), which `setup_pc.py --zip-data` places. The old-data deletes and uploads are choices OD1 to OD3 of the choices page.]** Read on pixeldrain's own pages on 13 Nov: a file is public to anyone who has its link; on the free plan a file is removed when nobody has fetched it for 60 days; uploading needs an account and its key; prices and size limits per plan are not stated on the pages that could be read. That reading was beside the point: the project already uploads to your own pixeldrain storage with its own tool, which reads each file back and compares it (10 Nov from this PC, 12 Nov from the server, the server's backup every night); your word of 13 Nov 18:13: "just upload it to our filesystem like you've done many times". Keys, sign-ins and the hidden test set never go there. [was part 9h: where work stopped on 13 Nov]

- **9.56 The weekend works the whole registry, and the zip carries the heavy files too (your R374)** — Two things follow and neither is done: (1) the weekend list is widened from its 25 items to every open item of this list: clear work as work (each with the files it may touch, its check and its proof), what only needs reading as read-only, what is yours to decide as parked with every example; (2) the packing list carries the data that work reads (the matcher's recorded inputs, about 19.8 GB, are known; the rest comes from the audit of the old data, item 9.55). The zip will then be large (tens of GB or more: not measured yet); its size is told to you before it is made. [was part 9h: where work stopped on 13 Nov]

- **9.57 Why the coordinator keeps saying stale things, answers outside the project and forgets: audit and a lasting fix (your R375)** — Running since 13 Nov 18:20, read-only. Its result comes to you as: every earlier time you asked for this and whether the answer held; today's corrections sorted by cause; each steering file rule by rule (needed, true, doubled, against a later decision, enforced or only written); your three guesses tested (too much to read, wrong places, wrong kind of enforcement); and three to five ways to a lasting fix, with what each does not cover. What is changed afterwards is yours to choose. [was part 9h: where work stopped on 13 Nov]

- **9.58 Your replies of 13 Nov 19:07 and what follows from each (R376 to R382)** — (1) No GitHub Pro and no second login: the design's first choice is replaced; the other PC uses GitHub as this one does ("with no github pro", 19:19). (2) Everything important goes into the zip: the server project's still-true notes are carried into the handbook. (3) The 121 registry numbers that are not weekend items are looked at again: done ones move to a page of completed work, real actions become items. (4) Nothing is trimmed for time. (5) The lasting fix: the short start on this PC, the exact checks, the orders list. (6) The old data: delete, upload then remove, keep, as the table says. (7) Not added to Cloudflare; the detector is another project; the pictures are skipped. [was part 9h: where work stopped on 13 Nov]

- **10.25 Benchmark levels 1 and 2 again on the final kit, every breaker tripped once, the restart command tried by hand** — Levels 1 and 2 last ran on 14 Nov about 11:52, before the later kit fixes; the restart command written by the set-up was never tried for real (its shape is a proposal); a dry run with every breaker tripped once is owed. Sources: the coordinator's notes (lines 29, 90, 300, 365, 374, 385). [was part 10: named on 14 Nov]

- **10.26 Before the first watcher round on the weekend PC: the decisions lock taken, the first heartbeat written, the pre-push checks installed** — `decisions_lock.py` snapshot, `watcher.py beat --who coordinator`, and the set-up's pre-push hook confirmed on that PC. Sources: the coordinator's notes of 13 Nov (line 51). [was part 10: named on 14 Nov]

- **10.27 The three judges on the build, until each gives 9 or more; the council skill's own rounds** — Your R400: the build is rated by three fair Opus 5.5 judges until every one gives 9/10 or more. The council skill (R409) had its own rounds (last: 7.5, 7, 7, then edited). Sources: the coordinator's notes of 14 Nov (lines 344, 365, 374, 383-404). [was part 10: named on 14 Nov]

- **10.28 The app's main line checked as a whole and pushed** — The local app master is ahead of GitHub with the parallel-weekend merges and R408-R411; its batch check (whole test, guards, kit) and then the push. Sources: the coordinator's notes of 14 Nov (lines 365, 374, 385). [was part 10: named on 14 Nov]

- **10.29 The small zip made again, uploaded and checked, and the set-up tried from the zips alone** — Version 5 with the history and the council skill (version 4 was not uploaded); your R393 leftovers (the installer build folder of 2.5 GB and the caches into the zip; the side folders `D:/Projekty/shiru-e45` and `D:/Projekty/shiru-weekend` moved inside `D:/Projekty/Shiru` with every reference changed, asked first because tools expect `shiru-guards` beside the app); a third audit of a fresh copy after the Electron fix, with the 3 tasks whose owner's words were missing. Sources: the coordinator's notes (lines 220, 226, 272, 275, 285, 344, 385). [was part 10: named on 14 Nov]

- **10.30 `03-state.md` written again from what is read now** — It still names three app work folders that are gone (nontv-reprobe, online-lobby-1110, ui-release-index-6e6d27; read 14 Nov) and is behind the 14 Nov work. Sources: the coordinator's notes (lines 256, 285, 365). [was part 10: named on 14 Nov]

- **10.31 The build's worktrees and branches removed, and the test copies** — App: parallel-boxq, parallel-train, parallel-weekend, parallel-e and parked-rebuilt (each when its work is on master); server: parallel-server, parallel-e, parked-rebuilt; the scratch clone ari-content in an old scratch folder; the two test copies `D:/shiru-fresh` and `D:/shiru-fresh2` (untracked data: your yes first). Sources: the coordinator's notes (lines 275, 350, 359, 365, 385). [was part 10: named on 14 Nov]

- **10.32 What the paid runs of 14 Nov left behind** — On the live server: the side s27bb8b02 left unpacked (free disk 42.5 to 39.1 GB; "the next PASS packs it") and the job folder gate-28842cf1-1; on the account a5: the phantom ledger entry cfc72310 to close (`close_ledger_entry.py --account a5 --id cfc72310-... --seconds-from-job --write`). Sources: the coordinator's notes of 14 Nov (lines 347, 365, 377, 385). [was part 10: named on 14 Nov]

- **10.33 The build plan's "Why a cut" corrected** — Done 14 Nov 16:44: the section now says the usage reason no longer holds and that Part E is built (read after the edit). Before: `.local/parallel/PLAN-final.md` still explained the minimum cut by a usage reading that no longer binds (you have other accounts); its "Left for the weekend" now names registry tasks by id. Sources: the coordinator's notes of 14 Nov (line 413). [was part 10: named on 14 Nov]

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

- **9.44 For the unattended weekend, two things only you can do** — Buy GitHub Pro and switch on the protected main line for both repos; make a second GitHub login (or a restricted token) without admin rights for the other PC. Your "they are good and stay" (R368). Until both exist, the weekend PC can push to a main line if a chat goes round the kit's own refusal. Also yours: the Claude app's set-up on the other PC and the sign-in to Coolify there. [was part 9h: where work stopped on 13 Nov]
  **[14 Nov 18:21, his answer: His to-dos before the weekend (R368, R376), not a choice; moved to set-up when every answered task left the parked section on 14 Nov 18:21. Not weekend work; was under task p9-9-44-github-and-other-pc.]**

- **9.47 The workspace audit for what could mislead a fresh start (your R371)** — Finished 13 Nov about 16:20, read-only, nothing changed by it; its full text is `.local/coordinator-audit-2026-11-13/audits/workspace-poisoning/RESULT.md`. What it found, each line reported by the audit and not re-checked by the coordinator unless said: (1) the global rules file on this PC (`C:/Users/4Lajf/.claude/CLAUDE.md`, about 100 lines) has 6 lines against your later decisions (lines 30 and 32 "do it now. Do not ask" and "pick the safe default and keep working while the question waits", against R332; lines 33, 34, 76, 80 the old shared open list and its re-ask machinery, against "one list"; line 58 "the coordinator sets a merge policy that day"; line 61 "never end a turn while plan items remain startable", against R364; line 86 archive-then-delete as a safe step, wider than red line 19). (2) The packing plan would have installed that old file as the other PC's live rules: being fixed on 13 Nov so the other PC gets the short handbook file instead. (3) The server repo's own rules page and its `docs/owner-rules.md` tell a chat to answer for you, to keep going by itself, and to rent on account 3: being corrected on 13 Nov on a branch, to be checked and landed. (4) 245 memory notes load by themselves on this PC (148 for the app, 97 for the server): 48 app notes and 32 server notes are stale or against a later decision (10 and 7 of them would make a chat act against you; the audit names each). They do not travel to the other PC. On this PC they still load: moving both folders aside is yours to say (it is also the design's plan for after the weekend). (5) The old shared open list (`open-items.md`: 368 open lines, 122 questions to you) is a second list beside this one; the global file still tells chats to write to it. (6) Old copies of rules pages sit in three leftover audit folders and two work folders; three leftover work folders under `.claude/worktrees/` are not registered with git. (7) Rules attributed to you with none of your words found: "only gated masters go to GitHub" (a coordinator's text), "I explicitly told you to address all of them" (0 hits; Cursor chats not searched), "ship, run the check after, and tell him only the result" (a chat's reading, against R311). (8) On this page family: R42 lacked its "replaced" mark (corrected 13 Nov); R290 (Usenet off by default) and R41 (the Usenet search sites on by default) read as a contradiction and are probably two different things (the app's Usenet downloads; the server's searches): the decisions page should say so, not yet done. [was part 9h: where work stopped on 13 Nov]
  **[14 Nov 18:21, his answer: Z5 (R446): cleared now, before the weekend. W42 (R489): the three rules are dropped wherever they still stand. W43 (R290, R41): written on the decisions page on 14 Nov (two different things). The coordinator's step. Not weekend work; was under task p9-9-47-workspace.]**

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
