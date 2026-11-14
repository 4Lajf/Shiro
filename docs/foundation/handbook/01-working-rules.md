# 01. Working rules for every chat

Written 13 Nov 2026 (about 16:00) from: the old machine's global instructions file (`C:/Users/4Lajf/.claude/CLAUDE.md`, 103 lines), the 86 memory notes of the kinds "feedback" and "user" in the old PC's memory folder, both repos' `CLAUDE.md`, `05-how-we-work.md`, section 11 and sections 13 and 14 of `02-decisions.md`, the autopilot design (`06-autopilot-design.md`, `autopilot/SPEC.md`) and the two history audits of 13 Nov (`.local/coordinator-audit-2026-11-13/audits/history-failure-modes/RESULT.md` and `history-owner-words/RESULT.md`, on the old PC only).

A new chat needs this page, `02-this-machine.md`, and the foundation (`../README.md`, `../02-decisions.md`, `../04-open-work.md`). Nothing else. What was left out, and why, is `00-what-was-dropped.md`.

## How to read a rule

- **The rule** in one or two sentences.
- **His words**: copied as he typed them, typos kept, with the date. Quotes marked (checked) were found on 13 Nov in the extract of his own typed messages (`history-failure-modes/owner.jsonl`, on the old PC). The others are copied from `02-decisions.md` or a memory note and were not looked up again. "No words of his: a session's rule" means a chat wrote the rule after an incident; he never said it.
- **Why**: the incident behind it, in one line.
- **ENFORCED BY** names a script or check that fails by itself when the rule is broken. **WRITTEN ONLY** means nothing fails when it is broken: a chat has to remember it. Most rules are WRITTEN ONLY. The history audit of 13 Nov found that 19 of 33 kinds of failure came back after their rule was written down, and that every failure that stopped had something mechanical behind it.
- `R` numbers point at the line in `02-decisions.md` that holds the rule as his decision.

Where these rules and `05-how-we-work.md` differ, his later words win. On 13 Nov a set of tools for unattended work was being built in `docs/foundation/autopilot/tools/` (`ledger.py`, `worklist.py`, `gate.py`, `stopflag.py`, `watcher.py`, `decisions_lock.py`, `report.py`). None of it was in force when this page was written. If they are installed later, several rules below that say WRITTEN ONLY get a mechanical check; update the rule's line when that happens.

---

## 1. What gets worked on

**1.1 One item at a time, and only the item that is picked.** Clear work is done in the order written at the top of `04-open-work.md`, one item at a time in each repo, handed out by the one coordinator chat. Anything that needs his word goes on the waiting list there and is not decided for him. No chat starts anything by itself.
- His words: "focus on making the tree clean and we will pick up the work once again one by one" (2026-11-12, checked via `02-decisions.md` R278); "good first keep working on things that you have no unclearness about them and they dont need to be made more preciscse and wait for my input and then we will do everything that still neds my input" (2026-11-13, checked) · R278, R332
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

**1.8 Every show counts the same; no delivered release may drop out.** A change that adds or drops episodes is read show by show, by name. One lost episode of an obscure show holds a change back like one of a popular show. A net gain does not excuse a loss.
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

**2.3 A new decision of his is written down in the same hour.** With his words and the date, into `docs/foundation/02-decisions.md` and `docs/foundation/owner-rules-checklist.md`; then every code path, page and screen label it governs is checked. A decision that changes an older one says which.
- No new words of his for the routine; the order to keep one place of decisions: "i want to have a rock solid foundation that is as i say" (2026-11-12, from `README.md`)
- Why: his decision of 31 Oct that the server IS the app's finder sat in a memory note; the server kept its own engine for 74 commits until 2 Nov.
- ENFORCED BY `python -I docs/foundation/check.py` (exit 0 only when the page and the checklist name the same rules; ran clean on 13 Nov 16:01 with 368 rules). It does not check that a new decision was written at all, nor that its words are his.

**2.4 Nothing is filed as his that he did not say.** A chat's own rule is labelled as a chat's rule. Each of his answers is matched to the question it answers (in a long message, his answer may sit above the question).
- His words: "but my decisions some times dont make it to the final code because of you forgetting misundersanding etc so check the full code to" (2026-11-05, from `02-decisions.md`) · R207
- Why: on 1 Nov every answer in one message was mapped to the wrong question; on 5 Nov chats defended rules they had invented as his ("never switch IPs on a 429").
- WRITTEN ONLY.

**2.5 Answer from his earlier messages before asking him.** Search his own typed messages for the subject, apply every rule he gave to its neighbours too, and ask only what his words do not reach, quoting what was found.
- His words: "like come on im repating the same thing over nad over again just go through all my previous messages and you will find the answers" (2026-11-11, from a memory note)
- Why: four questions were put to him that his words had already settled.
- WRITTEN ONLY. The extract of his messages is a file on the old PC (`.local/coordinator-audit-2026-11-13/audits/history-failure-modes/owner.jsonl`; script `.local/scripts/extract-owner-messages-full.py`). On another PC it exists only if the hand-over bundle brought it: check.

**2.6 When he doubts or proposes something, check before answering.** First search his earlier words on the topic and quote them; then run the cheapest check that could prove him right, and answer with its result. "No", "by design", "already fixed", "not needed", "it can't" are not sent before that check. If the check does not fit in the turn, the answer is "not checked yet, running X".
- No words of his: a session's rule (from the audit he ordered: "condunt an indepth audiot in side chat in other times i were right and you were saying io was wrong and act on the results", 2026-11-12) · W2
- Why: that audit found 42 times since 28 Oct he was right and was told otherwise.
- WRITTEN ONLY.

**2.7 Look inside before calling a refusal right.** Before writing "correctly refused", "not there", "no living download", "rare" or "not fixable", open the thing itself in the same turn (the pack's file list, the site's listing, the stored answer of every episode in the count) and say what was opened. A matcher's reason or a stored label is a lead.
- No words of his: a session's rule (same audit) · W1
- Why: 84 of 86 Pokémon episodes called "correctly refused" were inside the packs; on 13 Nov 49 of 157 shown reasons were wrong.
- WRITTEN ONLY.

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

**3.1 Every number and every "done" comes from something measured or run in the same turn, and says where.** Otherwise write "not measured" and measure it. An estimate never becomes a figure. A projection stays out of the headline; if needed it says "guess, range X to Y, method Z" beside the measured number. An ETA comes only from a measured rate. A number copied from a plan, a note or an earlier message was not measured in this turn: count it again from where it lives now (tasks: `weekend-list.json`; time: the clock) before it is said; his words of 14 Nov, after "22 tasks" was taken from the morning's plan while the list held 25: "again you did not checked whike giving your answer where are your guidelines".
- His words: "you were just making shit up" (2026-10-31, from `02-decisions.md`); "you should have measured them i told you to do so multiple times" (2026-11-03, from `02-decisions.md`) · R4, R30
- Why: the fix ceilings of late October were wrong; "made up or overclaimed" stayed at 3 to 6 of his messages a week after two written rules.
- WRITTEN ONLY.

**3.2 State is looked at before it is stated.** Before saying anything is or is not set, entered, deployed, running, merged or missing, look at it in the same turn (git, the live status page, the hosting panel's page, `ls`) and name what was looked at. A long list is searched by name, not read by its first page. Your own earlier messages, notes and other chats' reports are leads, never evidence. If you cannot look: "not checked".
- His words: "can you fucking do anything to make this stop happening it's the 10000 fuycking timne you are bullshiting me like that" (2026-11-03, from a memory note); "for fuck sake you always say things without veryfying htem" (2026-11-11) · R31, R196
- Why: on 3 Nov he was told to enter values he had entered hours earlier; on 5 Nov a value was called missing after reading page 1 of 11 of the list; on 11 Nov a chat said a merged feature "stays out" of the app, repeating its own earlier message.
- WRITTEN ONLY (the reminder hook for this was retired on 13 Nov at his word).

**3.3 "Fixed" means seen working where he will see it.** In the running app or on the live server, with the exact thing he reported gone. Tests, lint and type checks alone are "not checked live". Every "built", "fixed", "merged", "is in", "stays out" carries one of five states read in the same turn: not built / on a branch (name) / on `master` (commit) / live, not seen / live, seen (where). A plan or a design is never told in the present tense: "the plan says the app's tests will run on 7 rented machines (not built)", never "the app's tests run on 7 rented machines"; a description of a plan names each piece's state too.
- His words: the order behind it is rule 3.2's 11-11 quote; the five states are a session's rule (W3, from the 12 Nov audit); the plan line: "see, that's what the guardrails are for to stop you from saying misleading things nad you still are doing it" (14 Nov)
- Why: on 9, 11 and 12 Nov things were called done from tests while the screen was broken (a blank first screen; posters 5 px apart; a logo drawn at half the screen).
- WRITTEN ONLY.

**3.4 Never overclaim; say what a result does not cover, in the same message.** No "always", "can't", "won't happen again", "fixed for good", "covered", "safe" unless a check that fails by itself backs it, and name that check. A saved rule is "written down, not enforced". If the honest answer to "is that enough?" is no, the first report says no.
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

**3.7 Counts are checked row by row.** Before reporting a count of "wrong", "dead" or "absent", hand-check about 20 of those rows against the raw source. A count given as a cause covers every item or says "sample of N". Comparisons name which rows changed, never only how many. A number decided by the code under test is "self-certified" until an independent sample backs it; a model's verdict is "model-judged". Every target or metric is defined the first time it appears; never invent a target he did not set.
- No words of his: a session's rule (the old global instructions)
- Why: on 4 Nov "0 changed" hid that 278 of 500 served answers changed a field; One Piece's 229 got three wrong explanations before the full count.
- WRITTEN ONLY.

**3.8 A measurement says in advance what a correct result looks like.** Before it runs, write the expected result on one named case, so a run that measured the wrong thing is caught.
- No words of his: a session's rule (from the autopilot design, 13 Nov)
- Why: on 13 Nov the seeder line was measured twice on the wrong thing ($2.22).
- WRITTEN ONLY.

**3.9 A check script gives its own verdict.** It ends with PASS or FAIL built from the facts it needs, exits non-zero unless PASS, and first proves its setup took effect (the stand-in server was asked, the seed is in the store).
- No words of his: a session's rule
- Why: on 11 Nov a check printed its findings, always exited 0, and was read as a pass although nothing had been tested.
- WRITTEN ONLY.

## 4. Talking to him

**4.1 Plain words, short, answer first.** Name what something does for him, not its internal name. No codes (R5, W13, G9), hashes or file paths in text meant for him without saying what they are. If a line would make him ask "what does that mean", rewrite it. Pages for him explain their own words.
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

**5.2 Finished work is merged at once.** A chat hands its work over the moment it passes its own checks; the merge and its checks start in the turn the hand-over arrives. Never "goes out with the next batch". Unfinished work set aside goes into a bundle file with a line in `04-open-work.md`.
- His words: "immedeitaly merge branches into the app save it as a permament rule so we won't end with 100 branches again" (2026-11-13, checked) · R336
- Why: as 5.1.
- WRITTEN ONLY.

**5.3 Only the coordinator merges into `master`.** A side chat works on its own branch in its own worktree, cut from the current `master`, and hands over the branch name and commit with its test results.
- No words of his: a session's rule (coordinator, 6 Nov, after a side chat merged into the shared checkout)
- Why: two chats pushing `master` at once raced each other on 6 Nov.
- WRITTEN ONLY.

**5.4 Before the app's `master` moves: the whole test, the guard checks, and a look for a screen change.** `pnpm test` with exit 0, `node D:/Projekty/shiru-guards/run-guards.mjs <checkout>` passing, and for a change to a screen a look at it in a built app. A check that could not run is said so.
- No words of his for this list (the repo's `CLAUDE.md` rule 6); his: "add all of the problematic cases eto tests so there would be no regressions" (2026-07-28, from `02-decisions.md`) · R258
- Why: on 9 Nov a Svelte file that no test compiles broke the app build on `master`.
- ENFORCED BY the test run and the guards themselves (they fail by themselves), but nothing forces running them before a push: neither repo has a push hook (checked 13 Nov).

**5.5 A push is its own command, sent only after reading the test result.** Never `tests ; push` or `tests | grep ... ; push`.
- No words of his: a session's rule
- Why: on 10 and 11 Nov a push chained after a failing test went out.
- WRITTEN ONLY.

**5.6 Server changes pass their check on rented machines before they go live; a new matcher version passes the server's full check even when he says "ship now".** Server changes are gated on the exact commit (the server repo's gate runs the whole suite and a container test on rented machines). Before any server hand-over, docs too, run the content tests: `node --test test/no-shiru-paths.test.mjs test/no-committed-secrets.test.mjs test/env-example.test.mjs` (they need no installed packages). When a change touches `tools/daytona/`, also run on the PC the tests that need Python (the rented machines have none and skip them): `node --test $(grep -l "hasPython\|no python here\|Daytona venv" test/*.mjs)` (the coordinator's command; the three markers checked in `<server>/test` on 13 Nov). Never write a PC path (`D:/Projekty/Shiru/...`) in a server comment outside `src/shiru`: name the file in words (on 11 Nov two such comments passed green gates and failed `no-shiru-paths` later).
- His words: "Yes, the check first. "Merge fast" still holds for everything else on the server." (2026-11-13, his pick on the confirm page, from `02-decisions.md`) · R311
- Why: on 4, 8 and 11 Nov "docs only" merges broke the content tests; on 4 Nov an ungated change went live.
- ENFORCED BY the server's publish guard (`src/live/publish-guard.mjs`: refuses to publish a build from an older matcher or without its comparison report; file present, behaviour carried over, not re-checked) and by the gate when it is run.

**5.7 The app carries only tests of the app's behaviour.** A check that reads source text or the file tree (a file stays deleted, a word stays off a screen) goes into the separate guard repo `D:/Projekty/shiru-guards` (`guards/<name>.mjs`, an entry in `manifest.mjs` with at least one fault, then `node inject-faults.mjs <checkout>`). A reworded source line usually needs its guard changed in the same sitting.
- His words: "make an audit on all of the tests in the app to keep only essential tests that test the app behaviour and are not there to prevent the agent from doing something (like re-introducing some file or shit) that layer should be moved outside of the app" (2026-11-11, from `02-decisions.md`) · R126
- Why: the app should stay easy to merge with the original project.
- WRITTEN ONLY. The guard repo has no remote: on another PC it exists only if the bundle brought it.

**5.8 Measuring two versions: pinned worktrees, one frozen input.** Both arms run from worktrees pinned at exact commits (`git worktree add --detach <path> <commit>`), never a control made with `git stash`, on one input pack whose hash is in both results. A worktree whose commit is in a gate is not touched until the gate's result exists. When a figure moves unexpectedly, check every worktree for other chats' edits first.
- No words of his: a session's rule
- Why: on 4 Nov two identical arms differed on 347 of 500 rows because the live data changed between them; on 11 Nov a merge in a gating worktree made the gate read "not clean".
- WRITTEN ONLY.

**5.9 After merging parallel branches: look for undefined names; compile changed Svelte files; load changed ES modules.** Lint changed JavaScript for undefined names before the suite (a clean merge can drop an import). Compile every changed `.svelte` file. Check an ES module by importing it, not with `node --check` (which passes a file that fails to load).
- No words of his: a session's rule
- Why: 10 Oct a merge dropped an import; 9 Nov a Svelte parse error broke `master`; a module with a bad character passed `node --check` and never loaded.
- WRITTEN ONLY.

**5.10 Commit with explicit paths.** Never `git add -A`.
- No words of his: a session's rule
- Why: chats share checkouts with other chats' files and untracked data.
- WRITTEN ONLY.

**5.11 Reuse before writing.** Before writing a fetch, probe or test script, search the repos' script folders for one that exists and reuse its data source. Problem cases become tests.
- His words: none found for "reuse": `02-decisions.md` R276 files it under his message of 2026-10-17, whose words in the extract are only about merging. "add all of the problematic cases eto tests so there would be no regressions" (2026-07-28, from `02-decisions.md`) · R258
- Why: repeated one-off scripts gave different numbers for the same question.
- WRITTEN ONLY.

**5.12 Improving a number by repeated changes follows the hill-climbing method.** A fixed reference, a recorded baseline and its noise, a held-out set, the expected change stated before each round, revert when there is no gain; stop after two rounds in a row that gain little and re-target. Replay only the shows a change can affect, once, on the final commit.
- His words: "use the hillclimb skill" (2026-11-06, from `02-decisions.md`) · R70; "replay should only run on the affected shows once and for all" (2026-10-30, checked)
- Why: full replays per tweak wasted rented-machine time; rounds went on gaining almost nothing.
- WRITTEN ONLY. The method is the `hillclimb` skill, which lives in the old PC's `~/.claude/skills/hillclimb`: on another PC only if the bundle brought it.

**5.13 Keep the foundation true.** A change that makes a line of `docs/foundation/` wrong corrects that line in the same commit. `03-state.md` is rewritten from what is read at that moment (the commit history, the live status page), never from memory. A document is edited in place, never regenerated wholesale from another source; diff before saving.
- No words of his for the routine (the repo's `CLAUDE.md` rule 5); his order for the folder as in rule 2.3
- Why: on 13 Nov 17 lines of the folder were found wrong or contradicting; an earlier chat wiped a changelog by regenerating it.
- WRITTEN ONLY.

**5.14 A mistake gets a written rule first; a mechanical check only for a failure a script can detect exactly.** A check over files or commands that fails by itself is fine. Nothing that reads, blocks or re-prompts the wording of a reply, adds lines to replies, or sends a chat back to work.
- His words: "alos audit our usage of hooks becuase not everything wrong needs a hook straight away" (2026-11-06, checked); "its been quite annoying" (2026-11-11, checked); "remove all repromting hooks" (2026-11-13, checked) · R197
- Why: hooks that scanned replies fired 59 and 132 times on harmless replies and were removed; the command guard (by the shape of a command) was kept.
- WRITTEN ONLY.

## 6. Long jobs and waiting

**6.1 Never wait in the foreground.** Jobs over about a minute run in the background; the chat ends its turn or does other work, and is told when the job ends. To wait for a condition, use the Monitor tool. No `sleep` loops, no repeated "still running" turns.
- No words of his: a session's rule (his: "just make sure you dont waste time idle and always find something to do till the 11 am", 2026-11-01, checked)
- Why: chats froze for hours in polling loops.
- ENFORCED BY the command guard `hooks/bash_guard.py` in the global Claude folder (refuses a shell loop that sleeps until a condition; 130 refused in 7 days in early November), only when it is installed on that PC.

**6.2 Read a background job's real exit, not the notification's.** The notification carries the shell's exit code. End the command with the tool itself (`pnpm test > log 2>&1`, not `...; echo exit=$?`) and read the summary line in the log before calling anything green.
- No words of his: a session's rule
- Why: on 9 Oct a failing suite was reported green and pushed.
- WRITTEN ONLY.

**6.3 A waiter must be able to fail.** Run its check once in the foreground first; never hide its errors; exit differently on error than on "not done"; also exit on a stall (log unchanged N minutes) and on a maximum time. Learn the runner's exit codes first (some exit 2 on normal completion).
- No words of his: a session's rule
- Why: on 10 Oct a waiter's hidden error kept it spinning 7 hours while the job had finished in 8 minutes.
- WRITTEN ONLY.

**6.4 Status from the log's age.** Before any status line about a run, read its log's last-write time in the same command. Older than about 30 minutes means stalled: say so and act.
- No words of his: a session's rule
- Why: runs were reported "still running" from memory while stalled.
- WRITTEN ONLY.

**6.5 Stop only your own processes.** Record the process number at launch; to stop, stop the task, then `taskkill /PID <recorded> /T /F` on that number only. Never kill by a command-line pattern. When a commit is replaced by a newer one, stop its running jobs at once. A stuck lock: check whether its holder is alive before waiting on it.
- No words of his: a session's rule
- Why: on 3 Nov a pattern match killed three other chats' test runs.
- WRITTEN ONLY.

**6.6 Long runs are resumable and pinned.** A launcher for a gate, replay or proof takes a commit and refuses to start unless it equals its worktree's current commit. A rerun of the same job runs only the parts with no result. Each run writes to a new folder named by job and start time; nothing clears an earlier run's output. Before a run over about an hour: run about 5 known cases end to end first, and when tests were added, check the test count went up (the new files are really run).
- No words of his: a session's rule
- Why: gates ran on stale commits; a rerun wiped the previous result.
- WRITTEN ONLY (some launchers on the old PC refuse a commit that is not current, for example `.local/code-reduction/run-app-checks.sh`; carried over, not re-checked).

**6.7 Notes and tools a chat still needs live in the repo's `.local/<chat>/` folder.** Never only in the desktop app's per-chat shared notes folder: archiving a chat deletes it about half an hour later.
- No words of his: a session's rule
- Why: on 10 Nov two chats lost their logs and tools that way.
- WRITTEN ONLY.

**6.8 Before a stretch over about 30 minutes that nobody watches, keep the PC awake** (the desktop app's keep-awake tool).
- No words of his: a session's rule
- Why: overnight runs stopped when the PC slept.
- WRITTEN ONLY.

## 7. The PC: one heavy run at a time

**7.1 One heavy run on the PC at a time.** A whole test run, an app build or a look in a built app gets the PC to itself. Before starting one, list running node processes and the processor load (see `02-this-machine.md`). A run that fails under load and passes alone is first a load suspect: rerun it alone before blaming the code.
- His words: "No; with one item at a time it no longer matters (the rule "one heavy run at a time" is written down)." (2026-11-13, his pick on the confirm page, from `02-decisions.md`) · R328
- Why: on 10 and 12 Nov whole tests failed from load alone (20 minutes instead of 8, or a crash).
- WRITTEN ONLY (he chose not to build a shared lock). On the parallel weekend this rule is weakened and R328 changed (PLAN-v10 section 0, noted under R407): looks in a built app and Windows-only runs stay on the PC, run by the coordinator alone (R406's note), under the PC lock (`autopilot/tools/looks.py`, `state/pc.lock`), which first waits up to 20 minutes for the job queue's running upload-heavy and `local` jobs; while it is held or waited for, the job queue (`boxq.py`) starts none of those; its light drivers and the workers' single-file `node --test` runs may still run beside it. ENFORCED BY `looks.py` and `boxq.py` for the kit's own jobs (tested by their tests, 14 Nov, not in a real run); a command started outside them is not held back.

**7.2 Nothing of the server's on the PC; heavy computing goes to rented machines.** Replays, server suites, rebuilds and evaluations run on the rented machines, sharded.
- His words: "i dont want to keep anything on my PC" (2026-11-02, checked); "so move all the possible work you can to daytona and then resume all normal operations" (2026-10-31, from `02-decisions.md`) · R2, R5
- Why: on 4 Nov the PC was down to 0.2 to 3 GB of free memory and the app crashed.
- WRITTEN ONLY.

**7.3 A test copy of his app data never holds his real sign-in.** Before the first start of a copied profile, its AniList sign-in is made invalid and queued list changes are dropped; the run refuses to start while the sign-in is still valid. Never put a real token, password or key into a test profile, fixture or brief.
- No words of his: a session's rule (his account is his: a test must never act as him)
- Why: on 10 Nov speed runs started all day with his real, valid sign-in.
- ENFORCED BY the old PC's look tools that refuse to start (`.local/shiru-ui/shiru-ui-defuse-profile.mjs` and the looks that call it, per the history audit; carried over, not re-checked which scripts refuse). Not on another PC unless the bundle brought them.

## 8. Rented machines and money

**8.1 The rented machines have no open internet.** Never plan fetches, crawls or test traffic from them to the server or to any site. Outside traffic comes from the PC or is generated on the server.
- His words: "but daytona boxes dont have acces to the internet right? i told you 10000 times and you still didnt listen?" (2026-11-11, checked) · R198
- Why: plans needing their internet came back on 31 Oct, 4, 8 and 11 Nov.
- WRITTEN ONLY.

**8.2 Estimate a fan-out or a long run from the last comparable one before starting it.** Shrink it (fewer agents, a cheaper model for mechanical work) if it does not fit the budget. Track spend against the account's credit before each launch.
- No words of his: a session's rule (`05-how-we-work.md`, "Cost")
- Why: on 4 Nov one night spent $160.81 against a $90 alert line.
- WRITTEN ONLY.

**8.3 Small measured spends are a standing yes; there is no per-run cap.** A step backed by a finished measurement that costs cloud time and can be undone (a trial, a replay, files that can be deleted) starts without asking; report what started and what it cost. This does not cover: changes to what downloads by itself, deletes of single-copy data, pushes of unchecked work, secrets.
- His words: "unlimited daytona spending" (2026-11-07, checked); "go ahead and give yes for all questions like that" and "say yes to all" (2026-11-10, checked) · R88
- Why: a $5.50 measured step waited on him while work piled up.
- ENFORCED BY the account's credit only (an empty account stops by itself).

**8.4 Delete only your own rented machines, by the exact job name your launcher printed.** Never by a prefix.
- No words of his: a session's rule
- Why: on 4 Nov a prefix match deleted 7 machines of three other chats.
- WRITTEN ONLY.

**8.5 Keys and secrets.** Never print, log or commit a key, token or password; never type secrets into the hosting panel (he does); report a key's state as yes or no only.
- No words of his: a session's rule (and the platform's)
- Why: keys sit in gitignored files on the PC.
- ENFORCED BY the server repo's test `test/no-committed-secrets.test.mjs` for what is committed there (when the tests run). Everything else: WRITTEN ONLY.

## 9. The live server

**9.1 Until he says the server is in production: merge and deploy finished work fast, check after, report the result.** No staging, no quiet windows, no "risk" questions to him about shipping before the check. Exceptions: rule 5.6 (a new matcher version passes its full check first, R311); and for the unattended weekend of 14-15 Nov nothing lands on a main line and nothing is deployed after the two pieces checked on 13 Nov (R361, R368: "You deploy the two pieces checked today before you leave, then nobody touches it", answered "yes"). The gates, the content tests and his other rules still hold: "not prod" is about caution, never about skipping a rule check.
- His words: "make whatever changes you need you dont needto becautios becuase this is no prod enviroment / merge every fix and everything now" (2026-11-11, from `02-decisions.md`); "oh shut up itsn ot a risk becuase the server is notiin production i tolf you that already" (2026-11-12, checked); "merge and ship everything NOW" (2026-11-12, checked) · R137
- Why: evenings were staged around quiet windows for a server nobody uses yet.
- WRITTEN ONLY.

**9.2 The coordinator presses Redeploy itself; before it, check that nothing runs inside the server.** Suspended for the unattended weekend (R361, R368, rule 9.1). After every redeploy, watch `/status` for a start that does not come up or repeats, and roll back at once if it does (one redeploy crash-looped on 7 Nov until a second press). Tell the chats whose server jobs a restart would hit. Run `python D:/Projekty/Shiru/.local/scripts/predeploy_check.py` (exit 2: a job is running inside the live container, do not deploy). A deploy replaces the container and kills every job in it.
- His words: "im giving you permission to redeploy anytime using your built in browser" (2026-11-07, checked); "but i have you many times permission so you can click yourself" (2026-11-09, checked) · R89
- Why: faster searches waited hours for a click he had allowed; on 10 Nov a deploy killed a running check.
- ENFORCED BY `predeploy_check.py` when it is run (it fails by itself; running it is a habit). The script lives in `.local` on the old PC.

**9.3 No heavy inspection on the live server.** Only light probes there (the status page, logs, process readings from the host). Whole-memory walks and snapshots run on a copy.
- No words of his: a session's rule (his bar: no freeze of a second or more)
- Why: on 8 Nov a "read-only" object count froze the live server for about 5 minutes.
- WRITTEN ONLY.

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

**10.1 Before any recursive delete, find and remove the links first.** On Windows a folder can hold junctions and links that point into real data; a recursive delete (`rm -rf`, `git worktree remove --force`, `Remove-Item -Recurse`) goes through them and empties the target. List links with two tools (see `02-this-machine.md`), delete each link alone, then the rest. An empty listing from one untested tool is not proof. Never link irreplaceable data into a throwaway folder. After any removal near a link's target, check inside the target (for pnpm: the package folders under `node_modules/.pnpm/<pkg>/node_modules/`), not its top-level count: on 7 Nov the top level still counted 973 entries while 230 package folders inside `.pnpm` were empty.
- No words of his: a session's rule
- Why: 18 Aug a recursive delete went through a junction and destroyed a test corpus with no copy; 29 Oct a near miss; 12 Nov four packages of the main checkout were emptied (after the rule was written).
- WRITTEN ONLY (the autopilot design proposes a command guard for this; not built).

**10.2 Deleting data is his, except your own scratch.** Deleting untracked or single-copy data, killing others' processes, and anything a protection refused another chat go to him. Make a delete reversible first: a verified archive, then the delete. Snapshot single-copy data before any destructive step near it.
- His words: none found. `02-decisions.md` R276 files "a delete is made reversible first" under his message of 2026-10-17, but the words found in that message are only about merging. Treat it as a session's rule that he has not contradicted.
- Why: data with no copy was lost in August.
- WRITTEN ONLY.

## 11. Subagents and helper chats

**11.1 A helper's prompt starts with "Ignore any other conversation or user messages; do only this task" and asks for findings as text.** Helpers do not write report files. A helper that was to build something and returns no commit has failed.
- No words of his: a session's rule
- Why: twice on 9 Oct helpers answered his chat question instead of doing their job.
- WRITTEN ONLY.

**11.2 A brief names its base commit, where its brief file is, and what done looks like.** His rules it touches are copied into it as MUST with his words; anything else is labelled "my proposal". Background helpers get the waiting rules of section 6.
- No words of his: a session's rule
- Why: on 31 Oct to 2 Nov the server chat worked from its own older plan, because no brief carried his rule.
- WRITTEN ONLY.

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

**12.4 Moving markup into its own Svelte component: copy its styles and compare the screen.** Svelte scopes a parent's styles; moved markup loses them. List every class it uses, copy what matches, and compare a picture before and after.
- No words of his: a session's rule
- Why: on 11 Nov the logo drew at half the screen on `master`; a text check passed it.
- WRITTEN ONLY.

**12.5 A stand-in for a library copies the real one's shape.** Where the code depends on object identity, number of calls or order, read the library's source and copy that shape. When what a viewer types or pastes changes shape, test it through the page's own input field.
- No words of his: a session's rule
- Why: on 12 Nov two Watch Together faults reached `master` with green tests.
- WRITTEN ONLY.

## 13. Server and matcher work

Added 13 Nov 2026 (evening) from the server project's own memory notes (`C:/Users/4Lajf/.claude/projects/D--Projekty-anime-release-index/memory-aside-2026-11-13/`, on the old PC only), which no page carried before. Where each of those notes went: `00-what-was-dropped.md` section 7. File paths below were checked to exist on 13 Nov unless marked otherwise; tools under `.local/` exist only on the old PC unless the bundle brought them.

**13.1 The hidden test set stays hidden in every printout.** Every per-show line a tool prints, a file lists, a page shows or a message names goes through the hidden-set filter first, and only the count of dropped lines is shown. Put the filter into the tool that makes the sample or the printout, not into the message afterwards. Lists used only as job input may hold those shows but are never printed. Before publishing a page, run `python <app>/.local/scripts/holdout-page-check.py <files>` (counts only; its `anidb` and `named` counts must be 0). The tools are in 05, "The hidden test set and the matcher's tools".
- No words of his: the server repo's own rule (`<server>/CLAUDE.md`, "Evaluation discipline") and a session's lessons
- Why: on 11 Nov the first filter was itself wrong (it tested AniList ids against a file of AniDB ids), and one chat's samples, drawn from live data with no filter, had named 362 hidden shows over its transcript.
- ENFORCED BY the filter tool's own size checks (`holdout_ids.py` stops if the hidden set's sizes change; read 13 Nov), only when the tool is used. Using it: WRITTEN ONLY.

**13.2 A cause is "found" only from a run of the pipeline itself, with the count it explains.** A reading of code, of stored rows or of a standalone probe is sent with "suspected" as its first word, with the run that would settle it. A fix to the matcher's per-file check is probed through the delivery plan (`manifestInspection` in `src/shiru/common/modules/seasonal/grab/candidateInspection.js`, as `test/lib/native-scene-year-run.mjs` does), because the plan picks files before the check sees them; a gain is stated only after a replay.
- No words of his: a session's rule (the coordinator's, 11 Nov: "a cause goes to me as 'found' only from a run of the pipeline itself, with the count")
- Why: on 11 Nov three causes read from code or rows were each wrong, one reached him; on 12 Nov a file-check fix "worth up to 80 episodes" in a probe gained 0 in the pipeline.
- WRITTEN ONLY.

**13.3 An estimate built on "candidates exist" is not a number yet.** Count distinct downloads, not episodes; read whether the matcher tried each one and why not; hand-read about 40 sampled rows by name. Until then write "not measured", no range.
- No words of his: a session's rule
- Why: on 12 Nov "300 to 1,200 episodes" from 2,336 undelivered episodes with an untried seeded download was called the biggest lever; 98 % of those downloads were never tried for other reasons (one raw download of other episodes sits in every episode's pool of a long show).
- WRITTEN ONLY.

**13.4 Before changing what a field means, read who writes it and who reads it.** Grep every reader of a returned field before changing its value; when anything decides on it, add a new field for display. Before reporting what a result field means, open the code that writes it and quote the two things it compares. Before adding a field to a stored record, look for hashes or equality over the whole record.
- No words of his: a session's rule
- Why: on 10 Nov a wording fix to the walk's `reason` switched off the Usenet step (it opens only on certain reasons, `NZB_FALLBACK_ENDINGS` in `verifiedSelection.js`; the display field is now `shownReason`); on 11 Nov a misread compare field reversed a conclusion sent to the coordinator; adding one field to the server's AniList query would have marked all ~22,666 stored entries as changed (`entryHash` in `src/live/metadata-overlay.mjs` hashes the whole entry).
- WRITTEN ONLY.

**13.5 A fix round starts from a read sample of real failures.** Before building a recall fix, read about 60 answers of the failure bucket (spread over popularity and over single episodes and packs), bucket why each failed, and send the buckets with counts and one example each before building. Readings by a helper are "model-judged". Tools: `<server>/.local/matcher/tools/unproven_triage.py`, `refused_sample.py`.
- No words of his: a session's rule (approved by the coordinator, 10 Nov)
- Why: on 10 Nov half of an apparent loss of 22,000 episodes was not real (episodes a film does not have; downloads of another show rightly refused).
- WRITTEN ONLY.

**13.6 Before a before-and-after replay: the whole suite, on every branch the change lands on.** Run `node --test test/*.test.mjs` in a worktree pinned at the commit (never one being edited) on each branch a change is carried to, and the tests that import every module the change touches. A check decided by the new rule itself ("file number = episode, 63 of 63") is self-certified.
- No words of his: a session's rule (the coordinator's, 11 Nov)
- Why: on 11 Nov a "+63, 0 lost" round broke an older guard test only the whole suite held; a change tested on one branch broke two assertions on the other.
- WRITTEN ONLY.

**13.7 Reading a replay or the row comparison: every changed row by name, in both runs.** A row that "no longer differs" can be a right download that stopped being delivered. Count "another download" rows per show and read by name the shows where a whole family of downloads stopped being tried. A change that can only refuse is measured on every stored answer delivered by the route it narrows. A rule that changes how an entry's season is read gets a probe on that entry's season-named packs before it is merged.
- No words of his: a session's rule (the coordinator's, 11 Nov: "a parity row is read by name before it is called fine"); his R330 rule 1.8 asks the same show by show
- Why: on 11 Nov two lost right downloads were reported as "two rows no longer differ"; on 12 Nov an episode replay showed 0 One Piece losses while every season-named One Piece pack was refused (only the server's full check saw it).
- WRITTEN ONLY.

**13.8 A speed change keeps the same answers, proven.** Profile first and count calls (wall times on a busy PC vary by about 30 %); key anything kept between calls by content, never by array identity; hand out frozen results, not copies that drop properties; then the file-check tests, the self-tests and suite on a rented machine, and a before-and-after replay with 0 changed rows. Keep the speed change as its own commit.
- No words of his: a session's rule (the coordinator's: speed work MUST keep the same answers)
- Why: on 12 Nov a reuse in the file check changed answers twice before tests caught it (`test/file-check-reuse.test.mjs` now guards it).
- WRITTEN ONLY.

**13.9 Prove the wire with a real call; after a deploy read what was delivered.** Before a hand-over, run every server entry point that reaches the changed code once for real, with a time limit that reports "never returned" (`test/answer-path.test.mjs` is the pattern); anything that queues is checked for being called from inside the same queue. A counter fed by hand in a test does not test its wiring: one test sends a real request through the server's own handler (the container test is the place). After a deploy, read the stored answers by hour (answers, delivered, "no result" with an empty pool) right after the start and again about an hour later; "0 delivered in an hour while answers are made" is an alarm whatever other counters say. A speed-up read on live is reported only after the output was shown to be the same size and right.
- No words of his: a session's rule (the coordinator's, 12 Nov: "after any deploy a check on DELIVERED answers, not on asked counts")
- Why: on 12 Nov three live faults in one day: a header read back as nothing; a fill that waited on its own queue and stopped every lane for 17 minutes; and from 05:57 to 09:40 every answer came out empty while the counters said "it judges".
- WRITTEN ONLY. The read by hour: job (c) step 5 of `04-recurring-jobs.md`.

**13.10 A change to the server's start script is handed over only after a real start.** For `scripts/vps-server.mjs`, `deploy/coolify/entrypoint.sh` or anything they run at load: the whole suite on a rented machine (it holds `test/server-starts.test.mjs`, which runs the real script to its last line) and the container test, both named in the hand-over. A green suite and `node --check` say nothing about a top-level script no test runs.
- No words of his: a session's rule (the coordinator's MUST, 12 Nov)
- Why: on 12 Nov a line read `env` 34 lines above `const env = process.env` (line 148 on 13 Nov): every start crashed; only the gate's container test caught it.
- WRITTEN ONLY.

**13.11 Tests for the server run on its rented machines too.** A test that starts a child process loading the matcher passes `cwd` set to the repo and `SHIRU_BENCHMARK_NETWORKING_STUB: '1'` in its environment (copy the start from `test/usenet-untrusted.test.mjs`), and the child sets an offline `fetch`. Changed test files run once on a rented machine (Linux, no internet) before the hand-over. Tests count, never time: no assertion on milliseconds.
- No words of his: a session's rule (the coordinator's, 12 Nov)
- Why: on 12 Nov a test passed every PC run and turned a gate red: its child loaded the real network code and on a machine with no internet printed nothing for 240 s.
- WRITTEN ONLY.

**13.12 No disk work on the server's main thread.** A `/status` field or anything on a request path reads a value already in memory; a database query over a whole table, a read of a big file or a directory walk runs in the job that owns the data, in slices, and `/status` shows that job's last result with its time.
- His words: "so fix it or at least plan to fix it when capacity allows" (2026-11-11, relayed by the coordinator, about "any heavy disk job can pause the machine"; not on the decisions page as such; nearest there: R141, R203)
- Why: on 11 Nov a 2.8 s freeze came from a 1 KB read waiting on the disk while an import wrote 20,000 small files; on 12 Nov one new `/status` count held the main thread 6.8 s after a start.
- WRITTEN ONLY.

**13.13 Never record or print command lines on the server.** Container events only for start and die; no capture of every program's arguments on the host; before printing a raw line of a host-wide record, print counts first and cut to the leading fields. A secret found in a file of yours: rewrite the file without it at once and tell the owner what it was and how long it stays valid; only he can revoke it.
- No words of his: a session's rule (rule 8.5's)
- Why: on 12 Nov a recorder stored the command lines of Coolify's deploy helper, which carry a GitHub token for an hour, and one grep printed a still-valid token into a chat.
- WRITTEN ONLY.

**13.14 Freeze reports give two counts: the server's own freezes and the machine's stops.** A thread's processor time read from the system is billed even while the host does not run the core; call time "our own work" only from the sampling profile's samples for those seconds. The goal "no freeze over 1 s" is worked on the first kind only; no more probes whose only purpose is evidence for the provider.
- His words: "i wont send it becuase that would mean jumping to higher tier so if nothing cna be done that we cant do anything about it" (2026-11-12, relayed by the coordinator)
- Why: on 12 Nov a 2.8 s freeze showed about 1.9 s of "processor time" while the profile showed the thread ran about 0.3 s.
- WRITTEN ONLY.

**13.15 Nothing "final" from an answer that was not an answer.** A stored final verdict (gone, never ask again, gave up) needs a real answer from the source about that item; a paused host, a rate limit, a budget, a cap, a time-out or an error means "not asked" and is never a try. Since R341, a torrent its site answers "not found" for while the site is up is simply gone. Before adding any "done for good" state, say who can undo it.
- His words: "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?" (2026-11-11) · R125, R341
- Why: on 11 Nov 1,289 downloads were refused for good after a site was paused for ten minutes, and adult-site downloads were marked deleted after being asked on the main site.
- WRITTEN ONLY.

**13.16 Big reads on the server run beside it, never in it.** A read that takes a core or about a gigabyte runs in a throwaway container with the data volume mounted read-only, at low priority, under the heavy-job lock (`03-how-it-fits-together.md`); a script that computes on the server checks the lock itself and exits unless it is free. One scan of the answers writes one line per row with every field, so follow-up questions are answered on the PC. A script run against the live image is checked against the live image's code, not the branch's. After stopping a local job that ran over SSH, list and stop its remote processes too (an SSH command without a terminal keeps running on the server).
- No words of his: sessions' rules (the coordinator's of 10 and 12 Nov, and a chat's self-audit of 10 Nov)
- Why: on 10 Nov 4-6 minute reads inside the live container ran beside the freezes being measured; on 12 Nov SSH jobs queued on the lock stayed on the server after their chat stopped them.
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
