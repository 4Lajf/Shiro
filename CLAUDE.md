# Shiru: read this before anything else

This repo is the Shiru app (an anime player that finds, downloads and plays episodes by itself). Its release finder runs on a server whose code is the repo `D:/Projekty/anime-release-index`.

**Start with `docs/foundation/README.md`.** That folder says what the app is meant to be, every decision the owner has made, what is published and running, and everything that is open. It was made on 2026-11-12 because work had spread over a dozen chats and hundreds of branches and the owner could no longer tell what was being built.

## Rules for every chat (the owner's; details in `docs/foundation/handbook/01-working-rules.md`)

1. **Work on one item, and only the item that is picked** at the top of `docs/foundation/04-open-work.md` (clear work in the order written there; what needs the owner's word goes on the waiting list there and is not decided for him: his words of 2026-11-13). What you notice on the way is added there as a line; it is not built.
2. **Look up his decisions first** (`docs/foundation/02-decisions.md`). A change that breaks one does not ship. A new decision of his is written there at once, with his own words and the date. The same decision gets a row in `docs/foundation/owner-rules-checklist.md` (with how it is checked), and `python -I docs/foundation/check.py` must exit 0 afterwards.
3. **Say only what you checked in this turn.** "Done" and "fixed" mean seen working in the running app or on the live server; tests passing is "not checked live". Say what a result does not cover in the same message.
4. **Keep the tree clean.** One working branch for your item; delete it, and its worktree, in the turn its work is on `master`. Never leave a base, backup, probe or pre-rebase branch behind. Check "is it on master" by content (`git merge-tree --write-tree master <branch>`), not by ancestry.
5. **Keep the foundation true.** If your change makes a line in `docs/foundation/` wrong, correct that line in the same commit. `03-state.md` is rewritten from what you read now, never from memory.
6. **Before the app's `master` moves:** the whole test (`pnpm test`), the guard checks (`node D:/Projekty/shiru-guards/run-guards.mjs D:/Projekty/Shiru`), and for a change to a screen a look at it in a built app.
7. **Plain words to the owner**, his local time, the answer first, no internal names.
