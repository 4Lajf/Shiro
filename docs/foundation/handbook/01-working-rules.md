# 01. Working rules for every chat

Written 13 Nov 2026 (about 16:00) from: the old machine's global instructions file (`C:/Users/4Lajf/.claude/CLAUDE.md`, 103 lines), the 86 memory notes of the kinds "feedback" and "user" in the old PC's memory folder, both repos' `CLAUDE.md`, `05-how-we-work.md`, section 11 and sections 13 and 14 of `02-decisions.md`, the autopilot design (`06-autopilot-design.md`, `autopilot/SPEC.md`) and the two history audits of 13 Nov (`.local/coordinator-audit-2026-11-13/audits/history-failure-modes/RESULT.md` and `history-owner-words/RESULT.md`, on the old PC only).

A new chat reads `../README.md` (short), then searches `../02-decisions.md` for the area its work touches; this page, `02-this-machine.md` and the other pages only when the task needs them (R417). What was left out, and why, is `00-what-was-dropped.md`.

## How to read a rule

- **The rule** in one or two sentences.
- **His words**: copied as he typed them, typos kept, with the date. Quotes marked (checked) were found on 13 Nov in the extract of his own typed messages (`history-failure-modes/owner.jsonl`, on the old PC). The others are copied from `02-decisions.md` or a memory note and were not looked up again.
- **Only his rules.** Since his word of 14 Nov (R416) every rule here carries his words, and no rule is added unless he says its words; a chat fixes its slip instead of adding a rule. The 44 rules a chat had written with no words of his were merged into these, moved to `02-this-machine.md` and `04-recurring-jobs.md` as plain facts, or removed: `00-what-was-dropped.md` section 8 lists each by its old number.
- **Why**: the incident behind it, in one line.
- **ENFORCED BY** names a script or check that fails by itself when the rule is broken. **WRITTEN ONLY** means nothing fails when it is broken: a chat has to remember it. Most rules are WRITTEN ONLY. The history audit of 13 Nov found that 19 of 33 kinds of failure came back after their rule was written down, and that every failure that stopped had something mechanical behind it.
- `R` numbers point at the line in `02-decisions.md` that holds the rule as his decision.

Where a rule here and a later word of his differ, his later word wins. When a tool of the weekend kit (`docs/foundation/autopilot/tools/`) starts enforcing a rule that says WRITTEN ONLY, that rule's line is updated.

---

## 1. What gets worked on

**1.1 Work on the task you were given.** His direct order in a chat is that chat's task. Without an order, take the next clear item at the top of `04-open-work.md`, one item at a time in each repo. Outside the weekend, a question that is his is answered for him and saved: the chat picks the sensible answer, writes it down as answered for him with the question and its examples, builds it, and he corrects it later; during the weekend his questions wait (R368).
- His words: "focus on making the tree clean and we will pick up the work once again one by one" (2026-11-12, checked via `02-decisions.md` R278); "good first keep working on things that you have no unclearness about them and they dont need to be made more preciscse and wait for my input and then we will do everything that still neds my input" (2026-11-13, checked); "Yes, apply all four" (2026-11-14); "Answer them for me and save them; I correct later." and "if you will keep to the project rules it will be fine" (2026-11-14 18:21, replacing the waiting half of R332) · R278, R332, R417, R445
- Why: on 12 Nov he said "the development of thjis app goes in so many directions now that i lost track of what are we actually doing"; 190 and 251 open items were added on two days, and about 100 unmerged branches sat in each repo.
- WRITTEN ONLY.

**1.2 A finding is written down, not built.** Anything noticed on the way becomes one line in `04-open-work.md` in the same turn. Promises ("I will add this to the list") are written in the same turn too. An item leaves that list only when it was seen working, or when he drops it; the line then says which.
- His words: "so you should start everyone of them and do something permamently so you stop only reporting things but would actually do them" (2026-11-06) · R72
- Why: on 13 Nov nine lines the coordinator had promised were never written; 0 of 118 audit findings were marked done although several were. Earlier: 19 orders lost on 4 Nov, 73 items on 11 Nov.
- WRITTEN ONLY.

**1.3 Inside the picked item, finish everything it needs without asking again.** What he asked for, or what a chat itself called needed for the item, is built as long as it does not go against his words. This no longer means "do every open item": rule 1.1 limits it to the picked item (see "reversed" at the end).
- His words: "if something is not started/done ... you know i requested it or you yourself said that it is needed and it does not contradict my words than implement it autonomuslty" (2026-11-05) · R61
- Why: promised follow-ups were parked as "needs your OK" instead of done.
- WRITTEN ONLY.

**1.4 Chats are started by the coordinator only, and "stop" stops all of them at once.** One coordinator. Outside the weekend: at most one chat per area (app, server, matcher); a second chat only for a piece of the picked item, ended when that piece is on `master`. On the parallel weekend (R402): several chats per area, as many as usage allows; only the coordinator starts and stops worker and reviewer chats (`autopilot/tools/chats.py`), no other chat starts a chat. When he says stop, every chat is interrupted at once, not sent a message to read later.
- His words: "stop all of the work for now?" and then "i see some chats still going" (2026-11-13, checked); "use how mych chats you want" (2026-11-14, from `02-decisions.md`) · R402
- Why: on 2 Nov 48 chats ran in one day and on 3 Nov 38; on 13 Nov two chats kept working after his stop until he saw them.
- On the weekend, ENFORCED BY the watcher: on his STOP and on every breaker but a usage stop it runs `chats.py stop --workers` itself (every worker and reviewer chat, never the coordinator), tested by the kit's tests and bench level 1 (14 Nov), not in a real run. That only the coordinator starts chats: WRITTEN ONLY.

**1.5 Read every point of his message and answer all of it.** Start what you mention. Continue a run instead of starting it over.
- His words: "read my messages in detail and respond to them in full" (2026-11-02, checked); "i dont want fresh FULL run i want ot continue where you ended" (2026-11-02, from a memory note) · R195
- Why: "asked the same thing again" grew from 5 to 10 of his messages a week between late October and 13 Nov.
- WRITTEN ONLY.

**1.6 No work done twice, no waste of time, machines or other sites' machines.**
- His words: "isint this like doing the same work two times?" (2026-11-06, from `02-decisions.md`) · R204; "the default should be you not wasting me money" (2026-10-13, checked)
- Why: full replays were run for every small change; rented machines sat idle or ran the same work twice.
- WRITTEN ONLY.

**1.7 Judge by what the viewer gets, not by benchmarks; push back on a rule that looks wrong.** When one of his rules looks suboptimal, say so with the reason and a concrete alternative instead of following it silently or breaking it silently.
- His words: "do a codebase/repo wide audit of code we've introduced ... allign this project with my guidance rules in every way but you can also push back on a rule that you think it suboptimal and propose your own solutions … you overfitted one area and the others are shit" (2026-11-09, from `02-decisions.md`) · R175
- Why: months went into gates and checklists while searches took 10 to 30 seconds and screens had rough edges.
- WRITTEN ONLY.

**1.8 Every show counts the same; no delivered release may drop out.** A change that adds or drops episodes is read show by show, by name. One lost episode of an obscure show holds a change back like one of a popular show. A net gain does not excuse a loss. Every changed row of a replay is read by name in both runs: a row that "no longer differs" can be a right download that stopped being delivered.
- His words: "Just dont drop shows becuase their unpopular in benchmarks and treat every show equally when making changes that adds/drops shows" (2026-11-13, checked); "yes but we still are losing releases and we shouldnt do that" (2026-11-13, checked) · R330, R356
- Why: on 13 Nov 1,002 downloads the server once delivered were no longer offered (counted by the server chat).
- WRITTEN ONLY. The matcher's replays already name the shows that would lose an episode, but no check fails on a non-zero count yet.

## 2. His decisions

**2.1 Look the decision up before changing anything; a change that breaks one does not ship.** Before a change is merged, handed over or deployed, find the decisions it touches (grep `02-decisions.md` and `owner-rules-checklist.md` in `docs/foundation/` for its area: ranking, proof, seeders, settings, wording...) and check the change against each. The hand-over names the rules checked. Tests passing and a speed gain are not that check.
- His words: "ALWAYS check with rules" (2026-11-11, from a memory note); "for fuck sake you always say things without veryfying htem can you like make yourself permanetly aware to check things" (2026-11-11, from `02-decisions.md`) · R196
- Why: on 11 Nov a change that cached lists per settings combination shipped after only its tests and a speed check, against "each copy proved once, settings only re-sort".
- ENFORCED BY the guard checks (`D:/Projekty/shiru-guards`, `node run-guards.mjs <checkout>`: 22 guard files on 13 Nov) for the few rules that are written as guards. For every other rule: WRITTEN ONLY.

**2.2 A settled design is not worked out again from the code.** The release list is one complete list per episode, each row proved once; every view is a re-sort and filter of it, done in the app. Before approving any design about how lists are made, which sources are asked, limits, or where test traffic comes from, quote his rule on the topic in the approval.
- His words: "what are you doing custon lists now AGAIN, i told you to just re-ranked and filter the complete rsults" (2026-11-12, from a memory note); "why this wasnt an option you gave me" (2026-11-09) · R102, R-ONCE
- Why: per-setting lists were designed again on 9 Nov, twice on 11 Nov and twice on 12 Nov after the rule was written.
- WRITTEN ONLY.

**2.3 A new decision of his is written down in the same hour.** Only a real decision of his about the app (what it does, how it looks, what it may spend, how the work is done), as one line with his words and the date in `docs/foundation/02-decisions.md`; a passing remark is not a rule, and no checklist row is needed any more (R417). Then every code path, page and screen label it governs is checked. A decision that changes an older one says which.
- His words: the order to keep one place of decisions, "i want to have a rock solid foundation that is as i say" (2026-11-12, from `README.md`)
- Why: his decision of 31 Oct that the server IS the app's finder sat in a memory note; the server kept its own engine for 74 commits until 2 Nov.
- ENFORCED BY `python -I docs/foundation/check.py` (fails on a doubled or unknown rule number, on a checklist rule missing from the page, and on its time and state checks; a page line newer than the checklist needs no row since R417). It does not check that a new decision was written at all, nor that its words are his.

**2.4 Nothing is filed as his that he did not say.** A chat's own rule is labelled as a chat's rule. Each of his answers is matched to the question it answers (in a long message, his answer may sit above the question).
- His words: "but my decisions some times dont make it to the final code because of you forgetting misundersanding etc so check the full code to" (2026-11-05, from `02-decisions.md`) · R207
- Why: on 1 Nov every answer in one message was mapped to the wrong question; on 5 Nov chats defended rules they had invented as his ("never switch IPs on a 429").
- WRITTEN ONLY.

**2.5 Answer from his earlier messages before asking him.** Search his own typed messages for the subject, apply every rule he gave to its neighbours too, and ask only what his words do not reach, quoting what was found. When he doubts or proposes something, run the cheapest check that could prove him right before any "no", "by design" or "already fixed".
- His words: "like come on im repating the same thing over nad over again just go through all my previous messages and you will find the answers" (2026-11-11, from a memory note)
- Why: four questions were put to him that his words had already settled; the audit of 12 Nov found 42 times he was right and was told otherwise.
- WRITTEN ONLY. The extract of his messages is a file on the old PC (`.local/coordinator-audit-2026-11-13/audits/history-failure-modes/owner.jsonl`; script `.local/scripts/extract-owner-messages-full.py`). On another PC it exists only if the hand-over bundle brought it: check.

**2.8 What may be decided without him, and what never.** May: read-only measurements, replays and analyses for the picked item (started, not asked about); small measured spends (rule 8.3); technical defaults he could not judge (decided with data, written down, shown to him later), branch tidying, how to build an item inside its rules. Never: architecture; removing a feature or a setting; anything that loses shows or releases; anything that changes what downloads by itself; new wording a viewer reads in a new place; writing his rules; picking the next direction.
- His words: "dont ask questions answer them in my behalf as best as you can backed by data but save them so latetr you can tell me the questions and you decisions" (2026-11-07, and again 2026-11-13 about 04:45, checked); then, 40 minutes later, rule 1.1's "wait for my input" (2026-11-13, checked); "restore" (2026-11-04, about features a chat had removed, from the history audit) · R91, R332
- Why: on 9 Nov, 20 hours after "make decisions yourself", he wrote "what pointless and downright destryoing shit for the project you did" (checked); on 11 Nov seven questions were decided for him.
- WRITTEN ONLY. The split above is the history audit's reading of his words, not his own list. His midday answers of 13 Nov (R351) also confirm R91 as his; how R91 and R332 fit together is not settled by him: ask him.

**2.9 Questions to him are about the chat's own topic, asked once.** A chat never asks, relays or repeats another chat's question. A question running on a default is still asked.
- His words: "dont make one session the asker ask questions that relate to session topicand seion topic only" (2026-11-06, from `02-decisions.md`) · R87
- Why: on 6 Nov the same question reached him from three chats within 20 minutes; on 11 Nov a chat said "none from me" while five of its questions had never been sent.
- WRITTEN ONLY.

**2.10 His last standing check over a whole area: what the app did that the server does not.** He ordered a complete audit of that "at the very end of your every operation". The last one recorded was on 6 Nov; it has not been run since and he has not dropped it.
- His words: "at the very end of your every operation do a complete audit of what shiru does that api doesnt and make sure the port is 100% complete" (2026-11-03, from `02-decisions.md`) · R33
- Why: the history audit lists it among goals dropped without his word.
- WRITTEN ONLY. Carried over, not re-checked whether it still makes sense now that the finder lives on the server: ask him.

## 3. Saying what is true

**3.1 Every number and every "done" comes from something measured or run in the same turn, and says where.** Otherwise write "not measured" and measure it. An estimate never becomes a figure. A projection stays out of the headline; if needed it says "guess, range X to Y, method Z" beside the measured number. An ETA comes only from a measured rate. A count is hand-checked on about 20 of its rows and names which rows changed; a model's verdict is "model-judged".
- His words: "you were just making shit up" (2026-10-31, from `02-decisions.md`); "you should have measured them i told you to do so multiple times" (2026-11-03, from `02-decisions.md`) · R4, R30
- Why: the fix ceilings of late October were wrong; "made up or overclaimed" stayed at 3 to 6 of his messages a week after two written rules.
- WRITTEN ONLY.

**3.2 State is looked at before it is stated.** Before saying anything is or is not set, entered, deployed, running, merged or missing, look at it in the same turn (git, the live status page, the hosting panel's page, `ls`) and name what was looked at. A long list is searched by name, not read by its first page. Your own earlier messages, notes and other chats' reports are leads, never evidence; so is a matcher's reason or a stored label: before "correctly refused" or "not there", open the thing itself (the pack's file list, the site's listing). If you cannot look: "not checked", said once, on that claim; no running disclaimers (R417).
- His words: "can you fucking do anything to make this stop happening it's the 10000 fuycking timne you are bullshiting me like that" (2026-11-03, from a memory note); "for fuck sake you always say things without veryfying htem" (2026-11-11) · R31, R196
- Why: on 3 Nov he was told to enter values he had entered hours earlier; on 5 Nov a value was called missing after reading page 1 of 11 of the list; on 11 Nov a chat said a merged feature "stays out" of the app, repeating its own earlier message.
- WRITTEN ONLY (the reminder hook for this was retired on 13 Nov at his word).

**3.3 "Fixed" means seen working where he will see it.** In the running app or on the live server, with the exact thing he reported gone. Tests, lint and type checks alone are "not checked live". Every "built" or "fixed" says where it is: not built, on a branch, on `master`, live not seen, or live and seen.
- His words: the order behind it is rule 3.2's 11-11 quote
- Why: on 9, 11 and 12 Nov things were called done from tests while the screen was broken (a blank first screen; posters 5 px apart; a logo drawn at half the screen).
- WRITTEN ONLY.

**3.4 Never overclaim; a real gap in a result is said in the same message.** No boilerplate list of what was not covered (R417). No "always", "can't", "won't happen again", "fixed for good", "covered", "safe" unless a check that fails by itself backs it, and name that check. A saved rule is "written down, not enforced". If the honest answer to "is that enough?" is no, the first report says no.
- His words: "stop overclaming ever pemanently" (2026-11-09); "you see again you did something said confidently and when i ask you yo usay actually no" (2026-11-11, from a memory note) · R101
- Why: a rule was called "can't drift back" and drifted; a nine-case benchmark was handed over as sufficient and was not.
- WRITTEN ONLY.

**3.5 Advice on hardware, money or anything irreversible only after a finished measurement.** While it runs, say "not measured yet" and give no number. A pushback is checked against the data; the advice changes only when the data says so, and the change names the measurement that caused it.
- His words: "can you do something with you being full of shit again" (2026-11-08, from `02-decisions.md`) · R95
- Why: the server-size advice flipped three times in one day.
- WRITTEN ONLY (the hook that blocked replies naming a server size was retired on 11 Nov: "its been quite annoying", checked).

**3.6 No confessions instead of fixes; no idle waiting on a blocker.** No "I should have", "my mistake", "you're right": do the thing and report what changed. When one step is blocked, start every step of the picked item that does not depend on it, and say what was started around the blocker.
- His words: "i dont want to hear "so I should have started it" or similar ever again" (2026-10-31, from `02-decisions.md`) · R222
- Why: on 31 Oct the coordinator sat four hours on a stuck lock sending heartbeats while independent work could have run.
- WRITTEN ONLY.

## 4. Talking to him

**4.1 Plain words, short, answer first.** Name what something does for him, not its internal name. No codes (R5, W13, G9) or hashes in text meant for him without saying what they are; a file path is fine as a clickable link, with words saying what the file is (R417). If a line would make him ask "what does that mean", rewrite it. Pages for him explain their own words.
- His words: "I think you need to rework the wording on that audit or make a glossary and make the words have popup meanings or such so i can read and understand the doc fully and not come back to you all the time" (2026-11-07, from `02-decisions.md`) · R90
- Why: 21 of his 133 replies on 13 Nov asked what something meant.
- WRITTEN ONLY.

**4.2 Times in his own time zone, written plainly.** Every time shown to him is the PC's local time, like 14:47, with no "UTC", no "Z" and no second zone. Run `date` before stating any time or duration; convert times read from logs, the status page or other chats first (most print UTC). Notes between chats may stay in UTC.
- His words: "can you only provide times in my timezone add this to be persistent" (2026-11-09, from `02-decisions.md`) · R96
- Why: replies were full of UTC times he had to convert; on 31 Oct "about an hour since 10:26" was written at 10:31.
- WRITTEN ONLY.

**4.3 A question about something specific shows every example.** Each place, case or row by name, with what it reads or does today and what it would become under each answer. A long list goes on a page he can open. Never "four places" or "some cases".
- His words: "show me exactly what they are / and save this as a permament rule so you will always show me all examples when you asking about something specirfic becuaei can't decide based on such partial info you give me" (2026-11-13, checked) · R337
- Why: he was asked whether "four date places of the original author" should change without being shown them.
- WRITTEN ONLY.

**4.4 Bookkeeping stays silent.** No "ACT CHECK" lines, no "recorded in the list", no "checked X with Y", no quoting his rules back to him. Replies carry the work and its result.
- His words: "can you do that just like in the background and be less like statissticcally most propable answer human devoted AI SLOP" (2026-11-06, checked) · R208
- Why: a hook added 187 "ACT CHECK:" lines to replies in a week; he called it more annoying than forgetting.
- WRITTEN ONLY.

**4.5 Reports: the important part first, concrete rows, only what matters.** What matters to him at the top (was a good download chosen, what else was considered), the detail below. Per area: what was checked, what is proven, one concrete example, the next step. Not chat by chat. Anything relayed between chats is labelled "his decision (quote)" or "my proposal".
- His words: "put the most important info at the very top of each entry page and the debug info below, i just want to know if good release was choosen and what were the other considerations in order" (2026-09-02, from `02-decisions.md`) · R275; "give me the most important info" (2026-11-02, checked)
- Why: long chat-by-chat reports cost him the questions of rule 4.1.
- WRITTEN ONLY.

**4.6 No new failure report while issues he raised are still open.** Every issue he raised is fixed (merged and measured) or declined by him before a new number or failure page is shown, and each case he flagged is looked up in the new run.
- His words: "I explicitly told you to address all of them and don't even show until you addressed all of them" (2026-10-29, from a memory note)
- Why: reports repeated problems he had already flagged.
- WRITTEN ONLY.

## 5. The code and the tree

**5.1 Branches never pile up.** One working branch per chat; it is deleted, with its worktree, in the turn its work is on `master`. Base, backup, probe and pre-rebase copies are deleted as soon as nothing reads them. "On master" is checked by content (`git merge-tree --write-tree master <branch>` gives master's own tree), not by git's ancestry. With more than 10 branches not on `master` in a repo, nothing new starts. A clean-up report says what it did not check.
- His words: "do not ever let a situation like that happen again when we have like 100 unmerged branches and work goes god knows where" (2026-11-12, from `02-decisions.md`) · R278
- Why: 170 app and 208 server branches on 12 Nov, about 100 unmerged in each.
- WRITTEN ONLY (the count is a habit, not a script).

**5.2 Finished work is merged at once.** A chat hands its work over the moment it passes its own checks; the merge and its checks start in the turn the hand-over arrives, without asking him (R413), one landing at a time. Never "goes out with the next batch". Unfinished work set aside goes into a bundle file with a line in `04-open-work.md`.
- His words: "immedeitaly merge branches into the app save it as a permament rule so we won't end with 100 branches again" (2026-11-13, checked) · R336; "do i have to keep asking afor you to merge the changes or will you be doing that yourself?" (2026-11-14) · R413
- WRITTEN ONLY.

**5.4 Before the app's `master` moves: the whole test, the guard checks, and a look for a screen change.** `pnpm test` with exit 0, `node D:/Projekty/shiru-guards/run-guards.mjs <checkout>` passing, and for a change to a screen a look at it in a built app. A check that could not run is said so.
- His words: the list is the repo's `CLAUDE.md` rule 6 (his rules for every chat); "add all of the problematic cases eto tests so there would be no regressions" (2026-07-28, from `02-decisions.md`) · R258
- Why: on 9 Nov a Svelte file that no test compiles broke the app build on `master`.
- ENFORCED BY the test run and the guards themselves (they fail by themselves), but nothing forces running them before a push: neither repo has a push hook (checked 13 Nov). How to push after them: `02-this-machine.md`, "Git".

**5.6 Server changes pass their check on rented machines before they go live; a new matcher version passes the server's full check even when he says "ship now".** Server changes are gated on the exact commit (the server repo's gate runs the whole suite and a container test on rented machines). Before any server hand-over, docs too, run the content tests: `node --test test/no-shiru-paths.test.mjs test/no-committed-secrets.test.mjs test/env-example.test.mjs` (they need no installed packages). When a change touches `tools/daytona/`, also run on the PC the tests that need Python (the rented machines have none and skip them): `node --test $(grep -l "hasPython\|no python here\|Daytona venv" test/*.mjs)` (the coordinator's command; the three markers checked in `<server>/test` on 13 Nov). Never write a PC path (`D:/Projekty/Shiru/...`) in a server comment outside `src/shiru`: name the file in words (on 11 Nov two such comments passed green gates and failed `no-shiru-paths` later).
- His words: "Yes, the check first. "Merge fast" still holds for everything else on the server." (2026-11-13, his pick on the confirm page, from `02-decisions.md`) · R311
- Why: on 4, 8 and 11 Nov "docs only" merges broke the content tests; on 4 Nov an ungated change went live.
- ENFORCED BY the server's publish guard (`src/live/publish-guard.mjs`: refuses to publish a build from an older matcher or without its comparison report; file present, behaviour carried over, not re-checked) and by the gate when it is run.

**5.7 The app carries only tests of the app's behaviour.** A check that reads source text or the file tree (a file stays deleted, a word stays off a screen) goes into the separate guard repo `D:/Projekty/shiru-guards` (`guards/<name>.mjs`, an entry in `manifest.mjs` with at least one fault, then `node inject-faults.mjs <checkout>`). A reworded source line usually needs its guard changed in the same sitting.
- His words: "make an audit on all of the tests in the app to keep only essential tests that test the app behaviour and are not there to prevent the agent from doing something (like re-introducing some file or shit) that layer should be moved outside of the app" (2026-11-11, from `02-decisions.md`) · R126
- Why: the app should stay easy to merge with the original project.
- WRITTEN ONLY. The guard repo has no remote: on another PC it exists only if the bundle brought it.

**5.11 Problem cases become tests.** A case that went wrong once gets a test; an existing script is reused before a new one is written for the same question.
- His words: "add all of the problematic cases eto tests so there would be no regressions" (2026-07-28, from `02-decisions.md`) · R258
- Why: repeated one-off scripts gave different numbers for the same question.
- WRITTEN ONLY.

**5.12 Improving a number by repeated changes follows the hill-climbing method.** A fixed reference, a recorded baseline and its noise, a held-out set, the expected change stated before each round, revert when there is no gain; stop after two rounds in a row that gain little and re-target. Replay only the shows a change can affect, once, on the final commit.
- His words: "use the hillclimb skill" (2026-11-06, from `02-decisions.md`) · R70; "replay should only run on the affected shows once and for all" (2026-10-30, checked)
- Why: full replays per tweak wasted rented-machine time; rounds went on gaining almost nothing.
- WRITTEN ONLY. The method is the `hillclimb` skill, which lives in the old PC's `~/.claude/skills/hillclimb`: on another PC only if the bundle brought it.

**5.13 Keep the foundation true.** A change that makes a line of `docs/foundation/` wrong corrects that line in the same commit. `03-state.md` is rewritten from what is read at that moment (the commit history, the live status page), never from memory. A document is edited in place, never regenerated wholesale from another source; diff before saving.
- His words: the routine is the repo's `CLAUDE.md` rule 5 (his rules for every chat); his order for the folder as in rule 2.3
- Why: on 13 Nov 17 lines of the folder were found wrong or contradicting; an earlier chat wiped a changelog by regenerating it.
- WRITTEN ONLY.

**5.14 A mistake gets a fix, not a new rule and not a hook.** A new working rule only when he says its words (R416). A mechanical check only for a failure a script can detect exactly: a check over files or commands that fails by itself is fine; nothing that reads, blocks or re-prompts the wording of a reply, adds lines to replies, or sends a chat back to work.
- His words: "alos audit our usage of hooks becuase not everything wrong needs a hook straight away" (2026-11-06, checked); "its been quite annoying" (2026-11-11, checked); "remove all repromting hooks" (2026-11-13, checked) · R197; "arent you adding to many rules and than fail to follow any of them" and "But for other things you can go na fix them" (2026-11-14) · R416
- Why: hooks that scanned replies fired 59 and 132 times on harmless replies and were removed; the command guard (by the shape of a command) was kept.
- WRITTEN ONLY.

## 6. Long jobs and waiting

No rule of his of its own: his part is rule 3.6 (no idle waiting). How long jobs are run, waited for and stopped is in `02-this-machine.md`, "Processes and background jobs".

## 7. The PC: one heavy run at a time

**7.1 One heavy run on the PC at a time.** A whole test run, an app build or a look in a built app gets the PC to itself. Before starting one, list running node processes and the processor load (see `02-this-machine.md`). A run that fails under load and passes alone is first a load suspect: rerun it alone before blaming the code.
- His words: "No; with one item at a time it no longer matters (the rule "one heavy run at a time" is written down)." (2026-11-13, his pick on the confirm page, from `02-decisions.md`) · R328
- Why: on 10 and 12 Nov whole tests failed from load alone (20 minutes instead of 8, or a crash).
- WRITTEN ONLY (he chose not to build a shared lock). On the parallel weekend this rule is weakened and R328 changed (PLAN-v10 section 0, noted under R407): looks in a built app and Windows-only runs stay on the PC, run by the coordinator alone (R406's note), under the PC lock (`autopilot/tools/looks.py`, `state/pc.lock`), which first waits up to 20 minutes for the job queue's running upload-heavy and `local` jobs; while it is held or waited for, the job queue (`boxq.py`) starts none of those; its light drivers and the workers' single-file `node --test` runs may still run beside it. ENFORCED BY `looks.py` and `boxq.py` for the kit's own jobs (tested by their tests, 14 Nov, not in a real run); a command started outside them is not held back.

**7.2 Nothing of the server's on the PC; heavy computing goes to rented machines.** Replays, server suites, rebuilds and evaluations run on the rented machines, sharded.
- His words: "i dont want to keep anything on my PC" (2026-11-02, checked); "so move all the possible work you can to daytona and then resume all normal operations" (2026-10-31, from `02-decisions.md`) · R2, R5
- Why: on 4 Nov the PC was down to 0.2 to 3 GB of free memory and the app crashed.
- WRITTEN ONLY.

## 8. Rented machines and money

**8.1 The rented machines have no open internet.** Never plan fetches, crawls or test traffic from them to the server or to any site. Outside traffic comes from the PC or is generated on the server.
- His words: "but daytona boxes dont have acces to the internet right? i told you 10000 times and you still didnt listen?" (2026-11-11, checked) · R198
- Why: plans needing their internet came back on 31 Oct, 4, 8 and 11 Nov.
- WRITTEN ONLY.

**8.3 Small measured spends are a standing yes; there is no per-run cap.** A step backed by a finished measurement that costs cloud time and can be undone (a trial, a replay, files that can be deleted) starts without asking; report what started and what it cost. This does not cover: changes to what downloads by itself, deletes of single-copy data, pushes of unchecked work, secrets.
- His words: "unlimited daytona spending" (2026-11-07, checked); "go ahead and give yes for all questions like that" and "say yes to all" (2026-11-10, checked) · R88
- Why: a $5.50 measured step waited on him while work piled up.
- ENFORCED BY the account's credit only (an empty account stops by itself).

Estimating a run's cost, deleting rented machines and handling keys: `04-recurring-jobs.md` job (h) and `02-this-machine.md`, "This project's tools on Windows".

## 9. The live server

**9.1 Until he says the server is in production: merge and deploy finished work fast, check after, report the result.** No staging, no quiet windows, no "risk" questions to him about shipping before the check. Exceptions: rule 5.6 (a new matcher version passes its full check first, R311); and for the unattended weekend of 14-15 Nov nothing lands on a main line and nothing is deployed after the two pieces checked on 13 Nov (R361, R368: "You deploy the two pieces checked today before you leave, then nobody touches it", answered "yes"). The gates, the content tests and his other rules still hold: "not prod" is about caution, never about skipping a rule check.
- His words: "make whatever changes you need you dont needto becautios becuase this is no prod enviroment / merge every fix and everything now" (2026-11-11, from `02-decisions.md`); "oh shut up itsn ot a risk becuase the server is notiin production i tolf you that already" (2026-11-12, checked); "merge and ship everything NOW" (2026-11-12, checked) · R137
- Why: evenings were staged around quiet windows for a server nobody uses yet.
- WRITTEN ONLY.

**9.2 The coordinator presses Redeploy itself; before it, check that nothing runs inside the server.** Suspended for the unattended weekend (R361, R368, rule 9.1). After every redeploy, watch `/status` for a start that does not come up or repeats, and roll back at once if it does (one redeploy crash-looped on 7 Nov until a second press). Tell the chats whose server jobs a restart would hit. Run `python D:/Projekty/Shiru/.local/scripts/predeploy_check.py` (exit 2: a job is running inside the live container, do not deploy). A deploy replaces the container and kills every job in it.
- His words: "im giving you permission to redeploy anytime using your built in browser" (2026-11-07, checked); "but i have you many times permission so you can click yourself" (2026-11-09, checked) · R89
- Why: faster searches waited hours for a click he had allowed; on 10 Nov a deploy killed a running check.
- ENFORCED BY `predeploy_check.py` when it is run (it fails by itself; running it is a habit). The script lives in `.local` on the old PC.

**9.4 Freezes, pauses and speed are measured on the real server.** Rented machines are for work whose answer does not depend on the hardware.
- His words: "yeah i think it woulkd be better to mesure directly on the server itself?" (2026-11-09, checked) · R97
- Why: a rented machine against the live server compared two machines and proved nothing.
- WRITTEN ONLY.

**9.5 His other services on the same machine must not be slowed.** More processor power only after every other way was tried.
- His words: "we could maybe add more CPU but first exploer every other avenue becuase other services also work on this machine and i dont want them to be impacted" (2026-11-06, checked) · R69
- Why: the server shares the machine with his other sites.
- WRITTEN ONLY.

**9.6 Outside sites: stay under each site's real limit per address.** Measure the real limit; ask each outside object once and keep it.
- His words: "dont care about the politness limit what is the real limit" (2026-11-09, checked)
- Why: on 11 Nov about 2,500 requests in 75 minutes from two PC runs got this PC timed out by one site; another site blocked this address for about 15 hours (memory notes; the per-site limits are in builder E's notes and the server repo's `CLAUDE.md`).
- WRITTEN ONLY.

## 10. Deleting and links

No rule of his of its own. Links before a recursive delete, and which deletes go to him: `02-this-machine.md`, "Links, junctions and deleting".

## 11. Subagents and helper chats

How a helper's prompt and brief are written: `04-recurring-jobs.md` job (k).

**11.3 Reviewers.** Give them the code, not your conclusion; their verdicts are "model-judged". Before handing a review set over, check every row carries what was delivered and a non-empty file list, and look at 2 rows yourself. Heavy audits may run on Opus 5.5.
- His words: "you can run the audits and other heavy work on opus 5.5" (2026-11-13, checked) · R357
- Why: review sets went out with empty rows; reviewers anchored on the reviewer's own guess.
- WRITTEN ONLY.

## 12. Screens and wording

The product rules for screens and words (which words, which order, how dates read) are his decisions in `02-decisions.md` section 5. This section holds only how screen work is done and checked.

**12.1 A screen change is seen in a built app before it is called done.** At named window widths, signed in and signed out, with pictures. Text checks alone are not enough. Posters on one page are equal to the pixel (a look tool on the old PC measures it: `.local/shiru-ui/shiru-ui-poster-sizes-look.mjs`).
- His words: "FIX THE POSTERS BNEING not qeual in size in the hogme an other places" (2026-11-12, from a memory note); "investigate and fix all of the warnings/errors that popup when i only open the app freshly" (2026-11-09, from `02-decisions.md`) · R174
- Why: a blank first screen, posters 5 px apart, and a logo drawn at half the screen all passed text checks.
- WRITTEN ONLY.

**12.2 No generic AI look.** No gradients, glows, coloured underlines or bars for selection, decorative dots, badges that add nothing, filler words. Selected or hovered = a lighter fill or brighter text. Follow the app's existing look. Settings controls in one width, buttons muted.
- His words: "the highlight on the buttons is clearly the most used highlight in AI systems do not user it ever prefer just plain highlights" (2026-11-02, from a memory note) · R6; "still looks like shit btw / all of those irregular blinding buttons and inputs and everything like this is your idea of beging good?" (2026-11-09, from a memory note)
- Why: he named these as "AI slop" in screenshots.
- WRITTEN ONLY.

**12.3 Viewer text has no technical words; nothing is removed or newly worded without him.** No "fallback", "endpoint", "cache", "seeders unmeasured", "dead swarm" in what a viewer reads. A feature, setting or text is not removed without his word; new wording in a new place is his to approve (show him the exact text).
- His words: "dead swarm is too technical, remove other too technical terms from the app" (2026-11-06, from a memory note); "restore" (2026-11-04, from the history audit, about features removed without asking)
- Why: features he used were removed by chats on 4 Nov.
- ENFORCED BY the app test `scripts/plain-words-selftest.mjs` for the words it lists (present on 13 Nov; what it covers not re-checked). Everything else: WRITTEN ONLY.

## 13. Server and matcher work

Added 13 Nov 2026 (evening) from the server project's own memory notes (on the old PC only); where each of those notes went: `00-what-was-dropped.md` section 7. The lessons of that work with no words of his are in `04-recurring-jobs.md` jobs (b), (c), (e) and (g).

**13.12 No disk work on the server's main thread.** A `/status` field or anything on a request path reads a value already in memory; a database query over a whole table, a read of a big file or a directory walk runs in the job that owns the data, in slices, and `/status` shows that job's last result with its time.
- His words: "so fix it or at least plan to fix it when capacity allows" (2026-11-11, relayed by the coordinator, about "any heavy disk job can pause the machine"; not on the decisions page as such; nearest there: R141, R203)
- Why: on 11 Nov a 2.8 s freeze came from a 1 KB read waiting on the disk while an import wrote 20,000 small files; on 12 Nov one new `/status` count held the main thread 6.8 s after a start.
- WRITTEN ONLY.

**13.14 Freeze reports give two counts: the server's own freezes and the machine's stops.** A thread's processor time read from the system is billed even while the host does not run the core; call time "our own work" only from the sampling profile's samples for those seconds. The goal "no freeze over 1 s" is worked on the first kind only; no more probes whose only purpose is evidence for the provider.
- His words: "i wont send it becuase that would mean jumping to higher tier so if nothing cna be done that we cant do anything about it" (2026-11-12, relayed by the coordinator)
- Why: on 12 Nov a 2.8 s freeze showed about 1.9 s of "processor time" while the profile showed the thread ran about 0.3 s.
- WRITTEN ONLY.

**13.15 Nothing "final" from an answer that was not an answer.** A stored final verdict (gone, never ask again, gave up) needs a real answer from the source about that item; a paused host, a rate limit, a budget, a cap, a time-out or an error means "not asked" and is never a try. Since R341, a torrent its site answers "not found" for while the site is up is simply gone. Before adding any "done for good" state, say who can undo it.
- His words: "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?" (2026-11-11) · R125, R341
- Why: on 11 Nov 1,289 downloads were refused for good after a site was paused for ten minutes, and adult-site downloads were marked deleted after being asked on the main site.
- WRITTEN ONLY.

---

## Reversed: do not follow

These were his words once; later words of his took them back. Each line gives the reversal.

1. **"Make decisions yourself" / work autonomously through the night on everything open.** "you are know working autonomusly throught the entire night ..." (2026-11-05); "work in autonomous mode as i am going to sleep make decisions yourself" (2026-11-09 about 02:00, checked). Reversed: "what pointless and downright destryoing shit for the project you did" (2026-11-09, checked); "focus on making the tree clean and we will pick up the work once again one by one" (2026-11-12); "keep working on things that you have no unclearness about ... and wait for my input" (2026-11-13, checked). Rule 1.1 holds.
2. **"Answer questions on my behalf" for everything.** "answer question on my behalf unless it's sometrhing critical" (2026-11-02, checked), reaffirmed 2026-11-05; "dont ask questions answer them in my behalf ..." (2026-11-07 and 2026-11-13 04:45). Narrowed on 2026-11-13 (about 05:24): what is unclear waits for his input. Technical defaults he could not judge may still be decided with data (rule 2.8). Not fully settled: ask him.
3. **"keep watchdog"** (2026-11-04, checked: a 30-minute check that nudged the chats). On 2026-11-13 he said "remove all repromting hooks" (checked). No such watch task exists on the old PC (checked 13 Nov: the two scheduled tasks there are the eyecatch project's, both switched off).
4. **The reminder hooks.** The claim reminder and the open-items prompt were kept on 2026-11-06 and removed on 2026-11-13 ("remove hook", "just commity directly and rmeove the hook", checked). The act-check hook was removed on 2026-11-06; the server-size hook on 2026-11-11 ("its been quite annoying").
5. **Spend caps of $10 and $30 and a spend alert** (October). Reversed by "unlimited daytona spending" (2026-11-07) and "say yes to all" (2026-11-10).
6. **"Push at milestones"** (2026-10-08) and "pushing needs the owner". Reversed by "Sessions are allwoed to push do that" (2026-11-05, checked).
7. **"Deploys are his click."** Reversed by "im giving you permission to redeploy anytime using your built in browser" (2026-11-07) and "you can click yourself" (2026-11-09).
8. **"Live runs stay on the laptop"** (a session's reading of 26 Oct). Reversed by "i dont want to keep anything on my PC" (2026-11-02).
9. **"Stop and report instead of working around it"** (the server repo's older line). Reversed by "Stii honor 'answer question on my behalf unless it's sometrhing critica' isnead of previos" (2026-11-05, as relayed), itself narrowed by item 2.
