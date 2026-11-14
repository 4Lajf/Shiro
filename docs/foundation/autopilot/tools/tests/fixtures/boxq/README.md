# Saved logs for boxq's readers (copied 14 Nov 2026)

`tests/test_boxq.py` reads these. Every file is a copy of a real run unless this page says "constructed". Checked before
committing: no key, token or password value in any file (a search for `dtn_`, `key`, `token`, `secret`, `password`,
`bearer` finds only test names and the container test's "planted fake token" check), and no show of the hidden set by
name (the one replay report lists held-out shows as counts only, as the replay tool writes it).

## Server suite and self-tests (`run_selftests.py --index-tests`), from the app repo's `.local/jobs/gates/`
| Folder | Copied from | What it is |
|---|---|---|
| `suite-pass-494f08b4/` | `gate-494f08b4-20261114T003541/` | a clean run: 155/158, check rc 0, suite 1462/1482 pass, 0 fail |
| `suite-fail-9bd5397d/` | `gate-9bd5397d-20261112T161319/` | one assert count off the frozen file (`torrentEpisodes`, 123 frozen, 117 now) and 3 server tests failing |
| `suite-fail-7c17b051/` | `gate-7c17b051-20261111T214659/` | a self-test that passed when frozen fails now (`replay-pacing-selftest`) |
| `suite-fail-ac10af08/` | `gate-ac10af08-20261112T181931/` | self-tests equal to the frozen file, 3 server tests failing |
| `suite-skipped-db7e4c29/` | `gate-db7e4c29-20261111T181039/` | the frozen check skipped (no frozen counts at the commit) |
| `suite-headroom-1873ce8d/` | `gate-1873ce8d-20261112T034147/` | no run.json: the tool waited 30 min for room and gave up (exit 3) |

Each holds `run.json`, `suite.log` (the tool's own output with its DIFF lines), `result` (`gate-commit.sh`'s line) and
`index-tests.txt`. `index-tests.txt` is filtered: the real file is about 350 KB, so only its top-level `not ok` lines and
its `# tests/pass/fail/...` lines are kept, in their order. The failing folders also hold `results.json` and
`frozen-at-commit.json` as the tool wrote them. `suite-headroom-1873ce8d/suite.log` keeps the first 3 and the last line
of the real 60-line log (the middle lines repeat "waiting for headroom").

## Container test (`coolify_compose_test.py`), from the same gate folders
| Folder | Copied from | What it is |
|---|---|---|
| `compose-pass-494f08b4/` | `gate-494f08b4-.../compose/` and `compose.log` | DONE 138 PASS, 0 FAIL |
| `compose-fail-eac738c7/` | `gate-eac738c7-20261111T182922/` | DONE 112 PASS, 1 FAIL |
| `compose-fail-2a44baa4/` | `gate-2a44baa4-20261112T202807/` | the index never healthy: exit 2 with 15 FAIL lines and no DONE line |
| `compose-infra-3c1a80d3/` | `gate-3c1a80d3-20261113T130448/` | the provider broke the run (`DaytonaBadGatewayError`), no report |

## Replays (`ab.sh`'s two arms), from the server repo's `data/rebuild/ab/`
| Folder | Copied from | What it is |
|---|---|---|
| `replay-ready/` | `after1113-later-ctl/run.json`, `after1113-later-arm/run.json`, `after1113-later.report.txt` | both arms complete, every shard "0" |
| `replay-run/airing1113-h2/` | `airing1113-h2/run.json` | a worker gone without an exit code (`failed`), shard rc "none", result cut short |
| `replay-run/c1fix-arm/`, `c1fix-ctl/` | the same names | the provider's 502 on machine creation (`error`) |
| `replay-run/kanipan-2ac9d757/` | the same name | "Organization is suspended: Depleted credits" (`error`) |
| `replay-run/listtgt-onafix-failed-0548/` | the same name, `run.json` and `log-0.txt` | a real box crash: 12 shards exited 2 with no machine fault (the worker refused its arguments) |

Only `run.json` (and one shard log) is copied: the result files hold rows of shows and are not needed by the reader.

## Comparison (`run_pipeline_parity.py`), from the server repo's `data/parity27/`
| Folder | Copied from | What it is |
|---|---|---|
| `parity/run-np27-next1113-638ff2c/` | the same name | 48 shards on 6 boxes, every one "0" |
| `parity/run-dbg6918-b8ce7ce/` | the same name | one box ran all 48 shards and exited 1 (a crash; no machine fault) |

## Content tests (`node --test` of the three files `gate-commit.sh` runs), made 14 Nov by this build
- `content/pass-2978a0b7.out`: the real tests' real output on a scratch clone of the server repo at its master
  `2978a0b7` (5 tests, 0 fail, 0 skipped).
- `content/fail-planted-path.out`: the same clone with one added file naming a PC path of the app (a planted breach,
  never committed anywhere): the path test fails (4 pass, 1 fail).

## The server's full check
- `fullcheck/gate-verdict-s638ff2cf.txt`: real, from the server repo's `.local/matcher/gate-s638ff2cf/` (the check that
  certified `638ff2cf`).
- `status-*.txt` and `start-*.out`: made 14 Nov by `fullcheck/make-status.mjs` (run it with the server repo's checkout:
  `node make-status.mjs <server checkout>`) from the server repo's master `cb3b9330` (step 0 merged; made again
  14 Nov after the side name lost its hyphen, `s<sha8>_<n>`, which the gate requires): the real `tools/daytona/server_job.sh gate` and `status`, `deploy/coolify/gate-start.sh`,
  `server-gate.sh`, `gate-archive.sh` and `daytona-job.sh`, run the way that repo's own test does
  (`test/server-gate-result.test.mjs`) against its stand-ins (a fake `gate.sh` with no box, fake `flock`, `df`, `ssh`,
  `docker`, `setsid`). Every line is those scripts' output, except: the made-up data folder's path on the PC is written
  `/data` and the stand-ins' folder `/stand-ins`; the `docker top` line of a running check is the stand-in docker's. The
  cases: `pass`, `fail` (exit 9), `pass-no-archive` and its two re-runs `-2`, `-3` (packing fails each time), `early4`
  (the lock held), `old-exit` (an earlier attempt's exit.json, then this attempt's early 4), `code1-step` (a failed step),
  `code2-prev` (the previous side missing), `code5` (not enough disk), `early6` (gate-start.sh: not a group leader),
  `running` and `running-then-fail` (the same attempt), `gone` (killed: no exit.json, no process). With the stand-ins the
  start runs the check to its end before it returns, so a start whose check exits early stops before its `attempt <id>`
  line (on the server it returns at once with that line).
- **Constructed**: `verdict-pass-prev0.json` and `verdict-pass-prev-lost.json` are in the shape `gate_all.py` writes its
  `recallPrev` record (`tools/daytona/gate/gate_all.py`, the `recp[k]` block), with the 638ff2cf check's counts. Replace
  them with real copies after the first paid full check through boxq.

## The app's jobs on rented machines (`run_app_tests.py`, server branch `claude/parallel-e-1114`), paid runs of 14 Nov through a scratch boxq
| Folder | From boxq job | What it is |
|---|---|---|
| `apptest-fail-d426aff8/` | `a51dac02ad9a8db7`, attempt 1 (15:48-15:53) | the app's whole test on 7 machines on a throwaway commit with one planted failing check (`scripts/nzb-client-report-selftest.mjs`); `run.json` and `steps.json` as written, each command's `tail` cut to its last 6 lines |
| `guards-pass-0ca25a24/` | `d20c5edd2525cd51` (15:51) | every guard on app 0ca25a241: 21 held, `web-search-drift` failed (it fails on Linux only; see `apptest-windows-only.json`) |
| `guards-fail-3639a43c/` | `a68496d5348c1316` (15:52) | a throwaway commit with a planted breach (`common/modules/seasonal/grab/pick.js` exists again): `finder-moved` fails |

Each guards folder holds `run.json` and the machine's `box-0.log`. Searched before committing: no `dtn_`, private key or bearer value.
