# AutoGrab & Search Modal Result Ladder Design

**Date:** 2026-08-10
**Status:** All seven steps of §14 built. §12's rename landed with step 4; §13 is done; §4's
backing dataset is dropped rather than deferred. Outstanding: §8's per-child `[play]`, and a
picker inline in the search modal — reasons in place.
**Scope:** `common/modules/seasonal/grab/**`, the torrent search modal, the download tab, and one app-level banner

## Summary

Replace the current two-stage presentation (`compareSortPrelude` ordering, then `diversifyTop`
rearranging the top ten) with an explicit **section ladder** over a twenty-row head, where each
section has a stated reason to exist and no release ever appears twice. AutoGrab runs the same
ladder so the two paths stop diverging by construction, but keeps a hard size-band discard the
modal does not apply.

Alongside it: downloads become **per-episode** rather than per-torrent, including inside a batch;
unresolvable episodes and unavailable groups become explicit user decisions rather than silent
failures; and Usenet and dead swarms move into folded sections instead of competing in the list.

## Goals

- One list whose order can be explained section by section
- Every category of release reachable, including the ones score alone buries
- AutoGrab and the modal ordered identically, differing only where AutoGrab's gates are stricter
- The user always knows which episodes are actually being downloaded
- A failure to resolve or to find a group becomes a decision the user is asked to make, never a silent skip

## Non-goals

- Changing the weighted score itself (`formatScoreBreakdown` terms stay as they are)
- Changing the size bands or their runtime scaling — that work landed in `dc4bc5a` / `59084f6`
- Multi-language UI; the language fold is about *hiding* releases the user cannot watch, not translating

## Decisions

| Topic | Choice |
|-------|--------|
| Head size | 20 rows (`VARIETY_TOP_N` 10 → 20) |
| Section order | recently selected → SeaDex → fansubs (3) → BD pair (2) → rippers → the rest |
| Repeats | None, anywhere in the modal |
| Identity | infoHash where present, folded title as the loose second pass |
| Section 6 | Keeps today's `source\|codec\|sizeBand` profile fill — not raw score |
| Fansub cap | 3, preferring distinct profiles; same-profile fansubs fall back to best score |
| Dual-audio | Score bonus only; no reserved slot |
| Resolution | Hard gate when set; relax when the in-resolution pool cannot fill the guaranteed slots |
| Language | Fold on *evidence of no English sub*, never on "has a non-English tag" |
| Dead swarms | Folded into their own section; alive rows only in the main list |
| Usenet | Folded until enabled **and** configured |
| AutoGrab | Same ladder; additionally discards out-of-band sizes; never falls back on its own |
| Downloads | Tracked per episode, including inside a batch, in a foldable structure |
| Section badge | One per row, naming the section that claimed it; section 6 carries none |
| Colour | Three roles — provenance, shape, verdict; only provenance and verdict saturate |
| New badges | Size band, `FANSUB`, streaming service |
| Service tokens | One shared table, consumed by all four sites that already know them |
| `remake` label | Renamed to **re-encode** |
| "Paths agree" metric | Retired |

---

## 1. The result ladder

The head is 20 rows. Sections claim rows in order; a claimed row is removed from the pool and
cannot be claimed again. This is how `diversifyTop` already works — pinned rows are split out
before arranging and tracked in a `taken` set — extended to every section.

| # | Section | Slots | Rule |
|---|---------|-------|------|
| 1 | Recently selected | 0–1 | The group this show was last actually taken from |
| 2 | SeaDex | 0–n | Curated rows, alive only |
| 3 | Fansubs | 0–3 | `isFansubGroup`; prefer distinct profiles, else best score |
| 4 | BD pair | 0–2 | Best remux, then best BD encode (today's `BD_LEAD_SLOTS`) |
| 5 | Rippers | 0–3 | Erai-raws and SubsPlease if present; one of ASW/EMBER, preferring ASW |
| 6 | The rest | remainder | Today's profile fill, then ranked order |

### Why the sections rarely sum to their maximum

The guaranteed slots look like they consume half the head, but they overlap heavily and no-repeat
resolves the overlap in favour of the earlier section:

- The **recently selected** row is nearly always a row that would have appeared anyway — as a
  fansub, a ripper or the BD encode. Claiming it in section 1 spends a slot the later section
  would have spent regardless. It costs a slot only in that it does not appear a second time.
- **SeaDex** curates fansub encodes and BD releases, so a SeaDex row is routinely also a section
  3 or 4 row. Promoting SeaDex above fansubs means the fansub slots hold the *second* through
  *fourth* best fansubs. That is intended.
- **Erai-raws and SubsPlease are simulcast rippers** — they do not exist for pre-2016 shows. On
  Hunter × Hunter (2011), Steins;Gate or LOGH, section 5 collapses to zero or one.
- **Fansub Blu-ray releases do not exist for currently-airing shows**, so section 3 collapses in
  the opposite case.

The squeeze is worst on a recent-but-finished popular show — Frieren, Mushoku Tensei — where both
populations exist. Twenty rows absorbs it.

### Section 6 keeps the profile fill

Sections 1–5 are all **identity**-based: who released it. Nothing in them is shape-based, so if
section 6 degraded to plain score order the tiny/mini tier would stop being guaranteed. Measured
on Mushoku Tensei, 8 of the top 10 were disc rows across 10 distinct profiles — on a pool like
that, score order fills the tail with more disc.

Today's fill keys on `varietyProfile` = `source|codec|sizeBand`. Because the **band is in the
key**, a mini BD-AV1 row is a different kind from a standard BD-AV1 row and earns a slot on that
basis. That is why the 794 MiB Your Name AV1 and the MiniMTBB encodes appear at all. Keep it,
including `MAX_PER_GROUP_IN_TOP` and `MAX_DISC_IN_TOP`, which exist to stop one prolific group or
the disc tier eating the fill.

### An untagged release is AVC, and only a disc dump is unreadable

Two things the fill inferred from silence, now stated:

- **No codec token means AVC in AAC**, the same default `scoreReleaseQuality` has always applied.
  A group tags AV1 or HEVC because those are the departure; nobody tags the norm. Reading the
  absence as a fourth codec called `unknown` made the fill offer a viewer "another kind" that was
  the same kind, while a genuinely different one waited behind it.
- **`isIdentifiable` is a raw-disc-image test**, not a did-we-read-anything test. It exists for
  the measured Death Note / Cowboy Bebop case — `[BDMV] Death Note`, `Steins;Gate 2xBD50 2xBD25`
  in the top five with no playable episode file in them — and that is a property those rows
  *have*, not a property the good rows lack. Keying it on missing tokens also swept up
  `[Group] Show - 04 [1080p]`: the most common shape of release on Nyaa, ruled unreadable and
  passed over for whichever row happened to spell out `x265`.

Neither changes what AutoGrab takes, because §2 does not consume section 6. What they change is
how often the modal's row 1 and AutoGrab's pick are the same row — the residual named there.

### Resolution

Resolution stays a hard gate above every section when the user has chosen one — it is already the
second comparison in `compareSortPrelude`, above last-played group and curation, because a
release in the wrong resolution is not a worse answer but not an answer.

**Relax rule:** when the in-resolution pool cannot fill the guaranteed slots, drop the gate and
re-run the ladder over the full pool, marking the added rows with the existing
`resolution fallback` chip. Threshold is the slot count, not a fixed number of rows.

---

## 2. AutoGrab

AutoGrab runs **the same ladder** and takes row 1. Two differences:

1. **It discards releases outside the wanted size bands.** The modal shows them; AutoGrab may not
   take them. This is a hard filter for AutoGrab, where today `preferredSizeBand` is a soft
   preference in the prelude.
2. **It keeps the seed-health penalty** (below).

### Section 6 is not consumed by AutoGrab

Sections 1–5 decide on both paths. Section 6 does not, because it is not a ranking — it is a
*display* device that prefers a kind the rows already on screen have not covered. "A kind not yet
shown" is a fact about the list, not about the release, so inverted into a pick it says: download
the best of whatever the first five rows happened to miss. Measured on a WEB pool, consuming it
handed over a 450 MB HEVC encode while a 1.4 GB row outranked it.

So when no section claims row 1, ranked order stands — which is exactly what "the rest, by
points" says section 6 is.

**Residual:** on such a pool the modal's row 1 is the fill's pick while AutoGrab takes the ranked
best, and the two can differ. The fixes in §1 shrink it — the fill no longer skips untagged rows,
so the kind it is spreading across is the kind the ranking sees — but they do not close it, and
closing it entirely would mean giving up the spread. One residual *was* closed separately:
AutoGrab now refuses a raw disc dump (`isIdentifiable` / `raw_disc`) even when it outscores every
encode, matching the modal's refusal to promote those rows into the guaranteed head.

**No fallback.** If the ladder yields nothing AutoGrab may take, it takes nothing and raises a
banner entry (§10). It never quietly downgrades to something the user did not ask for.

Consequence to accept deliberately: a week away from the app on four airing shows is up to
28 undownloaded episodes, each a pending decision. §10 is designed around that number, not
around one.

---

## 3. Identity and de-duplication

No release appears twice anywhere in the modal. Identity is deliberately **not strict**:

1. **infoHash** where both rows have one. `mergeByHash` already does this and is the only thing
   that catches the real cross-host case, because SeaDex and Nyaa frequently carry *different
   titles for the same torrent* — the merge-title precedence bug fixed just before this branch.
2. **Folded title** as the loose second pass, for rows with no hash (Tokyo Toshokan, some Usenet).
   Reuse `foldAlnum` / `foldedTitleKeys` from `titleNormalize.js` — the same folding
   `fansubTier.js` uses — rather than inventing another normaliser.

The fold key must retain the group and the resolution tokens, so `[MTBB] … (BD 1080p)` and
`[MTBB] … (BD 720p)` stay distinct, as do two groups' encodes of the same film.

**Versions are not a dedup problem.** `markSupersededVersions` already marks a v1 obsolete when the
same group published a v2, and demoting a row is better than hiding it. Leave that division of
labour intact: hash for true duplicates, folded title for hashless duplicates, superseded for
versions.

---

## 4. Language fold

All releases the user cannot watch fold into **one** section regardless of source — not one
section per language.

### The rule

Fold on **evidence that the release has no English subtitles.** Never on the presence of a
non-English tag. The asymmetry is the whole safety property: most English releases carry no
"Eng sub" tag at all, so absence of evidence must never fold.

Evidence that folds:

- An explicit subtitle-language list that omits English — `[VOSTFR]`, `[Castellano]`,
  `[Sub Español]`
- A `RAW` / no-subtitles marker
- A **group name** carrying a language code (§ below)

Evidence that does *not* fold:

- No subtitle information at all
- `Multi-Sub` / `Multi-Audio` — these normally include English
- A non-English *audio* tag; dubs are not subtitle evidence

Checked against the probe corpus: `[Trix] … [Eng subs - VOSTFR]` stays (says English outright),
`[Valenciano] Kimi no Na wa … [Multi-Audio][Multi-Sub]` stays (multi-sub, no evidence of absence),
`[Diogo4D-PT-Fansub]` folds on its group name.

### Language codes, and the `PT`/`Part` collision

ISO codes in the group name are what catches `[Diogo4D-PT-Fansub]`, and bare two-letter tokens are
dangerous in release names: `PT` is also **Part**, `DE` appears inside words, and `IT`, `NO`, `IN`
are ordinary English. Two rules make it safe:

1. **Delimited tokens only** — `-PT-`, `[ES]`, `PT-BR`, `(FR)`. Never a bare substring.
2. **Group name and title are different evidence.** A group named `X-PT-Fansub` subs in
   Portuguese; that is a statement about what the release contains. The same code inside a title
   is a tag, and folds only when it appears in a subtitle-language list that omits English.

### No known-single-language group list

A backing dataset of groups that sub in one non-English language was planned here and is
**dropped**. Two things already cover it well enough:

- The group-name codes above, which catch the groups that name their language — and measured
  against the committed list, fold **0 of 790** English-subbing groups.
- **Nyaa is queried as `c=1_2`, English-translated**, so the largest source of rows is filtered
  at the source rather than after the fact.

What is left is the occasional stray from a host with no language category and a group that names
no language. That is accepted. The alternative is a hand-maintained list of group names with the
staleness problem `fansubGroups.json` has and no scraper behind it, whose failure mode — folding
a group that does sub in English — is worse than the strays it would remove.

---

## 5. Dead swarms

Only alive rows appear in the main list; dead rows fold into their own section.

The specific thing burying low-seed fansub releases today is `seedHealthPoints`: **−60** for 1–2
seeders, which is larger than most quality differences combined. A one-seed fansub release must
stay *selectable*, so:

- **Guaranteed slots (sections 1–5) are not ordered by seed health at all.** They are guaranteed;
  ordering within them by swarm size defeats the point.
- **Section 6 keeps the penalty**, so the unguaranteed tail still prefers healthy swarms.
- **AutoGrab keeps the penalty everywhere.** "Selectable by a person who can see the seeder count"
  and "safe to start unattended" are different standards; a one-seed torrent may never complete.

---

## 6. Usenet / NZB

Its own section, folded by default, and it stays folded until Usenet is both **enabled** and
**configured**.

The predicate already exists: `usenetDownloadReady(settings.usenet)`, and `hostsFor` already skips
NZB hosts with reason `usenet_off` when it is false. The section header carries the setup steps —
credentials for the indexer, and the external downloader configuration — so the fold is
self-explaining rather than an empty list.

---

## 7. Size, span, and the `~`

A batch row shows a **per-episode** size, and the tilde marks it as estimated. There are now
exactly three provenances for the divisor, and only the third is a guess:

| Provenance | Example | Exact? |
|---|---|---|
| Parsed episode range | `01-12` | yes |
| Stated count in the title | `Movies 1 - 8` | yes |
| Guess | `latestAired`, the 12-cour median, the film floor of 2 | **no** |

`~` appears on the per-episode size **iff** provenance 3. The span column already does this
(`eps ~11`); this carries the same signal to the size column.

Implementation note: `episodesCovered` and `episodeSpanForSize` return a bare number today. They
would need to report provenance alongside it — in the same two places that now share the rule
(`sortEngine.js`, `rankCandidates.js`).

**The tilde belongs to the search modal only.** Once a torrent's metadata arrives, the file table
gives exact per-file byte counts, so the download tab shows real sizes with no tilde. The estimate
exists because the modal must rank rows before any metadata is fetched.

---

## 8. Downloads: episodes, not torrents

**The tracked unit is an episode.** A batch does not become one opaque download.

### Structure

A foldable parent per release, with a child per episode:

```
▾ [Sokudo] Mushoku Tensei S1+SP [1080p BD][AV1]        5.70 GiB · 42 seeders
    ep 01   531 MiB   ████████░░  78%     [play] [wrong episode?] [remove]
    ep 02   529 MiB   ░░░░░░░░░░   0%     [play] [wrong episode?] [remove]
```

- Only the episodes the library actually wants get children and get downloaded.
- The parent shows the release, the selected total, and swarm health — one swarm object.
- The library's on-disk state and the download queue are both keyed by `(showId, episode)`.

This is also the fix for "the user thinks we are downloading the whole batch": the UI lists
exactly what is being fetched instead of implying the pack.

### Per-episode progress

Derived from piece completion over the file's byte range. Pieces straddle file boundaries, so the
edges are approximate — fine for a progress bar, **not** for completion. Completion must come from
the client's own per-file done flag, not from the derived percentage.

### "Wrong episode?"

Opens the episode picker (§9) for that child. Two outcomes, and the distinction matters:

- **The right episode is another file in the same torrent** — re-point the mapping, select the new
  file, deselect the old one. No bytes are re-downloaded. This is the common case for a batch, and
  deleting the download here would discard a completed 12-episode pack to fix a pointer.
- **The right episode is a different release** — remove this child (below) and start the new one.

### Remove semantics

- Removing a **child** deselects that file. The torrent stays while other children remain.
- Removing the **last child** removes the torrent.
- Whether removal deletes files on disk or only stops tracking follows whatever the existing
  torrent-removal flow does; this spec does not change it, but the child-level button must not
  silently do the harsher of the two.

### What is built

The list, its progress and its honesty about the fallback. `describeEpisodeFiles`
(`common/modules/anime/episodeFiles.js`) turns a torrent's file list into one row per video
file — episode number, bytes, progress, `done`, and whether it is wanted — and the worker
reports it on the existing 5-second `activity` tick for the current and staging torrents.
`TorrentCard` renders it as a foldable list under the pack's own bar, greying the files the
stage did not ask for so the pack's size still adds up.

Three things worth keeping straight:

- **`done` is the client's flag; the bar is derived.** Pieces straddle file boundaries, so a
  file's byte range can read 100% with its last piece in flight.
- **`wanted` is the staged intent, not the live piece selection.** Selection empties while a
  torrent is paused for priority and narrows to one file during streamed playback, and files
  share boundary pieces — a list built from it would show episodes dropping out of their own
  download whenever something else took the bandwidth.
- **The whole-pack fallback opens the list by itself** and says so in a warning line. It is the
  one path where a per-episode list would otherwise be lying.

Child removal is a `drop_episode` message: deselect, forget it was wanted, keep what is on
disk; when the last wanted file goes the torrent is untracked with `destroyStore: false`. That
is the gentler of the two readings of "remove", which is the constraint above.

**"Wrong episode?" is built** — it opens the picker (§9) for that child. **`[play]` is not**:
playing one file out of a staged pack needs the player's file-selection path.

---

## 9. Episode resolution failures → picker

When `resolve.js` cannot resolve which episode a release is, **open the episode picker** rather
than skipping or guessing. The picker is a sub-modal of the search modal, listing the candidate
episodes for the release.

Triggers:

- **Search modal / dropdown selection** → picker opens inline
- **Context-menu download** → app banner (§10), which opens the picker when clicked
- **AutoGrab** → app banner, same

The "unsure" signal does not exist yet. Nothing in `episodeMapping.js` or `resolve.js` emits a
confidence value — they either resolve or do not. The trigger is therefore *resolution returned
nothing*, which is well-defined today. A softer "resolved but low confidence" trigger would need a
new signal and is out of scope for v1.

### What is built

**"Wrong episode?" on a download child**, which is where the question is actually asked. Each
per-episode row carries a pencil that opens `EpisodePickerModal` — every episode the series has,
the current one marked — and choosing one re-points the mapping.

The correction is a pointer, not a re-download: the bytes are already coming down, and the file
is already the right file. So the picker writes the *same* `setHash` call the file manager's
episode field writes, `locked: true` included, so a number the user chose is not overwritten the
next time the parser has an opinion about that name. The existing mapping is read back first,
because `setHash` writes `parseObject` unconditionally and passing nothing would erase what the
resolver worked out about the file in order to correct one number on it.

This is possible because the per-file identity is a pure derivation —
`sha1(infoHash:name:size)`, now `fileHashFor` in `client/lib/util.js` so the file list and the
download rows cannot arrive at different strings — and `describeEpisodeFiles` carries it through.

The whole-pack fallback is what makes this worth having: on that path every video file is
fetched and labelled by whatever the parser could read off names it had already failed to read.

### Not built

**A picker inline in the search modal.** The modal is always opened *for* an episode, so
`search.episode` is never unknown on that path. The unattended and context-menu paths, where
resolution genuinely returns nothing, have no modal open to host a sub-modal — those failures
surface as `wrong_episode` / `no_match` skips, which the §10 queue collects and the banner opens
the search modal for. The goal this section states — *a resolution failure is a decision the user
is asked to make, never a silent skip* — is met there.

---

## 10. Missing group → banner queue

When the recently-picked group has no release for an episode, the user is asked rather than
silently served something else.

### Clock

The banner fires **24 hours after the episode's release**, using AniList's airing time.

For back-catalog — a show that finished in 2011 — that timestamp is years in the past, so the
banner fires on the first miss. That is correct for back-catalog and is a deliberate consequence
of using one clock rather than two.

### The banner is a queue, not a notice

Because AutoGrab never falls back (§2), pending decisions accumulate. One banner per episode is
unusable at 28 episodes. So:

- **One** app-level banner, visible everywhere, carrying a count
- Clicking it opens a list of pending decisions
- Each entry opens the picker for that episode
- Per-episode dismissed/resolved state, so a resolved or dismissed entry does not return

### Interaction with the group ladder

`groupLadder` already holds an episode deliberately while waiting for a preferred group, and
already reports what it is waiting for and when that widens. The 24-hour clock must not fire while
the ladder is still legitimately waiting — the banner is for "this group is not coming", not "this
group is late".

### What is built

`pendingDecisions.js` is the rule and `decisionQueue.js` the store around it; `DecisionBanner`
is one bar in the app shell, above the download drawer, carrying the count and opening the list.

- **The queue is derived from the ledger, not a second record.** A decision is a `skipped` or
  `failed` grab event whose episode aired more than 24 hours ago. Nothing needs writing when a
  grab misses, and a decision resolves itself the moment its row stops being a miss.
- **The clock has three sources**, in the order they are trustworthy: the AniList schedule node;
  the epoch for a show that is no longer releasing, so a back-catalogue miss is a decision at
  once; and the row's own timestamp when the show is airing but the schedule is not in cache —
  common, because the lean bulk list query carries no `airingSchedule`.
- **A ladder hold never fires**, including one that does not say when it ends. Only a hold whose
  own `heldUntil` has passed counts as evidence that the group is not coming.
- **Dismissal is per episode and does not outlive its row.** Once the episode is grabbed or
  drops out of the ledger the key is pruned, so a *later* miss of the same episode asks again.

**An entry opens the search modal for that episode, not the picker.** For the decisions that
actually accumulate — no release, no seeders, nothing from your group, everything out of band —
the choice being asked for is *which release*, and that is the modal's whole job. The picker
answers a different question (§9).

---

## 11. Badges and colour

### What exists today

`TorrentCard.svelte` already renders two badge rows:

- **Identity**, next to the title: `NEW`, `PINNED`, `LAST USED`
- **Metadata**, right-aligned in `.secondary-metadata`: `DIRECT` / `NZB · not configured`,
  `LINKS` / `FIND LINKS`, `Curated Best` / `Curated Alt`, `Best Release`, `Remake`, then the
  parsed terms from `sanitiseTerms`

Two facts shape the work:

1. **The colours already exist and are thrown away.** `termMapping` assigns every term a `color`
   — `--octonary-color` for audio, `--quaternary-color` for resolution, `--tertiary-color` — and
   the markup ignores it, rendering all of them as `bg-very-dark text-white`. Adding colour starts
   by consuming a field that is already computed, not by inventing one.
2. **Only verdict badges are coloured today** — `Best Release` in success green, `Remake` in
   danger red. Everything else is uniform dark.

### Section badges

Each row carries one badge naming the section that claimed it. **Exactly one applies**, and that
is a direct consequence of the no-repeat rule in §3 — without exclusive claiming a row would need
several badges and the signal would be worthless.

| Section | Badge | Status |
|---|---|---|
| 1 Recently selected | `LAST USED` / `PINNED` | exists |
| 2 SeaDex | `Curated Best` / `Curated Alt` | exists |
| 3 Fansubs | `FANSUB` | new |
| 4 BD pair | `REMUX` / `BD` | new, from `detectSourceClass` |
| 5 Rippers | the service tag (below), else `RIPPER` | new |
| 6 The rest | none | the absence is the signal |

### Colour roles

Colour needs a rule rather than a per-badge choice, because a row can already carry eight or more
chips — resolution, codec, audio, multi-sub, dual-audio, 10-bit, batch — and saturating all of
them makes the row unreadable. Three roles:

| Role | What it covers | Treatment |
|---|---|---|
| **Provenance** | Section badges, `FANSUB`, service tag | Saturated; one hue family |
| **Shape** | Resolution, codec, audio, size band, batch | Low contrast — the `termMapping` colour, dimmed |
| **Verdict** | `Best Release`, `re-encode`, `raw disc`, dead, superseded, `not configured` | Existing `--success-*` / `--danger-*` / `--warning-*` |

The rule that keeps it legible: **only provenance and verdict saturate.** Shape chips are the
numerous ones and must recede. Every badge keeps its text, so hue is never the only carrier of
meaning.

`raw disc` marks a whole-disc image (BDMV / ISO / BD50) that the modal still lists but AutoGrab
will not take. It sits with the other verdict badges, in warning amber — distinct from a Blu-ray
*encode* that merely says `BD` in its title.

### New metadata badges

- **Size band** — the band name (`tiny` / `mini` / `standard` / `huge` / `unknown`) as a shape
  chip. The report already prints it; the modal does not. The byte figures stay where they are,
  carrying the `~` from §7 when the per-episode divisor was a guess.
- **`FANSUB`** — straight from `isFansubGroup`. Doubles as the section 3 badge.
- **Service tag** — Crunchyroll, Netflix, Amazon, Disney+, HiDive, ADN, Bilibili, Hulu, iQIYI,
  Baha, B-Global, ATV+, HMAX, Peacock.

### The service token table

The vocabulary already exists in **three** places and must not become four:

- `common/modules/anime/anitomyGroup.js` — `NOT_RELEASE_GROUP` lists `nf`, `amzn`, `cr`, `hidive`,
  `funi`, `adn`, `baha`, `bilibili`, `disney`, `hulu`, `dsnp`, `atvp`, `hmax`, `pcok`, `iq`
  precisely so they are *not* mistaken for release groups
- `common/modules/seasonal/grab/resolve.js:16` — the WEB-source regex naming most of the same set
- `common/modules/seasonal/grab/titleNormalize.js` — two stripping regexes carrying
  `NF|AMZN|DSNP|CR|HULU`

Extract one `token → display name` table and have all four sites consume it. Any other approach
lets the badge drift out of sync with the parser that decides whether the token was a group.

Two constraints, both inherited from the language codes in §4:

- **Delimited tokens only.** `CR`, `NF`, `IQ`, `D+` are short enough to appear inside ordinary
  words and group names.
- **Only on a WEB source.** `detectSourceClass` must say `web`; a service token in a Blu-ray title
  is a group name or a false positive, not a provenance claim.

### Placement

The two-row structure stays. The section badge joins the identity row, since it is provenance and
belongs with `LAST USED`. `FANSUB`, the service tag and the size band join the metadata row.

## 12. Labels

`remake` is Nyaa's own uploader-declared flag meaning *this is not the original release*. It is
renamed to **re-encode** in all three places it surfaces, which must move together:

- The chip in `common/modals/torrent/components/TorrentCard.svelte`
- The Settings → Seasonal toggle currently reading "Allow remakes"
- The skip reason and its remedy text in `common/modules/seasonal/grab/reasons.js`

---

## 13. Reporting

**"Paths agree" is retired.** Once AutoGrab is required to discard out-of-band sizes while the
modal shows them, disagreement is correct behaviour and the metric measures nothing. The stat
tile, the per-show verdict pills and `size-gate-probe-summary.json` go with it.

The report keeps its per-row detail — bands, spans, score arithmetic, what AutoGrab took — without
a headline number. Nothing replaces it.

**Done**, in `.local/scripts/build-ranking-artifact.mjs` and `.local/tmp-probe-summary.mjs`. The
amber highlight on the AutoGrab strip survives with a different meaning: it now marks a show where
AutoGrab took *nothing*, which is a real outcome to find on the page rather than a comparison.

---

## 14. Build order

1. **Identity key + no-repeat**, and the head at 20. Everything else sits on these.
2. **The ladder** — sections 1–5 over the existing profile fill as section 6.
3. **AutoGrab parity** — same ladder, hard size discard, no fallback.
4. **Dead-swarm and Usenet folds** — both are section-level and independent.
5. **Language fold** — group-name codes; no backing dataset (§4).
6. **Per-episode downloads** — the largest piece, and independent of the ladder.
7. **Banner queue**, then **episode picker**, last because the picker is what the banner opens.

Renaming `remake` and retiring the paths-agree metric are independent and can land any time.

---

## 15. Open items

### Answered

- **Does the client already fetch only the wanted file from a batch? Yes.**
  `selectWantedFiles` in `client/core/webtorrent.js` runs `wantedEpisodeFileIndexes` over the
  file names and calls `file.deselect()` on every video file that is not wanted, keeping fonts
  and subtitle tracks regardless because they carry no episode number and are kilobytes. It
  falls back to selecting the whole pack whenever the answer is unclear — no wanted list,
  unreadable names, or nothing matched — and logs when it does. So §8's copy is true, with one
  caveat worth surfacing in the UI: on the fallback path the whole pack *is* downloaded, and a
  per-episode list that does not say so would be lying at exactly the moment it matters.

- **Per-file completion flag: yes.** WebTorrent's `File` carries a real `done` boolean, set
  from the file's own `done` event (`node_modules/webtorrent/lib/file.js`). §8's requirement
  that completion come from the client rather than from derived piece percentages is
  satisfiable as written.

- **Known-single-language group list: dropped, not deferred.** See §4 — the group-name codes plus
  Nyaa's `c=1_2` category are the accepted coverage, and an occasional stray from a host with no
  language category is accepted in exchange for not maintaining a list whose failure mode is
  hiding an English release.

### Still open

- **Removal semantics** at child level — stop tracking vs delete from disk.
- **`resolutionFallback` threshold** — "cannot fill the guaranteed slots" is well-defined only
  once the slot count for a given show is known, which depends on which sections collapsed.
