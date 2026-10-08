# Local MAL benchmark watchdog

This is a separate, visible local PowerShell process. Normal invocation of the watchdog script opens its own window and prints live progress. Use the Shiru MAL Benchmark desktop shortcut to start/resume it. Automatic startup is disabled; neither Codex/ChatGPT automations nor Windows Task Scheduler is used.

Script: `D:\Projekty\Shiru\scripts\watch-mal-benchmark.ps1`.
Logs/status: `D:\Projekty\Shiru\.local\benchmark-watchdog`.
Visible observer: `D:\Projekty\Shiru\.local\watch-mal-benchmark.ps1`.

The watchdog checks every 30 seconds. Its default is observation only; `-Once` never starts a runner. Historical original/recovery checkouts reject `-AllowRestart`. For a new frozen checkout, `-AllowRestart` enables restarting a missing runner and stopping a verified stalled runner after 20 minutes. Each launch opens a visible PowerShell runner window, saves its output, and captures the actual Node exit code. A mutex per progress directory prevents duplicate watchdogs. Three failed restarts without progress create `NEEDS-ATTENTION`.

Use `-Root`, `-Progress`, and `-WatchRoot` for a new frozen checkout. TV runs also require `-TargetFormat TV` and a matching sealed `benchmark-subset.json`; the full library remains unchanged and traversal uses its TV entries. A run without a continuation begins with zero inherited checkpoints. Example (replace the checkout and progress paths with the reviewed new run):

```powershell
./scripts/watch-mal-benchmark.ps1 -Root D:/Projekty/Shiru-tv-frozen -Progress D:/Projekty/Shiru-tv-frozen/.local/downloads/tv-validation -WatchRoot D:/Projekty/Shiru/.local/tv-watchdog -TargetFormat TV -AllowRestart
```

Completion is no longer inferred as success from file count. The observer distinguishes `finished_with_deferred_work`, `finished_terminal`, `finished_exit_unknown`, and `finished_runner_error`; malformed/unknown statuses require attention. It reports traversed, terminal, deferred, and the observed runner exit separately. An adopted runner with no captured exit retains `finished_exit_unknown` when otherwise terminal. State inspection reads checkpoint tails as a progress observation, discarding the first partial line so nested indentation cannot masquerade as a root status; only the independent report validates their complete evidence. Existing historical `COMPLETE` markers are legacy traversal markers and are not rewritten or reused as certification.

To stop monitoring, create an empty `STOP` file in the watchdog log directory. This leaves an already-running benchmark alone. Remove that file and launch the script with PowerShell 7 to resume monitoring. To disable sign-in startup, remove only `Shiru MAL Benchmark Watchdog.lnk` from the current user's Startup folder.

## Recovery and evidence

The offline continuation reporter validates the original 638 checkpoints and recovery 9,017 checkpoints against their sealed continuation and source manifests, then independently replays the TV subset with each segment's original production modules. It writes only to a new output directory in the working checkout:

```powershell
node scripts/benchmark-tv-continuation-report.mjs --dir D:/Projekty/Shiru-benchmark-recovery/.local/downloads/mal-top-recovery --out .local/tv-independent-report
```

For a completed original segment, append `--reuse-original <completed-original-report-directory>`. Reuse checks the report's TV scope, frozen library and manifest, generated reporter and bootstrap digests, and current evidence seals. A failed recovery segment never turns the original segment into a complete combined report.

The combined result separates traversed, terminal, deferred, observed selections, verified file evidence, measured availability, and verified deliveries. Frozen replay establishes consistency with historical production behavior. Independently reviewed file or identity errors must remain visible in a separate semantic overlay; neither replay nor source-health inventory alone estimates real selection accuracy. Original provider responses retain hashes rather than listing bodies, so historical normalized seeder zeros cannot always be distinguished from missing source measurements.

The original run crashed serializing its oversized derived catalog. Recovery bounds the catalog to summaries while retaining complete per-entry evidence. Recovery checkout: `D:\Projekty\Shiru-benchmark-recovery`, branch `codex/benchmark-watchdog-recovery`. The recovery library is byte-identical to the original library. A separate continuation receipt pins the old library, manifest, and 638 terminal checkpoints by SHA-256. The new run manifest seals that receipt. Existing original evidence is not modified.

The target contains 9,655 entries. Progress counts entries traversed, not certified acceptances. Seven previously retryable source failures are not inherited as completed. The recovery segment retains the frozen production matcher from the original run; changes address storage and continuation, not matching accuracy. A combined independent final report across the original and recovery segments remains necessary before interpreting overall certification results.

