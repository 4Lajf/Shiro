# Shiru: every decision and rule you stated

Written 2026-11-12, late evening. This is the list of what you decided, in plain words, grouped by area, each line tied to your own words and to its state in the code. A new chat can start from this file.

## How to read a line

`- **the rule** — "your words" (date) · R-number · STATE: …`

- The R-number is the row in the living checklist, so every line can be traced back. Lines marked N1 to N7 are decisions of the evening of 2026-11-12 that are **not yet in the checklist**.
- Your words are copied as you typed them, typos kept. Where a quote is shortened, the cut is marked with … in the middle. Where the checklist holds no words of yours, the line says so.
- Dates are the ones the checklist records. Some come from logs kept one hour behind your clock, so a message typed just after midnight may be filed under the day before.
- STATE is one of:
  - **KEPT**: the audit of 2026-11-12 read the code and found the rule followed. Nothing was looked at in a running app by that audit, so KEPT means "in the code", not "seen working".
  - **PARTLY**: followed in part; the next line says what is missing.
  - **BROKEN**: the code does otherwise; the next line gives the example.
  - **NOT BUILT**: decided, not in the code.
  - **PROCESS**: a rule for how the work is done; there is no code to check. Nobody has checked the chats against these rules.
  - **REPLACED**: a later decision of yours changed it; it sits in the history section at the end.
  - **UNCLEAR**: nobody has judged it. Three kinds: an aim with no single check, an older rule (July to mid-October) that the audit did not read the code against, or something that can only be seen in a running app.
- The state comes from the audit of 2026-11-12 (about 18:30) where it judged the rule, otherwise from the checklist. The audit was made before that evening's merges; where the checklist or the work log is later, the line says which one speaks.

## Counts

- Rules in the checklist: **334** (R1 to R332, plus R-ONCE and R128b). All are in this file, each once (checked by a script: missing 0, duplicated 0).
- By state: **KEPT 115**, **PARTLY 39**, **BROKEN 7**, **NOT BUILT 4**, **PROCESS 54**, **UNCLEAR 56**, **REPLACED 5**.
- Of the 56 UNCLEAR: 41 are older rules never read against the code, 10 are aims with no single check, 5 need a look in the running app or were not re-checked.
- Not in the checklist: **7** decisions of the evening of 2026-11-12 (N1 to N7: NOT BUILT 3, UNCLEAR 3, PROCESS 1) and **3** working rules the audit proposed (W1 to W3, PROCESS).
- The last section lists **27** points that were unclear; you ruled on all of them on 2026-11-13.
- Section 13 holds your **54** rulings of 2026-11-13 (R279 to R332). The counts by state above are of 2026-11-12 and do not include them.

## Sources

- The living checklist: `D:/Projekty/Shiru/.local/owner-rules-checklist.md`
- The audit of 2026-11-12: `D:/Projekty/Shiru/.local/owner-rules-audit-2026-11-12/ora-audit.md` and `ora-at-risk-rules.md`
- Your decisions of the evening of 2026-11-12: `D:/Projekty/Shiru/.local/owner-proxy-decisions-2026-11-07.md`, entries 648 to 654
- Three working rules proposed by the audit of the times you were right: `D:/Projekty/Shiru/.local/owner-was-right-audit-2026-11-12/owr-proposed-rules.md`
- Memory notes were used only as leads.

---

## 1. What the app is and the big direction

- **The product: given an anime's ID, find every download that truly belongs to it, per episode, from one server that all apps ask.** — "i want to build a platform that given an anime ID you will be able to find list of media that is really tied to the specified anime" (2026-10-26) · R212 · STATE: KEPT
- **The server is the same finder the app had, only reached over the internet: one system, with results as good as our best numbers.** — "there shouldnt be two different systems API is only a layer ontop of the shiru matcher … it should have the same pass/not pass rate as our best numbers yet" (2026-11-02) · R1 · STATE: KEPT (audit 11-12 notes: 77 comparison rows pass on an approval stamped as yours that rests on your 11-06 delegation) **Ruled 2026-11-13: see R303.**
- **The app gets downloads only from our server and never searches by itself. Our source is an extension that is on by default; the app must still work with it off.** — "The app should relay only on our api and not search on it's own" (2026-11-02) · R3 · STATE: KEPT
- **The whole finder lives on the server and is removed from the app; the move must not lose downloads.** — "The entire thing should be moved to the API and removed from Shiru entirely" (2026-11-03) · R12 · STATE: KEPT
- **The finder's code is kept in the server's repository.** — "the code should be transfered to the api repo becuase it will live with the api" (2026-11-02) · R11 · STATE: KEPT
- **Finding and judging exist in one place only, the server, so nothing drifts. Ordering the list for a viewer's settings is the app's job (since 2026-11-12).** — "bump it and transition to a system where the code live only in one place so there is no drift" (2026-11-03) · R20 · STATE: PARTLY
  what is missing: audit 11-12 says finding and judging are only on the server; the checklist (later, same evening) says the app does not yet order the list itself: designed and parked, not built.
- **The app depends on the server for one thing only: the search for an episode's downloads. Titles, show data, schedules and feeds the app fetches itself.** — "The only thing it shoud rely on 100% is the episode releaes search" (2026-11-04) · R34 · STATE: KEPT (audit 11-12 notes one extra address on the server: subtitle arrival times for Home)
- **The website's search runs the very same code as the app's search.** — "i also want to have a web version of the same search engine shiru uses - no drift - used from the same codebase" (2026-11-02) · R161 · STATE: KEPT
- **Obscure shows are the point of the app; work is never dropped because a show is unpopular.** — "i want the obscure ova and dvd becuase it vital part of 'search the entire internet for the one anime' i had in mind while creating the app" (2026-11-10) · R103 · STATE: PROCESS (judged by R330 since 2026-11-13: every change that adds or drops episodes is read show by show, with no weighting by popularity) **Ruled 2026-11-13: see R285.** **Ruled 2026-11-13: see R330.**
  what is missing: an aim; the audit found no single check to judge it by.
- **Every small gain in coverage counts: a source or rule that adds even a few obscure episodes is built, never dropped as too few.** — "every little win on an obscure show is a plus" (2026-11-11) · R114 · STATE: PROCESS (judged by R330 since 2026-11-13) **Ruled 2026-11-13: see R330.**
  what is missing: an aim with no single check; the audit found the two Chinese sites asked for Chinese works only.
- **Coverage comes before strictness: capture as many downloads as possible, choose the best, leave the rest to choice.** — "i prefer coverage after all so do not change anythiung" (2026-08-03) · R246 · STATE: PROCESS (an aim; judged by R330: every comparison before a change names the shows that lose an episode) **Ruled 2026-11-13: see R330.**
  what is missing: older rule; the audit did not read the code against it.
- **The server gathers every download it can ahead of time, so nothing has to be searched or matched again later.** — "Wasn't this system like build in mind to gather as much releases as it is physically possible so things like that would not take place? i stated this multiple times" (2026-11-02) · R160 · STATE: KEPT (in the design; how complete it is can only be counted on the live server)
- **As little as possible is remembered as final, across the whole app: a stored "no" needs a way back.** — "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?" (2026-11-11) · R125 · STATE: PARTLY
  what is missing: in the app five tracker addresses are hard-coded as gone and a Library file matched to the wrong show could not be corrected; on the server 12 cases were untouched and 8 partly done.
- **No backwards compatibility: nothing old reads our data, so obsolete parts and code are deleted.** — "no app reads that we dont need to be any bit backwards compatible with anything right now" (2026-11-03) · R14 · STATE: KEPT
- **The app is released only when it is in the best shape it can be.** — "before shipping the app we should make sure the app is really in the best shape it could possibly be" (2026-11-01) · R62 · STATE: PROCESS
- **No release of the app for now.** — "we dont release for now" (2026-11-05) · R73 · STATE: PROCESS
- **You do the end-to-end run before a release yourself. A custom look for the website's search comes later.** — "i will check that myself" (2026-11-06) · R209 · STATE: PROCESS **Ruled 2026-11-13: see R310.**
- **The measure of success: can we get a working download for this episode; "never the wrong episode unattended" follows from it. Seeders nobody could count are not passes.** — "this benchmark should be about \"are we are able to fetch streams/downloads/torrents for this release\" and \"never download wrong episode unattended\" will come out natually from that" (2026-10-26) · R213 · STATE: PROCESS
- **The headline number: coverage of the 10,000 most popular anime on MyAnimeList, every kind of media, aiming at 100%; wrong picks aim at 0%.** — "check the coverage against 10 000 myanimelist anime sorted by members count (popularity), this would be our headline adn what we should strive for 100% on, include every type of media" (2026-08-14) · R274 · STATE: PARTLY (a nightly scoreboard counts the share of aired episodes delivered, by AniList popularity bands and with music videos left out; not over the 10,000 most popular MyAnimeList entries of every kind, as the rule says. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **The most popular shows are taken to 100% good, every miss followed to its cause.** — "so spin up side chat and get to the bottom to reach 100%" (2026-11-12) · R157 · STATE: UNCLEAR (an aim with no single check; a stand-in: the scoreboard's top band and a table of each miss by name)
  what is missing: an aim; last recorded figure 95.18% with airing shows counted (746 episodes not good).
- **On the scoreboard a 480p-or-lower pick beside an equally healthy real 1080p is not "good"; two scores are reported and a change counts only if neither drops.** — "and iot's not an upscale" (2026-11-11) · R190 · STATE: PROCESS
- **The app itself is made as fast as it can be (start, opening a list, Continue).** — "optimize the hell out of it" (2026-11-10) · R181 · STATE: UNCLEAR (an aim; a stand-in: timed start, list opening and Continue in a built app against the 10 Nov figures)
  what is missing: an aim; the audit found no single check to judge it by.

## 2. Finding and choosing downloads

### What counts as the right episode

- **Every fix is a general rule proven on recorded cases; a per-show exception is only a temporary, logged patch.** — "yes" (2026-10-26, to: "must every fix be a general rule proven by a replay, with a per-show override allowed only as a temporary, logged patch") · R214 · STATE: PROCESS
- **Refuse less: question every refusal, because good groups a person would pick are being turned away.** — "really criticizzze your own refusals ... becuase we are refusing too much good groups that normal human would have pick" (2026-10-29) · R216 · STATE: UNCLEAR (an aim; a stand-in: a hand-read sample of refused downloads per version, counting those a person would have taken)
  what is missing: an aim; the audit found no single check to judge it by.
- **Files named only by a number are let in, when the download's name proves the show and the number fits the episode and the pack.** — "this can lead to false positives on rarer shows etc so we rather let this in" (2026-11-06) · R64 · STATE: KEPT
- **One file that holds several episodes joined together is delivered, with a note saying which episodes it holds, when no single-episode file passes.** — "so deliver it with additional info attached" (2026-11-06) · R65 · STATE: KEPT
- **Several episodes in one file: with no exact single file, deliver the file that holds the wanted episode; with exact files present, such files go to "Possibly inaccurate". The table of which file holds what fills itself.** — "make it inckuded shows on it own" (2026-11-11) · R115 · STATE: PARTLY
  what is missing: the detector for files that do not say which episodes they hold is not built.
- **Blu-ray volumes are not episodes: a volume pack is judged by the files inside it.** — "those are BD volumes not episodes - BD volums contain a number of episodes … to faithfully screen that you would need to check the files in this torrent" (2026-11-06) · R68 · STATE: KEPT
- **A split episode is never served as one part: prefer a download that holds it whole, else all parts together, else list it as "download manually, not supported".** — "dont we have like btter releases? we can also list those problematic ones and siable them and say that they need to be downloaded manually becuase we do not support then (to not lose accuracy)" (2026-11-11) · R129 · STATE: NOT BUILT
  what is missing: nothing on the server prefers a whole download or marks a part-only one; only the nightly score counts them.
- **Big packs are opened and their seasons worked out from the episode counts.** — "you should also load the bigger batches and try to group the seasons based on their episdoe counts etc ... Like we did with dragon ball i think" (2026-11-06) · R202 · STATE: PARTLY
  what is missing: a pack that names more episodes than the show has is still doubted unless one of two exceptions holds.
- **A big collection (the Pokémon packs) is opened and the right file served, not refused whole.** — "is it really wrongly refusing? we cant just ding into this pack and show the right episode? it isint there?" (2026-11-12) · R194 · STATE: NOT BUILT (nothing on the main line opens the Pokémon season-folder packs; it exists only in the parked next matcher version. See R297. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.) **Ruled 2026-11-13: see R297.**
  what is missing: the audit could not check it from the code; the work log says the first fix gained nothing and was taken back.
- **When an exact single-episode file exists that was never tried, the answer is never "nothing".** — "so why wouldnt you wodnload it" (2026-11-12, evening, on Monogatari) · N1 (NEW 2026-11-12, not yet in the checklist) · STATE: NOT BUILT
  what is missing: planned as the first item of the finder's next version, which is parked; the wording of the rule is the work log's, only the quote is yours.
- **Episode numbers are worked out from what is known: the show's episode count, continuous numbering, words like "special", episode 1 in a 00 slot. TVDB's seasons are not trusted for anime.** — "if the show has 13 episodes than you know it isthe last episode" (2026-10-28) · R217 · STATE: KEPT (read in the code, not replayed)
- **A film may be taken from a complete-series pack, because only one file is taken from it.** — "it could and should have done that becuase we are picking only one file from the pack" (2026-11-03) · R225 · STATE: KEPT (read in the code, not replayed)
- **Franchise packs stay allowed for a film.** — "Keep franchise packs" (2026-11-06) · R82 · STATE: KEPT (read in the code, not replayed)
- **OVAs and specials are taken out of the parent show's packs that list them.** — "Remember than you can take the episodes from the batch releases that list them containing the OVA etc" (2026-08-02) · R243 · STATE: KEPT (an extras pack of the parent series is accepted for an OVA or special and the one file is picked out of it; a parent bundle ranks behind an exact release. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Never look for what cannot exist: shows not yet released, and cancelled ones.** — "gate the anime that have not yet released as the status becuase obviously they are not released yet also do that for status cancelled" (2026-08-02) · R242 · STATE: PARTLY (the app's automatic check skips shows that are neither releasing nor finished; the server skips only by date, so an unreleased entry without air dates is still asked and a cancelled show counts as finished. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **One name reader everywhere, with simple rules. Searches try the romaji title first, then English.** — "do it EXACTLY as in the electron app to avoid drift" (2026-07-29) · R248 · STATE: PARTLY (one reader: the app judges nothing itself, the server's copy does; "simple rules" has no measure, the name code is 7,136 lines; the title order is R285. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.) **Ruled 2026-11-13: see R285.**
  what is missing: older rule, not checked; its "never try japanese name" pulls against the native-title searches (see the last section).
- **Group names are recognised sensibly: HorribleSubs counts as SubsPlease; VARYG, NanDesuKa and MiniMTBB are picked out of the name; a fansub group counts only for the show it subbed.** — "horriblesubs were before subsplease so they should be treated the same as subsplease in the search modal and everywhere else" (2026-08-13) · R238 · STATE: PARTLY (HorribleSubs counts as SubsPlease, the named groups are read; the Fansub label, its points and the fansub rows ask only whether the group is on the list at all, not whether it subbed this show. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Downloads already proven are used more, not set aside.** — "so you should use the proven entries more" (2026-11-01) · R168 · STATE: KEPT (a download whose files were proven and that was set aside competes again and is delivered when it outranks a weaker one. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: an aim; the audit found no single check to judge it by.
- **The server chooses the file for every download, so the app never has to guess.** — "so that should never happen becuaseour server chooses for everything right?" (2026-11-11) · R185 · STATE: PARTLY **Ruled 2026-11-13: see R283.**
  what is missing: for a row queued by hand that has no file list from the server (an extension's row, a pasted link, a feed) the app still picks the files from their names.
- **A listed download whose link points at another download is found and repaired by the server itself.** — "can we make it so those cases would be detected automatically nad fixed like this shouldnt not really happen anytime" (2026-11-11) · R134 · STATE: PARTLY
  what is missing: not repaired for the automatic pick, old rows, lists written earlier or episode files; a report from the app is only counted.
- **A wrong link, and an adult-site download filed under a main-site number, are bugs to fix.** — "shouldnt this be fixed its like a bug right" (2026-11-12) · R148 · STATE: PARTLY
  what is missing: same gaps as R134; the number of wrong rows in stored lists was not measured.
- **Old refusals are asked again: deletion marks, refused downloads and "no seeders" lines.** — "so do that" (2026-11-11) · R193 · STATE: PARTLY **Ruled 2026-11-13: see R295.**
  what is missing: deletion marks are asked again after a day, then every 30 days; your later doubt about that has no answer (see the last section).
- **A Usenet post with no fingerprint and no source is still allowed when its own files prove the episode.** — "we should still allow those" (2026-11-01) · R166 · STATE: KEPT
- **A download that holds small patch scripts is not refused; the row carries the fact so the app can show it.** — "yeah good" (2026-11-12) · R187 · STATE: KEPT
- **Parody ("Abridged") downloads are never taken automatically but stay listed.** — "this may be not auto grabbable but should be still in the modal search" (2026-08-07) · R265 · STATE: KEPT (a fan re-dub or "Abridged" release is refused for the automatic pick and always shown under "Possibly inaccurate" as "Fan re-dub". Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **A pack with one fan-dubbed file is allowed (only that file is refused); Usenet counts when nothing else exists; adult entries are in the server's data with a flag.** — "Allow pack with one fandub" (2026-10-29) · R219 · STATE: KEPT **Ruled 2026-11-13: see R290.**

### Trust

- **One trust level and one setting. The viewer may add trusted groups (matched by name, with a warning); they never skip the file scan. A curated-best download counts as trusted.** — "stop all the benchmartks i would make it only one level and one setting in the app" (2026-11-03) · R32 · STATE: KEPT
- **In the release window trust is one ranking factor: untrusted downloads are neither forced last nor trusted ones forced first.** — "the current implemenation is that the untrusted shwos have ranking factor in the search modal but are not put last doesnt matter airing or not airing" (2026-11-06) · R40 · STATE: KEPT
- **The trust setting applies to every automatic download, finished shows included.** — "apply that to every auto-downloaded show even that ended airing" (2026-11-05) · R67 · STATE: KEPT
- **By default untrusted downloads may be taken automatically, as a last resort. Trusted stays first until the fake-name protections are live; then a healthy untrusted one (10+ seeders) may pass a trusted one with 1 or 2.** — "the default should be only trusted shows off" (2026-11-11) · R130 · STATE: KEPT (audit 11-12 says the default is "Last resort"; the fake-name protections are the finder's next version, parked) **Ruled 2026-11-13: see R301.** **Ruled 2026-11-13: see R306.**
- **The list of known groups stays as it is; fansub groups are their own category, not "known groups".** — "yeah all of the current groups stay but treat fansubs as not known groups but just that fansubs they have their own category anyway" (2026-11-03) · R84 · STATE: KEPT

### Seeders

- **Seeders are always counted before a download is picked: when the server judges, never when a viewer asks.** — "But should you like always check seeders anyways???" (2026-11-09) · R100 · STATE: PARTLY
  what is missing: a list made from scratch can still ask trackers on a viewer's request, and a count posted by an app or an episode read moves a count forward.
- **Seeders are asked of public trackers too, because total availability matters; one tracker (anirena) is left out.** — "actually we should also ask public ones incuding opentracker b ecuase the total avability chekc is importasnt for us" (2026-11-05) · R201 · STATE: PARTLY
  what is missing: anirena, which you said to leave out, is still asked by the count made for each answer.
- **A verified download whose seeders can be counted is taken automatically before a better one nobody can count; the other stays listed.** — "Seeded single episode" (2026-11-06; widened by your "yes" of 2026-11-11) · R78 · STATE: KEPT
- **Downloads with zero seeders go last, curated ones included; few seeders cost rank, and close results are tie-broken by seeders.** — "but show dead torrents WITH ZERO SEEDS AT tHE eND OF THE LIST DESPITE EVERYTHING" (2026-07-20) · R231 · STATE: KEPT (zero seeders goes last, curated included; 1-2 seeders cost points; the last tie-break is the seeder count; a curated best, the last-used line and the preferred resolution are still tried first at 1-2 seeders. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.) **Ruled 2026-11-13: see R287.**
  what is missing: older rule; the audit did not read the code against it.
- **The app sends the seeder counts it already has back to the server.** — "Can the app like always send the data if it has it already" (2026-11-02) · R163 · STATE: PARTLY
  what is missing: the server keeps the app's count apart and never uses it for a row; for a show not on Watching the app sends nothing.
- **A "times downloaded" figure shows which downloads are taken most; it need not match the site's own number.** — "So what about the downloaded count. it donest need to match nyaa but should reflect what releases are downloaded the most" (2026-11-02) · R162 · STATE: KEPT

### Size

- **Size never refuses a download; it only orders comparable ones, and a small no-name download never takes first place for being small.** — "i've already said multiple times that size should not be a refusal what did you do with that" (2026-10-30) · R210 · STATE: PARTLY **Ruled 2026-11-13: see R279.**
  what is missing: an oversized download whose files cannot be checked is skipped while the same unchecked one inside the size preference stays (example: a Usenet post of 2 GB an episode).
- **Size bands scale with running time, so films do not all land in "huge".** — "The hardcoded values are only valid for 24 minute anime episodes, take the run time of the media and adjust it accordingly, because if not all movies will land into the HUGE side" (2026-08-02) · R240 · STATE: KEPT (the size bands scale with running time. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.

### Curated downloads and resolution

- **The curated list (SeaDex) is always consulted; searches also try "title + batch".** — "above all else you can find this anime on seadex - shiru already does that and i told you to check if many times" (2026-10-30) · R218 · STATE: KEPT
- **A curated "best" download is tried before its curated alternatives.** — "Best first" (2026-11-06) · R66 · STATE: KEPT **Ruled 2026-11-13: see R279.**
- **Curated best wins over the preferred-resolution setting; otherwise a native resolution wins over an upscale. The win does not stretch to episodes the curated download does not cover without proof.** — "curated should win or otherwise the native resolution should win if its an upscale" (2026-11-11) · R118 · STATE: BROKEN **Ruled 2026-11-13: see R279.**
  what is missing: the preferred resolution is ranked above curated best and a 576p curated download is dropped from the list (example: the Gintama DVD download).
- **The preferred resolution is still tried first with 1 or 2 seeders when a lower one has 10+; only an upscale gives way to the native lower resolution.** — "still try to download the prefered resolution (or if its a upscale then download the lower res (native)" (2026-11-11) · R119 · STATE: BROKEN **Ruled 2026-11-13: see R287.**
  what is missing: a download with 1 or 2 seeders is held back for any one with 10+, whatever the resolution (a 2-seeder 1080p waits behind a 10-seeder 720p).
- **An upscaled 1080p is not a real 1080p: it does not beat a trusted lower-resolution download; a real 1080p may.** — "depends on whetever the 1080p was upsaclaed or not (like in case of naruto it was upscaled)" (2026-11-11) · R117 · STATE: NOT BUILT
  what is missing: nothing reads whether a 1080p is an upscale; the Naruto upscale counts as 1080p.
- **Upscale is read per episode where the curated files say which is which; a mixed show without that information counts as an upscale for the trust order only.** — "yes that shoulkd be the case" (2026-11-11) · R135 · STATE: NOT BUILT
  what is missing: depends on the upscale reading (R117), which is not built.

### What ranks higher

- **One ranking for everyone, no presets. "Best" and "Curated" are two different marks, both shown at the top.** — "the point of brining the divertse system was to remove the presets" (2026-08-02) · R259 · STATE: KEPT (no presets; "Best" on the top non-curated row, "Curated Best" its own mark, both lead the list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Hard-subbed downloads are scored down; "Uncensored" stays a factor; chapters count for nothing; dub-only is recognised; the subtitle row is dropped.** — "Yes, score down" (2026-11-03) · R17 · STATE: KEPT
- **No penalty for "other audio".** — "reject" (2026-11-04) · R36 · STATE: KEPT
- **A dub-only Usenet post never replaces a subbed torrent for a viewer who wants the original audio.** — "Prefer subbed" (2026-11-06) · R79 · STATE: KEPT
- **Order of video and sound: AV1, then HEVC, then AVC; no tag means AVC and AAC; Blu-ray above web; EAC3 above AAC; extras, flags and re-encodes neither add nor remove points.** — "the default should be av1, hevc, avc" (2026-07-27) · R234 · STATE: KEPT (codec order AV1, HEVC, AVC; Blu-ray over web; no points for extras or re-encodes. Later rulings added scored tags such as Uncensored and Hardsub. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **A group's newest version (v2, v3) is shown first.** — "always show the highest possible version (like v2 or v3 if present) for the given group first in the results" (2026-07-28) · R235 · STATE: KEPT (an earlier version is hidden while its group's newer one is alive; version numbers themselves score nothing. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **More ranking facts: MKV over MP4; earlier versions hidden without points; dual audio is a bonus, not a must; re-encodes allowed by default; a pack's size is judged by the files actually taken.** — "we prefer MKV (if not listed treat as MKV)" (2026-09-02) · R266 · STATE: PARTLY (version points 0, dual audio counts in the window only, re-encodes allowed by default, a pack sized by the files taken; MKV before MP4 orders only the automatic pick, not the window's list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Preferred groups: other groups are ranked after them, never rejected, and preferred groups have no order among themselves.** — "do not straight up reject not-preffered groups just demote them in the rankings after prefered groups" (2026-07-20) · R232 · STATE: PARTLY (by default listed groups share one rank and others only rank lower; Settings also offers "One after another", which makes the list an order and refuses unlisted groups for automatic downloads. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.

### Usenet

- **Usenet downloads are an alternative to torrents, not a last resort; with Usenet off (the default) they are not considered for automatic downloads.** — "treat usenet downloads as alternative to torrents not as a last resort" (2026-07-20) · R249 · STATE: PARTLY (off by default; with it on, Usenet is the fallback stage, not an equal: see R290. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.) **Ruled 2026-11-13: see R290.**
  what is missing: older rule; the audit did not read the code against it.
- **The viewer needs their own Usenet key to download; ours is never given out. The viewer's own extra indexer sites are dropped.** — "user still needs their own NZB keys to download the episodes tho we wont share ours" (2026-11-03) · R15 · STATE: KEPT
- **ameNZB is the last Usenet step, inside its daily limits (100 downloads, 10,000 reads); at the limit it carries on the next day.** — "but thats reads that we have 10000 not downalods that we have 100 right" (2026-11-03) · R16 · STATE: KEPT
- **The Usenet search sites are on by default and all asked at the same time; this is your call over their robots rules.** — "turn on" (2026-11-05) · R41 · STATE: KEPT
- **The Usenet sites are asked directly when ameNZB cannot answer.** — "Yes, ask them" (2026-11-06) · R77 · STATE: KEPT
- **Which Usenet sites: ameNZB and NZBKing are used; anifix, SceneNZB and NZBFinder are not.** — "anifix is garbadge" (2026-11-01) · R165 · STATE: KEPT
- **Sites whose robots rules refuse automated access may be read anyway, on your responsibility.** — "i give you explicit permission, it's on me just go and do it already" (2026-11-03) · R226 · STATE: PROCESS
- **Usenet downloads are listed for every viewer; a viewer without Usenet set up sees them but the download is held, and that is not shown as a failure.** — "Usenet should still answer but the app failing every check is a bug becuase that cant be downloaded without creds and app should know about it but it should not impede the display of such media" (2026-11-06) · R85 · STATE: KEPT
- **The app ships its built-in Usenet downloader now, before a Usenet account is given.** — "include built in usent edownlaoder" (2026-11-11) · R116 · STATE: KEPT
- **The same decision with its earlier condition: the built-in Usenet downloader is nice to have, and stays only if it mostly works.** — "if we cant have a mostly wortking client inside of the app than yeah we would have to cut it - it is not essential but nice to have" (2026-11-10) · R180 · STATE: KEPT
- **Usenet repair data goes with every download, untrusted automatic ones included.** — "bring repair everywhere" (2026-11-12) · R149 · STATE: PARTLY
  what is missing: repair files go to the viewer's own Usenet program, but the built-in downloader does no repair at all, so a damaged post fails.

### Private trackers

- **Downloads that exist only on a private tracker are kept and shown in their own section after Usenet, when there are any.** — (no words of yours in the checklist; recorded 2026-11-03) · R23 · STATE: KEPT

### Adult content and other languages

- **Adult shows are anime too: the adult sites are searched; AniList's adult flag is not always right.** — "you should also search sukebei or other nsfw trackets sites, after all hentai alre also anime" (2026-07-20) · R245 · STATE: KEPT (a Hentai-genre show is searched on the adult tracker, then on Nyaa; a show with only AniList's adult flag stays on Nyaa and the ordinary sources. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Chinese-subbed downloads are offered for Japanese shows that have no English one, in their own place in the release window.** — "yes in the right section of the modal" (2026-11-11) · R133 · STATE: PARTLY **Ruled 2026-11-13: see R282.**
  what is missing: the two Chinese sites are asked only for Chinese works, so a Japanese show is never looked up there; the server part was not live.
- **Other languages and raw video are the fallback when nothing else matches, under their own label; an automatic download says so.** — "If there are no matches try relaxing the language gate and approve of all languages." (2026-08-03) · R244 · STATE: PARTLY (other-language and raw rows are picked only when no English row is accepted and have their own section; when the automatic pick itself is an other-language release, the "ready to watch" notice does not say so. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.

### Sources

- **Anidex is never searched (too few downloads); a download that happens to sit there may still be taken. Trackers that give nothing or always fail are dropped.** — "like we shouldnt even consider anidex.moe where did i say implement anidex.moe" (2026-11-02) · R158 · STATE: KEPT
- **The new Anime Tosho and its mirror are the main source; the Nyaa site itself for episodes only hours old. Downloads deleted from Nyaa may be malware: extra care.** — "use ne wanimetosho to the fullest and kinda make it the primary source ... tho for new shows only few hours old we would still need to be as clouse to the source sa poissible like nyaa.si" (2026-10-10) · R273 · STATE: PARTLY (Anime Tosho's new feed is read every 10 minutes, Nyaa's head pages every 15; a release deleted on Nyaa is never listed; Anime Tosho's Nyaa mirror is asked by nothing any more. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Sources are treated equally and load is counted per site; requests to Nyaa are kept to a minimum. acg.rip was removed (no English downloads).** — "we want to treat all sources equally so we dont want to overcompenstate or overfocus on nyaa alone" (2026-07-29) · R247 · STATE: KEPT for the load per site and for acg.rip (request limits are per site; nothing names acg.rip); "requests to Nyaa kept to a minimum" is an aim that needs the daily request count per site. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server. **Ruled 2026-11-13: see R282.**
  what is missing: older rule, not checked; its removal of a Chinese site pulls against later decisions (see the last section).
- **acg.rip stays out until Chinese-subbed downloads are built.** — (your answer of 2026-11-12 about 18:58 as the work log records it; your exact words are not in the log) · N2 (NEW 2026-11-12, not yet in the checklist) · STATE: KEPT (nothing in the server's or the app's code names acg.rip. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: only the work log's summary exists; confirm the wording.
- **Sources dropped: TsukiHime and Torrentio; anizb no longer works. Old fansub archives on the PC are used for history.** — "so drop tsukihime and torrentio" (2026-10-31) · R220 · STATE: KEPT **Ruled 2026-11-13: see R282.**
- **The list of fansub groups comes from the fansub archive site: real groups only, not crossed out, with at least one episode released.** — "the fansub groups taken from site https://fansubdb.com/wiki/Archive ... ignore the \"Simulcast\" things … consider only \"Green - Released at least 1 episode\"" (2026-08-02) · R272 · STATE: PARTLY (the fansub list is built from the season pages, green only, simulcasts skipped, crossed-out groups dropped, refreshed weekly; when every group of a show is crossed out, they are kept. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.

## 3. Automatic downloads

- **The release window and automatic downloads use one and the same pool of found downloads; they only rank it differently.** — "so autograb has to be just a different ranker but the pool should be the same with all discovery methods appliued from the modal and the autogrba" (2026-10-31) · R211 · STATE: PARTLY
  what is missing: the pool is built twice with different inputs; only the window's list asks for franchise packs and tops up fansub groups.
- **The automatic pick stays close to the top of the release window; a download that is listed but held back from automatic download carries a visible mark.** — "All in all the pick of Autograb should not diverge hugely from the top picks the modal gives" (2026-09-02) · R241 · STATE: PARTLY (the window and the automatic pick share the first ordering steps; a row in the main list that the automatic pick would skip carries no mark. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Automatic downloads never wait for a source that failed, keep running while AniList is down, put healthy seeders before size, and stay with the show's group first.** — (no words of yours in the checklist; recorded 2026-11-01) · R56 · STATE: KEPT (in the code; not seen during a real outage) **Ruled 2026-11-13: see R280.**
- **For automatic downloads the last-used group is only preferred, as the app does today; it is not waited for without end.** — "default is good" (2026-11-12 about 18:58, as the work log records your answer) · N4 (NEW 2026-11-12, not yet in the checklist) · STATE: PARTLY (with default settings the group is only preferred; with any own pick setting, or when the group has a release listed, every other group is refused, the episode is held, and 24 hours after airing the app asks the viewer: another group is never taken by itself. Your ruling R280 covers this. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: only three words of yours are in the work log and the rest is its summary; the audit did not judge it. Confirm the wording.
- **Before an automatic download the app asks our server whether the download still exists, never the sites themselves, so many PCs do not burden them.** — "okay keep in app if that would not like cause problems for other websites once large amounts of PCs will use this app since we are kinda cetranlizing everything in once place" (2026-11-02) · R57 · STATE: KEPT
- **When it cannot be told whether a download still exists, it is taken anyway, on the app and on the server; only a confirmed deletion refuses. Usenet posts too.** — "Yes, download anyway" (2026-11-05) · R63 · STATE: KEPT
- **The app does not repeat checks the server already did; the two trust each other.** — "Yeah like autograb should be intergrated tightly with our API and both should trust each other" (2026-11-02) · R164 · STATE: KEPT
- **Episodes the app could not get are always waited for and arrive by themselves: always on, no button, no setting.** — "that should like be the default always you should always search for new episodes etc" (2026-11-10) · R112 · STATE: KEPT (audit 11-12 says; the checklist's older line said not built) **Ruled 2026-11-13: see R291.**
- **Shows on Watching and Rewatching download automatically. The explicit button is only for a show with no download yet that is not on Watching, and it is not called "Follow".** — "those on wathcing will still be downloade dautomatically" (2026-11-11) · R128b · STATE: KEPT (audit 11-12 notes: on a new install automatic downloads are off, so a Watching show gets a notice, not a download; see the last section) **Ruled 2026-11-13: see R291.**
- **A download takes only the episode. The download's other files are listed in Downloads and can be brought in by hand.** — "like by default you should only download the episode and thats it / But if the release has other files than they should be visible in the downalods tab like in the torrent manager with option to bring them in too" (2026-11-11) · R139 · STATE: PARTLY
  what is missing: when no file matches the wanted episode, every video of the pack downloads.
- **A subtitle, font or audio file named only by its episode number comes with that episode.** — "can we fix that" (2026-11-12) · R147 · STATE: KEPT (in the code, not seen)
- **When a download stays silent, the next one starts beside it; the 12-minute give-up stays for a download that is alone.** — "yes" (2026-11-12, to: "My default is yes, build it ... The 12-minute give-up stays for a download that is alone") · R188 · STATE: PARTLY **Ruled 2026-11-13: see R296.**
  what is missing: audit 11-12 says the second download was not on the app's main line; the work log of the same evening says it was built and passed its look later. Your "isint 12 minutes too much" has no answer.
- **The size preference has four bands, default Standard (1,500 MB or below), and steers only downloads made without the release window.** — "This preference will be driving only the automatic downloads by autograb on the airing shows OR the context menu buttons that don't show the search modal" (2026-08-02) · R267 · STATE: KEPT (four size bands plus "No preference", default "standard"; only the automatic pick reads it. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule; the audit did not read the code against it.
- **Automatic downloads avoid huge files by default, curated ones included; the release window still shows curated first.** — "unattended download should not download huge releases by default" (2026-08-07) · R239 · STATE: BROKEN (an alive curated download comes before the size preference: with "Standard", a seeded curated remux of 4 GB an episode is tried before a 1.4 GB copy. Your ruling R279 replaces this and is not on the main line. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.) **Ruled 2026-11-13: see R279.**
  what is missing: older rule, not checked; confirmed by your words of 2026-11-12 (N3).
- **For automatic downloads the size preference decides between a curated download and a balanced one.** — "for autograb and seadex it was decided that the torrent would be decided by the size preference, and since seadex are usually big releases on default setting they would end up getting skipped in favor of something with balanced size" (2026-08-06) · R269 · STATE: BROKEN (the size preference does not decide between a curated and a balanced download; curated standing is read first. Same cause as R239. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: older rule, not checked; confirmed by your words of 2026-11-12 (N3).
- **An oversized curated download is not left out: it is shown high in the release window, but it is not downloaded automatically.** — "thats how it shoul;d be it should not be exlucded outyright and shown in a quite hig hspot but also not downaloded automatically" (2026-11-12, late evening) · N3 (NEW 2026-11-12, not yet in the checklist) · STATE: NOT BUILT
  what is missing: the live server still lets an oversized curated download win automatically; the change was measured (827 of 6,429 picks change, none lost) and is parked with the finder's next version.

## 4. The release window and its order

### One list per episode, ordered in the app

- **Every aired episode has one complete list, made once and published as a file. Settings only filter and re-order it, and the app does that; nothing is made, proved or stored per setting.** — "we shouldnt have any show without a ready made list - that is the list should be made ONCE and then resorted and filtered based on preferences not created for everysingle perefencse check that" (2026-11-11); "okay so fuck it do re-ordering on the client and erase any menations that it was meant ot be different so you wouldnt confuse in the future" (2026-11-12 19:21) · R-ONCE · STATE: BROKEN
  what is missing: audit 11-12 found extra stored lists per set of a show's own titles, six result sets per list, files checked on a viewer's request, and no ready-made file for old shows; ordering in the app is designed and parked, not built.
- **Different preferences only re-order what is already stored, in about half a second, with nothing judged again; since 2026-11-12 the app does it. Same row: only one hover pop-up at a time.** — "all of the files metadata shoud already be in the servers data so a request with a different priorites should simply rank episodes differently that would take like half a second" (2026-11-09) · R99 · STATE: BROKEN
  what is missing: audit 11-12 found rows judged and files checked on a viewer's request and 15 of 48 lists slower than a second; the pop-up half was not checked.
- **No full search for another resolution, for Usenet switched on, or for a show's own titles or numbering: the complete list holds every resolution.** — "so fix the exceptions" (2026-11-11) · R140 · STATE: PARTLY
  what is missing: it was met by storing rows per resolution and a list per set of own titles; the first request with new own titles is still searched then, and the adult-setting and own-Usenet-site cases start from scratch.
- **The order is Last used, then Curated Best, then Best; there is no Sort menu.** — "it should be still Last used > Curated Best > Best anyways" (2026-11-03) · R13 · STATE: PARTLY **Ruled 2026-11-13: see R281.**
  what is missing: audit 11-12 says the order is kept and there is no Sort menu; the checklist (later) says the app does not yet order the complete list itself.
- **The server's answer carries everything the app shows: every download with its facts, refusal reasons, which files to take from a pack, curated marks, the private and "Possibly inaccurate" lists.** — "so you should transfer all of it" (2026-11-03) · R223 · STATE: KEPT

### Rows, buttons and texts

- **Rows never jump while you act on them; they are regrouped only when the window is drawn afresh.** — "never jump mid-action" (2026-11-05) · R48 · STATE: KEPT (audit 11-12 notes one leftover: a Raw list sorted by times downloaded re-sorts when the counts arrive)
- **At most two rows of controls at the top of the release window.** — (no words of yours in the checklist; recorded 2026-11-02) · R8 · STATE: KEPT (in the code; not seen at narrow widths)
- **Two tabs, Recommended and Raw list; the Raw list is sparse, sortable, resizable, with a wide title.** — (no words of yours in the checklist; recorded 2026-11-02) · R50 · STATE: KEPT
- **No play button on a row; the right-click menu starts with Play now, then Watch online, then the ways to download; what a click does and the default way are settings.** — (no words of yours in the checklist, recorded 2026-11-01; the audit quotes "watch online should also be in the context menu") · R49 · STATE: PARTLY **Ruled 2026-11-13: see R293.**
  what is missing: "Watch online" is in neither the menu nor the click setting; it went with the settings cut of 11-10 and no later word of yours names it.
- **A menu item opens the download's own page on its site; notifications and the Downloads section are redrawn to fit the app, smaller, with no generic highlights.** — "make a new option to just open the listing page" (2026-11-02) · R229 · STATE: KEPT (in the code; the look was not seen)
- **A resolution chosen in the release window's dropdown shows only downloads of that resolution.** — "if userselected 1080p from the dropdown on the search modal only those results will be displayed same for 720p 480p etc" (2026-07-21) · R233 · STATE: BROKEN (a resolution picked by hand is sent to the server like the preference, and the server shows every resolution when fewer than 3 live downloads match: pick 480p on a show with one 480p download and all resolutions are listed. See R286. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R286.**
  what is missing: older rule; the audit did not read the code against it.
- **No download is listed twice (a folded title is acceptable); with too few rows at the preferred resolution, all resolutions are shown.** — "Generally NO REPEAT in the search modal ever" (2026-08-10) · R261 · STATE: KEPT (rows are de-duplicated by hash and folded title, sections do not overlap, and below 3 matching rows all resolutions are shown with a note. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R286.**
  what is missing: older rule; the audit did not read the code against it.
- **A pack's row says that only the episode is taken, with an estimated size per episode marked (~).** — "user can think we are downloading the whole batch while we not so we should indicate that somehow in the title and show the size per episode with (~) for estimated episode batch sizes" (2026-08-10) · R264 · STATE: PARTLY (a pack's row shows the per-episode size, with "~" when estimated, and the whole size on hover; nothing in the row says that only the episode is downloaded. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **Texts in the window: "Curated Best / Curated Alt" with SeaDex as hover text; "Play now"; no checksums or repeated labels; one-word marks; per-episode size; the date's hover says how long ago; the window closes after a pick; buttons of one size.** — "make the seadex best / alt - curated bext / curated alt with a tooltip seadex best / alt" (2026-11-01) · R170 · STATE: KEPT (for the texts the app writes; labels that come from the server are the server's)
- **Labels on rows: one soft colour palette, resolution graded by colour, no label twice, and for groups only a "Fansub" label.** — (no words of yours in the checklist; recorded 2026-11-01) · R47 · STATE: KEPT (in the code; the look was not seen)
- **No leechers anywhere.** — "we dont need leechers" (2026-11-02) · R51 · STATE: KEPT
- **A download whose seeders no tracker can count stays visible, marked "Seeders unknown".** — "This should not be hidden but instead just shown as seeders unknown" (2026-11-05) · R52 · STATE: KEPT
- **A dead download that has a file-host mirror may send the viewer to that page.** — "but the mirror can direct user to the page" (2026-10-30) · R221 · STATE: KEPT
- **A click whose link turns out to name another download is never silent: the row says so.** — "but if that s the caes user or we wont ever know that the fingerprint doesnt match" (2026-11-11) · R132 · STATE: KEPT (for a click in the release window; automatic downloads give no such notice)
- **Three things restored: MyAnimeList's episode count fills the list when AniList's is short; your own finished or seeding downloads appear in the window; the group line keeps the size per episode.** — "restore" (2026-11-04) · R200 · STATE: KEPT

### Sections of the list

- **A section named "Possibly inaccurate" holds what was found but could not be proven; it may always be shown.** — "okay so put them in a another section named possibly inaccurate" (2026-10-29) · R215 · STATE: KEPT
- **Stale downloads (in the previous data, not found in the new) are kept at the top of "Possibly inaccurate" with a "Stale" label; old rows with no proof stay hidden.** — "it is a rule that marks releases that were in previous index but are not in this index stale right?" (2026-11-06) · R22 · STATE: KEPT (your doubt of 11-07 about Stale has no answer; see the last section) **Ruled 2026-11-13: see R294.**
- **Other-language downloads are folded away on evidence that there is no English subtitle, not on a tag alone; an occasional stray is acceptable.** — "Fold on evidnece that release doesn't have an english sub not \"has a non-english tag\"" (2026-08-10) · R262 · STATE: KEPT (a row goes to "Other language" only on stated evidence; an English marker or multi-sub keeps it in the main list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **Dead downloads get their own folded list; a fansub with 1 seeder stays pickable.** — "Keep only alive torrents and fold dead in a separate list ... it should not make the fansub releases that can have like 1 seed or something unsleectable by the modal" (2026-08-10) · R263 · STATE: KEPT in the form you ruled in R289 (only a counted 0 seeders is dead and goes to its own tab; 1 seeder stays in the main list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R289.**
  what is missing: older rule; the audit did not read the code against it.
- **The recommended list keeps variety: small re-encodes, multi-language, the predictable weekly group, downloads found nowhere else. Re-encode groups stay visible.** — "it should contain also diversity like ASW for small re-encodes, erai-raws for more languages than just english (multi-sub), subsplease for predictability and everything in between like VARYG for releases that are no where else and other groups" (2026-11-02) · R169 · STATE: KEPT **Ruled 2026-11-13: see R288.**
- **Head of the list: last used, curated, two or three Blu-ray downloads of different kinds, up to three fansubs, then the usual rip groups (Erai-raws and SubsPlease always, ASW or else EMBER), then the rest by points; up to 20 rows.** — "recently selected > … always show erai-raws and subsplease if avaliable and one of ASW or EMBER (prefer ASW, show EMBER if ASW is absent) and the rest should be all other releases ranked by points" (2026-08-10) · R260 · STATE: PARTLY (the head is: last used, the live curated ones, up to 3 fansubs, 2 Blu-ray of different kinds, up to 4 rip-group rows picked by what they offer; "Erai-raws and SubsPlease always, ASW or else EMBER" is not in the code, which picks by role and cites your words of 2 Nov. On the waiting list: which of the two holds. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R288.**
  what is missing: older rule; the audit did not read the code against it.

## 5. Home, Seasonal, cards, posters, labels and wording

### First screen and Home

- **The first screen works fully without an account; no first screen that is mostly a sign-in prompt. The original Home is the main page, Seasonal a section of it.** — "new install would open to almost blank \"login to anilist\" screen you should make this screen work even with no anilist account becuase like it is the default view of the app … make seasonal a section?" (2026-11-10) · R110 · STATE: KEPT (audit 11-12 says; the checklist's older line said not met)
- **On Home, Today, Airing and Continue Watching are one scrolling row each.** — "yeah do that" (2026-11-10) · R183 · STATE: KEPT
- **Home, older rules: Airing shows only episodes really airing; a section for shows you are behind on; Continue Watching ordered by downloaded first, then last watched; a Today section with day arrows; 24-hour clock; "Episode", not "Ep".** — "show in airing only episodes that are actually \"airing\"" (2026-07-10) · R255 · STATE: PARTLY (Airing, Continue Watching, the day arrows, 24-hour card clocks and the seconds countdown are there; "Ep" is still written on poster marks, delay banners and the week schedule; times in delay lines follow a 12-hour system clock. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **No dub features on the Seasonal home page.** — "I dont care about dubs at all so any dub feature is not a pllan of this seasonal home page" (2026-07-10) · R257 · STATE: PARTLY (nothing about dubs shows on Seasonal Home with "Prefer Dubs" off, the default; with it on, the poster shows the dub's delay. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **The viewer's own RSS feeds are back.** — "Yes, bring RSS back" (2026-11-05) · R44 · STATE: KEPT
- **Show posters are equal in size, on Home and everywhere else.** — "FIX THE POSTERS BNEING not qeual in size in the hogme an other places" (2026-11-12 21:22) · R277 · STATE: PARTLY **Ruled 2026-11-13: see R324.**
  what is missing: checklist (late 11-12): one size per page was measured in the running app after the fix; full cards, episode cards and Watch Together were not measured, and it is not claimed to be all you saw.
- **A loading poster is a pulsing grey box; the trailer chooser is a dropdown.** — (no words of yours in the checklist; recorded 2026-11-04) · R59 · STATE: KEPT (in the code)

### Delays, dates and countdowns

- **Delays are shown as dates and countdowns, never as status words such as "on hiatus" or "7d late". A banner still shows when there is no date. "In Production", "Not Planned" and "TBA" stay.** — "i would rather concrete dates on everything and not statuses like on hiatues or something / also time only given in dates and counting down" (2026-11-08) · R92 · STATE: KEPT (audit 11-12 notes one status word elsewhere: the Library's details line shows AniList's own "Hiatus")
- **The delay banner reads "Delayed" plus a countdown, without the weekday and date; delays also show in the schedule.** — "Remove \"Sat, Nov 14\" leave only days and instead preface with delayed" (2026-11-09) · R98 · STATE: KEPT
- **Delays use more sources: whether an episode comes at all, when subtitles usually follow, a "usually out 2 days after airing" line; one schedule site read through proxies; the server serves the list.** — "investigate ... if we can possibly do something to also show delays for anime like coming at all (and that would include subs that naturally would come later)" (2026-11-07) · R172 · STATE: PARTLY (broadcast breaks, "subtitles later than usual", the usual subtitle wait as a countdown and the schedule site's delay list are built; the Japanese TV listing site is read directly from each viewer's PC, not through proxies, and the server does not read it. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: the audit did not re-check it; the app reads the server's delay files, the rest was not read.
- **Dates read as a person would write them, never a raw machine date.** — "make the date more human friednly than like a string of Date()" (2026-11-11) · R123 · STATE: KEPT **Ruled 2026-11-13: see R302.**
- **A future air time is a countdown; the date is its hover text.** — "make it \"Episode 5 airs in DD:HH:MM and in hover the date Saturday, 14 Nomvember" (2026-11-11) · R127 · STATE: KEPT **Ruled 2026-11-13: see R302.**
- **A show's right-click menu has an item listing its episodes' air dates, so delayed weeks and empty weeks can be seen.** — "make a ibutton in the context menu while clicking an anime to see the airing dates of episodes so you can observe the week the episiode was delayed where there was no episodes etc" (2026-11-11) · R131 · STATE: KEPT

### Look and behaviour

- **Plain highlights only: a selected or hovered thing gets a lighter fill, never a coloured bar, underline or glow.** — "prefer just plain highlights" (2026-11-02) · R6 · STATE: PARTLY **Ruled 2026-11-13: see R299.**
  what is missing: three glows remain (the row Autoplay will take, the donate heart, the bell); all three come from the original app, and whether your rule covers them is your call.
- **Labels never repeat each other; every click that changes something still gives feedback.** — (no words of yours in the checklist; recorded 2026-11-02) · R7 · STATE: UNCLEAR (needs a running app: look at every card and row for two labels saying the same thing, and press every button that changes something to see a visible answer; the release card does drop a chip that would repeat another)
  what is missing: cannot be checked from the code; it needs a look at each screen.
- **Hover texts: none technical or oddly specific, and one style across the app.** — (no words of yours in the checklist; recorded 2026-11-01 and 11-03) · R46 · STATE: PARTLY
  what is missing: one style is in place; four technical texts remain (listed under R71).
- **No outline on a click; real spinners; labels and icons centred; no usage hints.** — (no words of yours in the checklist; recorded 2026-11-03) · R54 · STATE: KEPT (in the code; the centring needs a look)
- **Marks only for passing states such as queued or error, never permanent; no pulsing borders, fades or vertical slides; fields do not zoom; arrow keys in a field move the cursor.** — "badges would be only for states that are chaning freqeuntlky like queued or error etc and the badge would not stay permamently" (2026-07-10) · R256 · STATE: PARTLY (poster marks only for queued, downloading, paused or not downloaded; arrow keys in a text field move the cursor; the slide on loading is overridden. A fade-in on every loaded card is ours; two pulsing outlines remain from the original author. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **One behaviour everywhere: menus close on ESC, hover works as on Home, the right-click menus are the same in the same places.** — "unify the context menus to they are the same in the same places in the app like" (2026-11-02) · R171 · STATE: PARTLY
  what is missing: with the card style set to "full", right-clicking a show opens nothing.
- **Eight fixes of 2026-11-09: episode number instead of the pack icon; resumed downloads stay in the menu; something shown when episode titles are missing; text overflow handled; equal sections in long series; faster Library view switching; no doubled information; notify only when subtitles are out.** — "show episode number instead of batch icojn" (2026-11-09) · R173 · STATE: KEPT (in the code)
- **Mouse gestures on rows stay, as long as the right-click menu shows them beside their actions.** — "as long as context menu documents this" (2026-11-10) · R105 · STATE: KEPT
- **Gestures on a show: one click opens the download search, double click downloads the latest episode, middle click opens it online; configurable; the show's menu acts on the latest unwatched episode.** — "Make the one click open the download torrent search ... double click will download the latest episode, middle click will open the latest episode in an online player / add this configuration to settings" (2026-07-20) · R252 · STATE: PARTLY (click opens the release window, double click downloads the next unwatched episode, middle click plays the best download; the gestures are not configurable: the gesture settings were removed on 10 Nov. On the waiting list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.

### Wording

- **No technical words on screens ("dead swarm" and the like); "On disk", not "On your disk"; SeaDex stays as hover text.** — "dead swarm is too technical, remove other too technical terms from the app and tell em what youve changed" (2026-11-05) · R71 · STATE: PARTLY
  what is missing: four texts remain: "Search Failed" with a raw error, "Extension is not enabled.. skipping...", "ameNZB API key", a folder named "... (separate copy ab12)"; also "DHT Port", "Use DHT", "Use PeX".
- **One noun for an uploaded version of an episode, everywhere: "download", not "copy".** — "download" (2026-11-12) · R142 · STATE: PARTLY
  what is missing: a download kept apart gets a folder named "... (separate copy ab12)".
- **"private tracker" stays; never "members-only site".** — "keep provate tracker" (2026-11-12) · R143 · STATE: KEPT
- **"re-encode" stays; never "re-compressed copy".** — "keep shorter re-encode" (2026-11-12) · R144 · STATE: KEPT
- **The plain-wording list of 32 lines is approved with two corrections: "Queued" and "Remove from this list".** — "aside from those corrections i approve all of \"All 32 proposals: shiru-ui-plain-wording-list-2026-11-11.md\"" (2026-11-11) · R184 · STATE: KEPT (the two corrected lines were checked; the other 30 were not) **Ruled 2026-11-13: see R300.**
- **A download that never started says why.** — "needs a rephrase to point at why download never started" (2026-11-06) · R206 · STATE: KEPT
- **Raw errors are available everywhere behind one switch, for bug reports; off, the app shows only its own plain lines.** — "actually show raw errors behind a toggle for the entire app for easier reporting bugs and debugging" (2026-11-11) · R124 · STATE: PARTLY
  what is missing: a failing extension's raw message and the feed-failure pop-up show outside the switch.
- **Errors are shown clearly instead of a misleading "no media"; messages do not name specific sources; AniList is asked signed in, with an offer to sign in during an outage.** — "actually clearly surface the errors isntead of displaying a misleading \"no media\" info" (2026-07-26) · R251 · STATE: PARTLY (errors get their own lines, outage lines name no source, AniList requests carry the sign-in; there is no offer to sign in while AniList is failing for a signed-out viewer. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **Every text that shows only on hover also opens by a click, a press or Enter (touch, TV).** — "include the same type of click to show hover text on pv etc" (2026-11-12) · R145 · STATE: KEPT (on the app's main line; not seen running) **Ruled 2026-11-13: see R323.**
- **Hover texts work one way: a held press shows the text, focus shows it on keyboard and TV, and on a PC a plain mouse hover must still show it.** — "but htey on pc should also be seen by hover as name implies" (2026-11-12) · R152 · STATE: KEPT (on the app's main line; not seen running; a TV remote was not measured) **Ruled 2026-11-13: see R323.**

### Where show information comes from

- **Official streams and trailers belong on the show's page, together with MyAnimeList's trailers, with a switch between them; not in the release window.** — "reserved for the anime info page, the same thing with trailers … combine them with trailers from MAL and let users switch between them" (2026-11-03) · R27 · STATE: KEPT
- **Music videos sit on the show's page with the trailers.** — "music is actually on the anime page in the trailers section at least thats how anilist shows it" (2026-11-05) · R205 · STATE: KEPT
- **MyAnimeList trailers and filler marks stay in the app, read the unofficial way; the official route is never switched to.** — "6 no still use mal the unofficial route do not switch to api still scrape do not turn off" (2026-11-04) · R35 · STATE: KEPT (for show data; the viewer's own MyAnimeList sign-in uses the official address: see the last section) **Ruled 2026-11-13: see R298.**
- **MyAnimeList is read from its own pages, ignoring its robots rules if needed.** — "if mal screpper proves to be necessary ignore robots.txt" (2026-11-01) · R167 · STATE: KEPT (for show data; same note as R35)
- **MyAnimeList stays the last source for episode titles, read regardless of its terms.** — "yes we should uuse myanimelist regardless remove that comment" (2026-11-09) · R74 · STATE: KEPT
- **A show that exists only on MyAnimeList is listed, with a note.** — "Show it, with a note" (2026-11-06) · R81 · STATE: KEPT
- **AniList outage: the app's backup data sources are removed; the server keeps the AniList data and schedule it has and still updates episodes from its other source.** — "yeah whole backup down, but this is for acquiring releases only no? … the app should still return the same things as it has that datae" (2026-11-05) · R75 · STATE: REPLACED in part by R284 (the app gets a second source of show data again); the server still keeps the AniList data it holds **Ruled 2026-11-13: see R284.**
- **A second source of show data so the app is not useless while AniList is down; short works that exist only as an official upload play embedded.** — "Introduce a second source of metadata to not have a useless app while anilist is down" (2026-08-02) · R271 · STATE: PARTLY (when AniList fails the app falls back only to shows it already loaded; the second source is not built: R284, on the waiting list for which source. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R284.**
  what is missing: older rule, not checked; it pulls against R75 (see the last section).

## 6. Library, Downloads, player, Watch Together

### Library and kept files

- **Library: one tall bar for what is watched and a thin strip for what is on disk (broken where episodes are missing); no genres; the downloading and seeding section is always visible there.** — "the like seeding downloding etc section should be alwawys visible while in the library tab - it does not now" (2026-11-02) · R53 · STATE: KEPT
- **Library, older rules: Watching and Rewatching in one tab; blank places for episodes not out yet; your own AniList score format; single episodes can be deleted; the season shown; shows with downloaded episodes highlighted and listed first.** — "merge rewatching and watching tabs" (2026-07-20) · R254 · STATE: PARTLY (one Watching and Rewatching tab, blank places for unaired episodes, your AniList score format, single-episode delete, the season, shows with files first; no highlight of the title or row for shows with downloads. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **Finished downloads are kept by default: the app is a media library. The Library gives tools to manage space; nothing is deleted automatically.** — "in our fork it should be on it's amedia library after all - but the user ld have proper tools to manage space on their device" (2026-11-10) · R109 · STATE: KEPT
- **The app asks where downloads go. The temporary folder is only a fallback, clearly named as temporary, with a way to choose your own.** — "the user should be asked about the download directory use the default only as fallback and clearly inform the user of the temp directory and that is only temporary and to set their own" (2026-11-10) · R111 · STATE: KEPT (audit 11-12 notes two gaps: clearing the folder in Settings does not ask again; automatic downloads and Android never ask)

### Downloads list

- **The Downloads bar is visible everywhere only while something downloads, always in the Library, and never opens by itself. In the list a click pauses; right-click pauses or removes; priority is low, normal or high; a removed download is not shown as failed.** — (no full sentence of yours in the checklist; recorded 2026-07-20 and 07-27) · R253 · STATE: PARTLY (the bar, its docking, the right-click menu with priorities and the removal are as the rule says; a click on a row unfolds its episodes instead of pausing, and the code cites your words of 9 Nov for that: this line may be the one that is out of date. To be checked against your messages. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **Downloads, older rules: an episode chooser when the episode cannot be told and a "Wrong episode?" button that replaces the download; progress tracked per episode, also inside a pack; speed unlimited by default.** — "set the speed to ulimited by default" (2026-08-02) · R270 · STATE: PARTLY (the episode chooser opens when files cannot be told apart, progress is per episode inside a pack, speed is unlimited by default; the "wrong episode" part is R283, in work. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.) **Ruled 2026-11-13: see R283.**
  what is missing: older rule, not checked; the "Wrong episode?" button pulls against R185 (see the last section).

### Sharing (seeding)

- **No seeding limit by default; a limit never deletes files.** — "make no seeding limit by default and just seed only newst edded torrents when limit hit" (2026-11-10) · R104 · STATE: REPLACED by R292 (everyone gets a limit of 10); a limit still never deletes files **Ruled 2026-11-13: see R292.**
  what is missing: Android's default limit is 2; with "keep files" off, a download that was only played is deleted past the limit. (Which downloads keep sharing at the limit is now R113.)
- **When a limit is set, the rarest downloads keep being shared (fewest other seeders first).** — "this could work" (2026-11-10) · R113 · STATE: KEPT
- **Installs that existed before move once to "keep files" on and a seeding limit of 10; later changes by the user stay.** — "change / And seeding limit to 10" (2026-11-11) · R120 · STATE: KEPT **Ruled 2026-11-13: see R292.**
- **The four seeding numbers stay as built (5 / 7 days / 2 / 10 minutes); the original app's five unused files stay, for easier merges.** — "keep" (2026-11-11) · R136 · STATE: KEPT

### Player

- **The mini player must not swallow clicks meant for what is under it.** — (no words of yours in the checklist; recorded 2026-11-02) · R55 · STATE: KEPT (in the code, not seen)

### Watch Together

- **Both kinds stay: the original app's online lobby comes back, and Syncplay stays.** — "we can fetch that from the original repo master" (2026-11-10) · R106 · STATE: KEPT
- **Whoever creates the lobby is the host, can hand the role to someone, and when the host leaves the role passes to the next person. Take-overs are prevented, not announced; no host code.** — "person that creates lobby is the host but can transfer it and the host gets trasfered to the next person when host leaves lobby" (2026-11-12) · R150 · STATE: KEPT (audit 11-12 read it in a batch not yet merged; the work log says that batch reached the app's main line at 19:14 the same evening) **Ruled 2026-11-13: see R320.**
- **One question at the host's first pick ("do you trust the host"); after that the host's picks switch automatically. A new host asks again.** — "on the first file the user should be just asked do you trust the host and the rest should be automatic switching" (2026-11-12) · R155 · STATE: KEPT (audit 11-12 notes one limit: a "No", or closing the question, stands for that host's whole term)

## 7. Settings

- **Settings we added that were not in the original app and are superficial are cut. The fansub label comes only from our server; delays may come from our server.** — "whichever werent in the original build and are superficial" (2026-11-10) · R108 · STATE: KEPT (as far as the code shows)
- **Settings exist for what a click on a download does and for the default way to download (torrent or Usenet).** — (no words of yours in the checklist; recorded 2026-11-01) · R58 · STATE: KEPT
- **All trust settings are on one card.** — "One card (Recommended)" (2026-11-03) · R228 · STATE: KEPT
- **While our default source is on, no other extension runs; with it off, the others may do what they want.** — "don't let any other extensions run while the default one is on - triggering a conflict. If the defualt extension if off than the other extensions can do whatever they want" (2026-11-03) · R26 · STATE: PARTLY
  what is missing: no search goes to another extension, but one left switched on from before is still loaded and its own site check runs at every start.
- **Re-encodes are allowed by default, and the setting's text explains they can be compressed, lossy versions of other downloads. The check mark is reserved for trusted downloads.** — "Make allow remakes on by default, and chage it's copy to signify that reamke torrents can be compressed releases of other torrents or otherwise they are lossy" (2026-07-27) · R237 · STATE: KEPT (re-encodes on by default; the setting reads "Download a group's re-encode of another group's upload. Often lower quality."; the check mark shows only on trusted rows. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **No editable ranking order in Settings.** — (your answer of 2026-11-12 about 18:58 as the work log records it; your exact words are not in the log) · N5 (NEW 2026-11-12, not yet in the checklist) · STATE: UNCLEAR
  what is missing: only the work log's summary exists; confirm the wording. It replaces R236 (see the history section).

## 8. The server

### What it does and what it never does

- **Everything is worked out ahead of time: every episode is judged before anyone asks.** — "everything should be precomputed anyways" (2026-11-03) · R24 · STATE: PARTLY
  what is missing: the first episodes of five old shows had no ready-made list file when tried on 11-12, while all 15 newest episodes had one.
- **New uploads are picked up as they happen (the sites watched in real time), not on a calendar; only the affected shows are matched again.** — "Do some webhooks or something so the ingeestion is instant and monitor the sites in real time" (2026-11-02) · R159 · STATE: KEPT
- **A change to the finder's rules reaches the stored answers through the daily re-judge, not through a full rebuild each time.** — "think that's good" (2026-11-10, to shipping such changes through the daily re-judge) · R9 · STATE: KEPT (as changed on 11-10)
- **Re-judging is a rolling window: an answer is left alone for 30 days and rebuilt when it crosses day 31.** — "build it in a way that makes it a rolling window so 30 days we dont touch but whensomething crosses 31 days than we are rebuilding it" (2026-11-08) · R93 · STATE: PARTLY
  what is missing: day 31 is not guaranteed: "older than 30 days" comes last in the night's order under a nightly cap; younger answers are also re-judged on events (the coordinator's decisions).
- **The server keeps one build of the data; for the Stale label only the rows it needs are carried over.** — "is it nie enoug hto have one releaw buikd and just for the stale mechanism only preserve the correct items that would be falgged by that mechanism" (2026-11-08) · R94 · STATE: KEPT **Ruled 2026-11-13: see R294.**
- **Seeder counts are refreshed by the download's age.** — "under 3 hours - 15 minutes / 3h - 24h - 1 hour / 1d-7d - every 24h / 7d-30d - every 48h / 30-90d - every 7 days / 90+ every 30 days" (2026-11-03) · R25 · STATE: KEPT
- **The check that refuses to publish a bad build stays enforced; no "warn only" mode.** — "Keep it enforced" (2026-11-04) · R43 · STATE: KEPT
- **A question the server cannot answer yet is answered at once with its place in the queue.** — "actually if searching return the queue information instnatly if we have not got this for the anime" (2026-11-03) · R224 · STATE: PARTLY
  what is missing: only one of the three ways of asking answers with the place in the queue; the other two answer "still being looked up" or "not found".
- **The website's search is served by the same server; the service for apps is part of it.** — "web search should be served by that same VPS" (2026-11-03) · R18 · STATE: KEPT
- **The server is managed from Coolify, with its files on the same machine; the old Cloudflare resources are deleted.** — "i use coolify and i want to manage it from there ... i want them on the same server anyway" (2026-11-03) · R230 · STATE: KEPT
- **Cloudflare sits in front of the server on your domain; a 60-second Cloudflare cache rule is approved.** — "sorry i have a domain that is on cloudflare and it will be connected on prod" (2026-11-09) · R177 · STATE: PARTLY **Ruled 2026-11-13: see R318.** **Ruled 2026-11-13: see R329.**
  what is missing: the caller's address is trusted from a fixed list of Cloudflare addresses, which is what you doubted; the Cloudflare cache rule itself is not in the repository.
- **The server reads the sites through the paid proxies only; 10 GB a day; all 100 addresses may be used.** — "use only proxy" (2026-11-09) · R19 · STATE: PARTLY
  what is missing: two Chinese sites and some trackers are asked directly; 10 addresses are in use, not 100.
- **Nothing of the server's work or data stays on your PC.** — "i dont want to keep anything on my PC" (2026-11-02) · R2 · STATE: BROKEN
  what is missing: audit 11-12 says "not met", taken from the work log and not re-checked: jobs on rented machines are still started from the PC.
- **The app's screens are removed from the server's copy of the app code.** — "yeah remove" (2026-11-11) · R189 · STATE: NOT BUILT
  what is missing: the server's copy still carries the screens; the removal is parked, not merged.
- **Files both projects use stay shared: edited on the server's side, copied to the app, and a difference fails a check.** — "shared is good" (2026-11-11) · R122 · STATE: PARTLY
  what is missing: 3 of the 19 shared files differed from the live server's when the audit compared them.

### Speed and capacity

- **The server answers in under a second, also under heavy traffic.** — "keep benchmarking and see if you can go under a second consistently, test lots of traffic to the server simultenuously" (2026-11-06) · R203 · STATE: BROKEN
  what is missing: 15 of 48 viewer lists took over a second on 11-12 (half took 0.5 s, the slowest 4.2 s).
- **The cause of the viewer limit (the proxy's spare connections) is fixed, not only reported.** — "can we fix it" (2026-11-12) · R153 · STATE: PARTLY
  what is missing: audit 11-12 says the setting is in place; nobody has shown under load that it lifted the limit.
- **Day-to-day running without spikes and a well-tuned server come before building the server's image elsewhere.** — "this is not that crucial, the main thing is so during day to day operations dont have spikes ..." (2026-11-12) · R154 · STATE: UNCLEAR (an aim about the live server; a stand-in: freezes counted over two hours per version)
  what is missing: an aim; the count of freezes on the newest version was still pending.
- **This one server carries as much traffic as it can; system and kernel settings may be changed for it; no move to a higher hosting tier.** — "do whatever you can to bring the limit as high as its possible including ediditng system and kernel files etc" (2026-11-12) · R178 · STATE: UNCLEAR (an aim; neither repo records any system setting of the machine; a stand-in: the viewer-limit test after each change)
  what is missing: an aim; the audit found no single check to judge it by.
- **The server starts without freezing, and the disk is kept from filling by measured limits per folder.** — "measure and implem,ent that" (2026-11-11) · R141 · STATE: PARTLY
  what is missing: the start of 11-12 froze 25 seconds; disk warnings exist but no measured limit per folder.
- **More processor power only after every other way was tried, because other services run on the same machine.** — "we could maybe add more CPU but first exploer every other avenue becuase other services also work on this machine and i dont want them to be impacted" (2026-11-06) · R69 · STATE: PROCESS **Ruled 2026-11-13: see R313.**
- **The server's disk is cleaned aggressively, never at the cost of data the app needs.** — "cleanup disk space aggresively but not leading to data loss that is neede for app to ufnction" (2026-11-11) · R121 · STATE: PARTLY (old check results are packed and removed, the nightly job keeps its newest 3 runs; the packed archives and the kept torrent files have no limit. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
  what is missing: an aim; the checklist's older line said old test data was still on the disk.

### Rented machines and costs

- **All computation that can move goes to rented machines (Daytona), not the PC; those machines reach only approved sites.** — "so move all the possible work you can to daytona and then resume all normal operations" (2026-10-31) · R5 · STATE: PROCESS
- **Heavy work is sent to the Daytona account you gave.** — (no words of yours in the checklist; recorded 2026-11-05 for account 3) · R45 · STATE: PROCESS (account 3 ran out; the work log of 11-12 says accounts 5 and 6 are used now)
- **Spending on rented machines is not capped per run; the account's credit is the only limit; no spend warnings.** — "unlimited daytona spending" (2026-11-07) · R88 · STATE: PROCESS
- **Rented machines have no open internet; never plan work on them that needs it.** — "but daytona boxes dont have acces to the internet right? i told you 10000 times and you still didnt listen?" (2026-11-11) · R198 · STATE: PROCESS
- **Six defaults kept: no outside machines rented for a viewer test; one signing key for the update check; late files of past seasons nightly; trusted raw video not before untrusted subtitled; the original author's Electron build kept; an extension that loads outside code gets a warning.** — "good feaults keep them" (2026-11-12) · R179 · STATE: KEPT (for "no outside machines for viewers"; the other five were not checked)

## 9. The app and the original project

- **Links to the original author's project point at your fork; the donate link stays with the original author. A note that this is a fork shows only when Donate is pressed. The card "About this version" stays in Settings.** — "show this is a fork of shiru only on donate clicking" (2026-11-12 about 21:33); "actually leave there too" (2026-11-12 about 22:31) · R151 · STATE: KEPT (checklist, late 11-12: on the app's main line, not seen in a built app; the audit notes one leftover address in the app's package details)
- **The goal with the original project: catch up to its main line, keep some of its improvements and most of ours; prepare the app for that; when: later.** — "the end goal is to fast-foarward to the original main and keep some of their improvemtns but keep most of ours obvouusly too" (2026-11-10) · R182 · STATE: UNCLEAR (an aim with no single check; a stand-in: how far the app is behind the original's main line, 217 commits by the local copy, and how many of the original's files a trial merge conflicts in)
  what is missing: an aim; the audit found no single check to judge it by.
- **Android and TV matter, but their checks are for later.** — "android is for future" (2026-11-11) · R107 · STATE: UNCLEAR (an aim; you ruled the first release in R321; a stand-in would be a pass over each new screen with arrow keys only and at phone width) **Ruled 2026-11-13: see R321.**
  what is missing: cannot be checked from the code; it needs a walk with a remote on a touch layout.

## 10. Safety and security

- **Security holes are fixed first, then the audit runs again and the search for more holes goes on. With it: the Electron download is verified, a download removed from Nyaa stops being shared, the app talks to the server over https.** — "fix them priority,m then re-run the audit and hkeep searching for other security holes" (2026-11-11) · R138 · STATE: KEPT (audit 11-12: the three named parts are in; open security lines remain in the work log)
- **Safety gaps closed: a file brought in by hand that is named like a program; a hand-pasted torrent with no video; the app never changes a file another download holds.** — "adress those gaps" (2026-11-12) · R186 · STATE: KEPT (in the code)
- **Protection against dangerous files is always on; Settings only shows it, it cannot be switched off. Disk images (.iso) are not counted as dangerous.** — "expose this as an option in the settings but make it always on and you cant turn it off it is htere purerly for information purposes" (2026-07-20) · R250 · STATE: PARTLY (the dangerous-file check has no switch and runs on every download; Settings has no row that shows it, only one sentence inside Trusted Uploads. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
  what is missing: older rule; the audit did not read the code against it.
- **With no certificate, updates are verified against our own signing key.** — "can you do like hashing checking etc  instead of certificate" (2026-11-12) · R146 · STATE: PARTLY **Ruled 2026-11-13: see R319.**
  what is missing: built but switched off: no key is set, so updates install as before; it waits on your key.

## 11. How the work is done (rules for the AI chats)

### Claims, numbers and times

- **No made-up numbers, in reports or on screens.** — "you were just making shit up" (2026-10-31) · R4 · STATE: BROKEN
  what is missing: one place in the app: Downloads shows "Seeders 3 of 0" before any tracker has answered, and your own unlisted file shows "0 Seeders".
- **Numbers about running the server are measured, not guessed.** — "you should have measured them i told you to do so multiple times" (2026-11-03) · R30 · STATE: PROCESS
- **No false claims about what was or was not done; a reminder runs before every report.** — "can you fucking do anything to make this stop happening" (2026-11-03) · R31 · STATE: PROCESS
- **Advice on hardware, money or anything irreversible comes only from a finished measurement and names it; a pushback is checked against data, not answered by changing the number.** — "can you do something with you being full of shit again" (2026-11-08) · R95 · STATE: PROCESS
- **Never overclaim: no "always", "fixed for good" or "safe" unless a check that fails by itself backs it; say what is not covered.** — "stop overclaming ever pemanently" (2026-11-09) · R101 · STATE: PROCESS
- **Check before saying; check every change against these rules; look for the answer in your earlier messages; say up front whether the evidence is enough.** — "for fuck sake you always say things without veryfying htem can you like make yourself permanetly aware to check things" (2026-11-11) · R196 · STATE: PROCESS
- **Freezes, pauses and speed are measured on the real server, because they depend on its hardware.** — "i think it woulkd be better to mesure directly on the server itself" (2026-11-09) · R97 · STATE: PROCESS
- **Every time shown to you is in your own time zone.** — "can you only provide times in my timezone add this to be persistent" (2026-11-09) · R96 · STATE: PROCESS
- **Your decisions are checked in the full code, and nothing is filed as yours that you did not say.** — "but my decisions some times dont make it to the final code because of you forgetting misundersanding etc so check the full code to" (2026-11-05) · R207 · STATE: PROCESS

### Doing instead of reporting

- **What you asked for, or what a chat itself called needed, is built without asking again, as long as it does not go against your words.** — "if something is not started/done ... you know i requested it or you yourself said that it is needed and it does not contradict my words than implement it autonomuslty" (2026-11-05) · R61 · STATE: PROCESS
- **Never report a finding and move on: everything found is written down and done at the right time.** — "so you should start everyone of them and do something permamently so you stop only reporting things but would actually do them" (2026-11-06) · R72 · STATE: PROCESS
- **Read every point of your message and answer all of it; start what you mention; side chats for work that need not be in the main one; continue a run instead of starting over.** — "read my messages in detail and respond to them in full" (2026-11-02) · R195 · STATE: PROCESS
- **Act instead of confessing; times from the clock; no report until every raised issue is dealt with; runs cover only what changed; no long grinds for small gains; reports show concrete rows.** — "i dont want to hear \"so I should have started it\" or similar ever again ..." (2026-10-31) · R222 · STATE: PROCESS
- **Fixes that were implied but never made are looked for in every chat, and the current code is audited against your rules.** — "check all sessions to make sure that those implied fixes but never realized are not skiupped on becuase it causes breakage and half working app / Audit the current code too" (2026-11-12) · R199 · STATE: PROCESS
- **Things that used to be better and got worse are looked for and fixed.** — "are ther eany other things that were better before than they are now worse? any fixes for them?" (2026-11-08) · R176 · STATE: PROCESS
- **Our own code is audited across both projects against your rules; the whole experience counts more than benchmarks; a chat may push back on a rule and propose its own. Unneeded code is cut.** — "do a codebase/repo wide audit of code we've introduced ... allign this project with my guidance rules in every way but you can also push back on a rule that you think it suboptimal and propose your own solutions … you overfitted one area and the others are shit" (2026-11-09) · R175 · STATE: PROCESS
- **No work done twice, and no waste of our time, our machines or other sites' machines.** — "isint this like doing the same work two times?" (2026-11-06) · R204 · STATE: PROCESS

### Questions and answers

- **Chats' questions are answered on your behalf unless critical.** — "Stii honor ... isnead of previos" (2026-11-05, reaffirming the rule of 2026-11-02) · R10 · STATE: PROCESS
- **Decide for you, backed by data, and keep a log so you can later read each question and the decision.** — "dont ask questions answer them in my behalf as best as you can backed by data but save them so latetr you can tell me the questions and you decisions" (2026-11-07) · R91 · STATE: PROCESS
- **A chat asks you only about its own topic, and lists only its own open items.** — "dont make one session the asker ask questions that relate to session topicand seion topic only" (2026-11-06) · R87 · STATE: PROCESS
- **Bookkeeping stays in the background; a question is asked once, not in several chats.** — "can you do that just like in the background and be less like statissticcally most propable answer human devoted AI SLOP" (2026-11-06) · R208 · STATE: PROCESS
- **Options put to you always include the cheap one; a setting is a filter or a sort over stored facts, never a reason to rebuild.** — "why this wasnt an option you gave me" (2026-11-09) · R102 · STATE: PROCESS
- **Six things are not to be built: a shell-escape block; the server fetching a country field from AniList; per-show episode tables for more shows; one show's rule as first built; rebuilding the eyecatch detector for one show; replays started from the live server.** — "correct" (2026-11-11) · R191 · STATE: PROCESS

### Pages and reports for you

- **Pages for you explain their own words: plain labels, a glossary, meanings on hover.** — "I think you need to rework the wording on that audit or make a glossary and make the words have popup meanings or such so i can read and understand the doc fully and not come back to you all the time" (2026-11-07) · R90 · STATE: PROCESS
- **Review pages put what matters at the top (was a good download chosen, what else was considered) and the debug detail below, as a plain table with links.** — "put the most important info at the very top of each entry page and the debug info below, i just want to know if good release was choosen and what were the other considerations in order" (2026-09-02) · R275 · STATE: PROCESS

### Tests and measuring

- **Work that improves a number by repeated tries follows the hill-climbing method.** — "so fix those problems of yours and do everything in your power to hillclimb this to make meet the spec everything is accpepted if it lets you hillclimb better ... use the hillclimb skill" (2026-11-06) · R70 · STATE: PROCESS
- **Problem cases become tests; fixes found by tests reach the product; a percentage counts only entries that pass every check; one package tool (pnpm); development leftovers in one ignored folder.** — "add all of the problematic cases eto tests so there would be no regressions" (2026-07-28) · R258 · STATE: PROCESS
- **Existing scripts are reused; a change merges once its checks pass and the newly found problem groups are small; a delete is made reversible first; long runs show live progress and an estimate.** — "merge once the gate passes and the newly found families are small, then fix them in follow-up rounds" (2026-10-17) · R276 · STATE: PROCESS
- **The app carries only tests of the app's behaviour; checks that exist to stop an AI chat from undoing something live outside the app.** — "make an audit on all of the tests in the app to keep only essential tests that test the app behaviour and are not there to prevent the agent from doing something (like re-introducing some file or shit) that layer should be moved outside of the app" (2026-11-11) · R126 · STATE: PARTLY
  what is missing: the outside layer exists, but seven test files inside the app still check source text or removed things.
- **At the end of every operation, a complete audit of what the app did that the server does not, and the findings are acted on.** — "at the very end of your every operation do a complete audit of what shiru does that api doesnt and make sure the port is 100% complete" (2026-11-03) · R33 · STATE: PROCESS

### Merging, deploying and branches

- **Chats may push their checked work themselves.** — "Sessions are allwoed to push do that" (2026-11-05) · R60 · STATE: PROCESS
- **Until you say the server is in production: every finished fix is merged and deployed at once, with no staging or quiet windows; a test you ask for runs now.** — "make whatever changes you need you dont needto becautios becuase this is no prod enviroment / merge every fix and everything now" (2026-11-11; again on 2026-11-12: "merge and ship everything NOW") · R137 · STATE: PROCESS
- **The server may be redeployed from the browser at any time without asking you again.** — "im giving you permission to redeploy anytime using your built in browser" (2026-11-07) · R89 · STATE: PROCESS
- **Branches never pile up; the tree is kept clean; work is picked up one item at a time.** — "do not ever let a situation like that happen again when we have like 100 unmerged branches and work goes god knows where" (2026-11-12 22:46); "focus on making the tree clean and we will pick up the work once again one by one" (2026-11-12 22:37) · R278 · STATE: PROCESS (written down on 11-12; no check enforces it)
- **The 30-minute watchdog that checks on the chats stays.** — "keep watchdog" (2026-11-04) · R42 · STATE: PROCESS
- **A mistake gets a written rule first, not an automatic block: no block on a shell command, the server-size block goes, no global "start every chat on one model" rule.** — "its been quite annoying" (2026-11-11) · R197 · STATE: PROCESS

### Three working rules proposed by the audit of the times you were right

These are the coordinator's proposals from the audit you ordered on 2026-11-12 ("condunt an indepth audiot in side chat in other times i were right and you were saying io was wrong and act on the results", as kept in a memory note). They are written down, not enforced, and you have not ruled on them.

- **Look inside before calling a refusal right: open the pack, the listing or the stored answer in the same turn and say what was opened; a label or a sample is only a lead.** — (the audit's wording, not your words) · W1 (proposed 2026-11-12, not in the checklist) · STATE: PROCESS
- **When you doubt or propose something: first search your earlier messages and quote them, then run the cheapest check that could prove you right; no "no" or "by design" before that.** — (the audit's wording, not your words) · W2 (proposed 2026-11-12, not in the checklist) · STATE: PROCESS
- **Every "built" or "fixed" says where it is (not built, on a branch, on the main line, live but not seen, live and seen); before a design is approved your rule on the topic is looked up and quoted.** — (the audit's wording, not your words) · W3 (proposed 2026-11-12, not in the checklist) · STATE: PROCESS

## 12. One-time orders

Orders that asked for one thing to be done once. They are kept here so nothing is lost; most are done.

- **Delete the app's small local identity service.** — "Delete it" (2026-11-03) · R28 · STATE: KEPT
- **Research every place episode titles can come from, with measured coverage.** — "do your full research from where else we can get the episode titles" (2026-11-03) · R29 · STATE: KEPT (done; the titles later moved into the app, R34 and R74)
- **Publish approvals are regenerated on the current main line first.** — "regenerate first" (2026-11-04) · R37 · STATE: PROCESS
- **Three server chores: run the one-off batch, re-sync one Usenet list, do the Coolify chores for you.** — "thats not even a question" (2026-11-04) · R38 · STATE: PROCESS
- **Archive finished chats; merge the branch that removed the old test harness; merge the interface branch into the app's main line.** — "yes" (2026-11-04, three times; not found as written in your raw messages) · R39 · STATE: PROCESS
- **Publishing waits for one named batch of finder fixes ("batch 5").** — "Wait for batch 5 (Recommended)" (2026-11-06) · R76 · STATE: PROCESS
- **Data on the PC: results recorded, then deleted; test data deleted after a verified archive; old work folders cleaned up.** — "Record, then delete" (2026-11-06) · R83 · STATE: PROCESS
- **Another project (the eyecatch detector), listed so nothing is lost: wait for scores before merging; you will do its review pages.** — "Wait for scores" (2026-11-06) · R86 · STATE: PROCESS
- **Unused server data may be archived to pixeldrain and then deleted on the server.** — "maybe can you like download stuff off the server and send it to pixeldrain than delete it on the server" (2026-11-12) · R156 · STATE: PROCESS (the checklist says: not done yet)
- **About 12 GB of freeable server data is deleted; about 21 GB of older server versions may go too.** — "delete" (2026-11-12) · R192 · STATE: PROCESS
- **The "Check seeders" button in the toolbar is removed, with the leftovers of the old test harness and old search helpers.** — "Remove it" (2026-11-03) · R227 · STATE: KEPT (audit 11-12 notes one leftover, in development builds only)
- **Every warning and error that shows when the app is opened fresh is investigated and fixed.** — "investigate and fix all of the warnings/errors that popup when i only open the app freshly" (2026-11-09) · R174 · STATE: UNCLEAR (needs a running app: open a built app on a fresh profile and list every pop-up, warning and error of the first minute)
  what is missing: cannot be checked from the code; it needs a fresh start of the built app with its log open.
- **The ready-made lists that are still missing are made from stored data on rented machines.** — (your order of 2026-11-12 about 19:15 as the work log records it; your exact words are not in the log) · N6 (NEW 2026-11-12, not yet in the checklist) · STATE: NOT BUILT
  what is missing: the conversion run was planned and its work is parked; the work log does not say it ran.
- **For the branch clean-up the coordinator decides alone what stays and what is deleted, so you are not asked about branches again.** — "so decide everything yourself what stays what gets deleted so that we can delted all of the branches aor merge them and final i dont want to be bothered by them anymore" (2026-11-12, late evening) · N7 (NEW 2026-11-12, not yet in the checklist) · STATE: PROCESS (the work log of 23:21 says both projects are down to the main line only, with unfinished work kept as parked bundles)

---

## 13. Your rulings of 13 November 2026

From the file you exported from the confirm page on 2026-11-13 at 05:21 (kept as `.local/foundation-choices/owner-choices-2026-11-13-0521.json`) and from your message of that morning. These are your decisions; where one differs from an older line above, this one wins and the older line points here. The page you exported from showed the first set of proposed answers; what counts is what you picked and wrote.

### Every show counts the same

- **Every show is treated equally. A change that adds or drops episodes is read show by show, by name; no show is dropped, and no loss waved through, because it is unpopular or counts little in a benchmark. Every small gain on an obscure show counts.** — "Just dont drop shows becuase their unpopular in benchmarks and treat every show equally when making changes that adds/drops shows" (2026-11-13) · R330 · STATE: PROCESS (this is the check R103 and R114 lacked: a comparison names every show that loses an episode, and one lost episode of an obscure show holds a change back like one of a popular show; written down, the checks do not enforce it yet)
- **The app is brought fully into line with this page; your rulings are written into it.** — "oksy now apply json and work to make the app 100% in line with the @docs/foundation/02-decisions.md / Edit the decisions file with my decisions" (2026-11-13) · R331 · STATE: PROCESS (in work; the order of work is at the top of `04-open-work.md`)

- **What is clear is worked on first. What is unclear, or needs to be made more precise, is not decided for you: it waits for your input and is done after it.** — "good first keep working on things that you have no unclearness about them and they dont need to be made more preciscse and wait for my input and then we will do everything that still neds my input" (2026-11-13) · R332 · STATE: PROCESS (the waiting list is at the top of `04-open-work.md`)

### The 27 points that were unclear

- **An oversized curated download is taken automatically when it is the only download for the episode. When another download exists, it is shown high in the release window and not taken by itself (your rule of 12 Nov).** — your pick on the confirm page: "Taken automatically when nothing else exists." (2026-11-13) · R279 · STATE: NOT BUILT (the 12 Nov rule itself is built only in the parked next matcher version)
- **For automatic downloads the group you used last is preferred; when it has not released, another good download is taken. This is a setting, with that as its default, and it has a default time to wait for the preferred group before falling back, changeable in Settings.** — on the confirm page you picked "The last-used group is preferred; when it has not released, another good download is taken. (What the app does today.)" and wrote: "make this an option in the app with default for "The last-used group is preferred; when it has not released, another good download is taken. (What the app does today.)" but also set a sane default time to wait for the prefered releases before fallback (changable in settings)" (2026-11-13) · R280 · STATE: NOT BUILT (the preference runs today; the setting and the wait time do not exist)
- **No editable ranking order in Settings. The order stays: last used, then curated best, then best.** — your pick on the confirm page: "No editable ranking order. The order stays: last used, then curated best, then best." (2026-11-13) · R281 · STATE: PARTLY (as R13)
- **acg.rip comes back only as the source of the Chinese-subbed section, when that section is built. TsukiHime and Torrentio stay dropped.** — your pick on the confirm page: "acg.rip comes back only as the source of the Chinese-subbed section, when that section is built. TsukiHime and Torrentio stay dropped." (2026-11-13) · R282 · STATE: KEPT (nothing to change today; the Chinese-subbed section is not built)
- **A wrong episode is reported from an entry in the right-click menu, which also takes the next download. No button on every row.** — your pick on the confirm page: "An entry in the right-click menu (not a button on every row) that reports it and takes the next download." (2026-11-13) · R283 · STATE: PARTLY (the app's half is on the main line since 13 Nov and was seen in a built app, 12 of 12 checks: "Wrong episode: get another download" in the Library's episode menu and a download's own menu, no button on rows; the download is marked on this install as not that episode, paused and kept, never taken for that episode again, and another one is asked for at once; "Not the wrong episode after all" undoes it. Seen with a planted download, not with a real wrong file; torrents only. Missing: telling the server, which is on the waiting list)
- **The app gets a second source of show data, so it is not useless while AniList is down.** — your pick on the confirm page: "Add a second source of show data in the app." (2026-11-13) · R284 · STATE: NOT BUILT (the app's backup sources were removed on 5 Nov; this brings one back)
- **Searches use the romaji title first, then English; the native (Japanese) title only as a last try, and only when those found nothing.** — your pick on the confirm page: "Romaji first, then English; the native title only as a last try, and only when those found nothing." (2026-11-13) · R285 · STATE: PARTLY (native titles are asked last and only when the earlier searches found nothing acceptable; before romaji come the mapping titles and an English title with a colon. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
- **A resolution you pick by hand in the release window shows only that resolution. Showing other resolutions when too few match, and a curated best at another resolution, apply only to the default view before you pick anything.** — your pick on the confirm page: "A resolution you pick by hand shows only that resolution. The "relax" rule and curated-at-another-resolution apply only to the default view, before you pick anything." (2026-11-13) · R286 · STATE: BROKEN (the app does not tell the server that the resolution was picked by hand; the server relaxes all the same and also adds its own pick at another resolution to a hand-filtered list. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
- **Your preferred resolution is still tried first with 1 or 2 seeders. Low-seeder penalties order downloads within the same resolution.** — your pick on the confirm page: "Your preferred resolution is still tried first with 1 or 2 seeders. Low-seeder penalties order downloads within the same resolution." (2026-11-13) · R287 · STATE: BROKEN (as R119)
- **The head of the list stays last used, then curated best. Variety (kinds of group) applies inside the "best" rows after them.** — your pick on the confirm page: "The head stays last used, then curated best. Variety applies inside the "best" rows after them." (2026-11-13) · R288 · STATE: KEPT (the list opens with the last-used row, then Curated Best, then Best; the variety sections follow. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not seen in a running app.)
- **Dead downloads (zero seeders) go to the Unseeded tab the release window already has, not into a new folded list. A fansub with 1 seeder stays pickable in the main list.** — on the confirm page you picked "Dead downloads go into a folded list at the end; a fansub with 1 seeder stays pickable in the main list." and wrote: "we have an unseeded tab for that" (2026-11-13) · R289 · STATE: KEPT (read in the code on 13 Nov: only a counted 0 seeders is "dead" and those rows are served as their own "Unseeded" list; a row with 1 seeder stays in the main list; not opened in a running app)
- **When you switch Usenet on, its downloads are ranked as equals beside torrents. Usenet is off by default.** — your pick on the confirm page: "When you switch Usenet on, its downloads are ranked as equals beside torrents. Off by default." (2026-11-13) · R290 · STATE: BROKEN for "equals" (with Usenet on, a post is taken only when no torrent was delivered or its seeders could not be counted; a torrent with 3 or more seeders wins outright, and the window lists posts in their own tab); KEPT for "off by default". Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.
- **A new install starts with automatic downloads off until the viewer turns them on. A Watching show then gets a notice, not a download.** — your pick on the confirm page: "Off until the viewer turns it on; a Watching show gets a notice." (2026-11-13) · R291 · STATE: KEPT (rules audit of 12 Nov; not seen in a running app)
- **Everyone gets a seeding limit of 10, new installs included.** — your pick on the confirm page: "Everyone gets a limit of 10." (2026-11-13) · R292 · STATE: KEPT (on the app's main line since 13 Nov 05:53; seen in a built app by the app chat: a new install shows 10, an install holding "no limit" becomes 10 once at its next start, a "no limit" set afterwards stays, a hand-set 3 stays 3. Not run on Android; nobody watched an eleventh download stop sharing; not in an installer yet)
- **"Watch online" is back in the right-click menu as a disabled placeholder. It is meant to open unofficial streams from other websites, which is not built yet.** — on the confirm page you picked "Put it back in the right-click menu, opening the show's official streams (the same as on the show's page)." and wrote: "this would be opening the unoficial streams from other websites but isint implemented yet hence it should be a button placeholder disabled now" (2026-11-13) · R293 · STATE: KEPT (on the app's main line since 13 Nov: a disabled row "Watch online / not available yet" in the show's right-click menu and in the release row's right-click menu, where it sat until 10 Nov; both seen in a built app; pressing it does nothing. A Usenet-only row was not opened)
- **"Stale" downloads (found before, not found in the latest search): first find out whether they are of value to the server. If that cannot be told, they are treated like every other download, without a Stale tag.** — on the confirm page you picked "Keep them, under a plain name: "Not found in the latest search"." and wrote: "maybe we should just add them equally as the rest of the releases like investigate if the stale releases if they are any would be valuable for the server and if that's impossible just make them qeual to normal releeases without stale tag and we will  find out eventually" (2026-11-13) · R294 · STATE: PARTLY (the investigation is done, 13 Nov 06:31, on the server's own data: they ARE of value. 1,123 stale rows are 171 downloads in 1,051 episodes of 139 shows; for 100 episodes of 43 mostly obscure shows a stale row is the only download there is; all but 2 are still on Nyaa and 1,110 have seeders; 20 read by name, none another show. 1,026 of them vanished at one switch of the server's data on 9 Nov, which points at a search gap, not at wrong downloads. Left: list and judge them like every other download without the tag, and find why the search misses them; queued for the server)
- **A site's outage is told apart from a deletion. When a site has deleted a torrent, so do we, and it is not fetched again. One more look after a day only guards against an outage.** — on the confirm page you picked "Asked once more after a day (catches a site's short outage), then never again; a deleted download disappears." and wrote: "we should differentiate the site outage from torrent being deleted "Asked once more after a day (catches a site's short outage), " / So yeah when site deletes torrent so do we and we dont fetch it again" (2026-11-13) · R295 · STATE: NOT BUILT (today a deleted mark is asked again after a day and then every 30 days)
- **The 12-minute give-up stays for a download that is alone.** — your pick on the confirm page: "Keep 12 minutes for a download that is alone." (2026-11-13) · R296 · STATE: KEPT (as R188; not seen with a real lone download)
- **The big Pokémon packs are opened and the right file is served. It is on the open-work list for the matcher and is built when you pick it.** — your pick on the confirm page: "Yes: open the pack and serve the right file. It goes on the open-work list for the matcher; built when you pick it." (2026-11-13) · R297 · STATE: NOT BUILT (built in the parked next matcher version, not shipped)
- **"Never MyAnimeList's official address" covers show data only. Your own MyAnimeList sign-in and list sync keep the official address.** — your pick on the confirm page: "The rule covers show data only. The sign-in and list sync keep the official address." (2026-11-13) · R298 · STATE: KEPT (rules audit of 12 Nov)
- **The original author's glows stay (four were found, not three). Plain highlights are for what we add.** — your pick on the confirm page: "No: leave the original author's glows." (2026-11-13) · R299 · STATE: KEPT (read in the code on 13 Nov: the original author has FOUR pulsing glows, not three: the row Autoplay will take, the donate heart, the bell, and the favourite heart on the big banner and a show's page; all four are left. Nothing we added is a glow: our five are solid keyboard-focus rings and one thin outline)
- **The wait button is named "Download when available".** — your pick on the confirm page: ""Download when available"" (2026-11-13) · R300 · STATE: KEPT (on the app's main line; you have not seen it)
- **"the default should be only trusted shows off" means: the "only trusted" switch is off by default, so an untrusted download may be taken as a last resort.** — on the confirm page you picked "That reading is right." and wrote: "we wer eexpiementing with allowiing the untrusted torrents by default what's up with that can we turn it on?" (2026-11-13) · R301 · STATE: KEPT (rules audit of 12 Nov)
- **Dates follow the day-and-month order of the viewer's Windows setting.** — your pick on the confirm page: "Follow the viewer's Windows setting." (2026-11-13) · R302 · STATE: PARTLY (on the app's main line since 13 Nov: every date we word, the two fixed ones included, follows one order, and on this PC that is month then day, as Windows' language and region say. Measured the same day: the app does NOT read the patterns you set by hand in Windows; Windows here has the short date 2026-11-14 and a 24-hour clock, the app writes 11/14/2026 and 5:30 PM. On the waiting list with the clock and the original author's four date places)
- **Approvals that a chat gave are marked "approved by the coordinator on your behalf", never "by: owner".** — your pick on the confirm page: "Re-mark them "approved by the coordinator on your behalf" so they never read as yours." (2026-11-13) · R303 · STATE: NOT BUILT (77 rows still carry "by: owner")
- **The eight rules whose quote was not found in your own messages are shown to you.** — your pick on the confirm page: "Show me the eight now." (2026-11-13) · R304 · STATE: PROCESS (shown on 13 Nov)
- **The four answers of 12 Nov evening recorded only in summary are right: acg.rip stays out until Chinese-subbed downloads are built, the last-used group is only preferred, no editable ranking order, the missing ready-made lists are made from stored data on rented machines.** — your pick on the confirm page: "All four are right (N2, N4, N5 are also asked above; your answers there win)." (2026-11-13) · R305 · STATE: PROCESS

### The questions of the open-work page

- **Untrusted downloads become allowed by default once two things are done: the fake-name cases stopped on the live server, and the newer app shell with its safety layer in the app.** — your pick on the confirm page: "Yes, allowed by default once both are done." (2026-11-13) · R306 · STATE: NOT BUILT (the fake-name protections are in the parked next matcher version; the default today is "Last resort")
- **An untrusted download does not wait after it is posted before it can be taken automatically.** — your pick on the confirm page: "No wait, nothing else." (2026-11-13) · R307 · STATE: KEPT (no wait exists)
- **Under "Allowed", a trusted download stays ahead of an untrusted one: being too big, or the other one being a pack, does not let the untrusted one pass.** — your pick on the confirm page: "No, the trusted one stays ahead." (2026-11-13) · R308 · STATE: KEPT (under "Allowed" an untrusted row stands no earlier in the size order than the best trusted row, and an untrusted pack counts no more than the best trusted single episode. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
- **Under "Allowed", an untrusted ordinary download does not pass a curated best one, except when the curated one has only 1 or 2 seeders and a healthy download exists.** — your pick on the confirm page: "No; as running today." (2026-11-13) · R309 · STATE: PARTLY (an alive curated download stands before every ordinary one; the exception you ruled is not in the code: a curated best with 1 or 2 seeders is still tried first beside a healthy ordinary download. Read in the code by a helper on 13 Nov; not re-read by the coordinator, not checked on the live server.)
- **A chat may run one real automatic download of a small real release on this PC and watch it to the finished file.** — your pick on the confirm page: "Yes." (2026-11-13) · R310 · STATE: PROCESS (run on 13 Nov at 05:57 by the app chat: one episode, from the app's start to the finished file in 90 seconds with nothing clicked; see the top of part 2 of `04-open-work.md`)
- **Every new matcher version passes the server's full check before it goes live, even when you say "ship now". "Merge fast" still holds for everything else on the server.** — your pick on the confirm page: "Yes, the check first. "Merge fast" still holds for everything else on the server." (2026-11-13) · R311 · STATE: PROCESS
- **The matcher chat's standing order "keep executing on the open issues" is cleared; matcher work resumes only on your pick.** — your pick on the confirm page: "Clear it; the matcher work resumes only on your pick." (2026-11-13) · R312 · STATE: PROCESS
- **The server's machine gets the setting that keeps its processor cores awake.** — on the confirm page you picked "Yes, I will apply it." and wrote: "apply it for me" (2026-11-13) · R313 · STATE: NOT BUILT (a chat is not allowed to change a machine's system settings; the steps are handed to you)
- **A recorded search answer is searched afresh after 7 days.** — your pick on the confirm page: "7 days" (2026-11-13) · R314 · STATE: KEPT (live since 12 Nov)
- **The 434 stored empty answers for episodes that do not exist are removed.** — your pick on the confirm page: "Yes, remove them." (2026-11-13) · R315 · STATE: PARTLY (the removal is in the live code and on by default since 12 Nov evening, read in the code on 13 Nov; it has not run yet: the daily tidy-up last ran before that, and its next run is due about 10:54 on 13 Nov. Left: read that run, and name any removed answer whose episode does exist)
- **A night when no rented machine can be had is left as it is: it is counted, and the next night catches up.** — your pick on the confirm page: "Leave it; such nights are counted, and the next night catches up." (2026-11-13) · R316 · STATE: KEPT (nothing to build)
- **The account name in the server's settings is changed from "a4" to "a5", by a chat.** — on the confirm page you picked "Yes, I will change it." and wrote: "chnage it for me" (2026-11-13) · R317 · STATE: NOT BUILT
- **You delete the server's old direct address outright. The chats then reach the server through the Cloudflare address.** — on the confirm page you picked "Yes, I will close it (sessions then check the server through the Cloudflare address)." and wrote: "i will delete it outright" (2026-11-13) · R318 · STATE: PROCESS (yours to do; not done on 13 Nov 05:20)
- **No money is spent on a signing key or a certificate. Updates are checked by a hash.** — on the confirm page you picked "Later." and wrote: "i wont pay for the signing key use a hash" (2026-11-13) · R319 · STATE: UNCLEAR (what the updater checks today was not re-read on 13 Nov)
- **Watch Together: when the host vanishes, the next person becomes host by itself after 10 seconds.** — your pick on the confirm page: "The next person becomes host by itself after 10 seconds." (2026-11-13) · R320 · STATE: KEPT (as R150)
- **The first release covers Windows and Android; Linux and macOS stay as they are until someone with such a machine can check them.** — your pick on the confirm page: "Windows and Android first; Linux and macOS as they are until someone with such a machine can check them." (2026-11-13) · R321 · STATE: PROCESS
- **Android in the first release comes without automatic downloads; the switch is not offered there.** — your pick on the confirm page: "Without; the switch is not offered on Android." (2026-11-13) · R322 · STATE: KEPT (on the app's main line since 12 Nov; nothing was run on a device)
- **The reason a finished download is not shared is shown on click or press everywhere, like the countdown line.** — your pick on the confirm page: "Shown on click or press everywhere, like the countdown line (your 12 Nov rule: every hover-only text gets click / press / Enter)." (2026-11-13) · R323 · STATE: KEPT (on the app's main line since 13 Nov: a click or Enter on the status word of a finished download shows why it is not shared, on a PC too; seen in a built app. Not seen: that the row itself stays as it is for that click, which a test covers)
- **On Home with large cards, the large cards and the rows of small cards each keep their own size.** — your pick on the confirm page: "No, each kind keeps its size." (2026-11-13) · R324 · STATE: KEPT (read in the code on 13 Nov; measured in a built app on 12 Nov)
- **A file only played from the release window is recorded in the Library too. On the open-work list; built when you pick it.** — your pick on the confirm page: "Yes, on the open list; built when you pick it." (2026-11-13) · R325 · STATE: NOT BUILT
- **The Settings page is redone until reviewers score it highly, as the next piece of work.** — your pick on the confirm page: "Yes, next." (2026-11-13) · R326 · STATE: NOT BUILT
- **A fresh install keeps telling Discord which show and episode is being watched.** — your pick on the confirm page: "Keep full details." (2026-11-13) · R327 · STATE: KEPT (read in the code on 13 Nov: the original author's default)
- **No shared limit for heavy jobs on this PC is built.** — your pick on the confirm page: "No; with one item at a time it no longer matters (the rule "one heavy run at a time" is written down)." (2026-11-13) · R328 · STATE: PROCESS
- **You do the intro/ending detector's review pages of batches 6 and 7 yourself. Of the things owed to you: the Cloudflare 60-second rule is applied, the ten examples of an oversized curated download are produced, the text "Loading downloads…" and the second wording round are shown to you, and the two named episodes are checked to be right.** — on the confirm page you picked "I will do them." and wrote: "this was already answered " (for example "different from the waiting for an airing show right?")." read the messages again becuase you are wrong / i dont know what are you talking to me about " A correction: shrinking the window's style files did not make the app start faster (2,223 ms against 2,240 ms); it was reported to you as a gain. / Decisions taken for you on 11 Nov never put to you in one list: the trust default "Last resort", the not-shared reason as a hover text, the date shown on press where there is no hover; also owed: why one judging job took 117 seconds." / So make sure those are right " Two of your examples were never read on the live server after you were told the refusals were right: Fate/stay night UBW (2014) episode 1 and Gintama. (2017) episode 1." / So apply it " Your yes to letting Cloudflare keep the Home row's file for 60 seconds: no source says it was applied." / So fix it " Ten named examples of "a curated download far too large" were promised before that rule ships, and not shown." / So fix it " You have not been shown "Loading downloads…" and the rows of the second wording round."" (2026-11-13) · R329 · STATE: NOT BUILT (the two episodes were read on the live server on 13 Nov; the other three are open)

## Replaced decisions (history)

Decisions a later decision of yours changed. They are kept for the record; the areas above hold what stands today.

- **Seeders of downloads older than 90 days are refreshed every 30 days; the whole database gets a fresh run monthly.** — "Release age older than 90 days, refresh every 30 days" (2026-11-03; not found in your raw messages) · R21 · STATE: REPLACED by R25 (the refresh by age) and R93 (the rolling 30-day re-judge)
- **The full re-judge runs once a month on rented machines.** — "Daytona monthly" (2026-11-06) · R80 · STATE: REPLACED by R93 (a rolling 30-day window; the rented machines stay)
- **The viewer must click "follow" on a show for its episodes to download automatically.** — "make it so user has to explicitly click to follow this anime and the episodes will be downloaded whenever one exists" (2026-11-11) · R128 · STATE: REPLACED by R128b (Watching and Rewatching stay automatic; the click is only for shows with no download yet, and is not called "Follow")
- **The ranking order is editable in Settings, and a key combination shows what contributed to a result.** — "Implement into settings a editable sorting engine that will make possible to assign different priority to things" (2026-07-27) · R236 · STATE: REPLACED by N5 (your answer of 2026-11-12 as the work log records it: no editable ranking order; your exact words are not in the log) **Ruled 2026-11-13: see R281.**
- **Automatic downloads wait for the last-used group without end, unless a ladder of groups is set; no switch to another group by itself.** — "Wait for it, indefinetly but expose a setting in the options to set priorities for groups … relax the checker and combine with the next group" (2026-08-07) · R268 · STATE: REPLACED by N4 (your "default is good" of 2026-11-12: the group is only preferred) **Ruled 2026-11-13: see R280.**

Parts of rules that changed while the rule itself stands (the rule's own line is in its area):

- The server re-orders the list for each viewer's request (first half of R99, 2026-11-09: "a request with a different priorites should simply rank episodes differently") → the app orders the one complete list (2026-11-12 19:21, now in R-ONCE, R13, R20, R140).
- A note at the app's first start saying it is a fork (built on 2026-11-12) → shown only when Donate is pressed (R151, the same evening).
- "seed only newst edded torrents when limit hit" (second half of R104, 2026-11-10) → the rarest downloads keep being shared (R113, the same day).
- The delay banner shows the weekday and date (part of R92) → "Delayed" plus a countdown only (R98).
- Every change to the finder's rules rebuilds all the data (first form of R9; the wording was the assistant's, your "Yes, switch" of 2026-11-01 approved a full rebuild with each app update) → changes go through the daily re-judge (2026-11-10).
- "expose a check seeders button that will do that and save the new seeders" (first half of R163, 2026-11-01) → the button is removed (R227); the app still sends the counts it has.
- Usenet sites "build this with the default being off" (first form of R41, 2026-11-05) → "turn on" (the same day).
- A hand-written table of episodes per file for four shows (first form of R115, "yes") → the table fills itself (the same day).
- Uncounted downloads "in a separate folded tab" (first form of R52, 2026-10-29) → shown in place as "Seeders unknown".
- Episode titles and feeds served by the server (2026-11-03, "But all pre-computed so all of the clients wont send hunderds of requests"; "Take from the server API - remove") → the app fetches its own (R34) and your feeds are back (R44).
- The "tell it before any run over ~$10" line and the spend warning (the coordinator's, with R88) → gone ("say yes to all", "remove that aleart").
- The Reset group button acting at once (restored on your word of 2026-11-04) → rows never jump (R48, 2026-11-05).

Older words of yours with no rule number that a rule above replaced (from the checklist):

- "automatically auto grab only airing shows from today" (2026-07-20) → R112, R128b.
- "allow only trusted releases ... The non-trusted releases cannot be autograbbed" (2026-07-20) → R32, R130, R67.
- "Trusted should show as first results anyways" (2026-07-20) → R40.
- "make the 2 unmeasured seeds till we manually scrape them by pressing the button" (2026-08-03) → R100, R227.
- "when usenet not configured hide the usenet seraches under a expandable label" (2026-07-20) and Usenet folded until configured (2026-08-10) → R85, R41.
- TsukiHime, Torrentio and Tokyo Toshokan as extra sources (July to August) → R220.
- "Do not skim global nyaa rss at all" (2026-07-27) → R159.
- "can we implement rules for these in whatever way even if explicit for given media" (2026-08-13) and "make a hardcoded exepction especially for that case" (2026-08-10) → R214, R115, R191.
- "AutoGrab should pick the best release so best release should be the first results" (2026-08-02) → R211.
- "null seeders should be counted normally" (2026-08-06) → R100, R213.
- "autograb should still discard series that are not in the size categories" (2026-08-10) and "Fallback to smallest oversize" (2026-10-08) → R210, R56.
- "order should be last played > seadex > prefered group but everything gated with resolution" (2026-08-02) → R118, R119.
- "Shows downloaded from animetosho are conisdered trusted" (2026-10-10) → R32.
- Spend caps of $10 / $30 (October) → R88.
- "Push at milestones" (2026-10-08) → R60.
- More information labels on rows (2026-08-10) → R47, R170.
- "trusted releases keep their extras" → R139.

---

## Decisions that contradict each other or are unclear

You ruled on all 27 on 2026-11-13; each point below ends with the number of your ruling in section 13. The text of each point is kept as it stood before you ruled.

### Pairs that cannot both hold

1. **A curated download that is over the size preference, in automatic downloads.** R66 "Best first" and R118 "curated should win or otherwise the native resolution should win if its an upscale" against R239 "it still takes the huge releases as the best match (it shouldn't even if it's seadex) till user preference says otherwise". Your words of 2026-11-12 (N3) settle the main case: "it should not be exlucded outyright and shown in a quite hig hspot but also not downaloded automatically". Still open: R210 says of an oversized download "yes if there are no other options". When the oversized curated download is the only one, is it taken automatically or not? **→ Ruled: R279.**
2. **Automatic downloads and the last-used group.** R268 "Wait for it, indefinetly but expose a setting in the options to set priorities for groups …" and "no fallback of autograb on it's own" against R56 (stay with the group first, but never wait on a failed source). The work log records your answer of 2026-11-12 as "default is good" (N4). Three words: please confirm that the group is only preferred. **→ Ruled: R280.**
3. **An editable ranking order.** R236 "Implement into settings a editable sorting engine that will make possible to assign different priority to things" against R13 "maybe the sort menu is useless entirely" and R108 (cut superficial settings). The work log says you answered "no editable ranking order" on 2026-11-12 (N5), without your exact words. **→ Ruled: R281.**
4. **Chinese sources.** R247 "okay so remove acg.rip from the app wholesale" and R220 "so drop tsukihime and torrentio" against R114 "every little win on an obscure show is a plus" and R133 (Chinese-subbed downloads wanted). The work log says acg.rip stays out until Chinese-subbed downloads are built (N2), without your exact words; TsukiHime and Torrentio were not addressed. **→ Ruled: R282.**
5. **A "Wrong episode?" button.** R270 (a button on a download that replaces it) against R185 "so that should never happen becuaseour server chooses for everything right?". **→ Ruled: R283.**
6. **A second source of show data during an AniList outage.** R271 "Introduce a second source of metadata to not have a useless app while anilist is down" against R75 "yeah whole backup down, but this is for acquiring releases only no? …". **→ Ruled: R284.**
7. **Searching by the Japanese title.** R248 "never try japanese name try romaji first than english" against R103, under which native-title searches were added for obscure shows. **→ Ruled: R285.**
8. **Resolution in the release window.** R233 "if userselected 1080p from the dropdown on the search modal only those results will be displayed same for 720p 480p etc" against R261 "relax and show all resolutions" when too few rows match, and against R118 (curated best shows even at another resolution). **→ Ruled: R286.**
9. **Seeders against the preferred resolution.** R231 "... INCLUDE PENALTIES FOR LOW SEEDS SO A rELEASE CAN BE FLAGGED AS bEST BUT STILL NOT SHOW UP ON THE TOP BECUASE OF lOW SEED COUNT" against R119 "still try to download the prefered resolution" with 1 or 2 seeders. The checklist reads R119 as limiting R231; you have not said so. **→ Ruled: R287.**
10. **The order of the list against variety.** R13 "it should be still Last used > Curated Best > Best anyways" against R169 "it should contain also diversity like ASW for small re-encodes … and other groups" and R260 (the head of the list by kinds of group). The checklist notes that no message of yours reconciles them. **→ Ruled: R288.**
11. **Dead downloads.** R231 "but show dead torrents WITH ZERO SEEDS AT tHE eND OF THE LIST DESPITE EVERYTHING" against R263 "Keep only alive torrents and fold dead in a separate list ...". **→ Ruled: R289.**
12. **Usenet's place.** R249 "treat usenet downloads as alternative to torrents not as a last resort" against R219, where Usenet counts "yes if there no other options". **→ Ruled: R290.**
13. **Always waiting for episodes against automatic downloads being off on a new install.** R112 "that should like be the default always you should always search for new episodes etc" against the coordinator's decision that a new install starts with automatic downloads off, so a Watching show gets a notice, not a download (noted by the audit under R128b). **→ Ruled: R291.**
14. **Seeding limit.** R104 "make no seeding limit by default and just seed only newst edded torrents when limit hit" against R120 "change / And seeding limit to 10". The checklist reads R120 as for existing installs only and keeps "no limit" for new ones; that reading is the coordinator's. **→ Ruled: R292.**
15. **"Watch online".** R49 (the audit quotes your "watch online should also be in the context menu") against R108's settings cut, under which it was removed. **→ Ruled: R293.**

### Questions of yours with no answer on record

16. **Stale.** R22: "so like maybe we should redefine what stale means or get rid of it entirely" (2026-11-07). No later word of yours approves the meaning used today ("not found again"). **→ Ruled: R294.**
17. **Re-checking deletion marks.** R193: "so do that" (2026-11-11) against "a deleted torrent should like disappear becuas eit no longer there so what we are checking really?" and "so like isint this wasted calls" (2026-11-12). **→ Ruled: R295.**
18. **The 12-minute give-up.** R188: "isint 12 minutes too much" (2026-11-12). **→ Ruled: R296.**
19. **The Pokémon packs.** R194: "is it really wrongly refusing? we cant just ding into this pack and show the right episode?" The first fix gained nothing. **→ Ruled: R297.**

### Rules whose meaning needs your reading

20. **MyAnimeList's official address.** R35 "6 no still use mal the unofficial route do not switch to api still scrape do not turn off": the app follows this for show data, but your own MyAnimeList sign-in and list (from the original app) use the official address. Does the rule cover that? **→ Ruled: R298.**
21. **Plain highlights and the original app's glows.** R6 "prefer just plain highlights": three glows come from the original author's design. Covered or not? **→ Ruled: R299.**
22. **The name of the wait button.** R128b says it is not "Follow"; R184 has your "maybe something like queue download or something that would actually fit". It was built as "Download when available" and you have not seen it. **→ Ruled: R300.**
23. **"the default should be only trusted shows off"** (R130). Read as: the "only trusted" switch is off by default, so untrusted downloads may be taken as a last resort. Confirm. **→ Ruled: R301.**
24. **Day first or the system's order in dates** (with R123): asked, not answered. **→ Ruled: R302.**
25. **Approvals stamped as yours.** Under R1 the audit found 77 comparison rows passing on an approval marked "by: owner" that rests on your 11-06 delegation ("Can you read and approve them for me…"), used for a version made on 11-12. **→ Ruled: R303.**
26. **Rules that rest on a relay.** For R21, R38 (one of its three answers), R39, R59, R62 (its "okay than do it"), R91, R98 and the pop-up half of R99 the checklist's quote was not found in your raw messages. **→ Ruled: R304.**
27. **Four evening answers recorded only in summary.** N2, N4, N5 and N6 come from the work log of 2026-11-12, which gives few or none of your exact words. **→ Ruled: R305.**
