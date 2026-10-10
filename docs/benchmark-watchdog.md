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

To stop monitoring, create an empty `STOP` file in the watchdog log directory. This leaves an already-running benchmark alone. Remove that file and launch the script again to resume monitoring. The script runs on Windows PowerShell 5.1 (the only PowerShell on this machine) as well as PowerShell 7; Node reads the library and continuation receipt for it (`scripts/benchmark-watchdog-state.mjs --workload`). `pnpm test:tv-remediation` runs `scripts/watch-mal-benchmark-selftest.mjs`, which -Once dry-checks the script under `powershell.exe` (and `pwsh` when installed) against a throwaway progress directory. To disable sign-in startup, remove only `Shiru MAL Benchmark Watchdog.lnk` from the current user's Startup folder.

## Console vocabulary

Every entry is in exactly one state. The rules are in `scripts/benchmark-verdict.mjs`, which the runner, the JOB, CERT and NOW windows, `stats-watch.mjs`, the final report and `scripts/benchmark-ledger-headline.mjs` all share. Labels for app-level reason codes come from `common/modules/seasonal/grab/reasons.js`.

| State | Meaning | Colour |
|---|---|---|
| `CHECKING` | The runner is probing the entry now. | cyan |
| `RETRYING` | A source timeout or missing torrent metadata. The checkpoint is still pending and the entry will be retried. | cyan |
| `PASS` | AutoGrab picked a release, its hash-bound files prove this episode, and live seeders were measured. | green |
| `NOT PASS <reason>` | The entry is reachable but has no proven pick. Every NOT PASS carries one reason code. | red; yellow when only evidence is missing |
| `UNREACHABLE <reason>` | Outside the denominator: `unmapped`, `unaired` (NOT_YET_RELEASED), `cancelled`, `music`, or `no_seeders`. | gray |

`no_seeders` counts as unreachable only when a fresh tracker receipt for this probe shows every candidate the matcher accepted is dead. A listing's own zero, a tracker that did not answer, a stale receipt, or any accepted candidate that was alive or unproven leaves the entry NOT PASS (`no_seeders_unconfirmed`, insufficient evidence). A matcher-accepted candidate the picker refused before measuring it (over the size ceiling, raw disc, held group) also keeps the entry reachable; when it was over the size ceiling the verdict is NOT PASS `over_size_band` (blocked by size), the same as without the dead in-band copy. Every row of the probe's recorded candidate pool (`strictReplay.cascade.candidatePool`) must also have left a picker trace (measured dead, or a skip record naming it). A row the picker never evaluated, such as a live RAW (fallback-language) release behind an English copy that scraped dead, or a Usenet row skipped because Usenet is not pickable, keeps the entry NOT PASS `no_seeders_unconfirmed`. A probe without a recorded pool cannot be UNREACHABLE `no_seeders`. RELEASING entries are reachable.

NOT PASS reasons fall into five groups. When reasons conflict, wrong series wins.

| Group | Codes |
|---|---|
| wrong series | `wrong_sibling`, `wrong_season*`, `wrong_episode*`, `wrong_named_arc`, `movie_for_tv_target`, `release_year_mismatch`, `wrong_title_qualifier`, `catalog_reference_wrong_work`, `candidate_wrong_*`, `manifest_wrong_*`, and a title or file contradiction with no narrower code |
| source timeout | `source_timeout`, once the retries are spent |
| blocked by size | `over_size_band` |
| no acceptable release | `no_result`, `no_match`, `candidate_pool_exhausted`, `not_trusted`, `raw_disc`, `junk_extra`, `invalid_candidate_hash`, `torrent_safety_dangerous_files` |
| insufficient evidence | everything else that is unproven, including `delivery_attempt_limit`, `verified_delivery_availability_unknown`, `seeders_unmeasured`, `no_seeders_unconfirmed`, `metadata_unavailable` and `saved_gate_pass_pending_independent` |

Runner lines (`.local/scripts/library-search-audit.mjs`):

```text
CHECK <id> <title> ep <n> · strict AutoGrab replay
RESULT <id> PASS
RESULT <id> NOT PASS reason=<code> | <label>
RESULT <id> UNREACHABLE reason=<code> | <label>
RESULT <id> RETRYING reason=<code> | <label>
  gates outcome=<outcome> accept=… pick=… listing=… selected-file=… why=…
RETRYING #<id> in <s>s | evidence unavailable | attempt <k>/3
RETRYING #<id> | deferred after 3 attempts; checkpoint remains pending; continuing catalog
RETRYING <id> <title> · resume exact selected metadata only
Probe complete · probed <n> ok=… miss=… · PASS=… NOT PASS=… UNREACHABLE=… RETRYING=… deferred=…
```

The JOB window (`run-top-coverage-worker.ps1`) prints its own `RETRYING #<id> in <s>s | <reason> | attempt <n>` between runner passes. When the retry deadline is reached it prints `NOT PASS #<id> reason=source_timeout` (or `metadata_unavailable`): retries are spent. The NOW window reads all of these lines, so a retried entry shows RETRYING and never idle.

The headline is **PASS / reachable**, where reachable = PASS + NOT PASS + RETRYING: every classified entry that is not UNREACHABLE. A RETRYING entry is reachable and not (yet) a PASS, so a pending or spent retry can only lower the live percentage, never inflate it; once retries are spent the final report counts the same row as NOT PASS and the denominator does not move. CHECKING (not classified yet) is shown beside the headline only. Below it come the unreachable counts by reason, then the NOT PASS counts by group and reason, then the RETRYING count. The legacy `official` outcome is not in the denominator. The final report prints this headline in addition to `strict certification: READY/NOT READY`. Its exit code is still tied to strict certification. The report JSON carries `metrics.passOfReachable`, `unreachable`, `verdicts`, and a `verdict` / `notPassReason` on every row. `GATE_METRIC` is `binary_pass_reachable_v1`, so `stats-watch.mjs` rebuilds any older index on attach.

For a reconciled ledger:

```powershell
node scripts/benchmark-ledger-headline.mjs --ledger <ledger.json> --library <the ledger's frozen library-all.json>
```

## Recovery and evidence

The offline continuation reporter validates the original 638 checkpoints and recovery 9,017 checkpoints against their sealed continuation and source manifests, then independently replays the TV subset with each segment's original production modules. It writes only to a new output directory in the working checkout:

```powershell
node scripts/benchmark-tv-continuation-report.mjs --dir D:/Projekty/Shiru-benchmark-recovery/.local/downloads/mal-top-recovery --out .local/tv-independent-report
```

For a completed original segment, append `--reuse-original <completed-original-report-directory>`. Reuse checks the report's TV scope, frozen library and manifest, generated reporter and bootstrap digests, and current evidence seals. A failed recovery segment never turns the original segment into a complete combined report.

The combined result separates traversed, terminal, deferred, observed selections, verified file evidence, measured availability, and verified deliveries. Frozen replay establishes consistency with historical production behavior. Independently reviewed file or identity errors must remain visible in a separate semantic overlay; neither replay nor source-health inventory alone estimates real selection accuracy. Original provider responses retain hashes rather than listing bodies, so historical normalized seeder zeros cannot always be distinguished from missing source measurements.

The original run crashed serializing its oversized derived catalog. Recovery bounds the catalog to summaries while retaining complete per-entry evidence. Recovery checkout: `D:\Projekty\Shiru-benchmark-recovery`, branch `codex/benchmark-watchdog-recovery`. The recovery library is byte-identical to the original library. A separate continuation receipt pins the old library, manifest, and 638 terminal checkpoints by SHA-256. The new run manifest seals that receipt. Existing original evidence is not modified.

The target contains 9,655 entries. Progress counts entries traversed, not certified acceptances. Seven previously retryable source failures are not inherited as completed. The recovery segment retains the frozen production matcher from the original run; changes address storage and continuation, not matching accuracy. A combined independent final report across the original and recovery segments remains necessary before interpreting overall certification results.

