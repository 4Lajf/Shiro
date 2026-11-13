# 06. Autopilot for a weekend: a design for guardrails

**A PROPOSAL, written 13 Nov 2026 at your request. Nothing in it is built and nothing in it is in force.** It becomes real only for the parts you say yes to (section 9), and each of those has to be built and tried before the weekend starts (section 7).

Your words: "prepare a design on how to make strong guardrails for the project so that it won't go astray in a direction we won't and won't lose anything reported / i want to put this project in autopilot mode for this weekend on another PC and i won't be looking at it so i need a good design that will not make this project something i dont want it to be".

## 1. What the design is built on

### What you asked today, counted
Your own typed replies in the coordinator chat on 13 Nov: **133**. By kind (a reply can count twice):

| What the reply does | Count |
|---|---|
| Asks whether something is fixed, or will be ("is it fixed", "will you fix it", "can they be fixed") | 26 |
| Asks what something means or for the detail ("so what does this mean", "what in detail", "show me exactly what they are") | 21 |
| Gives a decision ("yes", "off by default", "anilist than mal") | 20 |
| Asks me to confirm, or doubts a claim ("confirm youve asked", "are you sure that now all have replies?", "i see some chats still going") | 12 |
| Asks whether it is written down ("is that added to global registry", "are they all added to registry") | 11 |
| Orders an audit or a check | 11 |
| Stops or narrows the work | 3 |

So 70 of 133 replies were you checking on the work: is it fixed, is it true, is it written down, what does it mean. An unattended weekend has nobody asking those 70 questions. The design's job is to make the project ask them of itself, by checks that fail without anyone looking.

### What went wrong today although you were watching (each from this day's record)
| What happened | The number |
|---|---|
| Things I said would "go into the list" and did not write | 9, found only when you asked for a check |
| Items added to the list as "not built" that were already built | 5 of 25 |
| Things I told you that I had to take back | 6: "allowed still keeps trusted first" (it does not); "the host takes 0.7% of processor time" (wrong column); "56 of 98 come back" (77); iDOLM@STER 12 and Beyblade 1 "carry a wrong answer" (the delivered file is right); "Shishunki no Obenkyou 3 is a likely fault" (no seeders) |
| Failing shows that sat in no plan | 7 airing shows, Tottoko Hamtarou's 214 episodes, and more: the forgotten-cases audit calls its count a lower bound |
| Goals dropped without your word | 3 ("better than Anime Tosho", the audit after every piece of work, "refuse less") |
| Items of the list's parts 1 to 7 carrying an earlier audit's findings and marked done | 0 of 118, although several are done |
| Chats still working after "stop all of the work" | 2, until you saw them |
| A measurement that measured the wrong thing | the seeder line, twice, $2.22 |
| A change that would have lost downloads, caught only by its replay | 2 (the "Raw" search: 3 shows; the One Piece curated packs: 37 episodes) |
| More machinery built than your rule asked for | 21 places (the over-engineering audit) |

And one thing that worked every time: **no change reached your main lines or the live server without its checks passing**, and each replay named the shows that would lose a download before anything shipped. The design keeps that part and puts the same kind of check around everything else.

### What your rules already say (the lines the design may not bend)
One item at a time, picked by you; a finding is written down, not built; what needs your word waits and is not decided for you; no show is treated worse because it is unpopular; no delivered release may drop out; "done" means seen working where you would see it; say only what was checked; every question shows all its examples; finished work is merged at once and branches never pile up; a hook is only for a failure a script can detect exactly, never one that guesses from wording.

## 2. The idea, in six sentences
1. Before you leave you approve **one closed list** of what may be worked on. Nothing else is built; everything else that turns up is written down.
2. The other PC gets **no key to your server and no way to change your main lines**: what the weekend produces lands on one separate line per repo, and you take it or leave it on Monday.
3. **Every report, finding, promise and question is entered in one ledger by a script**, and a check that runs by itself every hour fails when any entry is neither done with proof nor in the list.
4. **"Done" is a line a script accepts only with proof on file** (the commit, the check's log, the picture or the live read).
5. **A change to what gets downloaded cannot be merged unless a comparison names every episode and every release that would be lost, and the number is zero** or each one carries a reason you have already ruled acceptable.
6. **Breakers stop the work by themselves** (money, repeated failure, a rule broken, a silent coordinator), and stopping with the list unfinished counts as a good weekend, not a failure.

## 3. The guardrails
Each one: what it stops, how it works, **what enforces it**, and what it does not cover. "Script" means a small program that exits with a failure by itself; "rule" means written down only.

### G1. A closed list of work ("the weekend list")
- **Stops:** work spreading in directions you did not pick; a chat deciding what matters.
- **How:** one file, `docs/foundation/autopilot/weekend-list.md`, made from PART 9 of the open-work list and approved by you line by line before you leave. Each line: the registry item, the one chat that owns it, the folders it may touch, what done looks like, the proof required, its size limit in hours, and its colour: **green** (build, check, land on the weekend line), **read-only** (measure, read, report; change no code), **never** (yours: listed so nobody "helps").
- **Enforced by:** script. Every commit on the weekend line must name a green item of the list in its message, and may only touch the folders that item names; the check runs before a commit is accepted on that line (G3) and again every hour over the whole line.
- **Does not cover:** a chat doing bad work inside its item. G5 and G6 are for that.

### G2. Red lines (never unattended, whatever the list says)
- **Stops:** the project becoming something you did not want.
- **The lines** (taken from your decisions; you strike or add before you leave):
  1. Nothing is deployed to the live server. No Coolify, no SSH.
  2. No default changes for what is downloaded or played by itself (trust, untrusted, autoplay, automatic downloads, Usenet, seeding).
  3. Nothing on your confirm page is built on a guess. 34 choices wait there today.
  4. No new setting, no removed setting, no renamed tab, no new screen, unless its item on the list says so and shows the wording.
  5. No matcher or search version is switched on. It may be built, replayed and fully checked.
  6. No file of the original author is changed beyond the one-line seams an item names.
  7. No source is added or dropped; no site is asked more often.
  8. Nothing is deleted outside a chat's own scratch folder; no data on the server is touched.
  9. No money is spent beyond the cap of G9; nothing is bought, signed up for or published.
  10. No decision of yours is edited (G11).
- **Enforced by:** lines 1, 8 (server part) and 9 physically: the other PC is never given those keys (section 5). Lines 2, 4, 5, 6, 7, 10 by a script that fails when a commit on the weekend line touches a file on a fixed list (the default-settings files, the settings tabs' texts, the matcher's version file, the list of sources, the original author's files, the decisions page) without that file being named by its green item. Line 3: rule, plus G7.
- **Does not cover:** a harmful change inside an allowed file. That is what your Monday look and G6 are for.

### G3. Your main lines stay exactly as you left them ("the weekend line")
- **Stops:** waking up to a main line you do not recognise; anything irreversible.
- **How:** in each repo one line of work, `weekend`, cut from the main line when you leave. A piece that passes its checks is merged there at once (your "merge at once" rule holds: nothing finished sits on a chat's branch). `master` is not touched. On Monday you get the list of what is on `weekend`, piece by piece, and say "take it", "take these", or "drop it": dropping is deleting one line.
- **Enforced by:** today only by a script on the PC that refuses a push to `master` (a chat could go round it). **Enforced for real only if the repos get GitHub's protected main line**, which GitHub refuses for a private repo on the free plan (checked 13 Nov: "Upgrade to GitHub Pro"). That is your choice 2 in section 9.
- **Does not cover:** the weekend line itself being wrong. It is a proposal to you, by design.

### G4. Nothing reported is lost ("the ledger")
- **Stops:** the nine promised lines, the forgotten shows, the dropped goals.
- **How:** one file that only grows, `docs/foundation/autopilot/ledger.jsonl`. A chat never "notes" something in its reply: it runs a script that adds one entry: who, when, kind (a finding, a fault, a hand-over, a promise, a question for you, an order received), the words, the source. Every message between chats is written through the same script, so an order or a finding cannot exist only in a chat. Each entry must end in one of three states: **in the list** (with the item's number), **done** (with proof, G5), **yours** (on the confirm page, with its question's id).
- **Enforced by:** script, hourly and before any chat starts its next item: entries older than one hour that are in none of the three states make the check fail, and a failed check sets the stop flag (G8) for starting new items until the coordinator has placed them. The ledger and the list are pushed to GitHub every hour, so nothing lives only on that PC.
- **Does not cover:** something a chat sees and never enters. Two helps: every chat's stop note is compared with its ledger entries; and on Monday one audit reads the weekend's chat records against the ledger, as today's did (it found the gaps in under an hour).

### G5. "Done" needs proof on file
- **Stops:** "fixed" that means "committed"; "live" that means "merged"; "not built" lines for things that are built.
- **How:** an item's state in the list is changed only by a script, never by hand. To mark it **done** the script needs: the commit and that it is on the weekend line; the path of the check's log and that it ends in a pass; and one of: a picture from a built app, a saved read of the live server, or the words "tests only" (which the Monday report then prints as "not seen working"). To mark it **parked** it needs the reason and what was tried. `03-state.md` is made by a script from those lines; nobody writes it from memory.
- **Enforced by:** script (the list's checker fails on a state with no proof file, and on a state page that does not match).
- **Does not cover:** a proof that proves the wrong thing (today's seeder-line measurement). For measurements the item must state, before it runs, what a correct result would look like on one named case; the run is refused without it. Rule plus a field the script requires.

### G6. No show loses an episode, no release drops out
- **Stops:** the loss you named today ("we still are losing releases and we shouldnt do that"); a version that helps popular shows and hurts others.
- **How:** any change to the matcher, the search, the ranking or the nightly plan needs, before it may land even on the weekend line: its replay with every episode that would lose its download **named by show**; the count of delivered releases that would no longer be offered, **named**; the same for hidden test shows as a count; and the comparison of 9,291 known rows. Lost episodes: must be 0, or each one carries a reason already on your list of accepted reasons (today that list has two entries: "deleted from its site" and "nobody sharing"). The matcher chat's replays already do most of this; the release count is new.
- **Enforced by:** script: the gate reads the replay's result files and fails on a non-zero count without a named, accepted reason. A change that fails twice is parked (G8).
- **Does not cover:** shows outside the replays' data (releases newer than the data used read as "none"). The report says which data each replay used.

### G7. What is yours waits, with every example
- **Stops:** decisions made for you; questions you cannot answer because they came as a count.
- **How:** a chat that meets a choice that is yours does three things and nothing else: enters it in the ledger as "yours"; adds it to the weekend's confirm page data with **every** case it is about and what each answer would change; parks that part of its item and takes the next green item. It does not pick a default and build on it. The page is rebuilt by its script after each addition, so on Monday there is one page with a JSON export, as today.
- **Enforced by:** the red-line script for the files such choices live in (G2); otherwise rule.
- **A fixed list of what is always yours** (so no chat has to judge it): defaults; what a viewer reads on screen in a new place; anything that changes which download is taken for more than the named faulty cases; spending over the cap; deleting; anything that contradicts a line of the decisions page; any two of your decisions that cannot both hold.

### G8. Breakers: the work stops itself
- **Stops:** a run that goes on while something is wrong; today's two chats that kept working.
- **How:** one stop flag (a file). Every tool a chat uses to start something (a build, a test, a rented machine, a merge, the next item) refuses while the flag is set. What sets it, by a small watching program that runs every 15 minutes and is not a chat:
  1. the ledger check or the list check fails (G4, G5);
  2. a red-line file changed on the weekend line (G2);
  3. the money or usage cap is reached (G9);
  4. the coordinator's heartbeat is older than 45 minutes (it crashed or hit its limit): the chats finish their current step, write their note and stop;
  5. more than 3 lines of work in a repo beside `master` and `weekend`;
  6. the live server's status page says it cannot publish, or its count of delivered episodes fell since you left (the server keeps running its own nightly work; the weekend does not touch it, but if it breaks, nobody should build on top);
  7. you write the word STOP in one agreed place (a file on GitHub you can edit from your phone): the watcher reads it.
- **Per item:** two failed attempts on the same item park it with its note; an item that has used twice its size limit is parked. Nobody takes a third try unattended.
- **Enforced by:** script (the watcher and the tools' refusal). **A stop is a full stop:** when the flag is set by cause 3, 4 or 7 the coordinator interrupts every chat at once instead of leaving a message in its queue (today's lesson).
- **Does not cover:** a chat that starts things without the tools. Rule; and the audit on Monday would show it.

### G9. Caps on money and usage
- **Stops:** a weekend that costs more than it should.
- **How:** rented machines: one account for the weekend holding only the credit you choose (today's whole day cost about $10: two re-judge runs $2.41 and about $1.5, the matcher's replays and measurements about $6, checks about $0.5), and the tools' own cap per run. Chat usage: the coordinator reads the account's usage every hour; at 70% of the weekly limit no new item starts, at 85% everything stops with notes. (Today at 13:30: 22% of the weekly limit for all models, 43% for the strongest model.) Heavy helpers run on Opus 5.5, as you said.
- **Enforced by:** the credit on the account (physical); the usage stop by the watcher (script).

### G10. One coordinator, few chats, few lines
- **Stops:** the dozen chats and hundreds of branches of last week.
- **How:** one coordinator; at most one chat per area (app, server, matcher) and helpers that only read; each chat one line of work; a chat's line is deleted when its piece is on the weekend line. No chat starts another chat. One heavy run on the PC at a time, taken through a lock.
- **Enforced by:** breaker 5 (script) for the lines; the lock for the PC; the rest rule.

### G11. Your decisions are locked
- **Stops:** a decision being reworded, softened or "updated".
- **How:** before you leave, a script records every rule's words and your quote from `02-decisions.md`. During the weekend only the STATE part of a line may change, and only through the script of G5. A new decision cannot be added at all, because you are not there to make one.
- **Enforced by:** script (compares with the record; a difference sets the stop flag).

### G12. The Monday report is made from the files, in the shape of your questions
- **Stops:** a report written from memory; having to ask 70 questions to learn what happened.
- **How:** one page made by a script from the ledger, the list and the proofs. For every item: **is it fixed** (seen where, or "tests only"), **is it in the list** (its number), **what does it mean for a viewer** (one line the chat wrote when it closed the item), **what is left**. Then: everything found and not built; everything parked and why; every question for you on the confirm page; what was spent; what the breakers did; what was NOT covered. And a list of anything the coordinator said in a report that it later had to take back.
- **Enforced by:** script (the page is generated; a chat's own summary is not the report).

## 4. What "astray" means, concretely (the tests for the weekend line on Monday)
A weekend line is acceptable to take only if all of these hold, each checked by a script and shown in the report: the red-line files are untouched except where an item named them; no setting's default differs from the main line unless an approved item says so; the count of user-facing texts that changed, each listed old and new; the whole app test, the guard checks and the attack tools pass on the line's tip; the server's whole test and container test pass on its tip; every matcher change carries its named-loss result; the decisions record matches.

## 5. The other PC: what does not exist there today
Read on 13 Nov. This matters as much as the guardrails: several of today's checks cannot even run on a fresh PC.

| What | Where it is today | On the other PC |
|---|---|---|
| The two repos' main lines, the foundation pages | GitHub | arrive by cloning |
| The detailed rules list the foundation's own check needs (`.local/owner-rules-checklist.md`) | this PC only (`.local` is not in git, in both repos) | **missing: the check fails.** Move the file into `docs/foundation/` first |
| The foundation's check itself | in the repo, but it names `D:/Projekty/...` paths | works only if the repos sit at the same paths, or after the paths are made relative |
| The guard checks (`D:/Projekty/shiru-guards`) | this PC only, not on GitHub | **missing: no app change can be checked** |
| The five attack tools, the audits, the look tools, the stop notes, the confirm pages | `.local` of the app repo, this PC only | missing |
| The matcher's and server chat's notes, tools and replay data | `.local` and `data/` of the server repo, this PC only | missing (the replay data is large) |
| The working rules for chats on this machine, the memory notes, the open list, the command guard | `C:/Users/4Lajf/.claude/` on this PC | missing |
| Keys for rented machines | this PC only, never in git | you place them, or no server or matcher change can be checked |
| The Coolify sign-in, the way into the server | this PC's browser and keys | **not given: that is red line 1** |
| The chats themselves and what they know | this PC | they do not move; new chats start from the foundation, the stop notes and the ledger |

**The preflight:** a script on the other PC that lists each of these as present or missing and then prints which colours of the weekend list can run at all. With a missing guard folder it refuses every app item; with no rented-machine key it turns every server and matcher item into read-only. It must pass before the weekend starts, and you see its output.

## 6. What I would let it work on (my proposal for the weekend list; you approve line by line)
**Green (build, check, land on the weekend line):** the app pieces whose wording and behaviour you already ruled: dates and the clock by your Windows patterns (written, not built); the last-used group setting with its wait; the unexplained error after a download is added; the lock on a poster that speaks only on hover; the app half of the reason-code fixes. The server pieces: the "wrong episode" log (handed over, not merged); the six reason-code fixes; the nightly plan's order and the opening to every show (your yes); the 3-second wait after a start. The matcher's next version to the end of its full check (Chibi Godzilla, Holo no Graffiti, Hamefura, the curated One Piece packs, Pan no Akachan, Tanuki to Kitsune, the five airing faults, the small candidates), **built and checked, not switched on**; then the later-seasons piece.

**Read-only (measure and report):** bringing parts 1 to 7 of the list up to date; reading what the run of 14:41 gained; the four measurements you asked for on Opus 5.5 (the Settings score, opening a list and Continue, made-to-order lists, the top band); the leftovers of the six audits; a written plan (not code) for the signed-out local history and for the UI Kit, for you to read.

**Never this weekend:** every deploy (so the file-list fix and the way back, checked today, wait for you); the untrusted default and the seeder line; everything on the confirm page; the UI Kit's and the local history's building (large, and judged by your eye); the headline count over MyAnimeList (your "dont run yet"); a question to the provider about the freezes (you send it); archiving or deleting anything.

## 7. What has to be built before it can start (none of it exists)
| Piece | Size (my estimate, not measured) |
|---|---|
| The ledger script and its hourly check (G4) | half a day |
| The list's state script, the proof check, the state page made from it (G1, G5) | half a day |
| The red-line and item-scope check for the weekend line, the decisions record (G2, G11) | half a day |
| The watcher, the stop flag, the tools refusing while it is set (G8, G9) | half a day |
| The release-loss count in the matcher's gate (G6) | a few hours, the matcher chat |
| The Monday report and confirm-page builder (G7, G12) | a few hours |
| Moving what the other PC needs into the repos or a private bundle, the preflight (section 5) | half a day, plus your part: the keys |
| **A dry run on this PC:** two hours of autopilot on one small green item with you watching, and each breaker tripped once on purpose | two to three hours |

That is about three days of building. **Before this weekend the whole design does not fit.** What fits by Friday night is a smaller, stricter form: sections G2 (red lines), G3 (the weekend line), G9 (the credit cap), the keys kept off the other PC, the preflight, and the stop notes as the starting point; with the weekend list cut to the read-only items plus the two or three smallest green ones. The ledger and the generated report would then still be chat discipline, which is exactly what failed today; I would not call that form "strong guardrails".

## 8. What this design does not protect against
- A chat that goes round the scripts on purpose or by mistake. Without GitHub's protected main line nothing outside the PC stops a push; with it, the main line is safe and the weekend line is still only as good as its checks.
- Bad work that passes every check (a wrong idea implemented well). The closed list, the size limits and your Monday look are the only answer.
- Things outside the replays' data, and anything that only shows in a running app that no look opened.
- The live server's own nightly work going wrong while nobody may touch it. The watcher sees it and stops the weekend; it does not repair it.
- My own estimates in section 7.

## 9. Your choices (my default first; nothing is built until you pick)
1. **The form:** (a) the full design, starting the weekend after it is built and dry-run; (b) the smaller form this weekend, read-only items and the smallest green ones; (c) no autopilot this weekend, build the guardrails instead with you reachable. *My default: (a), with (c) for this weekend: the guardrails are the weekend's work, on this PC.*
2. **GitHub's protected main line** (GitHub Pro, about $4 a month, your purchase): yes or no. *My default: yes; it is the only guard a chat cannot go round.*
3. **Where finished work lands:** (a) the weekend line, main lines untouched; (b) the main lines move as today, the live server does not. *My default: (a).*
4. **The live server during the weekend:** (a) untouched, no key on the other PC; (b) the two pieces checked today are deployed by you before you leave, then untouched; (c) the coordinator may deploy checked server pieces. *My default: (b).*
5. **The rented-machine credit for the weekend:** a number. *My default: $25.*
6. **The weekend list:** approve, strike or add lines of section 6.
7. **The red lines of G2:** strike or add.
