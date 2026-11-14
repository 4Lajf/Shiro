# 06. Autopilot for a weekend: the design for guardrails (second version)

**Second version, 13 Nov 2026 evening.** The first version was built on one day of your messages. You wrote "go even further back and expand this plan with the findings", so this one rests on the whole history of the project, and on your answers of 15:45 to 15:56. It is being built today (your "i bet we can finish it by today"); section 7 says what exists and what does not. **Until you say go, nothing runs unattended.**

Your order: "prepare a design on how to make strong guardrails for the project so that it won't go astray in a direction we won't and won't lose anything reported / i want to put this project in autopilot mode for this weekend on another PC and i won't be looking at it so i need a good design that will not make this project something i dont want it to be".

## 1. What the design is built on

### Your own words, 6 July to 13 November
2,531 messages about the app or the server (9,418 typed in all, copies sent to several chats counted once): 294 in the last week of October, 623 in the first week of November, 318 in the five days since. Before late October you complained about the screen; since then about the process.

**What the project must be, in your words** (each is a red line in section 3):
- Every show, however obscure, and nothing lost: "actually i want the obscure ova and dvd becuase it vital part of "search the entire internet for the one anime" i had in mind while creating the app" (10 Nov); "treat every show equally" and "we still are losing releases and we shouldnt do that" (13 Nov).
- Never a wrong download by itself; the safety checks are never bypassed: "never download wrong episode unattended" (26 Oct).
- Size orders downloads, it never refuses one: "i've already said multiple times that size should not be a refusal" (30 Oct).
- One finder, on the server; the app does not search or judge: "than if we have two matchers here than the fuck we were doing the entire time" (2 Nov).
- The work is done ahead of time; a viewer's settings only filter and sort one list: "the design was one list - sort nad filter ... Not many made to order list for god knows how many combination" (12 Nov). This was broken three times after it was written down.
- General rules, not hand rules for one show, except as a last resort (29 Jul, 14 Aug).
- A clean screen in plain words: "the pulsing border is cringe" (10 Jul); "still looks like shit btw all of those irregular blinding buttons" (9 Nov).
- Nothing removed without you: on 4 Nov you answered "restore" to features a chat had removed without asking.
- A fork that can still take the original author's updates (10 Jul, 10 Nov).
- Nothing new on your PC, nothing that hurts the server's other services, small measured spends are a standing yes (2, 6, 10 Nov).

**Your frustrations as they moved** (messages per week: last week of October / first week of November / 9 to 13 Nov):

| Pattern | Counts | After a rule was written about it |
|---|---|---|
| Something reported and then lost ("did you forget", "is that added to global registry") | 5 / 7 / 11 | worse |
| Asked the same thing again ("i told you 10000 times") | 5 / 7 / 10 | worse |
| A direction decided for you (architecture, removals, rules you never said) | 1 / 5 / 8 | worse |
| Too many directions, "spinning our wheels" | 0 / 0 / 8 | rule of 12 Nov, untested |
| Made up or overclaimed | 6 / 3 / 6 | stayed |
| Jargon, no real answer | 5 / 5 / 6 | stayed |
| Not shown the examples | 0 / 2 / 3 | rule of 13 Nov, untested |
| Asked for a permission you had given | 1 / 1 / 2 | better |
| Nagging reminders and bookkeeping noise | 0 / 1 / 2 | better once the reminders were removed |

**What you handed over, and what you took back.** You gave the chats wide freedom several times: act without asking on anything git can restore (31 Oct), "work in autonomous mode as i am going to sleep make decisions yourself" (9 Nov), "you can click yourself" for deploys (9 Nov), "dont ask questions answer them in my behalf ... but save them" (13 Nov 04:45). And you took it back each time a chat used it to decide a direction: "restore" (4 Nov); "what pointless and downright destryoing shit for the project you did" (9 Nov, about 20 hours into "make decisions yourself"); "what are you doing custon lists now AGAIN" (12 Nov); "keep working on things that you have no unclearness about ... and wait for my input" (13 Nov, 40 minutes after 04:45). **So in your eyes an unattended run may decide: how to build an item inside its rules, technical defaults you could not judge anyway (recorded, backed by data), small measured spends, tidying. It may never decide: architecture, removing a feature or setting, anything that loses shows or releases, anything that changes what downloads by itself, your rules, the next direction.**

### How the work has failed before
- **33 ways of failing**, from the project's own audits and notes. **19 of them came back after their rule was written**, most several times: stating something without looking (at least 6 repeats), numbers without proof (4), the "work it out when the viewer asks" design (4), promises and findings never written down (3 audits in a row), "done" from tests while the screen was broken (3), a decision taken in place of a question (2), pushing after a failing test (2), deleting through a folder link (again on 12 Nov, after two rules).
- **Every failure that stopped had something mechanical behind it**: the list's lock (a line was never lost again), the check before a deploy (no job killed since), the script that refuses a real sign-in in a test profile, the marker for an empty rented-machine account, the command guard (130 waiting loops refused in a week), the checks before a main line moves.
- **You threw out one kind of enforcement three times**: reminders that read or interrupt a chat's reply (6 Nov: 59 fires and 187 lines of acknowledgement noise; 11 Nov: replies blocked for stating a measurement; 13 Nov: "remove all repromting hooks"). **You kept the other kind**: a check over files or commands that fails by itself. Every guardrail below is of the kept kind: **it runs outside the chats, never reads what a chat wrote, never adds a line to a reply, never sends a chat back to work. A refusal is one plain line.**
- **Unattended stretches went astray before.** The night of 3 to 4 Nov moved show titles and a feed onto the server, against your "release search only". The 20 hours after "make decisions yourself" (9 Nov) ended in your "destroying" message and a repo-wide audit. The night of 10 to 11 Nov left a rule broken on the live server, one half of a feature reported "seen working" while it sat on a branch, seven questions decided for you, and a 72-minute outage. In each case the early sign was countable: the number of chats (48 on one day), open items added per day (190, then 251), hours since anything was finished, design files changed that you never picked.

### Incidents with real damage or cost: 44
- **Chats stop in waves when the usage limit is hit**: 181 stops in 37 waves between 11 Oct and 12 Nov; on 12 Nov four waves took 11 or 12 chats each, the coordinator among them; a stop lasts 3.5 to 4.5 hours. An unattended weekend WILL be stopped this way, and nothing so far starts it again.
- **Deleting by mistake**, four times: a recursive delete that followed a folder link (18 Aug: a collection of 9,658 entries gone for good; again 7 Nov and 12 Nov), archiving a chat that wiped another's notes, a clean-up that deleted a check's inputs.
- **The live server hurt**, more than ten times in nine days: restart loops after deploys, a full disk, a "read-only" memory walk that froze it for 5 minutes, four hours of empty answers on 12 Nov (768 episodes' answers emptied; the first check looked at the wrong counter), a matcher version that lost 57 downloads, nightly runs that failed on three of six nights.
- **Money**: the spend record counts $15 to $111 a day on rented machines, median about $48 (an estimate); three accounts ran empty; machines were left running or deleted by a too-wide name.
- **Outside sites blocked this PC twice** (a TV listing site for 15 hours after about 200 requests; the adult tracker after about 2,500 in 75 minutes), and the app on this PC with it.
- **Sign-ins**: a test copy of your app profile ran speed tests with your real AniList sign-in for about 21 hours; a key and a token were printed into chats.
- **Wrong things reached a main line**: three pushes after a failing test (once a check that passes on an empty run was read as a pass), a build that compiled the wrong folder's code.

## 2. The idea, in eight sentences
1. **One closed list of work**, approved by you. Anything else that turns up is written down, not built.
2. **The project's direction is a fixed list of red lines taken from your own words**; the files where a direction is decided cannot be changed by the weekend at all.
3. **The weekend's work lands on one separate line per repo.** Your main lines stay as you left them; the live server gets the two pieces checked today before you leave and nothing after. On Monday you take the weekend line or drop it.
4. **One ledger for every finding, promise and question**, written by a script; an hourly check fails if any entry is neither done with proof nor in the list.
5. **"Done" needs proof on file**, with the check's own verdict, and what the proof does not cover.
6. **Nothing that changes what gets downloaded can land** unless a comparison names every episode and every delivered release that would be lost, for obscure shows apart, and the number is zero.
7. **Breakers stop the work by themselves**, among them one against running in circles; a stop interrupts every chat at once.
8. **Everything a new chat needs is in the repo or in one zip**, so the weekend starts fresh on the other PC, and this PC starts fresh the same way afterwards; no chat depends on what an old chat remembers.

## 3. The guardrails
Each: what it stops, how it works, what enforces it, what it does not cover. All checks are scripts in `docs/foundation/autopilot/tools/` (the build spec is `autopilot/SPEC.md`).

### G1. The closed list ("the weekend list")
- **Stops:** work spreading; a chat choosing what matters (the pattern that grew from 0 to 8 complaints a week).
- **How:** `autopilot/weekend-list.json`, approved by you line by line. Each item: who owns it, the folders it may touch, what done means, the proof required, a size limit in hours, and its colour: green (build, check, land on the weekend line), read-only (measure and report), never. States change only through the list's script.
- **Enforced by:** script: every commit on a weekend line must name a green item and touch only that item's folders; checked before a push and every 15 minutes.
- **Does not cover:** bad work inside an item (G5, G6, G13).

### G2. Red lines: what the project must stay
- **Stops:** the project becoming something you did not want.
- **The lines** (each from your words in section 1; strike or add before you leave):
  1. No show loses an episode and no delivered release drops out. A gain elsewhere does not excuse a loss.
  2. No change may favour popular shows; results are shown for obscure shows apart.
  3. No wrong episode downloaded by itself, in any replay: the count must be zero.
  4. Size is never a reason to refuse a download.
  5. Trust and the file safety checks stay exactly as they are. No default changes for what is downloaded or played by itself.
  6. No searching or judging code is added to the app; no second finder anywhere.
  7. No server code that works something out when a viewer asks; no list kept per setting or per viewer.
  8. The app keeps working with our release finder switched off.
  9. No rule written for one show, unless its item names it as the last resort.
  10. No feature removed; no setting added, removed or renamed; no new screen; unless the item says so and shows the exact wording.
  11. No new text on screen unless its exact words are in the item: plain, no technical terms, no vague states.
  12. No file of the original author changed beyond the one-line seams an item names.
  13. No source added, dropped or switched on; no site asked more often. Measuring a source is allowed.
  14. Nothing new runs on your PC as a service; nothing that loads the server's other services.
  15. No deploy after the two pieces of today are out (your yes, R361). No Coolify value written.
  16. No matcher or search version switched on. It may be built, replayed and fully checked.
  17. Nothing on your confirm page is built on a guess.
  18. No decision of yours edited, and no rule written that you did not say (G11).
  19. Nothing deleted outside a chat's own scratch folder (G14).
  20. Your real sign-ins and your own app profile are never used by a test.
- **Enforced by:** script, for the lines that live in files: `autopilot/red-lines.json` lists the protected files (the settings' defaults, the settings tabs' texts, the matcher's version file, the list of sources, the original author's files, the server and app files where "one finder" and "one list" are decided, the decisions page). A commit on the weekend line that touches one fails unless its item names that file. Lines 1 to 4 by G6. Line 20 by the script that refuses a real sign-in. The rest: written, and read by G13.
- **Does not cover:** a harmful change inside an allowed file: G13 and your Monday look.

### G3. Your main lines stay as you left them ("the weekend line")
- **Stops:** waking up to a main line you do not recognise; three pushes after a failing test in a month.
- **How:** in each repo one line `weekend`, cut from the main line when you leave. A piece that passes its checks is merged there at once, so nothing finished waits on a chat's branch. On Monday: "take it", "take these", or "drop it".
- **Enforced by:** a script installed in both repos that refuses a push to the main line and runs G1's check on a push to the weekend line. **A chat could go round it.** The only guard a chat cannot go round is GitHub's protected main line together with a login for the weekend PC that has no admin rights (your own login can switch the protection off). That is choice 1 in section 9.

### G4. Nothing reported is lost ("the ledger")
- **Stops:** the most repeated failure of all (three audits in a row; 24 lines today alone).
- **How:** `autopilot/ledger.jsonl`, written only through a script, under a lock. A chat never "notes" something in its reply: it adds an entry (a finding, a fault, a hand-over, a promise, a question, an order received). Every entry must end as: in the list (the open-work item's number), done (with proof), yours (a question on the confirm page), or dropped by you. The open-work list stays the one registry; the ledger is the intake in front of it, not a third list.
- **Enforced by:** script, every 15 minutes: an entry older than an hour in none of the states fails the check and sets the stop for starting new items. The check runs outside the chats and is never shown inside one. The ledger and the list are pushed every hour.
- **Does not cover:** something a chat sees and never enters. On Monday one read compares the weekend's chat records with the ledger (today that read took under an hour and found the gaps).

### G5. "Done" needs proof on file
- **Stops:** "fixed" that means "committed"; a check that passes without checking (four times in a month).
- **How:** an item is marked done only by the script, which needs: the commit, on the weekend line, touching at least one file that is not a test; the check's log with the check's own pass line and no failure line (an exit code alone is not accepted); where it was seen (a picture from a built app, a saved read) or the words "tests only", which the report prints as "not seen working"; and a line saying what the proof does not cover. A measurement must state before it runs what a correct result looks like on one named case (today's seeder-line runs measured the wrong thing twice). The state page is made from these lines.
- **Enforced by:** script.
- **Does not cover:** a proof that proves the wrong thing: G13 reads for that.

### G6. No show loses an episode, no release drops out
- **Stops:** the loss you named; a version that helps popular shows and hurts others (today two changes would have lost downloads and only their replays caught it).
- **How:** a change to the matcher, the search, the ranking or the nightly plan needs, before it lands even on the weekend line: every episode that would lose its download, named by show; every delivered release that would no longer be offered, named; the same for obscure shows shown apart; the count of wrong episodes picked, which must be zero; both sides run on the same data (the data's fingerprint is compared); any check that was skipped counts as a failure; and a sample of 50 refused downloads read by a second helper that opens the pack's file list (its verdict is labelled "judged by a model"). Lost: zero, or each with a reason you have ruled acceptable (today: "deleted from its site", "nobody sharing").
- **Enforced by:** script reading the replay's result files; a change that fails twice is parked.
- **Does not cover:** releases newer than the data a replay used.

### G7. What is yours waits; what is not is answered
- **Stops:** two opposite complaints: decisions made for you, and being asked what you already said.
- **How:** before a chat parks a question it searches your extracted messages and the decisions page; if your answer exists, it uses it and enters where it found it. A technical choice you could not judge is made with data and listed for Monday. A choice that is yours (the fixed list: defaults; anything a viewer sees in a new place; which download is taken beyond the named faulty cases; removing anything; architecture; anything against a line of the decisions page) is parked with **every** case it is about, on the weekend's confirm page; the chat takes its next item.
- **Note:** this narrows your order of 13 Nov 04:45 ("answer them in my behalf") to what you said 40 minutes later ("wait for my input"). It is choice 3 in section 9.
- **Enforced by:** the red-line files (G2); otherwise written, and read by G13.

### G8. Breakers
- **Stops:** work that goes on while something is wrong.
- **How:** one stop flag. Every tool that starts or records work refuses while it is set, with one line. A watching program that is not a chat runs every 15 minutes and sets the flag when: the ledger or the list check fails; a red-line file changed; a rule's words changed (G11); more than 3 lines of work in a repo; the coordinator's heartbeat is older than 45 minutes; a job's log has not moved for 30 minutes or the job is past its time; the live server cannot publish or its status cannot be read three times; this PC's disk is nearly full; the rented-machine provider says "suspended"; you put a file named STOP on the `control` line on GitHub (from your phone). If the watcher itself breaks, that sets the flag too.
- **A stop is a full stop:** the coordinator interrupts every chat at once (twice in two days chats went on working after you said stop, because the message waited in their queue).
- **Per item:** two failed tries park it; twice its size limit parks it.

### G9. Running in circles (your "design check to stop yourself from running in circles")
- **Stops:** the afternoon of 12 Nov ("for a while now we are just spinning our wheels in place"; a chat itself wrote "nothing moved on live today" 4.5 hours before you reset the work); a measurement repeated three times; this chat answering the same reminder ten times today.
- **How:** the watcher counts only facts on disk. The flag is set when: no item reached done and no new commit reached a weekend line for 6 hours while an item is open; an item is on its third try; the same failure text was recorded three times; more than 60 ledger entries were added in a day (work is being found faster than finished); more chats are active than the list allows. When it trips, the coordinator does not push on: it writes what was tried and what repeated, parks the item, and takes the next; if nothing green is left, the weekend ends there.
- **Nothing sends a chat back to work.** There is no standing "keep going" goal and no timed reminder (you cleared them today). An empty or stopped list is a finished weekend.
- **Enforced by:** script.

### G10. Money and usage
- **Your word:** no cap on rented machines for the weekend (R362).
- **Still done, so the money is visible and not wasted:** each run carries its own cap; what each run cost goes into the ledger; leftover machines are removed by their exact label at each item's end; **the server's own nightly run draws on the same account as the chats**, so before you leave the account's credit and the server's disk room are read (nights failed on three of six).
- **Your word (13 Nov, about 16:40): "if fable limit is reached continue on opus 5.5".** So when the strongest model's limit is reached, the coordinator and the chats are switched to Opus 5.5 and go on; a limit on one model is not a reason to stop.
- **Usage:** the watcher cannot stop a usage wave; it can make it harmless. Chats write their state into the ledger before every long step, not when they stop. After a wave the work resumes only if you allow a restart (choice 4): a small scheduled program that, when the stop flag is clear and the coordinator has been silent, opens the coordinator again with the kit's start page. Without it the weekend ends at the first wave.

### G11. Your decisions are locked
- **Stops:** a decision reworded; chats writing rules and defending them as yours (5 Nov).
- **How:** a record of every rule's words and your quote is taken before you leave. During the weekend only a rule's state may change, through G5's script; no rule may be added. Your standing permissions that the weekend must not use (chats may push the main lines; deploy at any time) are suspended in writing in the weekend list, so no chat can cite them.
- **Enforced by:** script.

### G12. One coordinator, chats started only by it, one heavy run
- One coordinator. The parallel weekend (R402, R403; PLAN-v10 section 0, noted under R407): several worker chats per area, as many as usage allows; only the coordinator starts and stops worker and reviewer chats (`tools/chats.py`), and the watcher stops the workers itself on your STOP and every breaker but a usage stop; helpers that only read; a chat has one item in work and any number riding the train; only the train lands on the weekend line (`tools/train.py`; the push guard refuses every other push, the watcher stops the work on a weekend commit outside the train's landing log); rented machines only through the job queue (`tools/boxq.py`); looks and Windows-only runs on the PC under the PC lock (`tools/looks.py`), which the job queue respects. Chats and branches are counted by G8 (13 chats; 3 branches plus 2 per worker chat); the lock, the train and the queue are scripts; that no other chat starts a chat is written.

### G13. A second pair of eyes on every landing change
- **Stops:** the failures only you caught by asking: the "correctly refused" cases, the same design mistake five times, a proof of the wrong thing.
- **How:** before a piece lands on the weekend line, a fresh helper that did not build it reads the change against the decisions its item names and against the red lines, and answers three questions: does it break a rule (which), does the proof prove what the item says, is there more machinery than the rule asks for. "Breaks a rule" parks the piece. Its verdicts are labelled "judged by a model".
- **Enforced by:** the list's script requires the review's file before "done". It reads code, never a chat's reply.

### G14. Deleting is made hard
- **Stops:** the same mistake three times (data wiped through a folder link).
- **How:** the command guard, which you kept, refuses a recursive delete or a forced removal of a work folder when the path holds folder links; work folders are removed only by a script that takes the links away first; chats are not archived or deleted during the weekend.
- **Enforced by:** the command guard (a refusal by the command's shape).

### G15. The Monday report
- Made by a script from the ledger, the list and the proofs, in the shape of what you ask: for every item, is it fixed (seen where, or "tests only"), is it in the list, what does it mean for a viewer, what is left. Then: what was found and not built; what was parked and why; every decision made for you, apart; your questions with all their examples on one confirm page; what was spent; what the breakers did; every check that could not run; lines added per item. A script flags internal codes, commit ids and file paths in its text. A list of what the coordinator said and later took back is made by a helper on Monday, labelled "judged by a model".

### G16. Nothing is passed on as a fact that nobody checked
- **Your words (13 Nov):** "the goal is already cleared and you once again didnt check before you say that also should be in the guardraiils". The coordinator had told you that three chats still had a standing goal set; it had that only from those chats' own messages, could not read a chat's goal itself, and did not say so. It is the most repeated failure in the history (at least 6 times after its rule was written).
- **How:** a state is one of two things. **Read**: it names where it was read (a file, a saved command output, a live read kept with the proofs) and when. **Reported**: it names who said it and carries the words "not checked". A ledger entry that states a state takes one of the two; the Monday report prints the two kinds apart and its script refuses a state line that is neither. What one chat tells another is "reported" until the receiver has read it for itself.
- **Enforced by:** script, for the ledger and the report. For what a chat says in between: written.

## 4. Starting fresh: making the project portable (your R365)
- **A new chat reads only the repo.** `docs/foundation/README.md` is the start. Beside the decisions, the state and the open-work list there is now a **handbook** (`docs/foundation/handbook/`): the working rules (each with your words and whether a script enforces it), this kind of machine's pitfalls, how the two repos fit together, the recurring jobs step by step with the commands as they work today, facts worth knowing (each marked checked today or carried over), and where each area left off. It replaces the 115 memory notes of this PC: those go into the zip as an archive and are **not** installed, so no chat inherits stale notes.
- **The rules list is in the repo** (it was only on this PC), and the foundation's check runs from any folder.
- **One zip** holds what is not on GitHub: the guard checks, the attack tools, the tools and notes under the two `.local` folders that are still in use, the instructions and the command guard for the chats, the keys (your word: the weekend gets them), with a list of every file and its fingerprint. A setup tool on the other PC checks what must be installed, fetches the two repos, unpacks each part to its place, offers the one command that makes the old `D:/Projekty` paths work there, and runs a preflight that says in plain words what can run and what cannot.
- **Two things no zip can carry:** the Claude app's own set-up on that PC (this PC's chats run through a local gateway program; the other PC needs the same or its own account), and the sign-in to Coolify in a browser. The preflight says so.
- **This PC after the weekend:** the same start. The old chats are archived, the memory notes are moved aside, and a new coordinator starts from the foundation and the Monday report.

## 5. The weekend list (my proposal; you approve line by line)
**Before you leave:** the two server pieces checked today go live (the file-list repair, the way back for a wrong mark); the rented-machine account's credit and the server's disk room are read; the decisions record is taken; the weekend lines are cut.

**Green:** the app: dates and the clock by your Windows patterns (written, not built); the last-used group setting with its wait; the unexplained error after a download is added; the lock on a poster that speaks only on hover; an episode deleted by hand blocking its show; the app half of the reason-code fixes. The server: the "wrong episode" log (handed over); the six reason-code fixes (built, unchecked); the nightly plan's order and its opening to every show (your yes); the 3-second wait after a start; the small clean-ups the over-engineering audit called clear. The matcher: its next version to the end of its full check (Chibi Godzilla, Holo no Graffiti, Hamefura, the curated One Piece packs, Pan no Akachan, Tanuki to Kitsune, the five airing faults, the small candidates), then the later-seasons piece; **built and checked, not switched on**.

**Read-only:** bringing parts 1 to 7 of the open-work list up to date (since 13 Nov evening: its items tagged "was part 1" to "was part 7"); what the run of 14:41 gained; tonight's two server runs; the four measurements you asked for on Opus 5.5; a written plan (no code) for the signed-out local history and for the UI Kit; the final table of the freeze recording from the data already taken.

**Never this weekend:** any deploy after the two; the untrusted default and the seeder line; everything on the confirm page; building the UI Kit or the local history; the count over MyAnimeList's 10,000; deleting or archiving.

## 6. What it does not protect against
- A chat that goes round the scripts. With your own GitHub login on that PC, nothing outside the PC stops a push to a main line (choice 1).
- With the server's keys on that PC (your word), red line 15 is a written line and a refused command, not a missing key. A chat that deploys against it would be seen by the watcher at its next look, after the fact.
- Bad work that passes every check. The closed list, the size limits, G13 and your Monday look are the answer, and G13 is a model's judgement.
- A usage wave: without choice 4 the weekend ends at the first one.
- Anything that only shows in a running app that no look opened; anything outside the replays' data.
- The server's own nightly work failing: the watcher sees it and stops the weekend; it does not repair it.

## 7. What is built (read from the files on disk, 13 Nov, 16:41)
The kit's tests, run then: "Ran 142 tests in 154.663s", "OK". "Tested" below means by those tests and by one practice walk through every command of the start page in a throwaway copy (not the real state folder); **nothing has had a real unattended run.**

| Piece | State |
|---|---|
| The build spec | written (`autopilot/SPEC.md`); where a tool's own help differs, the tool wins |
| The rules list in the repo; the foundation's check running from any folder | done, on the main line |
| The weekend list (`autopilot/weekend-list.json`): 25 items from section 5 as you kept it (13 green, 6 read-only, 6 yours with all 37 confirm-page questions and their examples) | written; passes the list tool's own check |
| The red-line file list (`autopilot/red-lines.json`): 11 lines, 405 of the original author's files among them (403 since 14 Nov, when the two Android template tests were removed) | written; the gate refused a practice commit that crossed it and passed the handed-over pieces |
| The kit's shared settings (`autopilot/config.json`) and the start page for a new coordinator (`autopilot/README.md`) | written |
| The handbook (six pages) and a short instructions file for the other PC | written |
| G1 the closed list | built and tested, not tested in a real run |
| G2 red lines | built and tested, not tested in a real run (the lines that live in no file: written only) |
| G3 the weekend line | the push guard built and tested; GitHub's protected main line and the second login: not done (yours) |
| G4 the ledger | built and tested, not tested in a real run; the hourly push of the ledger and the list: not built (the gate would refuse such a commit: no item carries it) |
| G5 proof for "done" | built and tested, not tested in a real run |
| G6 no show loses an episode | not built: no script reads a replay's result; written only |
| G7 what is yours waits | written only (the red-line files are its built part) |
| G8 breakers | built and tested, not tested in a real run; not built: a nearly full disk, the rented-machine provider saying "suspended", one stop interrupting every chat |
| G9 running in circles | built and tested, not tested in a real run; not built: more chats active than the list allows |
| G10 money and usage | the restart after a usage stop: built and tested by its own tests (13 Nov), switched on in the weekend config; it acts only once the command that opens the coordinator again is set on the other PC, and that command has not been tried. Breakers for disk room and for the rented-machine provider saying "suspended": built and tested. Spend caps per run: written only |
| G11 your decisions locked | built and tested, not tested in a real run; your three suspended permissions are written in the weekend list |
| G12 one coordinator, chats started only by it | the parallel weekend's kit (14 Nov: `chats.py`, the train, the job queue, the PC lock; the watcher counts chats and branches and stops the workers on a breaker): built and tested by its own tests and bench levels 1 and 2, not tried in a real run; that no other chat starts a chat: written only |
| G13 a second pair of eyes | built and tested by its own tests (13 Nov): an item is not done without a review file by someone other than its worker, naming the proof commit, with a pass verdict; switched on in the weekend config; not tried in a real run |
| G14 deleting made hard | built and tested by its own tests (13 Nov, with a real folder link, 68 command lines): a guard refuses a recursive delete through a link, of a protected folder, or of a path not written out exactly; the set-up tool wires it on the other PC (in work); not installed on this PC |
| G15 the Monday report | built and tested, not tested in a real run |
| G16 read or reported | built and tested by its own tests (13 Nov): a ledger entry that states a state is marked "read" with where, or "reported" with who and "not checked"; the Monday report prints the two apart and refuses a state with neither. What a chat says in between: written only |
| The zip maker, the setup tool, the preflight | built and tested; the preflight run on this PC (13 Nov, before 16:41) passed all but one line: this PC's global rules file is the older one, not the handbook's |
| The benchmark of the kit (`autopilot/bench/`, R370) | built; levels 1 and 2 pass in the coordinator's own run of 13 Nov (56 of 56 planted faults caught; the scripted weekend 29 of 29 checks); level 3, the practice run with real chats, built and never run |
| A dry run with every breaker tripped once on purpose | done as the benchmark's first level, in a sandbox (13 Nov 18:39: 56 of 56); not done on the real state folder of a real run |

## 8. Decisions you have made for it (13 Nov, 15:45 to 15:56)
When the strongest model's limit is reached, the work goes on with Opus 5.5 (R367). The other PC gets the keys and every tool (R358). Everything is packed into one zip (R359). Built today (R360). The live server: the two checked pieces before you leave, then nobody (R361). No cap on rented machines (R362). A check against running in circles (R363). Watchdogs and goals cleared (R364). Portable, a fresh start there and here (R365). Built on the whole history (R366).

## 9. Settled on 13 Nov, 16:09: "they are good and stay" (R368). The six choices as you kept them
1. **GitHub's protected main line, and a separate login for the weekend PC without admin rights: YES.** Two things only you can do: buy GitHub Pro (about $4 a month) and make the second login or restricted token. Until both exist, G3 is a script a chat can go round.
2. **Where finished work lands:** the weekend line, or the main lines as today. *Default: the weekend line.*
3. **Questions:** the narrower rule of G7 (yours wait, with every example; technical ones are answered with data and listed), or your wider order of 04:45 (answer everything on your behalf and save it). *Default: the narrower.*
4. **After a usage wave:** may a small scheduled program open the coordinator again when the stop flag is clear? *Default: yes, at most 3 times; without it the weekend ends at the first wave.*
5. **The weekend list** (section 5) and **the red lines** (G2): approve, strike, add.
6. **Your standing permissions suspended for the weekend** (chats may push the main lines; deploy at any time; changing system files on the server): yes or no for each. *Default: all three suspended.*
