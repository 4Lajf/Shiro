# AutoGrab, downloader, and benchmark audit — 2026-09-05

Baseline: `ca7351c9`. Reviewed the supplied conversation and the current source paths for MAL export/mapping, target construction, search, picking, delivery, runtime file association, metadata resolution, checkpoints, dashboard gates, and report replay.

## Required behavior

- Crawl MAL directly, deduplicate encountered MAL IDs, and retain resumable pages and mapping batches. Rankings need not be an atomic global snapshot.
- Use AniList as the app's identity and relation bridge; explicitly account for MAL entries without equivalents.
- Replay the production AutoGrab picker, then inspect the release it chose. Do not substitute the best verifier-approved candidate after the fact.
- Verify the requested series, season, and episode against selected files. HTTP torrent/index metadata precedes bounded magnet metadata; unavailable evidence does not count as a correct match.
- Preserve checkpoints, separate source outages from matcher errors, and keep the report denominator explicit.

## Findings and changes

| Finding | Consequence | Change |
| --- | --- | --- |
| The closed cascade fetch wrapper handled the next target's Ani.zip preparation | Every second target could fail locally with `cascade_deadline_aborted`; the worker restarted and waited unnecessarily | Preparation uses the explicit between-cascade GET transport. Regression covers two successive lookups while global fetch rejects late cascade work. |
| Completed transport traces remained in Maps indefinitely | A long benchmark accumulated prior targets' trace memory | Release each closed trace after copying its checkpoint evidence. |
| Nyaa serial/fallback loops continued after the host deadline | Unnecessary requests, late logs, and mutable partial result arrays | Check deadlines before and after requests, stop subsequent queries, and copy partial results at timeout. In-flight HTTP still has its transport deadline. |
| An unsuffixed base series had no season hint | Shingeki's all-season pack selected S01E01, S02E01, S03E01, and S04E01 | Infer S1 only from a direct same-title, explicitly numbered S2 sequel without a serial prequel/parent. Ambiguous multi-season E01 selections are vetoed. |
| Old flattened episode state was reconstructed alongside current per-target delivery intents | A repeated stage could reintroduce a seasonless request and broaden delivery | Remove both legacy reconstruction paths; flattened fields are display-only. |
| An unresolved AutoGrab file request could fall back to every video | Wrong episodes could be downloaded to avoid an idle torrent | Requests bound to an anime/episode now veto that fallback. Manual targetless downloads retain their existing behavior. |
| The status bridge ignored a worker's selection veto | A torrent with no safe selected video could stay queued indefinitely | Surface the rejected selection as a delivery failure with an actionable explanation. |
| Season-stripped search stems were recorded as literal alias owners | Explicit S01 proof was permanently ambiguous because S2/S3 owned invented base aliases | Collision ownership uses actual frozen titles/synonyms. Genuine shared aliases and their source-ID requirements remain checked; season evidence handles numbered seasons. |
| `[Subbed]` and common audio codec tags were treated as hidden titles | Valid Death Note file proof remained ambiguous | Recognize these technical tags; retain meaningful OVA, remake, and sibling markers. |
| `Death Note 01 .mkv` had no independent episode proof | A conventional numbered filename remained unproven | Accept a terminal file number only when the remaining prefix is a literal target alias and a video extension is present. Tracker headlines do not gain this rule. |
| Missing container season labels survived explicit selected-file season proof | A verified S01E01 file could not resolve an unnumbered package root | Clear only missing-season uncertainty when every selected video independently verifies that season. Keep contradictions and unrelated-work context. |
| A package contents label such as `Complete Series + OVAs` was treated as a separate work | Correct files in a broad package inherited a false title warning | Recognize a narrow contents-list grammar. Standalone `[OVA]` and `[Side Story]` remain meaningful. |
| Season 3+ and named later arcs could use an incomplete prequel sum | Invented absolute numbers pointed into earlier seasons | Require complete preceding chains for those inferred offsets; explicit mapping data remains authoritative. Equally long alternative prequels are not assumed equivalent. |
| Runtime proof converted null numbers to zero and imposed redundant ordinary-season gates | Unknown facts became numeric facts; verified ordinary files could remain unassociated | Preserve absent numbers and use the file oracle's ordinary identity verdict. Unresolved extra/parent associations retain their separate restriction. |
| Malformed selected indexes were numerically coerced | A null index could be read as file zero | Reject null, string, fractional, and negative selected indexes. |
| Dashboard classified a source failure as a failed match | Red accuracy failures represented infrastructure outages | Show source failures as unproven with skipped accuracy gates. Final report already excludes these from matcher denominators. |
| Offline harness operations depended on unrelated live AniList/SeaDex canaries | Validation/selftests/checkpoint inspection could fail because of unrelated network state | Retain local environment checks; real probes use their actual traced source health. |

## Saved evidence used

The baseline Shingeki probe (`.local/downloads/mal-top-10000/probe-16498.json`) selected indexes `[8,33,45,67]` in a 97-video manifest. The revised selector chooses `[8]`, the explicit S01E01 file. The revised oracle verifies that file and rejects the S02 choice. Original probe artifacts are evidence, not rewritten certificates.

The baseline Death Note probe (`probe-1535.json`) contains `[Nep_Blanc] Death Note 01 .mkv` under a `[Subbed]` package root. This supplies a concrete positive regression, paired with wrong episode and hidden side-story negatives.

## Decisions from the conversation

The old rule inferring a modern remake from WEB/simulcast tags was unjustified; it was already removed before this audit. Both matcher and verifier have tests accepting an old show's correctly named WEB release. Explicit conflicting identity/year evidence still matters.

Direct MAL collection and simple deduplication are appropriate. Reintroducing Jikan or requiring two globally agreeing crawls would add failure modes without meeting a user requirement. Hash-bound checkpoints and report replay remain useful: they prevent mixing picks, source versions, or edited manifests in an accuracy claim.

Fetching every candidate is unnecessary for the requested metric. The selected release is the unit of certification. Metadata fallback and an independent verifier must not change the picker winner.

## What the report can claim

The current workload is `episode_one_catalog_stress_replay_v1`: episode one for a frozen catalog, using the production picker and shared delivery selector. The source is MAL's popularity ranking (members), not its score ranking. It has 10,000 unique entries; 9,655 mapped targets and 345 explicitly unmapped entries were available at the start of this audit.

The oracle checks metadata and filename identity. It does not watch the video, prove that an uploader labeled the bytes truthfully, demonstrate completed downloads, or exercise the app's live scheduling eligibility. Runtime OVA/parent association and ambiguous duplicate-file placement remain separate diagnostics. Therefore a file certification percentage must not be described as a universal playback or daily-AutoGrab success rate.

## Validation and rollout

Use the seasonal, report, metadata-resolver, library/checkpoint, strict-transport, and runtime-cache suites, plus the packaged Electron build. Positive examples must be paired with wrong season/episode/sibling cases. Resume against a clean committed source revision, archiving old probes while retaining the MAL source rather than blending old and new verdicts.

Final regression results: 620 seasonal checks and the payload/cache suites passed; 133 report checks passed; metadata resolver, strict transport, certified library/checkpoints, and runtime-cache checks passed. Five checks against the actual status-bridge module covered global veto, per-target/per-episode isolation, and verified completion. The dashboard outage check passed. Offline replays of the original Shingeki and Death Note manifests both produced a single verified selected file, without changing their saved evidence.

The final production build passed, including webpack compilation, the signed Windows installer, and the signed portable package.

The full 10,000-entry benchmark is the subsequent live validation; its completion and coverage percentage cannot be inferred from unit tests or the two saved examples. Future failures should first be reproduced from retained evidence, then classified as a picker/selector bug, verifier bug, source outage, or genuinely insufficient identity proof. Avoid adding a title-specific exception merely to turn a row green.
