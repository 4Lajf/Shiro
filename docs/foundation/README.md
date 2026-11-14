# The foundation: start here

This folder is the one place that says what the Shiru app is meant to be, what the owner has decided, where things stand, and what is open. It was made on 2026-11-12 after the work had spread over a dozen chats and two repos with about 380 branches, on the owner's order: "before doing any further moves i want to have a rock solid foundation that is as i say ... so i can start a new chat and not worry about decsions being skipped".

A new chat reads this page (short), then searches `02-decisions.md` for the area its work touches; other pages only when the task needs them. His direct order in a chat is that chat's task; without an order, a chat takes the next clear item at the top of `04-open-work.md`, one item at a time in each repo ("keep working on things that you have no unclearness about ... and wait for my input", 2026-11-13); outside the weekend, a question that is his is answered for him and saved: the chat picks the sensible answer, writes it down as answered for him with the question and its examples, builds it, and he corrects it later (R445, 14 Nov 18:21: "Answer them for me and save them; I correct later." and "if you will keep to the project rules it will be fine"); during the weekend his questions wait (R368).

## The pages

| Page | What it answers |
|---|---|
| [01-what-the-app-is.md](01-what-the-app-is.md) | What the app promises and how it is built. A draft the owner has not yet confirmed. |
| [02-decisions.md](02-decisions.md) | Every decision and rule the owner stated, in plain words, with his own words beside each, and whether the app keeps it today. |
| `check.py` | A script: fails when page 02 and the detailed rules list (`docs/foundation/owner-rules-checklist.md`, which holds how each older rule is checked) disagree: a rule doubled, unknown or missing from page 02. Since R417 a new decision is only a line on page 02. Run it after writing one. |
| [03-state.md](03-state.md) | What is published and what runs on the server right now, and what has not been seen working. |
| [04-open-work.md](04-open-work.md) | Everything that is open: questions for the owner, faults, unfinished work, plans. The only list work is picked from. |
| [05-how-we-work.md](05-how-we-work.md) | A pointer: the working rules are `handbook/01-working-rules.md`. |
| [06-audits.md](06-audits.md) | Every audit that was made, what it found, and where its open findings went. |
| [07-answered-for-you.md](07-answered-for-you.md) | History only: the answers proposed for the owner on 13 Nov. He ruled on all of them that morning; his rulings are section 13 of page 02. |
| [08-completed.md](08-completed.md) | Completed work: items moved out of `04-open-work.md` because they are done, answered with nothing left, or ruled out by the owner, each with its text unchanged and why it moved. |
| [06-autopilot-design.md](06-autopilot-design.md) | The guardrails for the unattended weekend on another PC (G1 to G16), the weekend list as proposed, and the six choices he kept (R368). Section 7 says what is built. |
| [handbook/](handbook/) | Everything a fresh chat on any PC needs beside this folder, so nothing depends on an old chat's memory: |
| [handbook/00-what-was-dropped.md](handbook/00-what-was-dropped.md) | What of the old PC's instructions and memory notes was not carried over, and why. |
| [handbook/01-working-rules.md](handbook/01-working-rules.md) | The working rules for every chat, each with his words and whether a script enforces it. Only rules he said (R416). |
| [handbook/02-this-machine.md](handbook/02-this-machine.md) | What trips commands on a Windows PC with Git Bash and PowerShell 5.1. |
| [handbook/03-how-it-fits-together.md](handbook/03-how-it-fits-together.md) | What each part of the two repos does and where its files are. |
| [handbook/04-recurring-jobs.md](handbook/04-recurring-jobs.md) | The recurring jobs step by step (merging, checking, deploying, nightly runs, matcher changes, looks), with the commands as they work. |
| [handbook/05-facts-worth-knowing.md](handbook/05-facts-worth-knowing.md) | Facts about the sites, the catalogue, the accounts and the tools, each marked checked or carried over. |
| [handbook/06-where-each-chat-left-off.md](handbook/06-where-each-chat-left-off.md) | Start briefs: where the app, server, matcher and freezes chats stopped on 13 Nov. |
| `handbook/claude-home/` | The instructions file for chats on a new PC (installed by the set-up tool). |
| [autopilot/README.md](autopilot/README.md) | The page a new coordinator of the unattended weekend starts from. |
| [autopilot/SPEC.md](autopilot/SPEC.md) | The build spec of the guardrail kit (file formats; the tools' own help wins where they differ). |
| `autopilot/weekend-list.json` | The closed list of weekend work: green (build and land on the weekend line), read (measure only), never (his, with every question and example). |
| `autopilot/red-lines.json` | The protected files of both repos; a weekend commit that touches one is refused unless its item names the file. |
| `autopilot/config.json` | The kit's shared defaults; this PC's paths go into `config.local.json` (not in git). |
| `autopilot/tools/` | The kit: ledger, work list, report, stop flag, decisions lock, commit gate, watcher, zip maker, set-up tool, preflight; their tests in `tools/tests/`. |
| `autopilot/bench/` | The benchmark of the kit (R370): every breaker tripped on purpose, a scripted weekend, a practice ground for a real run. |

## The rules that matter most (the full list is `handbook/01-working-rules.md`)

1. **Work on the task you were given.** His direct order in a chat is that chat's task; without one, the next clear item at the top of `04-open-work.md`. A finding made on the way is one line there, not built.
2. **His decisions win.** Before anything is changed, the decisions it touches are looked up in `02-decisions.md`; a change that breaks one does not ship. Only a real decision of his about the app is written there, in the same hour, as one line with his words and the date; a passing remark is not a rule, and no chat adds a rule after its own slip (R416, R417).
3. **Nothing is "done" until it was seen working** where he would see it: the running app or the live server. Tests passing is "not checked live", said once, on that claim.
4. **The tree stays clean.** One working branch per chat, deleted when its work is on the main line. Both repos hold only `master` when nothing is being worked on.
5. **This folder is kept true.** A change to the app or the server that makes a line here wrong changes that line in the same commit.

## What is where outside this folder

- The app: `D:/Projekty/Shiru` (GitHub: 4Lajf/Shiru, private). The server: `D:/Projekty/anime-release-index` (GitHub: 4Lajf/anime-release-index).
- Work that was kept but is not on the main line: bundle files in `D:/Projekty/Shiru/.local/parked-work/` (its README says what each is).
- The raw material this folder was made from (audits, notes, logs): `D:/Projekty/Shiru/.local/`. It is not needed for daily work; page 06 points into it.

## How complete this is (2026-11-12, the night it was made)

- **Decisions (page 02):** 280 decisions and rules from the master list, plus 7 decisions of that evening and 3 working rules that the master list did not hold yet (290 lines). A script checks it against the master list: each of the 280 appears exactly once (`python -I docs/foundation/check.py`, exit 0 that night). Of the 290: 115 are kept in the code, 39 partly, 7 broken, 7 never built, 58 are working rules, 5 were replaced, and 59 nobody has judged. "Kept" means an audit found it in the code that evening; it does not mean anyone saw it working. **27 points wait for the owner's ruling** at the end of that page (pairs of his decisions that cannot both hold, questions of his that never got an answer, rules whose meaning needs his reading). He ruled on all 27 on 2026-11-13; his rulings are section 13 of that page (R279 to R332, 54 lines), which the same script checks.
- **Open work (page 04):** 271 items. Every one of the 363 lines of the shared open list and every block of the seven parking notes was placed (checked by a script). It was read from summaries in three places, and the page says so at its end: the open list's long lines were read by their first and last part; the app audit of 10 November by its headlines; the security audit from its last full state.
- **What the app is (page 01):** a draft from the owner's messages that he has not confirmed line by line.
- **Not done:** nobody has looked at the app screen by screen in a built app against page 02; the 56 unjudged decisions have not been read against the code; nothing checks automatically that a chat follows these pages (they are written rules, not enforced ones).
