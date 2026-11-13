# How we work

The working rules for every chat that touches the app or the server. Each comes from something the owner said; his words are beside it. The longer, machine-specific rules live in the global instructions file (`C:/Users/4Lajf/.claude/CLAUDE.md`); where the two differ, his later words win and both get corrected.

## What gets worked on

- **One item at a time, picked by the owner.** "focus on making the tree clean and we will pick up the work once again one by one" (2026-11-12). No chat starts work that is not the picked item. One chat works on one item. Since his words of 2026-11-13 ("keep working on things that you have no unclearness about ... and wait for my input"): clear work is done in the order written at the top of `04-open-work.md`, one item at a time in each repo, handed out by the coordinator chat; what needs his word goes on the waiting list there and is not decided for him. No other chat starts anything by itself.
- **A finding is written down, not built.** "the development of thjis app goes in so many directions now that i lost track of what are we actually doing" (2026-11-12). What is noticed on the way goes into `04-open-work.md` as one line.
- **No fan-out of chats.** A second chat is started only for a piece of the picked item, and it ends when that piece is on the main line.

## His decisions

- **Look the decision up before changing anything.** "ALWAYS check with rules" (2026-11-11). The decisions a change touches are read in `02-decisions.md`; the hand-over names them.
- **When he doubts something, check before answering.** Three rules from the audit of 42 times he was right and was told otherwise (2026-11-12): look inside before saying "correctly refused"; on his doubt, search his earlier words and run the cheap check first; every "built" or "fixed" says where it can be seen.
- **Answer from his earlier messages before asking** (his order of 2026-11-11; the words here are a summary, not a quote). A question is asked only when his words do not settle it, once, with the default that runs meanwhile.
- **A new decision is written into `02-decisions.md` at once**, with his words and the date, and everything it governs is checked.
- **A question about something specific shows him every example it is about.** "show me exactly what they are / and save this as a permament rule so you will always show me all examples when you asking about something specirfic becuaei can't decide based on such partial info you give me" (2026-11-13). Each place, case or row is named with what it reads or does today; a long list goes on a page he can open. Never "four places" or "some cases".

## Saying what is true

- **Every number and every "done" comes from something measured or run in that same turn.** "you always say things without veryfying htem" (2026-11-11). Otherwise it says "not measured".
- **"Fixed" means seen working where he will see it.** Tests alone are "not checked live".
- **No overclaiming.** "stop overclaming ever pemanently" (2026-11-09). What was done, and in the same message what it does not cover.
- **Plain words, his time zone, the answer first.** No internal names or codes.

## The code and the tree

- **Branches never pile up.** "do not ever let a situation like that happen again when we have like 100 unmerged branches and work goes god knows where" (2026-11-12). One working branch per chat; it is deleted, with its worktree, in the turn its work is on the main line. Whether work is on the main line is checked by content, not by git's ancestry. With more than 10 branches not on the main line in a repo, nothing new starts.
- **Everything finished is merged.** "merge everything to master and delete obsolete branches" (2026-11-12). Since 2026-11-13 at once, not the same day: "immedeitaly merge branches into the app save it as a permament rule so we won't end with 100 branches again". A chat hands its work over the moment it passes its own checks; the coordinator starts the merge and its checks in the turn the hand-over arrives; the branch is deleted in the turn the work is on the main line. Unfinished work that is set aside goes into a bundle file with a line in `04-open-work.md`.
- **The server is not production yet: merge and deploy fast, check after, report the result.** "oh shut up itsn ot a risk becuase the server is notiin production i tolf you that already" (2026-11-12). This ends when he says the server is in production.
- **A whole test before the app's main line moves; a server update passes its check on rented machines before it is deployed.** A check that could not run is said so.
- **Removing a worktree folder by hand: links first.** List links with `find <dir> -type l` and with `dir /AL`, delete only the links, then the rest (2026-11-12: a removal went through package links and emptied packages of the main checkout).

## Cost

- **Before a fan-out or a long run, its cost is estimated from the last comparable one.** Server suites and replays run on rented machines, not on this PC; one heavy run on the PC at a time.
- **Small measured spends are his standing yes; anything else is asked.**

## Keeping the foundation true

- A change that makes a line of this folder wrong corrects that line in the same commit.
- `03-state.md` is rewritten from what is read at that moment (the commit history, the live server's status page), never from memory.
- An item leaves `04-open-work.md` only when it was seen working, or when he drops it; the line then says which.
