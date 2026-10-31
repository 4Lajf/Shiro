"""Run .local/scripts/modal-vs-autograb-pools.mjs over the fast-loop corpus, sharded on Daytona, with shiru_bench.replay_shards.

    D:/Projekty/Shiru/.local/daytona/venv/Scripts/python.exe modalcmp-shards.py run --commit <sha> --out <dir under .local> \
        [--ids <ids.json>] [--max-spend 3] [--pack-s 400] [--max-rows 60]

The replay driver as is (boxes, packs, volume corpus, spend cap), but each lane runs the modal comparison from the commit's own
code tarball instead of reexec_fl.mjs. The comparison rows are not replay rows, so the replay's duration cache and its
summarize40/diff40 reports are left alone. Summarise the output with modalcmp-report.py.
"""
import sys

sys.path.insert(0, "D:/Projekty/Shiru/.local/daytona/tools")
from shiru_bench import replay_shards as rs  # noqa: E402

BOX_SCRIPT = "/work/root/.local/scripts/modal-vs-autograb-pools.mjs"
ROW_FACTOR = 10.0   # the comparison judges each pool four times: ~10x a replay row (measured locally, 1.7-13 s per row)

patched = rs.RUN_PACK_SH.replace("/work/fl/reexec_fl.mjs", BOX_SCRIPT)
if patched == rs.RUN_PACK_SH:
    raise SystemExit("replay_shards.RUN_PACK_SH no longer names /work/fl/reexec_fl.mjs: update this wrapper")
rs.RUN_PACK_SH = patched
_estimates = rs.estimates
rs.estimates = lambda ids: (lambda est, measured: ({i: s * ROW_FACTOR for i, s in est.items()}, measured))(*_estimates(ids))
rs.save_durations = lambda rows: None
rs.local_python = lambda script, *argv: ""

if __name__ == "__main__":
    sys.exit(rs.main(sys.argv[1:]))
