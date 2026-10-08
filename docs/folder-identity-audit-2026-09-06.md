# Folder and filename identity audit

The reported Chained Soldier example uses a series/season folder and episode-title
basenames. A basename does not need to repeat the anime name when the path provides
that identity. The initial screenshot-derived test selected episode one correctly
but withheld verification unless the listing also had a leading `[EMBER]` tag.

## Changes

`benchmarkVerifier.js`, file-verifier version `strict-file-v19`, now handles:

- Matching scene group suffixes after codecs in the listing and immutable root,
  such as `x265-EMBER`, without requiring a redundant leading group bracket.
- Identity above neutral `Video`, `Disc 1`, and `CD 1` directories.
- Separate series and season directories, such as `Nisekoi/S1/01.mp4`.
- Number-only and labeled episode files (`01`, `E01`, `Episode 01`) inside a
  clearly identified single season, and conventional numbered episode subtitles.
- Episode basenames prefixed with the same evidenced release group.
- Subtitle-language metadata `POR-BR`, `SPA-LA`, `ARA`, and `RUS`.

The selector itself needed no changes for these cases: its selected indexes were
already correct. The fixes let verification combine the existing evidence.

Group suffixes must agree across the listing and root and follow codec syntax.
Catalog-known sibling names cannot become technical/group exemptions. Unknown
folders, wrong or conflicting seasons, wrong episodes, extras, previews, credits,
and shared unresolved catalog identities retain their refusals. A broader
multi-season root alone does not assign a number-only file to a season.

## Evidence

Final validation passed: `pnpm test` (including 649 seasonal and 200 report
assertions, the new folder regressions, and the local byte-for-byte transfer)
and `pnpm -C electron web:build`. Logs:
`.local/folder-audit-final-tests.log` and `.local/folder-audit-final-build.log`.

- The 24-case naming matrix improved from 4 verified to 24 verified. It includes
  the screenshot's filename and folder spelling, with a synthetic target/hash;
  this is a naming regression, not certification of the unavailable live page.
- `scripts/folder-identity-selftest.mjs` exercises the production selector and
  verifier, wrong-file pairs, group/language collisions, and separate season
  directories. It is wired into `pnpm test`.
- The original 100 saved positive selections all retained verification under the
  final code: `.local/folder-audit-original100-sealed.log`.
- A replay of 261 saved probes retained per-attempt outcomes in
  `.local/folder-audit-files-sealed.json`. Of the 311 candidate cases with exactly
  unchanged input hashes versus the earlier component report, none regressed.
- One previously ambiguous Nisekoi candidate now verifies:
  `44bcb468a6359984b873f47cd0e4ce0fadfc6f9f`, path
  `Nisekoi [complete]/S1/01.mp4`. Other removed language-tag warnings do not clear
  independent remaining errors. Comparison:
  `.local/folder-audit-sealed-comparison.json`.

Some saved misses are not naming sensitivity. For example, a Slime attempt
selected both a TV episode and an OAD. That refusal remains appropriate. Missing
season facts, ambiguous installments, and insufficient collection evidence remain
separate issues rather than receiving unconditional acceptance.

The full live benchmark remains pinned to its original checkout and has not been
restarted or had saved verdicts rewritten. These changes are in the main checkout
for the next validation batch. This audit covers the reproduced naming classes;
it does not establish that all possible torrent naming conventions are solved.
