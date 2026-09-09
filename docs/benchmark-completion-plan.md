# Completing the frozen benchmark

The active baseline is `D:/Projekty/Shiru-benchmark-seeder-proof`, commit
`f2fab7fbcb6e0d892f16901b5e04afdb91e0cf07`, with progress in
`.local/downloads/mal-top-seeder-proof-v4`. Keep this checkout unchanged and let
the run traverse all 9,655 mapped entries. The 345 unmapped MAL entries remain
explicitly accounted for in the 10,000-entry source universe.

Passing the first 100 is a regression milestone, not a prerequisite for continuing
and not a reason to restart. Retain failed and unproven probes. Changes in the main
checkout are candidates for the next batch, not changes to the running baseline.

Release selection and selection of files inside a torrent now also have separate
offline component benchmarks. See [benchmark-stages.md](benchmark-stages.md).
Use these for isolated iteration; the frozen run remains the integration baseline.

## Pending batch validated during takeover

The streaming metadata grammar in `benchmarkVerifier.js` recognizes distributor
tags with technical context. Bare distributor labels and catalog-known sibling
identities remain insufficient evidence. The final working-code replay retains
100/100 previously verified selections. The saved Bleach pool selects the first
Erai pack and verifies only episode one, index 0, in one attempt. These are offline
diagnostics; they do not change Bleach's result in the frozen baseline.

Evidence: `.local/streaming-original100-finalproofs-v4.json` and
`.local/streaming-269-selection.json`.

Takeover validation completed on 2026-09-06: `pnpm test` and
`pnpm -C electron web:build` both exited successfully. The full test command
includes matcher/verifier, catalog references, benchmark replay, shared selection,
providers, and a local byte-for-byte episode transfer. Logs are retained in
`.local/takeover-full-tests.log` and `.local/takeover-build.log`. This validates
the working checkout, not completion of the full catalog or universal accuracy.

## Reviewing the completed run

1. Generate the independent report with the frozen checkout's report tool and
   original full library. A live dashboard count is provisional.
2. Generate a read-only miss inventory:

   ```powershell
   node --experimental-default-type=module scripts/benchmark-miss-ledger.mjs D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4 > .local/benchmark-misses.json
   ```

3. Review groups of shared causes. The inventory retains both candidate proof
   failures and terminal selection reasons because an entry can have both. For
   example, Horimiya 124080 has a rejected collection candidate followed by a
   `no_seeders` stop. This does not establish that the app downloaded a wrong file.
4. Separate wrong identity/episode selections, insufficient proof, source failures,
   unavailable torrents, and mapping gaps. Preserve refusals where the available
   evidence cannot establish identity.
5. Apply general fixes in a bounded batch, replay saved failures and regressions,
   then evaluate a separately labeled sample not used to develop those fixes.
   Include later episodes and extras; this catalog workload tests episode one.
6. Only then launch a new full validation run. Keep each run's source revision,
   inputs, and results distinct.

The miss inventory is diagnostic, not an atomic snapshot or an independent
certificate. Counts of overlapping reason groups must not be summed into an
accuracy percentage. Certification checks metadata and selected filenames; it
does not establish audiovisual ground truth or completed playback.
