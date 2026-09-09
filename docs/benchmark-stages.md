# Separate component benchmarks

Run the stages independently against retained probes. Both are offline and leave
the source directory unchanged. Choose a new output filename for each run.

```powershell
pnpm benchmark:release D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4 .local/release-results.json
pnpm benchmark:files D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4 .local/file-results.json
pnpm test:benchmark-stages
```

## Release selection

Input: requested anime/episode, saved search pool, policy, and saved ranking facts
(relations, sizes, tracker measurements). Run the production picker once. Do not
inspect the winner's files and do not retry based on a file verdict.

Output: picked/no-pick, hash/title, current listing-oracle verdict, prior initial
hash, timing, and missing-evidence/errors. A successful pick measures coverage,
not accuracy. Prior-hash agreement is not correctness either. The listing oracle
can remain ambiguous even when a release is appropriate. Accuracy requires a
separately labeled set of acceptable releases; do not rename picks as certified.

This is an offline selection benchmark, not fresh search coverage. Discovery
latency and provider availability belong to the existing live run. Cached sizes
and tracker facts are allowed ranking inputs; no new torrent retrieval occurs.

## File selection

Input: a fixed requested anime/episode and a fixed candidate's saved manifest and
catalog evidence. Run the shared file selector/verifier. Do not search, rank, or
switch torrents. Include all retained attempts, including rejected candidates.

Output: selected indexes, saved indexes, current verifier verdict and reasons.
Missing manifests/evidence stay explicit. This stage checks refusal as well as
acceptance: a correct refusal of an unrelated torrent is useful behavior, so a
raw verified percentage is not a file-selection accuracy score. Independently
labeled expected indexes or expected refusal are needed for that claim.

Release cases are per target; file cases are per retained attempt. Their counts
must not be compared as though they shared a denominator. Error/missing-evidence
summaries can be per probe; detailed file outcomes remain in each probe's cases.

## End-to-end integration

Production still selects a release, verifies the requested files, and uses its
bounded fallback if needed. The existing full benchmark measures this combined
behavior and operational evidence. The new component tools do not change its
running checkout, certification rules, or historical results.

Reports are development diagnostics, with input hashes for reproducibility. They
do not perform the full certificate report's evidence-integrity replay, validate
the video content, or claim that a live input directory is an atomic snapshot.

## Combined independent TV evidence report

```powershell
node scripts/benchmark-tv-continuation-report.mjs --dir D:/Projekty/Shiru-benchmark-recovery/.local/downloads/mal-top-recovery --out .local/tv-independent-report-new
```

Use a new output directory and a visible PowerShell window for this potentially long
offline replay. It validates the sealed continuation, both original library/manifest
files, every inherited checkpoint hash, complete union membership, each row's source
manifest, and both original source inventories. It replays TV rows with the production
modules from each source revision and the full report's raw torrent, catalog, picker,
file-index, and seeder checks. Inherited evidence resolves in its original directory.
The original638/recovery9017 union is checked before restricting replay to TV; TV_SHORT
is outside this first batch. Source checkouts and checkpoint directories are read only.

`combined-report.json` retains the per-source reports, exact source revisions, per-row
independent outcomes and input digests. A saved positive gate is not substituted for
the independent replay. Source failures and missing selected-file evidence stay
unproven. The result describes historical observations; it is not a certificate for
the working checkout or a fresh liveness measurement. New TV-only integration runs
use the full byte-identical library plus a sealed subset sidecar.

Provider fixtures run with `node --experimental-default-type=module scripts/provider-health-selftest.mjs`.
Tsukihime404 is semantic absence only when its exact typed route/body matches and a
recent successful response validates the same route family. The original404 HTTP
observation remains in the trace. Generic404, HTML errors and failed controls remain
unproven. TokyoTosho timeout/5xx/malformed RSS failures open a bounded provider circuit
after two failures (60 seconds to 15 minutes, one half-open request). Suppression is
recorded as failure, so a broken provider cannot produce a measured empty search.
Missing/malformed seeder fields stay null; measured zero stays zero.
