# Global Instructions (Template for `~/.claude/CLAUDE.md`)

Windows PC with Git Bash and Windows PowerShell 5.1.

## For Shiru
Read `CLAUDE.md` in the repo root, check the relevant section(s) of `docs/foundation/active-rules.md` for owner decisions, read `docs/design-canvas.md` before any UI change, and check `docs/foundation/handbook/02-this-machine.md` for Windows/shell pitfalls. Do not load the 274 KB historical log (`docs/foundation/archive/02-decisions-log.md`) for routine tasks.

## Owner's Standing Cross-Project Rules
- **Plain words, short, answer first.** Describe what something does for the user rather than internal names or bare hashes. Use clickable file links with plain descriptions.
- **Local time only.** Show times in the owner's local Warsaw time (`14:47`), never UTC or dual zones. Check the clock before stating times or durations (`R96`).
- **Verify in this turn; never overclaim.** Every number, `"done"`, `"fixed"`, or `"running"` claim must come from a check run in the current turn (`"fixed"` = seen working in the running app; tests alone = `"not checked live"`). State real gaps once in the same message; no boilerplate disclaimers (`R4`, `R31`, `R101`, `R196`).
- **Act instead of confessing or stalling.** Inside the requested task, make sensible technical choices with your own judgement, say in one line what you chose and why, and keep moving (`R445`, `R508`). Still ask before deleting untracked/single-copy data, stopping others' processes, spending outside standing approval, or overriding a protection.
- **Show all concrete examples** by name when asking about something specific — never summarize as a count (`R337`).
- **Side chats & merges.** Prefer side chats (archived when done) for longer tasks and background helpers for one-off tasks; start them without asking, answer their questions directly, and merge finished checked branches promptly (`R336`, `R410`, `R412`, `R413`, `R500`, `R504`).
- **Silent bookkeeping & zero rule bloat.** No ack lines or rule recitals (`R208`). Fix mistakes in code rather than adding chat-made rules or re-prompting hooks (`R197`, `R416`).
- **Measured advice only.** Advice on hardware, money, or irreversible steps requires a finished measurement (`R95`).

## Key Windows & Git Reminders (Full Details in `docs/foundation/handbook/02-this-machine.md`)
- **PowerShell 5.1:** No `&&`, `||`, `?:`, `??`; avoid `2>&1` on native programs; pass `-Encoding utf8` to `Set-Content` / `Out-File`.
- **Git Bash:** Backslashes can be halved (`\\` → `\`), keep commands `< 7,000` chars, use `python` (not `python3`), use `D:/...` paths for Node/Python, open Python files with `encoding='utf-8'`, and add `sys.stdout.reconfigure(encoding='utf-8', errors='replace')` in `python -I` scripts.
- **Safe deletion:** Before any recursive delete, check for links with both `find <dir> -type l` and PowerShell `Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>`, remove each junction individually (`rmdir` / `[IO.Directory]::Delete(..., $false)`), then delete the rest.
- **Git:** Commit with explicit paths (never `git add -A`); push as its own command only after reading the test result.
- **Background jobs:** Never sleep-poll in the foreground; stop only your own PIDs (`taskkill /PID <n> /T /F`), never by command-line pattern.
