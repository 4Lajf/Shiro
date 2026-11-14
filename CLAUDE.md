# Shiru: read this before anything else

This repo is the Shiru app (an anime player that finds, downloads and plays episodes by itself). Its release finder runs on a server whose code is the repo `D:/Projekty/anime-release-index`.

**Start with `docs/foundation/README.md`, then search `docs/foundation/02-decisions.md` for the area you touch;** read the other pages only when the task needs them. That folder says what the app is meant to be, every decision the owner has made, what is published and running, and everything that is open. It was made on 2026-11-12 because work had spread over a dozen chats and hundreds of branches and the owner could no longer tell what was being built.

## Rules for every chat (the owner's; details in `docs/foundation/handbook/01-working-rules.md`)

1. **Work on the task you were given.** The owner's direct order in a chat is that chat's task. Without an order, take the next clear item at the top of `docs/foundation/04-open-work.md`; outside the weekend, a question that is his is answered for him and saved (written down as answered for him with the question and its examples, built, corrected by him later: his "Answer them for me and save them; I correct later", 2026-11-14); during the weekend his questions wait. What you notice on the way is added there as one line; it is not built.
2. **Look up his decisions first** (search `docs/foundation/02-decisions.md` for the area you touch). A change that breaks one does not ship. Only a real decision of his about the app (what it does, how it looks, what it may spend, how the work is done) is written there, as one line with his words and the date. A passing remark is not a rule, and no chat adds a rule after its own slip (his "Yes, apply all four", 2026-11-14).
3. **Say only what you checked in this turn.** "Done" and "fixed" mean seen working in the running app or on the live server; tests passing is "not checked live". A real gap in a result is said in the same message.
4. **Keep the tree clean.** One working branch for your item; delete it, and its worktree, in the turn its work is on `master`. Never leave a base, backup, probe or pre-rebase branch behind. Check "is it on master" by content (`git merge-tree --write-tree master <branch>`), not by ancestry.
5. **Keep the foundation true.** If your change makes a line in `docs/foundation/` wrong, correct that line in the same commit. `03-state.md` is rewritten from what you read now, never from memory.
6. **Before the app's `master` moves:** the whole test (`pnpm test`), the guard checks (`node D:/Projekty/shiru-guards/run-guards.mjs D:/Projekty/Shiru`), and for a change to a screen a look at it in a built app.
7. **Plain words to the owner**, his local time, the answer first, no internal names. A file path is fine as a clickable link, with words saying what the file is.
