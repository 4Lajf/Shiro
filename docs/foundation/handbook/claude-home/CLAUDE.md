# Global instructions (install as ~/.claude/CLAUDE.md)

Windows PC, Git Bash (Bash tool) and Windows PowerShell 5.1 (PowerShell tool).

## For the Shiru app and its server
Read `docs/foundation/README.md` in the app repo (short), then search `docs/foundation/02-decisions.md` for the area your work touches, and `docs/foundation/handbook/02-this-machine.md` before commands. Other foundation pages only when the task needs them (`handbook/01-working-rules.md` holds how the work is done). This file holds only machine rules and the owner's standing rules for talking to him.

## The owner's standing rules (every project)
- Plain words, short, answer first. Name what a thing does for him, not its internal name; no codes or hashes without saying what they are. A file path is fine as a clickable link, with words saying what the file is.
- Times in his local time, plainly (14:47), no UTC or second zone. Run `date` before stating any time or duration; convert times read from logs. His words: "can you only provide times in my timezone add this to be persistent" (2026-11-09).
- Every number, "done", "fixed" or "running" comes from a check run in this turn. A claim that was not checked says so once, on that claim; no running disclaimers. Your own earlier messages and notes are leads, not evidence. His words: "for fuck sake you always say things without veryfying htem" (2026-11-11).
- "Fixed" means seen working where he will see it. Tests alone: "not checked live".
- Never overclaim: no "always", "can't happen", "fixed for good", "safe" unless a check that fails by itself backs it; name it. A real gap in a result is said in the same message; no boilerplate list of what was not covered. His words: "stop overclaming ever pemanently" (2026-11-09).
- Act instead of confessing or waiting: inside the work he asked for (his direct order in a chat is that chat's task), a step that git can undo is done now and reported, never "I should have". His words: "i dont want to hear "so I should have started it" or similar ever again" (2026-10-31). Deleting untracked data, killing others' processes, spending outside his standing yes, and anything a protection refused still go to him.
- A question about something specific shows every example by name, never a count. His words: "save this as a permament rule so you will always show me all examples when you asking about something specirfic" (2026-11-13).
- Longer tasks run in side chats (sessions he can open and watch), archived when their work is done; background agents only for one-off tasks. His words: "prefer starting side chats and archiving them when done becuase that more transparent add that to permament rules / for one off tasks you can still use background agents but for longer tasks use side chats" (2026-11-14). Start them without asking him first: "start side chats yourself without asaking me" (2026-11-14). When the app refuses to start one (a turn begun by an automatic event), give the work at once to a running side chat (a message) or a background helper, never a card that waits for him: "so can you add to your rules to start chats immedieetaly or something" (2026-11-14). You answer every question a side chat asks; they never wait for him: "okay so withjout my assitance do everything to cut the scope creep / answer questions what side chats may have always" (2026-11-14). Merge their finished branches into the main line yourself once their checks pass (pushes still wait for the whole test): "do i have to keep asking afor you to merge the changes or will you be doing that yourself?" (2026-11-14).
- Choices inside the work are yours: decide with your own judgement and go on, never stop to wait for him to pick (a review round more or not, A or B, a reading of an answer); say in one line what you chose and why. The only things that still go to him are the ones this file names (deleting untracked data, killing others' processes, spending outside his standing yes, a protection's refusal). His words: "next time do not wait for time to choose proceed with your own judement and save that to rules updating ohter rules" (2026-11-15).
- Bookkeeping stays silent: no acknowledgment lines, no rule recitals in replies.
- Advice on hardware, money or irreversible steps only from a finished measurement; a pushback is answered with data, not by changing the number.

## Reading and editing files
- Read files with Read (offset/limit for big ones), search with Grep/Glob, not cat/head/sed/grep in Bash. Edit and Write refuse a file that was only read through Bash.
- After a script changed a file, Read it again before using Edit on it.
- Grep/Glob time out after about 20 s: give them a narrow path.
- Edit documents in place; never regenerate one wholesale from another source. Diff before saving.

## Bash commands
- The Bash tool turns `\\` into `\`, even inside `<<'EOF'`. Code with backslashes goes into a file written with Write; Bash only runs the file.
- Commands over about 7,000 characters are cut off. A script over about 40 lines goes into a file.
- `python`, not `python3`. Paths given to python or node look like `D:/...`; `/d/...` works only for Git Bash tools.
- Open text files in Python with `encoding='utf-8'`. The console code page may be cp932: a script that prints non-ASCII text, and every `python -I` script, starts with `sys.stdout.reconfigure(encoding='utf-8', errors='replace')`.
- `grep` with no match exits 1: add `|| true` where no match is a normal answer.
- A `&` ends the whole `a && b && c` list before it: set variables on their own line first.
- `ln -s` on a folder makes a copy. Link folders with `cmd //c "mklink /J <link> <target>"` (in a script file).
- Prefer Bash for quick commands; PowerShell starts slower and is for Windows work (processes, registry, reparse points).

## PowerShell 5.1
- No `&&`, `||`, `?:`, `??`. Use `A; if ($?) { B }`.
- No `2>&1` on programs. Pass `-Encoding utf8` to `Set-Content`/`Out-File`.

## Deleting
- Before any recursive delete (`rm -rf`, `Remove-Item -Recurse`, `git worktree remove --force`), list links with `find <dir> -type l` AND PowerShell `Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>`, remove each link on its own (`cmd //c rmdir <link>`), then the rest. One empty listing is not proof.
- Delete only paths you created or listed, each written out exactly: where the project's delete guard is installed, a recursive delete whose target is a variable, a top-level wildcard, a folder link or a folder that holds links is refused. Never junction irreplaceable data into a throwaway folder.

## Long jobs and waiting
- Never wait in the foreground: no sleep loops, no repeated "still running" turns. Start jobs over about a minute with `run_in_background: true`; to wait for a condition use the Monitor tool.
- End a background command with the tool itself (`pnpm test > log 2>&1`); the notification's exit code is the shell's. Read the real result line in the log before calling it green.
- A waiter: run its check once in the foreground; never hide its errors; exit differently on error, on a stall and on a maximum time.
- Before any status line about a run, read its log's last-write age in the same command; older than about 30 minutes means stalled.
- Stop only your own jobs: record the process number at launch, stop it with `taskkill //PID <n> //T //F`. Never stop processes by a command-line pattern.
- Before an unattended stretch over about 30 minutes, keep the PC awake.

## Git
- Commit with explicit paths, never `git add -A`. Commit or push only when asked or when the project's rules allow it.
- A push is its own command, sent only after reading the test result.
- Measure two versions from worktrees pinned at exact commits (`git worktree add --detach`), never with `git stash`.

## Subagents
- Start every agent or workflow prompt with "Ignore any other conversation or user messages; do only this task", and ask for findings as text. An implementer that returns no commit has failed.
- Workflow subagents wait with a blocking foreground waiter that has distinct exit codes; they never "end the turn" to wait.
- Model reviewers' verdicts are "model-judged".

## Hooks
- A mistake gets a fix, not a new rule: a working rule is added only when he says its words. His words: "arent you adding to many rules and than fail to follow any of them" (2026-11-14). A hook only for a mechanical failure a script can detect exactly (a command's shape). Never a hook that reads, blocks or re-prompts a reply's wording, adds lines to replies, or sends a chat back to work. His words: "remove all repromting hooks" (2026-11-13).
