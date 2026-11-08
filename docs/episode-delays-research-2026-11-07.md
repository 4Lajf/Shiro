# Showing delays for every anime: sources and a design (research, 2026-11-07)

Owner's request (2026-11-07, verbatim): "Now invesitgate in a side chat if we can possibly do something to also show delays for anime
like coming at all (and that would include subs that naturally would come later) consinder searching internet for databases or other
solutions or just bespoke mechanisms."

Research only: the app is unchanged. All measurements were taken on 2026-11-07 between 00:45 and 01:15 UTC (02:15 local). The scripts and raw data are
in the session scratchpad (paths at the end), not in the repo.

## What the app does today

`common/modules/seasonal/delayNoticeCore.js` (master d32e60b4) shows "Delayed until …" / "Delayed indefinitely" on a seasonal poster,
read from RockinChaos/AniSchedule's `dub-schedule.json`. Only that dub feed carries delay fields (`delayedFrom`, `delayedUntil`,
`delayedIndefinitely`, `delayedText`), copied from animeschedule.net's `timetables/dub`. The sub feed (`sub-schedule.json`) is
AniList's `airingSchedule` with no delay field. Since 2026-11-06 the banner shows only to viewers who prefer dubs.

Measured in today's dub feed (54 rows): 8 rows carry a current or announced delay (6 current, 2 upcoming). 4 of those 8 (Ao no Hako S2, #Zombie Sagashitemasu,
PSYREN, Yuki-onna) are Japanese broadcast breaks that the dub follows; a sub-only viewer sees nothing for them today.

## 1. Sources

| Source | Covers | How a delay shows | Access | Measured reliability |
|---|---|---|---|---|
| **AniList** `airingSchedule` / `nextAiringEpisode` (Shiru already reads it) | Every airing show AniList lists (JP, CN, KR) | No flag. AniList moves the next episode's `airingAt`; the gap to the previous episode becomes ~14 days instead of 7 | Public GraphQL, no key; limit currently 30 req/min (`X-RateLimit-Limit: 30` today) | Of 9 Japanese break weeks Syoboi lists for shows AniList also has, AniList shows **7**. It missed 2 (Pop Pap Polters, Koupen-chan; both TV Asahi Sunday morning), and for those its episode numbers are now one week ahead (it says Pop Pap Polters ep 5 aired 11/01; Syoboi: no broadcast 11/01, ep 5 on 11/08). It also does not show 30-40 min late starts (Kusuriya S3 on NTV 10/30 23:40, 11/06 23:30) |
| **Syoboi Calendar** (cal.syoboi.jp) | Japanese TV and major Japanese streaming slots, per channel | Explicit: the episode before the break carries `ProgComment` "!11/1は放送休止" ("no broadcast on 11/1"); a recap/special in the slot appears as a program with no episode number; late starts appear as the real start time | Public `db.php` (XML) and `json`, no key; at most 5,000 programs per call (one week ≈ 525-779 programs); no published rate limit | Every break checked agreed with the shows' own later dates. 22 titles announced a break between 10/01 and 11/21 (many are kids' shows and reruns). Japanese titles only: no CN/KR donghua, no Western simulcast times |
| **arm** (github.com/kawaiioverflow/arm, updated 2026-10-21) | ID map AniList ↔ MAL ↔ Annict ↔ Syoboi | n/a (joins AniList to Syoboi) | Public JSON (2 MB) | Syoboi id for 96 of 248 airing Japanese shows in AniList's top 300; 9 of the 10 break shows checked (missing: Pop Pap Polters). Native-title matching finds most of the rest |
| **animeschedule.net** | Raw, sub (official stream) and dub times per episode, with delay notes | Per episode `delayedFrom` / `delayedUntil` / `delayedIndefinitely` / `delayedText` for each air type; the show page says "Episode 5 has been delayed by a week" | API v3 needs an application token from an account (none created here). Without one: `401 Unauthorized. Use private endpoint.` Terms: credit link in the app, ask before commercial use, no AI training | The only source found that states sub and dub delays. Its dub data is what Shiru already shows. `timetables/sub` exists (401 without a token, not 404) and timetable rows carry an `airType` (AniSchedule's `dub-schedule.js` filters `airType !== 'dub'`); whether its sub rows carry the delay fields is **not verified** (needs a token) |
| **AniSchedule** (RockinChaos) | Dub delays (from animeschedule.net) + AniList sub times | Dub only | Public GitHub raw files; a `raw/v2/dub-schedule.json` exists next to the v1 file Shiru reads | As above; the v1 file also keeps old delay windows without `delayedText` |
| **LiveChart.me** | Raw and streaming times | The schedule shows the moved date only (Ao no Hako S2 EP5 on 11/08); the schedule page has no delay wording | No public API; HTML and an episodes RSS feed | Usable to look at, not to build on |
| **MyAnimeList** | Weekly slot only ("Sundays at 16:30 (JST)" for Ao no Hako S2) | None | Page / official API needs a client id | No per-episode data |
| **SubsPlease schedule** (`subsplease.org/api/?f=schedule`) | SubsPlease's shows, weekly time | None: PSYREN is listed on Monday 14:30 in its break week | Public JSON | A fixed weekly slot, not a schedule |
| **Crunchyroll simulcast calendar** | CR simulcasts | — | `crunchyroll.com/simulcastcalendar` now redirects to `/simulcasts` (a season list with no dates) | Not usable |
| **Anime Tosho NEW** (feed.animetosho.net, Torznab) | Every release seen on Nyaa and others, with its upload time | n/a: history, not a schedule | Public, no key (`t=tvsearch&malid=&ep=`) | Used below for section 2 |

### The break weeks measured

Shows on a break this week (AniList's next episode 14 days after the last one), checked against Syoboi:

| Show | Last episode | Next episode | Syoboi | AniSchedule dub feed |
|---|---|---|---|---|
| Ao no Hako Season 2 | ep 4, 10/25 | ep 5, 11/08 | "!11/1は放送休止" | delayed 11/01 → 11/08 |
| PSYREN | ep 4, 10/26 | ep 5, 11/09 | slot 11/02 with no episode, official X post linked | delayed 11/16 → 11/23 (the dub runs two weeks behind) |
| #Zombie Sagashitemasu | ep 5, 10/31 | ep 6, 11/14 | "!11/7は放送休止" | "Delayed" 11/07 → 11/14 |
| Yuki-onna (Hitozukiai ga Nigate na…) | ep 4, 10/25 | ep 5, 11/08 | slot 11/02 with no episode | delayed 11/01 → 11/08 |
| Meitantei Precure! | ep 39, 10/25 | ep 40, 11/08 | "!11/1は放送休止" | — |
| Mouse Cursor… (past) | ep 3, 10/18 | ep 4, 11/01 | 10/26 slot is a commentary special | — |
| Uchi no Otouto-domo… (past) | ep 12, 09/18 | ep 13, 10/02 | 09/26 slot has no episode | — |
| Pop Pap Polters | AniList: ep 5 on 11/01 | — | "!11/1は放送休止", ep 5 on 11/08 | — |
| Koupen-chan | AniList: ep 83 on 11/01 | — | "!11/1は放送休止", ep 83 on 11/08 | — |

Dates are AniList's (UTC); a late-night Japanese slot is a day later in JST. The last two rows are AniList misses: today the app counts
down to the wrong episode for them.

Of the 22 titles with a Syoboi break note between 10/01 and 11/21, only 7 are currently airing anime (Syoboi category 1). The rest are
reruns (7), tokusatsu (5) and other programmes (3), which a reader must filter out. One more AniList gap: Chibi Godzilla no Gyakushuu
S3 (Syoboi: breaks 10/11, 10/25, 11/08) has no AniList air times after March.

## 2. Late subs, from release history

No schedule lists fansub or official-stream delays for every show, so this part comes from history. Measured with Anime Tosho NEW's
public feed (every release's upload time, looked up by MAL id) on the last 6 aired episodes of the 90 most popular weekly airing shows on
AniList (477 episodes):

- Lookup coverage: Anime Tosho's MAL-id lookup returned nothing for 39 of the 90 shows, including shows with plenty of releases
  (Tensei Shitara Ken Deshita S2 ep 3: VARYG and others found by name, none by MAL id; also PSYREN, Tougen Anki, Sasaki to Pii-chan S2).
  An outside lookup is too patchy. The history has to come from Shiru's own matching, i.e. the release index (section 3).
- Where releases were found (254 episodes): the first release came **within 3 hours of broadcast for 244 (96%)**; median 0.5 h,
  p90 1.5 h. 7 came before the listed air time (early streams), 1 in 3-7 days, 1 after more than 7 days.
- **Later than usual**, judged against the same show's other episodes (late = no release by the show's usual time + 12 h and twice
  the usual): 2 of 249 episodes. Both checked by hand, both real:
  - Magical Explorer ep 1: aired 09/26, first release 10/03 16:31 together with ep 2 (Crunchyroll held ep 1 back a week); usual 1.5 h.
  - Spare Me, Great Lord! S3 ep 3 (CN): aired 10/03, first release 10/08 (Gecko, WeTV); usual 0.1 h.
  Neither is in any schedule source checked, and the raw broadcast was on time for both.
- **Subs that normally come later** are a matter of the group more than the show. No show in the sample had a usual first-release
  time over a day, but several groups always arrive days later (median hours after broadcast, over the same 477 episodes):

  | Group | Episodes | Median | 90th percentile | Within median + 12 h |
  |---|---|---|---|---|
  | SubsPlease | 171 | 1.0 h | 1.9 h | 99% |
  | Erai-raws | 222 | 1.0 h | 3.6 h | 97% |
  | ToonsHub | 247 | 0.6 h | 1.6 h | 99% |
  | Judas | 151 | 2.5 h | 10.3 h | 91% |
  | DKB | 134 | 4.1 h | 10.9 h | 93% |
  | Feibanyama | 23 | 1.9 d | 9.5 d | 52% |
  | FrixySubs | 33 | 4.0 d | 10.8 d | 55% |
  | Anime Time | 18 | 6.3 d | 14.3 d | 50% |
  | Yameii | 60 | 14.0 d | 14.1 d | 97% |

  So a viewer who follows Yameii (AutoGrab keeps the same group line, owner 2026-11-01) gets every episode about two weeks after
  broadcast. That is that group's normal, not a delay. The "later than usual" rule must use the usual time of the group the viewer
  follows when there is one, and the show's first release otherwise.

The release index cannot give this today, for two reasons:

- Its pool files carry no upload time, and its id file lists only the releases it serves.
- The live server still serves build `pipeline-20261105-e2e96e4` (built 2026-11-05 05:24Z). That build is older than owner rule N3
  (2026-11-05, "Yes, server too": a copy whose Nyaa listing can't be checked is still taken). Re-read live at 01:31Z, the 108 airing
  shows had 568 judged episodes, and 406 of them listed no release:

  | Why empty | Episodes | What it is |
  |---|---|---|
  | `existence_unconfirmed` | 256 | All aired before that build. The pre-N3 refusal, e.g. Kusuriya S3 ep 1, where Erai-raws was found. Fixed on index master (b6be385). The held-copy replay delivered 775 of 775 such episodes on master (3028971). Clears with the next rebuild (pin batch 5) |
  | `wrong_episode` | 100 | 19 shows, mostly Chinese donghua and kids' shows (Jueshi Zhan Hun 2: 17, Guangyin Zhi Wai 2: 13, Odekake Kozame S2: 12). Not hand-checked |
  | `released_before_target_aired` | 19 | Mostly Mu Shen Ji 4 (9) and JoJo SBR (3, a Netflix release ahead of the TV date) |
  | `wrong_season` / `no_match` / `no_seeders` | 16 / 14 / 1 | Mostly Yi Nian Yongheng 4 (12) |

  Episodes that aired after that build, which the server judged with current code: 14 of 22 served, 0 `existence_unconfirmed`.

## 3. Recommendation

Three signals, each for what it is good at, and no new account needed for the first two.

**A. Broadcast breaks, for every viewer (raw, and so subs and dubs that follow it).** Read AniList's `airingSchedule`, which the app
already loads: when the next episode is more than ~8.5 days after the previous one on a weekly show, the week in between is a break.
Correct it with Syoboi Calendar for Japanese TV: a "放送休止" note or a slot with no episode number confirms a break, and Syoboi's
episode dates replace AniList's when they differ (this fixes the Pop Pap Polters / Koupen-chan case, where AniList is a week ahead).
Join the two with the arm ID map, falling back to the Japanese title. Syoboi is fetched by the app, one week of programs per request
(owner 2026-11-04: the app fetches its own metadata; the server does release search only).

**B. Late subs, for every viewer, from history.** "Late" means: the episode aired, and no release has appeared although this show's
releases normally appear within its usual lag. The usual lag is the median of the show's own recent episodes, so a show whose subs
normally take two days or a week is never called late for taking two days or a week (this answers "subs that naturally would come
later"). Thresholds from section 2. The history comes from the release index, which already stores every release's upload time:
it needs a small route (or a field in the id file) giving, per episode, the first upload time of every release Shiru's pipeline
matched to the episode, accepted or not, with its group. That is release-search data, so it stays within the server's job. The
served id file cannot do it today (section 2).

**C. Dub delays, for dub viewers only.** Keep today's AniSchedule dub banner as it is.

**animeschedule.net** would add official-stream (sub) delays, but only with an application token from an account, a credit link in the
app, and permission for commercial use. That is the owner's call; it is not needed for A and B.

### What the banner says (plain words, no source names)

| Case | Banner | Who sees it |
|---|---|---|
| Break week (A) | "No episode this week · Episode 5 on Sun, Nov 8" | everyone |
| Late start on TV (A, Syoboi time 30+ min later) | nothing on the poster; the countdown simply uses the later time | everyone |
| Sub later than usual (B) | "Episode 5 is later than usual" | sub viewers |
| Sub normally late (B, usual lag over a day) | no banner; the countdown line says "Usually out 2 days after airing" instead of "out for …" | sub viewers |
| Dub delayed (C) | "Dub delayed until Nov 14" / "Dub on hold" | dub viewers |
| Show suspended with no date (AniList `nextAiringEpisode` empty while RELEASING, or Syoboi has no future slot) | "Next episode date not announced" | everyone |

### Build plan (rough)

1. App, `common/modules/seasonal/`: a `breakWeek(media)` helper over the AniList nodes the app already has; unit test with the 9
   measured cases above (7 AniList-only hits, 2 that need Syoboi). Small.
2. App: Syoboi reader (one `db.php?Command=ProgLookup&Range=` call per week, cached a few hours) plus the arm map (2 MB, refreshed
   weekly); merge into the break decision. Medium. Selftest on the saved XML from this research.
3. Index: per-episode first-upload time in the id file (or `/anime/anilist/{id}/timeline.json`) for airing shows. Small, but goes
   through the index's own gate and the coordinator.
4. App: the "later than usual" rule over that timeline. Usual time = median over the show's last 4-6 episodes, for the group the
   viewer follows if any, else the first release. Late = nothing by usual + 12 h, and at least twice the usual. On this sample that
   flags 2 of 249 episodes, both real. Not shown in a break week (A wins). Small. Selftest on the two real cases plus a Yameii show
   (must stay quiet at day 10).
5. Banner wording and priority in `delayNoticeCore.js` (break > dub delay for dub viewers > late sub), owner UI rules checked.

Open question for the owner: create an animeschedule.net application token (credit link in the app) to also catch official-stream
delays that are not broadcast breaks? Not needed for steps 1-5. Answered 2026-11-07: "Yes, I'll make one" (checker:
`.local/scripts/animeschedule-delay-check.py`, reads `D:/Projekty/Shiru/.local/animeschedule-token.txt`).

## 4. Build decisions (2026-11-07, made in the session under the owner's "answer all questions yourself but write them down")

Steps 1-2 (broadcast breaks) are on Shiru branch `claude/delay-breaks` (coordinator 2026-11-07: steps 1-2 first, app only). Steps 3-5
(late subs) wait on Shiru `claude/delay-banner-all` and index `claude/episode-arrivals` until 1-2 are checked. Each decision, why:

1. **Banner wording.** Break with a known episode: "Ep 5 delayed a week · Sun, Nov 8". Break without one: "Next episode delayed a week ·
   Sun, Nov 8". What is late, by how much (from its usual slot), and the new day (coordinator for the owner: "The banner says plainly what
   is late and by how much"). One short line, true both before and during the skipped week. Late subs (steps 3-5): "Ep 5 later than
   usual". Dub banners unchanged ("Delayed until …").
2. **Who sees what.** Breaks: everyone. Late subs: viewers who do not prefer dubs. Dub delays: dub viewers only (as since 2026-11-06).
   Order: break, then late subs, then dub delay. Why: a broadcast break moves the sub and the dub too.
3. **When a break shows.** From 6 hours after the previous episode aired until the delayed one airs. Why: the episode just out keeps its
   own moment; the viewer learns of the break a week ahead.
4. **Syoboi's first-run channel** is the channel that airs each episode first (only episodes several channels air are compared), not the
   one listing most episodes. Why: ABEMA's Conan channel lists more and skips days NTV airs (a false banner found in the live check).
5. **Syoboi break days** are a "no broadcast on M/D" note (ignored when an episode airs that day anyway) or two consecutive episodes
   12-16 days apart. A programme without a number in the slot is not a break on its own. Why: specials air beside normal weeks (Yasei no
   Last Boss S2, Odekake Kozame S2 gave false banners under the first rule).
6. **Long runners.** AniList returns at most 25 air times a show, the oldest first (checked 2026-11-07: perPage 25/50/100/1000 all give
   25), so for a show with more episodes the recent weeks are missing. There the banner comes from Syoboi alone, without an episode
   number ("Week off · …"). Not changed: the app's AniList query (a second AniList request per show costs rate limit, 30/min today).
7. **Syoboi ids** come from the arm list only. Why: of 152 airing Japanese entries without an arm id, an exact Japanese-title search on
   Syoboi found 1 (the rest are web-only, OVA, specials, not on TV).
8. **Syoboi window**: 21 days back, 16 ahead. Why: the "no broadcast" note sits on the episode before the break (Koupen-chan's 11/1 note
   is on 10/25's programme; a 10-day window missed it).
9. **"Later than usual"**: usual = median of the show's last six aired episodes with a release (at least three), the viewer's group's
   when that group has three; late = nothing after max(usual + 12 h, twice the usual), and only when the index judged the episode after
   that long. Why: a show or group whose subs normally take days (Yameii ~14 days) is measured against its own days. Replayed on 477
   recorded episodes: 0 flags in 414 looks; the two real late cases of the research were each in a show's first three episodes, where
   the rule cannot know "usual" yet.
10. **The index publishes `answer.arrivals`** (`{ at, first, byGroup }`) per episode, from the pool rows the pick did not refuse and their
    listing dates. Why: the app needs history; the served release list misses refused episodes. Answers judged before the field have none,
    so the banner starts working as episodes are re-judged (the airing lane, the next rebuild).
11. **Not built at first** (the first two built later the same day, decisions 17-18; the third explained in 19): "Usually out 2 days after airing" on the countdown line (no show in the sample had a usual wait over a day; it is a
    per-group matter and the late rule already accounts for it); "Next episode date not announced" for airing shows without a next date
    (22 of 134 weekly airing shows lack one in AniList, mostly just not entered: too many false notices); TV start-time shifts of 30-40
    minutes (Kusuriya S3) are not shown.

## 5. Groups that rip streams on a steady clock (owner 2026-11-07, later the same day)

Owner: "groups that rip streaming like erai-raws, subsplease, asw … find every group and does it release episodes consistently pointing
to the presence of an automated scripts - then you can approximate the delay between the japan/streaming release and the subs appearing".

Measured on the same 477 recorded episodes (Anime Tosho upload times, last six aired episodes of 90 weekly airing shows; groups with 10+
episodes). "Steady" = for a show where the group has 3+ episodes, its time after broadcast varies by under an hour week to week.

| Group | Episodes | Shows | Median after broadcast | 90th percentile | Steady shows | Typical drift | Verdict |
|---|---|---|---|---|---|---|---|
| ToonsHub | 247 | 49 | 0.6 h | 1.6 h | 45 of 48 | 1 min | automated |
| SubsPlease | 171 | 34 | 1.0 h | 1.9 h | 33 of 34 | 1 min | automated |
| AnoZu | 173 | 34 | 1.1 h | 1.9 h | 33 of 34 | 2 min | automated |
| Erai-raws | 222 | 45 | 1.0 h | 3.6 h | 32 of 43 | 2 min | automated |
| ASW | 171 | 34 | 1.9 h | 3.3 h | 33 of 34 | 10 min | automated (re-encodes SubsPlease) |
| Gecko | 33 | 7 | 1.8 h | 13.9 h | 5 of 6 | 16 min | automated (Chinese streams) |
| VARYG | 173 | 45 | 1.1 h | 3.5 h | 24 of 35 | 20 min | mostly; left out (under 70%) |
| Onalrie | 215 | 44 | 2.0 h | 8.1 h | 27 of 42 | 46 min | left out |
| Judas, DKB | 151, 134 | 30, 26 | 2.5 h, 4.1 h | ~10 h | 9 of 29, 9 of 26 | ~2 h | re-encoders, wander by hours |
| Yameii | 60 | 16 | 14.0 days | 14.1 days | 6 of 14 | 73 min | steady, but two weeks late by design |
| FrixySubs, Feibanyama, Anime Time, TSPlease, Unfucked, Doomdos | 18-81 | 4-20 | 1.7 h to 6 days | days | 0-4 | days | human fansubs |

What it gives: a steady group's time on the previous episode is that show's stream time, so one earlier episode is enough to know when
the subs are due (the old rule needed three). Built on Shiru `claude/late-subs-groups` (on master f3dda70b): late = nothing at all 6 h
after that time (the viewer's own group when it is one of the steady ones); a stream that ran ahead of TV once (Tokyo Revengers ep 1,
9.5 h early) does not move the due time before broadcast; shows without a steady group keep the old rule (decision 9). Banner: "Ep 5 subs
14 hours late" (hours up to two days, then days or weeks).

Replayed with the app's own code on the 477 episodes, checked 6 h, 12 h, 1 day, 2 days and 7 days after each broadcast: 0 banners in
2,385 looks. With each episode's releases removed, it fires on all 201 episodes it can judge (a steady group on the previous episode),
from 12 h on. The two real late cases of section 2 stay out of reach: Spare Me S3 ep 3's previous episode itself came 304 h late (no
stream time known), and Magical Explorer ep 1 has no earlier episode.

Episode 1: SubsPlease publishes its weekly release schedule (`subsplease.org/api/?f=schedule&tz=UTC`, public; 56 shows on 2026-11-07,
Magical Explorer listed Saturday 16:30). It would tell when an episode 1 is due, but its titles are SubsPlease's own: 31 of 56 match an
AniList title exactly. Not built (decision 12).

Decisions (made under the owner's "answer all questions yourself but write them down"):

12. **Episode 1 from the SubsPlease schedule: not built now.** Why: a wrong title match shows a false banner on another show, and only 31
    of 56 match exactly. Revisit with a title map from the index's own SubsPlease releases (their file names carry SubsPlease's title).
13. **Steady groups are a fixed list in the app** (`STEADY_GROUPS`), from this measurement, not learned per viewer. Why: one earlier
    episode cannot show steadiness by itself; the list is re-measured with the same script when a group changes.
14. **Late subs replace "later than usual" wording** with what and how much: "Ep 5 subs 14 hours late" (same owner rule as the break
    banner).
15. **Syoboi through a proxy, for checks only.** Owner 2026-11-07 (asked twice): "use proxies to read syoboi". Syoboi had blocked this
    computer after the research's ~200 requests in an hour (429, retry-after 55,417 s). Checks now read it through the owner's Decodo
    proxy: three requests (one show, then all 97 airing shows with a Syoboi id in one batched call), and the test copy of the app through
    a local relay that only lets cal.syoboi.jp through. The app itself does not use a proxy: each viewer asks from their own address,
    once per 3 hours, far below the limit.
16. **Delays of several weeks** (owner: "What if a show is delayed more than a week"). A Syoboi gap of 2-8 weeks between two episodes
    marks every skipped weekly slot. The banner shows through the whole gap, counted from the first missed slot ("Ep 7 delayed 2 weeks").
    From 8 weeks the banner says months. More than 8 weeks between two episodes is a planned split, not a delay, so no banner. With no
    date at all, decision 17 applies.
17. **"Next episode date not announced"** (owner: build it; it was not built before because AniList alone misleads). Shown only when a
    source proves the stop:
    - Syoboi's first-run channel aired its last episode 8+ days ago and lists none ahead.
    - Shows without Syoboi: AniList's weekly schedule stopped 8-60 days ago, episodes are left, and no next date is listed.

    Measured on all 305 airing AniList entries with Syoboi read live (2026-11-07 14:5xZ): 180 have no next date, but 0 proven stops
    today. The AniList-only rule without the 60-day cap would have hit 6 entries, all abandoned for 48 to 2,245 days.
18. **"Episode 5 subs usually 2 days after airing"** (owner: build it). The countdown line says this instead of "out for 3h". It shows
    for a sub viewer whose show, or followed group, usually takes 12 h or more, until the release appears. Replayed on the 477 recorded
    episodes: it never shows on a show's fastest release (a steady group is always there). For followers of slow groups it shows, e.g.
    Yameii "2 weeks", FrixySubs "3 days", Feibanyama "31 hours" (33 groups).
19. **TV start times shifted by 30-40 minutes are not shown** (owner asked why). Kusuriya S3's TV slot started 30-40 minutes
    later than AniList's time on some weeks of the research (Syoboi records the real start, `StOffset`; the cause is not recorded). Not shown as a banner, because it is not a delay a
    viewer acts on: the episode still comes out the same evening, and a one-line banner for half an hour would sit beside real week-long
    breaks and cheapen them. The countdown still uses AniList's time, so it can be off by those minutes.

Checked on live data 2026-11-07 14:5xZ: the branch's notices on all 305 airing shows equal master's 7 (all one-week breaks). Among them,
Tensei Goblin: "Ep 7 delayed a week · Mon, Nov 16" from Syoboi. Its first-run channel (one week ahead of TV) skips 11/9; AniList still
lists ep 7 on 11/9.

20. **One short wording for every banner** (owner 2026-11-07: "unify and compress the label like show delay days"). Every banner now
    reads what · how late · new day, in the units the countdown already uses ("in 1d 21h"):

    | Case | Banner |
    |---|---|
    | Break | "Ep 5 · 7d late · Sun, Nov 8"; "Next ep · 7d late · …" when the episode number is unknown |
    | Late subs | "Ep 5 subs · 14h late" |
    | Dub | "Ep 5 dub · 19d late · Fri, Nov 20"; "Ep 3 dub · on hold" |
    | No date | "Ep 7 · no date yet" |
    | Hiatus | "Ep 7 · on hiatus" |

    The usual-wait line becomes "Episode 5 subs usually 2d after airing". How late is given in hours under 2 days, in days under 8
    weeks, then in months.
21. **Postponed by months** (owner: "What if anime is delayed like 3months to next season"):
    - With a next date, the banner counts it ("Ep 9 · 3 months late · Mon, Jan 4") and stays until that episode airs.
    - AniList marking the show as on hiatus is the proof: "Ep 7 · on hiatus" for as long as it lasts (no 60-day limit). On 2026-11-07
      AniList had no anime on hiatus.
    - With neither, "no date yet" shows from 8 to 60 days after the last episode.

    Five airing AniList entries had their next episode 2-7 months after the previous one. All five are irregular OVAs (not weekly), so
    none gets a banner.
22. **animeschedule.net, measured with the owner's token** (2026-11-07 23:0xZ, weeks 45-46). Its timetables carry delay dates for raw
    TV, the official sub stream and dubs. Of its 15 current delays, the 4 official-stream ones (Ao no Hako, PSYREN, #Zombie, Hitozukiai)
    are already shown from AniList, and so are its weekly TV ones. It alone knew 2:
    - Chiikawa: TV delayed since 10/5 with no end date. Syoboi lists only an online rerun.
    - Wanmei Shijie 7: a Chinese show, delayed until 12/31.

    Its keyless per-show page says `status: "Delayed"` but gives no dates.
23. **The token is not put in the app.** animeschedule.net's API terms: "Keep application secrets and tokens out of public code and
    repositories", and Shiru's code is public. Kept gitignored for checks. Using it for every viewer needs either the release server
    to serve a small delay list (the owner limited the server to release search on 2026-11-04) or a keyless per-show lookup without
    dates. That choice is the owner's.
24. **Owner 2026-11-08: "Server serves a list".** The release server fetches AnimeSchedule.net's raw, sub and dub timetables hourly with
    the token (a server setting, RI_ANIMESCHEDULE_TOKEN) and serves `/schedule/delays.json`, each show by its AniList id
    (anime-release-index `claude/schedule-delays`). The app reads it hourly (Shiru `claude/schedule-delays-app`):
    - TV delays for everyone ("Ep 3 · 3 months late · Thu, Dec 31", "Ep 383 · no date yet").
    - The official stream's for sub viewers ("Ep 5 subs · 7d late · …"), and dub delays for dub viewers.

    AniList's and Syoboi's own breaks still come first. The Seasonal page shows "Some delay dates from AnimeSchedule.net" (a link)
    while any banner uses it, as their terms require. Replayed on the 305 airing shows with the real list: every earlier banner
    unchanged, plus Chiikawa and Wanmei Shijie 7.
25. **Dates and countdowns only** (owner 2026-11-08, checklist R92: "i would rather concrete dates on everything and not statuses like on
    hiatues or something / also time only given in dates and counting down"). Replaces the wording of decision 20. Every poster banner is
    the episode, a date, and a countdown while the date is ahead:

    | Case | Banner |
    |---|---|
    | Break, AnimeSchedule TV delay | "Ep 5 · Sun, Nov 8 · in 7h 38m" |
    | Stream or dub delay | "Ep 5 subs · Sun, Nov 8 · in 30m", "Ep 9 dub · Mon, Nov 23 · in 15d 2h" |
    | Late subs | "Ep 5 subs · Sat, Nov 7, 14:30" (when they were due; it is past, so no countdown) |

    The countdown line under a slow group shows "Episode 5 subs in 1d 13h" (the usual time) instead of "subs usually 2d after airing".
26. **No new date: the date it was due** (owner correction 2026-11-08 ~00:1xZ: "actually still show banner to not make user miunderstand
    that episode iwll come"; it replaces the no-banner proposal). With no future date the banner still shows, with the one concrete
    date there is, the date the episode was due:
    - Stopped show or AniList hiatus: the last episode's date plus a week ("Ep 7 · due Fri, Nov 13").
    - AnimeSchedule row with no end date: the delay's start (Chiikawa "Ep 383 · due Mon, Oct 5").
    - Dub with no new date: its delay start or episode date ("Ep 3 dub · due Fri, Oct 30").

    "due" + a date is a date, not a status word. A past date gets no countdown (nothing to count down to). Only a show with no air time
    at all, or a dub with no date anywhere, still has no banner. The countdown line's "Suspended" stays removed: the banner says it.
27. **Late subs: "Ep 5 subs · due Wed, Nov 4, 2:30 PM".** That is the one concrete date the data has: when the show's steady group
    (or its usual wait) said they would be out, with the hour, since subs are hours late, not days.

    Replayed on the 305 airing shows, sub and dub viewers, against the live AniList, Syoboi and AnimeSchedule data, plus a real show
    marked as on hiatus and a real show with its newest subs missing (no live example that day): master gives 17 banners, all 17 with
    a status word or a duration; this change gives 17, with 0. The owner's four cases all show: Chiikawa "Ep 383 · due Mon, Oct 5",
    Wanmei Shijie 7 "Ep 3 · Thu, Dec 31 · in 53d 0h", hiatus "Ep 7 · due Fri, Nov 13", late subs "Ep 5 subs · due Wed, Nov 4, 2:30 PM".
    The UI Kit's Seasonal scene has a "Delay cases" state with these four through the real poster.
28. **The dub-schedule screens follow the same rule** (coordinator 2026-11-08, same owner rule). Checked in a real build with the live
    dub schedule:

    | Screen | Before | Now |
    |---|---|---|
    | Episode list, new date | "(Delayed)" | "Dub: Mon, Nov 23 · in 2 weeks" (BLEACH ep 9) |
    | Episode list, no new date | "Suspended" on every later episode | "Dub: due Sun, Aug 16" on the first missing episode only (Yu-Gi-Oh! Go Rush!! ep 68); later episodes have no dub date |
    | Schedule and home cards | "Episode 68 is Suspended" | "Episode 68 due Sun, Aug 16", "Episode 101 due Sat, Mar 14" (Beyblade X) |
    | Notification card | a "Delayed" chip | none (the message gives the date) |
    | Dub notification | "has been delayed until further notice, production has been suspended" | "Episode 5 dub · Mon, Nov 23, 8:00 PM" / "Episode 5 dub · due Fri, Oct 30" |

    The later episodes get no projected date, because a weekly projection read as a schedule for a dub that stopped ("due Wed, Jun 7").
    A suspended dub's card used to give the airing time the string "Suspended", which the seasonal list's `airing.time.getTime()` would
    throw on. It now gives no time plus the due date.
29. **Left as they are:** "In Production" and "Not Planned" in the episode list, and "TBA" as a year on cards. They describe an episode
    not yet scheduled, a dub not planned, or a show not yet released, not a delay, and there is no date to give.
    Still to do: the details window's episode list ("Suspended", "(Delayed)"), the notification card's "Delayed" chip, and anime.js's
    "Suspended" countdown. These are stock dub-schedule screens outside the poster.

## Data and scripts (scratchpad, not in the repo)

`C:\Users\4Lajf\AppData\Local\Temp\claude\15a944abc7addd15\a9614c15-69d8-4e49-9e03-09f365efbd23\scratchpad\`: `anilist_gaps.py` +
`gap_report.py` (AniList breaks), `syoboi_vs_anilist.py`, `syoboi_title.py` (Syoboi), `at_lag.py` + `at_report.py` (sub lag),
`index_lag.py` + `lag_report.py` (release-index attempt), `group_lag.py` + `group_replay2.py` (steady groups), `late_replay2.mjs` +
`late_fault.mjs` (the app rule replayed), `data/` (raw answers).
