# 02. This machine: Windows, Git Bash, Windows PowerShell 5.1

What trips commands on a Windows PC where Claude Code runs shell commands through Git Bash (the "Bash" tool) and Windows PowerShell 5.1 (the "PowerShell" tool), for this project's tools (git, node, pnpm, python, gh).

Every item says whether it was **tried on the old PC on 13 Nov 2026** (and what happened), or is **carried over, not re-checked** from the old instructions and notes. Lines marked **check on this PC** describe the OLD PC (drive letters, locale, installed versions, folders); run the given command on the new PC and correct the line.

## The old PC, for comparison (check on this PC)

| What | Old PC, read on 13 Nov 2026 16:01 | Command to read it |
|---|---|---|
| Windows | Windows 10 IoT Enterprise LTSC 2021 (10.0.19044) | `cmd //c ver` |
| Time zone | W. Europe Standard Time (UTC+1 in winter, UTC+2 in summer) | `tzutil //g` |
| Console code page | 932 (Japanese, "cp932" / Shift-JIS); PowerShell's console output encoding: `shift_jis` | `chcp.com` |
| Python | 3.12.4 as `python`; no `python3` on the path | `python --version; command -v python3` |
| Python text settings | `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8` set for the user | `echo $PYTHONUTF8 $PYTHONIOENCODING` |
| node / pnpm / git / gh | v22.23.1 / 10.34.1 / 2.47.0.windows.2 / 2.102.0 | `node --version` etc. |
| PowerShell | 5.1.19041 | `$PSVersionTable.PSVersion` |
| Repos | `D:/Projekty/Shiru`, `D:/Projekty/anime-release-index`, guard checks `D:/Projekty/shiru-guards` | `ls /d/Projekty` |
| Free disk | C: 66 GB, D: 123 GB | `df -h /c /d` |
| Display scaling | 125% (carried over, not re-checked) | Windows display settings |

The old folder name `D:/Projekty` is kept on every PC on purpose: hundreds of older scripts in the repos' `.local` folders name `D:/Projekty/...` directly (the audit of 13 Nov counted 578 places in the app's and 489 in the server's), and with the name in place they all work unchanged. The set-up (`setup_pc.py`) puts the repos at `D:/Projekty` by default, or makes `D:/Projekty` lead to the folder you chose (a folder link; with no drive D: a drive letter given back at every sign-in); it never changes a `D:/Projekty` that already holds something else. When the readiness check (`preflight.py`) says "The old folder name D:/Projekty leads to the three repos: NO", run the command printed on that line (`setup_pc.py --old-name-only --root <folder that holds the repos>`).

## The Bash tool (Git Bash)

**Backslashes are halved.** The Bash tool turns `\\` into `\`, even inside single quotes and `<<'EOF'`. Tried: `echo 'one:a\\b'` printed `one:a\b` (in a real shell it prints `a\\b`). Code with backslashes (regular expressions, Windows paths, escapes) goes into a file written with the Write tool, and Bash only runs that file.
- Right: Write `scratch/fix.py`, then `python scratch/fix.py`.

**Long commands are cut off.** A Bash command over about 7,000 characters fails with "unexpected EOF while looking for matching". The command guard (below) refuses such commands before they run. A script over about 40 lines goes into a file.
- Right: Write `scratch/job.sh`, then `bash scratch/job.sh`.

**`python`, not `python3`.** Tried: `python3` is not on the path; `python` is 3.12.4 (check on this PC). The command guard rewrites a `python3` call to `python`.
- Right: `python tools/x.py`

**Paths for python and node look like `D:/Projekty/...`.** The `/d/Projekty/...` form works only for Git Bash's own tools (ls, cat, grep, cd). Tried: `python -c "open('/d/Projekty/Shiru/CLAUDE.md')"` raised FileNotFoundError; `open('D:/Projekty/Shiru/CLAUDE.md', encoding='utf-8')` worked.
- Right: `node D:/Projekty/shiru-guards/run-guards.mjs D:/Projekty/Shiru`

**Text is UTF-8 by hand; the console is cp932.** Open text files in Python with `encoding='utf-8'`. The old PC sets `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8`, but `python -I` (isolated mode, used for scripts that read untrusted files) ignores both. Tried: a `python -I` script printing an em dash failed with "UnicodeEncodeError: 'cp932' codec can't encode character '\u2014'". Write files with `newline='\n'`.
- Right: first line of such a script: `import sys; sys.stdout.reconfigure(encoding='utf-8', errors='replace')`

**`grep` with no match exits 1**, which shows as a failed call and stops a `&&` chain. Tried: `grep -q nothing-here file` gave exit 1. Add `|| true` where "no match" is a normal answer.
- Right: `grep -n "TODO" file.js || true`

**A `&` ends the whole `a && b && c` list before it.** In `cd x && S=dir && (job1) & job2 > $S/log`, job2 runs in the starting folder with `S` unset. Tried: after `cd /tmp && X=set && (true) & echo "$X"`, `X` was empty and the folder had not changed. Set variables on their own line first.
- Right: `S=dir; (job1 > $S/a) & job2 > $S/b; wait`

**`ln -s` on a folder makes a copy, not a link.** Tried: `ln -s src dst` in a scratch folder made `dst` a plain copy (`[ -L dst ]` false). A copy of a pnpm `node_modules` holds pnpm's own links into the real store, so a later recursive delete of the "copy" can empty the real one (29 Oct). Link folders with a junction.
- Right: put this line in a script file (because of the backslash rule above) and run the file: `cmd //c "mklink /J D:\path\to\worktree\node_modules D:\Projekty\Shiru\node_modules"`

**The time-zone label of `date` is wrong; the offset is right.** Tried: `date` printed `WEST` (a summer label) in November while the offset was `+0100`. Read the offset: `date +"%H:%M %z"`. Times shown to the owner are local, like 16:01 (see `01-working-rules.md` rule 4.2).

**MSYS rewrites arguments that look like paths.** `reg export HKCU\... /y` from Git Bash fails silently because `/y` becomes a path (carried over, not re-checked). Run `reg` from the PowerShell tool and check the output file exists.

**Grep and Glob tools time out after about 20 seconds** on big folders: give them a narrow path; never search a whole temp or `.local` tree (carried over, not re-checked).

## The PowerShell tool (Windows PowerShell 5.1)

Carried over from the tool's own notes, not re-checked one by one:
- No `&&` or `||`: use `A; if ($?) { B }`.
- Avoid `2>&1` on programs: 5.1 wraps each stderr line as an error and marks the call failed even on exit 0.
- `Set-Content` and `Add-Content` write the system code page (cp932 on the old PC) unless given `-Encoding utf8`.
- Starts in about 4 seconds against about 1 for Bash: use it only for Windows work (processes, registry, shortcuts, reparse points).
- A PowerShell script or window shown to the owner is parse-checked and run once first.

## Links, junctions and deleting

A recursive delete goes **through** Windows junctions and links into their targets: `rm -rf` in Git Bash, `git worktree remove --force`, and `Remove-Item -Recurse` all can. On 18 Aug this destroyed a test corpus with no copy; on 12 Nov it emptied four packages of the main checkout.

Before any recursive delete of a folder you did not create empty:
1. List links with two tools, because one alone has missed them: `find <dir> -type l` (Git Bash) and, from the PowerShell tool, `Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>`. On 5 Nov and 12 Nov `cmd /c dir /AL /S /B <dir>` printed nothing although links were there: do not rely on it.
2. Remove each link on its own, without recursing: `cmd //c rmdir <link>` or, in PowerShell, `[IO.Directory]::Delete('<link>', $false)`. Check the target still has its files.
3. Then delete the rest, guarding the variable: `rm -r "${dir:?}"`.
- Repair if a pnpm store was emptied: `pnpm install --frozen-lockfile --force` in the checkout that was hit (carried over, not re-checked).
- Never junction irreplaceable data (test corpora, `.local/downloads`) into a throwaway worktree; pass its absolute path to the tool instead.

## Processes and background jobs

- Stopping a background task leaves Git Bash's child processes (pnpm, node) running: they are separate Windows processes. Record the process number at launch (`echo $$ > job.pid` inside the job) and stop with `taskkill //PID <n> //T //F` (from Git Bash the slashes are doubled; carried over, not re-checked). Never stop processes by a command-line pattern: other chats run the same commands.
- Before a heavy run (whole test, build, look in a built app), see what else runs: PowerShell `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '--test|webpack|selftest' } | Select-Object ProcessId,CommandLine`. The old PC also has `python D:/Projekty/Shiru/.local/code-reduction/busy.py` (exit 2: other test work runs, or the processors are at 70% or more; check on this PC whether it came with the bundle).
- A background job's notification reports the shell's exit code. End the command with the tool itself: `pnpm test > log 2>&1`, not `pnpm test > log; echo exit=$?`.
- The old instructions asked for at least 15 GB free on C: and 40 GB on the data drive before heavy jobs (check on this PC; old PC had 66 and 123 on 13 Nov).

## This project's tools on Windows (carried over, not re-checked unless said)

- **App worktrees for a look in a built app** must live under `D:/Projekty/Shiru/.claude/worktrees/<name>`: a build made elsewhere opens no window, because Electron finds one package only by walking up to the main checkout's `node_modules` (13 Nov).
- **A worktree whose `node_modules` is a junction to the main checkout builds the MAIN checkout's `common/` screens**, not the worktree's. After building, search the output for a string only your change has: `grep -l "<new text>" build/*.js`.
- **Running a dev build of the app re-registers the `shiru://` and `magnet:` handlers** to that build; `reg export` both keys first (from PowerShell) and `reg import` them after. A production-mode run without `--user-data-dir=<scratch>` opens the owner's real profile.
- **The app's default download folder** is `<drive of the app's working folder>:\tmp\webtorrent` when that drive has a `\tmp` folder. On the old PC `D:\tmp\webtorrent` holds real video files. A look that touches the Library or downloads starts the app with its working folder in its own temp folder on C: (check on this PC).
- **ES modules**: verify by importing, `node --import ./scripts/shiru-node-hooks.mjs -e "import('./path/mod.js').then(()=>console.log('OK'))"` (the hooks file exists in the app repo; checked 13 Nov). `node --check` passes files that fail to load.
- **Lint** needs a flat config passed with `--no-config-lookup`; probe it first with a planted undefined name inside the repo, because files outside the repo are silently ignored.
- **The guard checks**: `node D:/Projekty/shiru-guards/run-guards.mjs <checkout> [--fast]` (checked 13 Nov: prints its usage; 22 guard files). `--fast` skips the two-minute web page build.
- **The foundation's check**: `python -I docs/foundation/check.py` from the app repo (checked 13 Nov 16:01: exit 0, 368 rules; it finds its files next to itself, so it runs on any PC that has the repo).
- **Rented machines** run through the server repo's `tools/daytona/py` wrapper, which pins its own Python (present, checked 13 Nov). Keys are gitignored files on the PC: never print them.
- **Venvs, configs and tools reused across chats** live under a lasting project folder, never the scratchpad.

## The command guard (the one hook kept)

On the old PC `C:/Users/4Lajf/.claude/hooks/bash_guard.py` runs before every Bash command (wired in `settings.json`; checked 13 Nov). It refuses a command over 7,000 characters, refuses a shell loop that sleeps until a condition changes (a pause of up to 30 seconds in total between a few requests is allowed), and rewrites `python3` to `python`. It reads only the command, never a reply. On another PC it works only if it is copied and wired in the same way (the bundle carries the hooks folder; check on this PC). The four hooks that read or re-prompted replies are retired and must not be installed: see `00-what-was-dropped.md`.
