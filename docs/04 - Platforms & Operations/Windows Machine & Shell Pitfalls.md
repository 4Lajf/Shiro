---
title: "Windows Machine & Shell Pitfalls"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Platforms & Operations** › Windows Machine & Shell Pitfalls

# Windows Machine & Shell Pitfalls

Machine-specific shell, filesystem, and Electron dev traps on this Windows environment (PowerShell 5.1 + Git Bash).

## Baseline & PowerShell 5.1

- **Shell:** Windows PowerShell 5.1 (not PowerShell 7 / `pwsh`). Never use `&&`, `||`, `?:`, or `??`; chain with `;` and check `$?` or `$LASTEXITCODE`.
- **Avoid `2>&1` on native binaries:** PowerShell 5.1 wraps stderr as `ErrorRecord` exceptions and can mark exit-0 commands as failed.
- **Paths & Python:** Use `python` (not `python3`) and drive-letter forward-slash paths (`D:/Projekty/Shiru/...`; Git Bash `/d/...` fails in native Windows Node/Python). Pass `encoding='utf-8'` (and `sys.stdout.reconfigure(encoding='utf-8', errors='replace')` for non-ASCII stdout).
- **One-liners:** Pipe single-quoted here-strings (`@' ... '@ | python -` or `| node -`) so PowerShell does not interpolate `$` / `${}`.
- **Time zone:** Local Warsaw time (`W. Europe Standard Time`); Git Bash `date` may print a misleading zone label even when `%z` is correct.

## Junction-Safe Deletion

Recursive deletes (`Remove-Item -Recurse`, `rm -rf`, `git worktree remove --force`) can traverse Windows directory junctions and wipe target stores (such as pnpm `node_modules`). Before deleting any non-empty directory you did not create empty:
1. Check for reparse points (`Get-ChildItem -Recurse -Force -Attributes ReparsePoint <dir>`).
2. Unlink each junction without recursing (`[IO.Directory]::Delete('<link>', $false)` or `cmd /c rmdir <link>`).
3. Delete the remaining folder only after junctions are removed.

## Electron, Worktrees & Heavy Local Jobs

- **Isolated Electron profile:** Always pass `--user-data-dir=<temp-dir>` in tests — never open the owner's real profile.
- **Protocol handlers:** Dev Electron launches can overwrite Windows `shiro://` and `magnet:` registry keys; export/restore them if launching dev builds outside isolated scripts.
- **Worktree `node_modules` junction trap:** A worktree with junctioned `node_modules` can resolve `common/` from the main checkout during webpack builds — verify built bundles contain your edited symbol.
- **One heavy local job at a time:** Full `pnpm test`, Svelte compiler selftests, webpack builds, and Electron E2E contend heavily on CPU/disk; run them sequentially rather than blaming flakiness.
- **Import-verify ESM:** Check ES modules by importing (`node --import ./scripts/shiru-node-hooks.mjs -e "import('./path/mod.js')"`), not only `node --check`.

---

| ← [[Update Signing]] | [[Shiro Wiki\|Wiki Index]] | [[Active Owner Rules]] → |
| :--- | :---: | ---: |
