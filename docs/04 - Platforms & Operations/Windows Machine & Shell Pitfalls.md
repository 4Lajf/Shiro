---
title: "Windows Machine & Shell Pitfalls"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Platforms & Operations** › Windows Machine & Shell Pitfalls

# Windows Machine & Shell Pitfalls

Practical shell, git, filesystem, and Electron pitfalls on this Windows development machine (Git Bash + Windows PowerShell 5.1).

## Environment Baseline

- **OS / Shell:** Windows 10/11, Git Bash (for Bash tools) and Windows PowerShell 5.1 (not PowerShell 7 / `pwsh`).
- **Time zone:** Local Warsaw time (`W. Europe Standard Time`, UTC+1 winter / UTC+2 summer). Note Git Bash `date` may print a misleading zone label while the numeric offset (`date +"%H:%M %z"`) is accurate.
- **Python:** Use `python`, not `python3`. Always pass `encoding='utf-8'` when reading/writing text files; for `python -I` scripts that print non-ASCII text on non-UTF8 console code pages (e.g. cp932), add `sys.stdout.reconfigure(encoding='utf-8', errors='replace')`.
- **Paths for Node & Python:** Use `D:/Projekty/Shiru/...` (forward slashes with drive letter). Git Bash `/d/Projekty/...` paths fail inside native Windows `node` and `python`.

## Windows PowerShell 5.1 Rules

- **No `&&`, `||`, `?:`, or `??`:** Chain with `;` and check `$?` or `$LASTEXITCODE` (`cmdA; if ($?) { cmdB }`).
- **Avoid `2>&1` on native executables:** PowerShell 5.1 wraps stderr lines as `ErrorRecord` exceptions and can mark exit-0 commands as failed.
- **UTF-8 file writes:** Pass `-Encoding utf8` to `Set-Content` / `Out-File` (or use Node/Python for clean UTF-8 without BOM).
- **Avoid quoting traps with JS/Python one-liners:** Use single-quoted here-strings (`@' ... '@ | node -`) so PowerShell does not interpolate `$` / `${}`.

## Git Bash Pitfalls

- **Backslashes are halved** in some Bash tool wrappers (`\\` → `\`), even inside `<<'EOF'`. Put non-trivial scripts with regexes/escapes into a scratch file and execute the file.
- **Keep commands under ~7,000 chars:** Put scripts over ~40 lines into a file.
- **`grep` exits 1 on no match:** Append `|| true` when zero matches is a valid outcome.
- **MSYS path rewriting:** Tools taking `/` flags (like `reg export ... /y` or `taskkill /PID ...`) get mangled in Git Bash — double the slash (`//PID`) or run from PowerShell.
- **`ln -s` on folders copies instead of symlinking** on Windows without Developer Mode. Use directory junctions (`cmd //c "mklink /J <link> <target>"`) only when necessary, and never junction irreplaceable data.

## Links, Junctions & Safe Deletion

Recursive deletes (`rm -rf`, `Remove-Item -Recurse`, `git worktree remove --force`) can traverse Windows junctions and destroy target directories (such as pnpm's `node_modules` store).

Before recursively deleting any directory you did not create empty:
1. Check for links with **both** `find <dir> -type l` (Git Bash) and `Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>` (PowerShell).
2. Remove each junction individually without recursing (`[IO.Directory]::Delete('<link>', $false)` or `cmd //c rmdir <link>`).
3. Only then remove the remaining folder. Never delete untracked user/single-copy data without owner approval.

## Git & Background Jobs

- **Commit with explicit paths** — never `git add -A` when working trees contain other active edits or untracked files.
- **Push as its own command** only after reading the actual test result (never chain `pnpm test; git push`).
- **One heavy local job at a time:** Full `pnpm test`, Electron builds, and live app runs contend on CPU/disk; check running `node`/`webpack` processes first before blaming a flaky test.
- **Stop only your own PIDs** (`taskkill /PID <n> /T /F` in PowerShell, `//PID` in Git Bash) — never kill by broad process-name pattern.

## Electron, Builds & Tests on Windows

- **Never open the owner's real profile in tests:** Always pass `--user-data-dir=<temp-dir>` when launching Electron for testing or live checks.
- **Protocol handlers:** Running a dev Electron build can re-register `shiru://` and `magnet:` in the Windows registry; export/restore registry keys if testing dev launches outside isolated scripts.
- **Worktree `node_modules` trap:** A worktree whose `node_modules` is junctioned to the main checkout can accidentally resolve `common/` from the main checkout during webpack builds — verify built output contains your changed symbol/string.
- **Verify ES modules by importing**, not just `node --check`: `node --import ./scripts/shiru-node-hooks.mjs -e "import('./path/mod.js').then(()=>console.log('OK'))"`.
- **Secrets:** Never print, log, or commit keys, tokens, or passwords; report secret presence as yes/no only.

---

| ← [[Update Signing]] | [[Shiru Wiki\|Wiki Index]] | [[Active Owner Rules]] → |
| :--- | :---: | ---: |
