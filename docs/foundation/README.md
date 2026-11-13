# The foundation: start here

This folder is the one place that says what the Shiru app is meant to be, what the owner has decided, where things stand, and what is open. It was made on 2026-11-12 after the work had spread over a dozen chats and two repos with about 380 branches, on the owner's order: "before doing any further moves i want to have a rock solid foundation that is as i say ... so i can start a new chat and not worry about decsions being skipped".

A new chat reads this page first and then the page its task touches. Nothing is built that is not the one picked item of `04-open-work.md`. Since his words of 2026-11-13 ("keep working on things that you have no unclearness about ... and wait for my input"): clear work is done in the order written at the top of `04-open-work.md`, one item at a time in each repo, handed out by the coordinator chat; what needs his word goes on the waiting list there and is not decided for him. No other chat starts anything by itself.

## The pages

| Page | What it answers |
|---|---|
| [01-what-the-app-is.md](01-what-the-app-is.md) | What the app promises and how it is built. A draft the owner has not yet confirmed. |
| [02-decisions.md](02-decisions.md) | Every decision and rule the owner stated, in plain words, with his own words beside each, and whether the app keeps it today. |
| `check.py` | A script: fails when page 02 and the detailed rules list (`docs/foundation/owner-rules-checklist.md`, which also holds how each rule is checked) no longer name the same rules. Run it after writing a new decision into both. |
| [03-state.md](03-state.md) | What is published and what runs on the server right now, and what has not been seen working. |
| [04-open-work.md](04-open-work.md) | Everything that is open: questions for the owner, faults, unfinished work, plans. The only list work is picked from. |
| [05-how-we-work.md](05-how-we-work.md) | The working rules every chat follows. |
| [06-audits.md](06-audits.md) | Every audit that was made, what it found, and where its open findings went. |
| [07-answered-for-you.md](07-answered-for-you.md) | History only: the answers proposed for the owner on 13 Nov. He ruled on all of them that morning; his rulings are section 13 of page 02. |

## The rules that matter most (the full list is page 05)

1. **One item at a time, picked by the owner.** A finding made on the way is written into `04-open-work.md`, not built.
2. **His decisions win.** Before anything is changed, the decisions it touches are looked up in `02-decisions.md`; a change that breaks one does not ship. A new decision is written there in the same hour, with his words.
3. **Nothing is "done" until it was seen working** where he would see it: the running app or the live server. Tests passing is "not checked live", and the report says so.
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
