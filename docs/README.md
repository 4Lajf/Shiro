# Shiru: where things are

This folder holds every page about the project that is not code. The code is outside it, in the folders listed below.

## In this folder

| Path | What it is |
|---|---|
| `foundation/` | The project's rules and state: what the app is meant to be, every decision of the owner, what is open, how the work is done. Start at `foundation/README.md`. |
| `foundation/handbook/` | What a fresh chat on any PC needs: the working rules, the PC's command pitfalls, how the two repos fit together, the recurring jobs step by step. |
| `foundation/04-open-work.md` | The registry: the one list work is picked from. |
| `foundation/autopilot/` | The kit for the unattended weekend: the work list, the protected files, the tools and their tests, the packing list of the zip. |
| `signing-updates.md` | How the app's own updates are signed and checked. |
| `episode-delays-research-2026-11-07.md` | Research of 7 Nov: where delays of episodes can be read from, and a design. |

## The source

| Folder | What is in it |
|---|---|
| `../common/` | The screens (`routes/`, `components/`, `modals/`) and the app's logic (`modules/`); `modules/seasonal/` is our biggest addition (the Seasonal home and automatic downloads). |
| `../electron/` | The desktop shell: `electron/src/main/` is the main process. |
| `../capacitor/` | The Android build. |
| `../client/` | The torrent side. |
| `../web/` | The public web search page the server serves. |
| `../extensions/` | The original author's example source extension. |
| `../vendor/` | Two libraries kept in the repo because npm only has empty placeholders of them. |
| `../patches/` | Fixes applied to installed packages (pnpm's patch files). |
| `../scripts/` | The tests (`pnpm test` runs them) and their helpers, the app check (`smoke.mjs`), the update signing tools and the files shared with the server. Tests that belong to one module sit beside it as `*.selftest.mjs`. |

Not in git: `../.local/` (tools, logs and old data of earlier chats; it does not travel with a clone) and the source-text checks, which live in the separate guard repo (`D:/Projekty/shiru-guards`).
