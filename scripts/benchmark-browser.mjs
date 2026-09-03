/**
 * Build a browsable static site over a benchmark run.
 *
 * A coverage percentage is a summary of ten thousand individual decisions, and a summary is
 * exactly the form in which a wrong decision is invisible. This turns the run into something
 * a person can actually walk through: every entry gets a page carrying the release that was
 * taken, the full ranked field it was taken from, the arithmetic behind every position, the
 * exact host and link each row came from, and the rejected ledger with a reason per row.
 *
 * Ordering is the production comparator, not the probe's insertion order. `acceptedLedger`
 * is written in the order rows arrived from the hosts, which is meaningless to read — the
 * pick routinely sits deep inside it. Rows are collapsed by infohash (same torrent found
 * twice is one row), then re-sorted here with `compareWithSortEngine`, the same function
 * the torrent modal sorts with, so a position on the page means what the same position
 * means in the app. AutoGrab then takes that order's first row that clears its unattended
 * gates (size ceiling, 6-seeder floor, no raw disc). A pick below #1 is still possible
 * when those gates refuse the modal head; it should not be a different *kind* of winner.
 *
 * Scores are computed from what the probe recorded, through `formatScoreBreakdown`, so the
 * page and the app cannot drift. Whatever the ledger cannot supply is named on the page
 * rather than silently scored as zero, because a score that quietly omits an axis is a lie —
 * `unavailableAxes` reports that per corpus, since a ledger written before size and upload
 * date were recorded scores those two at nothing while a current one scores them exactly as
 * the app does.
 *
 * Static files, no server and no build step. The index embeds a compact summary of every
 * entry so filtering and sorting are instant, and each entry links out to its own page — so
 * `file://` works, which a fetch-based single-page viewer would not (the browser refuses
 * cross-file XHR). Run pages are chained prev/next in MAL-rank order with arrow keys bound,
 * so the field can be walked without going back to the index between entries.
 *
 * Usage (from repo root):
 *   node scripts/benchmark-browser.mjs --dir .local/downloads/mal-top-10000
 *   … --out <dir>     default <dir>/browse
 *   … --title "…"     heading shown on the index
 *
 * Safe to re-run mid-sweep: it renders whatever probes exist, so a run in progress is
 * browsable while it continues.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareWithSortEngine, enrichResultScores, formatScoreBreakdown } from '../common/modules/seasonal/grab/sortEngine.js'
import { buildQualityBreakdown, detectResolution, detectReleaseVersion } from '../common/modules/seasonal/grab/releaseQuality.js'
import { markSupersededVersions } from '../common/modules/seasonal/grab/rankCandidates.js'
import { sizeMeasuresOneFile, dedupeByIdentity } from '../common/modules/seasonal/grab/variety.js'
import { mergeByHash } from '../common/modules/seasonal/grab/mergeByHash.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function parseArgs (argv) {
  const out = { dir: '', out: '', title: '' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') out.dir = path.resolve(argv[++i] || '')
    else if (arg === '--out') out.out = path.resolve(argv[++i] || '')
    else if (arg === '--title') out.title = String(argv[++i] || '')
  }
  if (!out.dir) throw new Error('usage: --dir <benchmark directory> [--out <dir>] [--title "…"]')
  if (!out.out) out.out = path.join(out.dir, 'browse')
  return out
}

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * JSON safe to drop inside a `<script>` tag.
 *
 * `<` becomes an escape so a title containing `</script>` cannot close the tag early, and
 * U+2028/U+2029 because they are valid in JSON strings but are line terminators in JS source.
 */
const jsonScript = (value) => JSON.stringify(value)
  .replace(/[<\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

const num = (value) => (Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-US') : '—')

const trim = (s, n) => (String(s ?? '').length > n ? String(s).slice(0, n - 1) + '…' : String(s ?? ''))

/** Host ids arrive from the probe; strip anything that cannot be a CSS class suffix. */
const hostClass = (host) => String(host ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase()

/**
 * Statuses the audit can end an entry on, and whether each counts as covered.
 *
 * `official_upload` counts: the guards in `officialUpload.js` only fire after every host
 * came back empty, and only for short web-native formats whose distribution genuinely is
 * the studio's own channel. `index_empty`, `not_yet_released` and `cancelled` are likewise
 * not matcher failures — there is nothing to match.
 */
const STATUS = {
  ok: { label: 'ok', covered: true, tone: 'good' },
  fixed: { label: 'fixed', covered: true, tone: 'good' },
  official_upload: { label: 'official upload', covered: true, tone: 'good' },
  index_empty: { label: 'index empty', covered: null, tone: 'muted' },
  not_yet_released: { label: 'unreleased', covered: null, tone: 'muted' },
  cancelled: { label: 'cancelled', covered: null, tone: 'muted' },
  skipped: { label: 'skipped', covered: null, tone: 'muted' },
  no_safe_rule: { label: 'no safe rule', covered: false, tone: 'bad' },
  miss: { label: 'miss', covered: false, tone: 'bad' }
}

/**
 * Axes the sort engine weighs that *this* ledger cannot supply.
 *
 * Size and freshness are real terms in the shipped weights (`sizeEfficiency: 14`,
 * `freshness: 5`) and nyaa states both on every row, so a ledger recording them scores
 * exactly as the app does. Older corpora predate that and are reported honestly instead of
 * being scored as though a zero were a measurement.
 */
function unavailableAxes (rows) {
  const out = []
  if (!rows.some((r) => Number(r.size) > 0)) {
    out.push(['Size efficiency', 'this corpus predates size being recorded, so GiB-per-episode cannot be scored'])
  }
  if (!rows.some((r) => r.date ?? r.pubDate)) {
    out.push(['Freshness', 'this corpus predates the upload date being recorded, so a newer re-upload earns nothing'])
  }
  // Constant across the corpus rather than missing: the audit runs DEFAULT_SETTINGS, which
  // pins no groups, so every row scores the same 50 and the term cannot separate anything.
  out.push(['Preferred group', 'the audit runs with no pinned groups, so this term is flat across every row'])
  return out
}

const GIB = 1024 ** 3
const MIB = 1024 ** 2

/** Byte count as the indexer would show it, for a badge. */
function formatBytes (bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  return n >= GIB ? `${(n / GIB).toFixed(2)} GiB` : `${Math.round(n / MIB)} MiB`
}

const CSS = `
:root{
  color-scheme:dark;
  --bg:#0b0d12;--panel:#141821;--panel2:#1b2029;--line:#262d3a;--line2:#323b4d;
  --fg:#e6e9ef;--dim:#98a2b3;--faint:#6b7583;
  --good:#3fb950;--bad:#f85149;--warn:#d29922;--accent:#58a6ff;--pick:#bc8cff;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 ui-sans-serif,system-ui,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1560px;margin:0 auto;padding:22px}
h1{font-size:21px;margin:0 0 4px}
h2{font-size:15px;margin:26px 0 10px;letter-spacing:.02em}
h2 .n{color:var(--faint);font-weight:400}
.sub{color:var(--dim);font-size:13px;margin-bottom:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.kv{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:9px 11px}
.kv .k{color:var(--faint);font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.kv .v{font-size:15px;margin-top:3px;word-break:break-word}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;color:var(--faint);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:7px 9px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--panel);z-index:1}
td{padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:#1a1f29}
.scroll{overflow-x:auto;max-height:720px;overflow-y:auto}
.mono{font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:12px}
.q{word-break:break-all;color:var(--dim)}
.muted{color:var(--faint)}
.right{text-align:right}
.nowrap{white-space:nowrap}
.tag{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid var(--line);background:var(--panel2);color:var(--dim);white-space:nowrap;margin:1px 3px 1px 0}
.tag.good{color:var(--good);border-color:#1c6b2b}.tag.bad{color:var(--bad);border-color:#7d2620}
.tag.warn{color:var(--warn);border-color:#7a5a12}.tag.pick{color:var(--pick);border-color:#5b3f8a}
.tag.acc{color:var(--accent);border-color:#1f4f80}

/* ---- metadata badges: one hue family per axis the sort engine actually weighs ---- */
.b{display:inline-block;padding:1px 7px;border-radius:5px;font-size:11px;font-weight:600;
   white-space:nowrap;margin:2px 4px 2px 0;border:1px solid transparent;letter-spacing:.01em}
.b-res{background:#0d3b4a;color:#67d9f5;border-color:#17627a}
.b-disc{background:#3a1d52;color:#d6a6ff;border-color:#5f3487}
.b-web{background:#123456;color:#79bbff;border-color:#1f5b96}
.b-dvd{background:#3d2a12;color:#e0b070;border-color:#6b4a1f}
.b-tv{background:#2b2f38;color:#a9b4c4;border-color:#414a5a}
.b-codec{background:#0f3d23;color:#68e39b;border-color:#1c6b3f}
.b-audio{background:#43320c;color:#f0c465;border-color:#77591a}
.b-depth{background:#0c3a38;color:#5fd9d1;border-color:#166b66}
.b-dual{background:#4a2610;color:#ffab70;border-color:#7d431c}
.b-hdr{background:#4a1330;color:#ff8fc0;border-color:#7d2354}
.b-ver{background:#3d1240;color:#e79bff;border-color:#69216e}
.b-pack{background:#1d2a5c;color:#9ab0ff;border-color:#31459a}
.b-ep{background:#232936;color:#b6c0cf;border-color:#39424f}
.b-size{background:#123044;color:#7cc4e8;border-color:#1d5273}
.b-group{background:#1a2130;color:#8fa6c8;border-color:#2d3a52}
.b-seadex{background:#3b1b5e;color:#d0a6ff;border-color:#63309b}
.b-trusted{background:#12401f;color:#75e08c;border-color:#1f7034}
.b-seed{background:#12401f;color:#75e08c;border-color:#1f7034}
.b-lowseed{background:#42330d;color:#eec767;border-color:#75591a}
.b-dead{background:#4a1512;color:#ff8b83;border-color:#7d2620}
.b-super{background:#4a1512;color:#ff8b83;border-color:#7d2620}
.b-pickmark{background:#4a2f10;color:#ffc46b;border-color:#8a5a1c}
.b-host{background:#1c2430;color:#9fb2c9;border-color:#31405a}
.b-host-nyaa{background:#123a2e;color:#5fd6ab;border-color:#1d6b52}
.b-host-animetosho{background:#2a2350;color:#a99bff;border-color:#463a86}
.b-host-torrentio{background:#4a2a10;color:#ffb570;border-color:#7d4a1c}
.b-host-seadex{background:#3b1b5e;color:#d0a6ff;border-color:#63309b}

/* ---- verdict banner ---- */
.banner{border-radius:12px;padding:16px 18px;margin-bottom:16px;border:1px solid var(--line2)}
.banner.good{background:linear-gradient(180deg,#10321c,#111a16);border-color:#1f7034}
.banner.bad{background:linear-gradient(180deg,#3a1412,#1a1113);border-color:#7d2620}
.banner.muted{background:linear-gradient(180deg,#1d222c,#141821);border-color:#323b4d}
.banner .lead{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim)}
.banner .headline{font-size:17px;font-weight:700;margin:5px 0 2px}
.banner .rel{font-family:ui-monospace,Consolas,monospace;font-size:13px;margin-top:8px;word-break:break-word}
.verdictline{font-size:13px;color:var(--dim);margin-top:9px}
.verdictline strong{color:var(--fg)}

/* ---- ranked list ---- */
.rank{font-variant-numeric:tabular-nums;font-weight:700;color:var(--faint)}
.rank.top{color:var(--good)}
.score{font-variant-numeric:tabular-nums;font-weight:700;color:#79bbff}
tr.sel td{background:#241a38}
.math{width:auto;min-width:290px;font-size:12px;margin-top:8px}
.math td{padding:3px 10px 3px 0;border:0}
.math .pos{color:var(--good)}.math .neg{color:var(--bad)}
.math .tot td{border-top:1px solid var(--line2);font-weight:700;padding-top:6px;color:var(--fg)}
.srcbox{margin-top:9px;font-size:12px;border-left:2px solid var(--line2);padding-left:10px}
.srcbox .row{margin:3px 0}
.srcbox .lbl{color:var(--faint);display:inline-block;min-width:78px}
details{margin-top:8px}
summary{cursor:pointer;color:var(--dim);font-size:12px;user-select:none}
summary:hover{color:var(--accent)}
pre{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:11px;overflow:auto;max-height:460px;font-size:12px}

/* ---- navigation ---- */
.nav{display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap}
.nav a,.nav span.dis{background:var(--panel2);border:1px solid var(--line);border-radius:7px;padding:6px 12px;font-size:13px;color:var(--fg)}
.nav a:hover{border-color:var(--accent);text-decoration:none}
.nav span.dis{opacity:.35}
.nav .spacer{flex:1}
.nav .pos{color:var(--faint);font-size:12px}
kbd{background:var(--panel2);border:1px solid var(--line2);border-bottom-width:2px;border-radius:4px;padding:0 5px;font-size:11px;font-family:inherit;color:var(--dim)}

/* ---- index ---- */
input,select{background:var(--panel2);border:1px solid var(--line);color:var(--fg);border-radius:7px;padding:7px 10px;font:inherit}
input:focus,select:focus{outline:1px solid var(--accent)}
.bar{display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
.bar .spacer{flex:1}
.pager{display:flex;gap:7px;align-items:center;justify-content:center;margin:16px 0;color:var(--dim)}
button{background:var(--panel2);border:1px solid var(--line);color:var(--fg);border-radius:7px;padding:6px 12px;cursor:pointer;font:inherit}
button:hover:not(:disabled){border-color:var(--accent)}button:disabled{opacity:.4;cursor:default}
.back{display:inline-block;margin-bottom:14px;font-size:13px}
`

// ---------------------------------------------------------------- release rendering

/**
 * Every metadata axis the sort engine weighs, as its own coloured badge.
 *
 * Codec and audio are read by the same detectors the app ranks with, so a badge here and a
 * score row below always agree. A trailing `*` marks a value the detector assumed rather
 * than read — an unlabelled release is treated as its era's default, and that assumption is
 * worth seeing, because it is scored as though it were stated.
 */
function badgesFor (r) {
  const title = String(r.title || '')
  const b = r._breakdown || buildQualityBreakdown(title, r.parseObject, { assumeDefaults: !r.seadex })
  const out = []
  const push = (cls, text, hint) =>
    out.push(`<span class="b ${cls}"${hint ? ` title="${esc(hint)}"` : ''}>${esc(text)}</span>`)

  if (r.host) push(`b-host b-host-${hostClass(r.host)}`, r.host, 'the index this row came from')

  const res = r.resolution || detectResolution(title, r.parseObject)
  if (res) push('b-res', /p$/i.test(String(res)) ? String(res) : `${res}p`)

  if (b.disc) push('b-disc', /\bremux\b/i.test(title) ? 'REMUX' : 'BD', 'disc source — outranks WEB inside the score')
  else if (b.web) push('b-web', /\bWEB-?DL\b/i.test(title) ? 'WEB-DL' : /\bWEBRIP\b/i.test(title) ? 'WEBRip' : 'WEB')
  else if (/\bDVD\b/i.test(title)) push('b-dvd', 'DVD')
  else if (/\bHDTV\b/i.test(title)) push('b-tv', 'HDTV')

  if (b.codecId) push('b-codec', b.codecId.toUpperCase() + (b.codecAssumed ? '*' : ''), b.codecAssumed ? 'assumed — the title states no codec' : 'read from the title')
  if (b.audioId) push('b-audio', b.audioId.toUpperCase() + (b.audioAssumed ? '*' : ''), b.audioAssumed ? 'assumed — the title states no audio codec' : 'read from the title')
  if (b.bitDepth) push('b-depth', '10-bit')
  if (/dual[\s._-]?audio/i.test(title)) push('b-dual', 'dual audio')
  if (/(\bHDR10?\+?\b|dolby[\s._-]?vision)/i.test(title)) push('b-hdr', 'HDR')

  const ver = detectReleaseVersion(title, r.parseObject)
  if (ver > 1) push('b-ver', `v${ver}`)
  if (r.superseded) push('b-super', 'superseded', 'this group published a higher revision of the same episode')

  if (r.isPack) push('b-pack', 'pack')
  else if (Number.isFinite(Number(r.episode))) push('b-ep', `ep ${r.episode}`)

  const bytes = formatBytes(r.size)
  if (bytes) {
    const eps = Number(r.episodesCovered)
    const hint = sizeMeasuresOneFile(r)
      ? 'size of the resolved file, not the torrent'
      : eps > 1 ? `${eps} episodes — ${formatBytes(Number(r.size) / eps)} per episode` : 'total size'
    push('b-size', bytes, hint)
  }

  if (r.group) push('b-group', r.group)
  if (r.seadex) push('b-seadex', 'SeaDex')
  if (r.trusted) push('b-trusted', 'trusted')

  const seeds = r.seeders == null ? null : Number(r.seeders)
  if (Number.isFinite(seeds)) push(seeds === 0 ? 'b-dead' : seeds < 5 ? 'b-lowseed' : 'b-seed', `${seeds} seed`)

  return out.join('')
}

/** The arithmetic behind one row's position, straight out of the production formatter. */
function mathTable (r) {
  let fb
  try {
    fb = formatScoreBreakdown(r, {})
  } catch (error) {
    return `<p class="muted">Score could not be computed: ${esc(error.message)}</p>`
  }
  const rows = fb.rows.map((row) => {
    const pts = Number(row.points) || 0
    return `<tr><td>${esc(row.label)}</td><td class="right mono ${pts < 0 ? 'neg' : 'pos'}">${pts > 0 ? '+' : ''}${pts}</td></tr>`
  }).join('')
  return `<table class="math"><tbody>${rows}<tr class="tot"><td>total</td><td class="right mono">${fb.total}</td></tr></tbody></table>`
}

/** Where this exact file would be fetched from, and which query surfaced it. */
function sourceBlock (r) {
  const rows = []
  const line = (label, value) => rows.push(`<div class="row"><span class="lbl">${esc(label)}</span>${value}</div>`)
  if (r.host) line('Index', `<span class="b b-host b-host-${esc(hostClass(r.host))}">${esc(r.host)}</span>`)
  if (r.link) line('Download', `<a class="mono" href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.link)}</a>`)
  if (r.guid && r.guid !== r.link) {
    const isUrl = /^https?:/i.test(String(r.guid))
    line('Page', isUrl
      ? `<a class="mono" href="${esc(r.guid)}" target="_blank" rel="noopener">${esc(r.guid)}</a>`
      : `<span class="mono">${esc(r.guid)}</span>`)
  }
  if (r.infoHash) {
    line('Info hash', `<span class="mono">${esc(r.infoHash)}</span> · <a href="${esc(`magnet:?xt=urn:btih:${r.infoHash}`)}">magnet</a>`)
  }
  if (r.queryRoles?.length) line('Found by', r.queryRoles.map((q) => `<span class="tag acc">${esc(q)}</span>`).join(''))
  if (r.episodeAddressed != null) {
    line('Episode', r.episodeAddressed
      ? '<span class="tag good">addressed directly</span>'
      : '<span class="tag warn">covered by a span or pack</span>')
  }
  if (r.sourceFiles?.length) line('Files', `<span class="muted">${num(r.sourceFiles.length)} in the torrent</span>`)
  if (!rows.length) return ''
  return `<div class="srcbox">${rows.join('')}</div>`
}

/**
 * The accepted field in the order the torrent modal would show it.
 *
 * Rows arrive from `acceptedLedger` in host-response order, which carries no meaning.
 * Same torrent from two queries or two hosts is collapsed first (Nyaa seeder count
 * wins over AnimeTosho `null`), then scored, then sorted. Title-fold dupes that survived
 * the hash merge are dropped after the sort so the better-ranked copy stays.
 */
function rankAcceptedField (rawAccepted) {
  const merged = mergeByHash(
    (rawAccepted || []).map((r) => ({ ...r, kind: r.kind || 'torrent' })),
    []
  )
  try { markSupersededVersions(merged) } catch { /* a pool-level nicety, never fatal */ }
  for (const r of merged) {
    try { enrichResultScores(r, {}) } catch { /* a row the detectors cannot read still ranks */ }
  }
  merged.sort((a, b) => compareWithSortEngine(a, b, {}))
  return dedupeByIdentity(merged)
}

function rankedTable (rows, pickedTitle) {
  if (!rows?.length) return '<p class="muted">Nothing was accepted.</p>'

  /**
   * A revision its own group has already replaced is not a candidate, it is the copy with
   * the bug in it — so it is folded away rather than occupying a rank. Folded, not dropped:
   * this is an audit tool, and a row you cannot reach is a row you cannot check.
   *
   * Only the *group's own* later revision hides a row. A v1 from another group is a
   * different release and keeps its place, which is why nothing here reads the version
   * number itself.
   */
  const superseded = rows.filter((r) => r.superseded && String(r.title || '') !== pickedTitle)
  const visible = rows.filter((r) => !superseded.includes(r))

  const foldedNote = superseded.length
    ? `<details style="margin-bottom:10px"><summary>${num(superseded.length)} earlier revision${superseded.length === 1 ? '' : 's'} folded away — the same group published a higher one</summary>
        <div class="scroll" style="max-height:320px"><table><tbody>${superseded.map((r) => `<tr>
          <td><div class="mono">${esc(r.title)}</div><div>${badgesFor(r)}</div></td>
        </tr>`).join('')}</tbody></table></div></details>`
    : ''

  let pickSeen = false
  const body = visible.map((r, i) => {
    let isPick = false
    if (pickedTitle && !pickSeen && String(r.title || '') === pickedTitle) {
      isPick = true
      pickSeen = true
    }
    let total = '—'
    try { total = String(formatScoreBreakdown(r, {}).total) } catch { /* unreadable row still lists */ }
    return `<tr class="${isPick ? 'sel' : ''}">
      <td class="right rank ${i < 3 ? 'top' : ''}">${i + 1}</td>
      <td>
        <div class="mono">${esc(r.title)}</div>
        <div>${badgesFor(r)}${isPick ? '<span class="b b-pickmark">◆ AutoGrab took this</span>' : ''}</div>
        <details><summary>score arithmetic and download source</summary>${mathTable(r)}${sourceBlock(r)}</details>
      </td>
      <td class="right score nowrap">${esc(total)}</td>
    </tr>`
  }).join('')
  return `${foldedNote}<div class="scroll"><table><thead><tr>
      <th class="right">#</th><th>Release</th><th class="right">Score</th>
    </tr></thead><tbody>${body}</tbody></table></div>`
}

function rejectTable (rows) {
  if (!rows?.length) return '<p class="muted">Nothing was rejected.</p>'
  const byReason = new Map()
  for (const r of rows) byReason.set(r.reason || 'unknown', (byReason.get(r.reason || 'unknown') ?? 0) + 1)
  const summary = [...byReason].sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `<span class="tag bad">${esc(reason)} × ${n}</span>`).join('')
  const body = rows.map((r, i) => `<tr>
      <td class="right muted mono">${i + 1}</td>
      <td><div class="mono">${esc(r.title)}</div><div>${badgesFor(r)}</div></td>
      <td><span class="tag bad">${esc(r.reason || 'unknown')}</span></td>
    </tr>`).join('')
  return `<div style="margin-bottom:9px">${summary}</div>
    <div class="scroll"><table><thead><tr><th class="right">#</th><th>Release</th><th>Reason</th></tr></thead><tbody>${body}</tbody></table></div>`
}

function kv (key, value) {
  return `<div class="kv"><div class="k">${esc(key)}</div><div class="v">${value}</div></div>`
}

function queryTable (queries, hits) {
  if (!queries?.length) return '<p class="muted">No queries were built.</p>'
  const hitBy = new Map()
  for (const h of hits || []) hitBy.set(`${h.role} ${h.q}`, h.count)
  const body = queries.map((q, i) => {
    const count = hitBy.get(`${q.role} ${q.q}`)
    return `<tr>
      <td class="right muted mono">${i + 1}</td>
      <td><span class="tag acc">${esc(q.role)}</span></td>
      <td class="q mono">${esc(q.q)}</td>
      <td class="right nowrap">${count === undefined ? '<span class="muted">—</span>' : num(count)}</td>
    </tr>`
  }).join('')
  return `<div class="scroll"><table><thead><tr><th class="right">#</th><th>Role</th><th>Query sent to the indexer</th><th class="right">Rows</th></tr></thead><tbody>${body}</tbody></table></div>`
}

function navBar (nav) {
  const prev = nav.prev
    ? `<a href="${esc(nav.prev.id)}.html" id="navprev" title="${esc(nav.prev.title)}">← ${esc(trim(nav.prev.title, 34))}</a>`
    : '<span class="dis">← first entry</span>'
  const next = nav.next
    ? `<a href="${esc(nav.next.id)}.html" id="navnext" title="${esc(nav.next.title)}">${esc(trim(nav.next.title, 34))} →</a>`
    : '<span class="dis">last entry →</span>'
  return `<div class="nav">
    ${prev}
    <a href="../index.html">all runs</a>
    ${next}
    <span class="spacer"></span>
    <span class="pos">${num(nav.position)} of ${num(nav.total)} · <kbd>←</kbd> <kbd>→</kbd> to move · <kbd>u</kbd> for the index</span>
  </div>`
}

function runPage (probe, summary, nav) {
  const status = STATUS[probe.status] || { label: probe.status || '?', tone: 'muted' }
  const sel = probe.productionSelection || null
  const picked = sel?.selected || null
  const rawAccepted = probe.acceptedLedger || probe.acceptedSample || []
  const rejects = probe.rejectLedger || probe.rejectSample || []
  const host = probe.hostRows || {}
  const title = probe.title || probe.english || `#${probe.id}`

  const ranked = rankAcceptedField(rawAccepted)

  const pickedTitle = picked ? String(picked.title || '') : null
  const modalRank = pickedTitle ? ranked.findIndex((r) => String(r.title || '') === pickedTitle) + 1 : 0
  const rawRank = pickedTitle ? rawAccepted.findIndex((r) => String(r.title || '') === pickedTitle) + 1 : 0
  let pickScore = null
  if (modalRank > 0) {
    try { pickScore = formatScoreBreakdown(ranked[modalRank - 1], {}).total } catch { /* leave unscored */ }
  }

  const banner = (() => {
    const tone = status.tone === 'good' ? 'good' : status.tone === 'bad' ? 'bad' : 'muted'
    if (!picked) {
      return `<div class="banner ${tone}">
        <div class="lead">Verdict</div>
        <div class="headline">${esc(status.label)} — no release was taken</div>
        <div class="verdictline">${sel
          ? `The picker ran and returned <strong>${esc(sel.reason || 'no result')}</strong>.`
          : 'The production picker was not run for this entry.'}</div>
      </div>`
    }
    const agreement = modalRank === 1
      ? 'AutoGrab took the release the modal would also list first.'
      : modalRank > 0
        ? `AutoGrab took the release ranked <strong>#${modalRank}</strong> of ${num(ranked.length)}. Everything above it is listed below — the modal ranks a whole field for a person browsing, AutoGrab resolves one episode against a target, so the two need not agree.`
        : 'The taken release does not appear in the accepted ledger.'
    return `<div class="banner ${tone}">
      <div class="lead">Verdict · ${esc(status.label)}</div>
      <div class="headline">Release taken${modalRank ? ` — modal rank #${modalRank}` : ''}${pickScore != null ? ` · score ${pickScore}` : ''}</div>
      <div class="rel">${esc(picked.title)}</div>
      <div>${badgesFor({ ...picked, kind: 'torrent' })}</div>
      ${sourceBlock(picked)}
      <div class="verdictline">${agreement}</div>
    </div>`
  })()

  const hostRows = Object.entries(host)
    .map(([k, v]) => `<tr><td><span class="b b-host b-host-${esc(hostClass(k))}">${esc(k)}</span></td><td class="right">${num(v)}</td></tr>`).join('')

  const official = probe.officialUpload
    ? `<span class="tag good">${esc(official_kind(probe.officialUpload))}</span> ${
        probe.officialUpload.url
          ? `<a href="${esc(probe.officialUpload.url)}" target="_blank" rel="noopener">${esc(probe.officialUpload.url)}</a>`
          : ''}`
    : '<span class="muted">Not an official-upload entry.</span>'

  const verification = probe.verification
    ? `<pre class="mono">${esc(JSON.stringify(probe.verification, null, 2))}</pre>`
    : '<p class="muted">No benchmark verification recorded.</p>'

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} — run ${esc(probe.id)}</title>
<link rel="stylesheet" href="../style.css"></head><body><div class="wrap">
${navBar(nav)}
<h1>${esc(title)}</h1>
<div class="sub">
  ${probe.english && probe.english !== title ? `${esc(probe.english)} · ` : ''}
  ${probe.native ? `${esc(probe.native)} · ` : ''}
  AniList <a href="https://anilist.co/anime/${esc(probe.id)}" target="_blank" rel="noopener">${esc(probe.id)}</a>
  ${summary?.malRank ? ` · MAL rank ${num(summary.malRank)} · ${num(summary.members)} members` : ''}
  · ${esc(probe.format || '?')} · ${esc(probe.seasonYear ?? '?')}
</div>

${banner}

<h2>The field, ranked as the modal would list it <span class="n">(${num(ranked.length)})</span></h2>
<div class="card">
  <p class="muted" style="margin:0 0 10px">Ordered by <span class="mono">compareWithSortEngine</span> — the comparator the
  torrent modal sorts with — not the order rows arrived from the hosts${rawRank && rawRank !== modalRank ? `, which had the taken release at <strong>#${rawRank}</strong>` : ''}.
  Open any row for its arithmetic and the exact file source.</p>
  ${rankedTable(ranked, pickedTitle)}
</div>

<h2>Rejected releases <span class="n">(${num(rejects.length)})</span></h2>
<div class="card">${rejectTable(rejects)}</div>

<h2 style="margin-top:34px">Debug — how the field was gathered</h2>

<div class="card">
  <div class="grid">
    ${kv('Verdict', `<span class="tag ${status.tone}">${esc(status.label)}</span>`)}
    ${kv('Miss class', probe.missClass ? `<span class="tag bad">${esc(probe.missClass)}</span>` : '<span class="muted">—</span>')}
    ${kv('Episodes', esc(probe.episodes ?? '—'))}
    ${kv('Duration', probe.duration ? `${esc(probe.duration)} min` : '—')}
    ${kv('Episode probed', esc(probe.episode ?? '—'))}
    ${kv('Season hint', esc(probe.seasonHint ?? '—'))}
    ${kv('Absolute episode', esc(probe.absoluteEpisode ?? '—'))}
    ${kv('Accepted (non-SeaDex)', num(probe.nonSeadexCount))}
    ${kv('Accepted (SeaDex)', num(probe.seadexAccepted))}
    ${kv('Rejected', num(rejects.length))}
    ${kv('Picker', sel ? `<span class="mono">${esc(sel.picker)}</span>` : '—')}
    ${kv('Policy', sel ? `<span class="mono">${esc(sel.policy)}</span>` : '—')}
  </div>
  <details>
    <summary>Axes the sort engine weighs that this ledger cannot supply</summary>
    <table class="math"><tbody>${unavailableAxes(ranked).map(([axis, why]) =>
      `<tr><td><span class="tag warn">${esc(axis)}</span></td><td class="muted">${esc(why)}</td></tr>`).join('')}</tbody></table>
    <p class="muted" style="font-size:12px">Scores here are therefore comparable to each other but lower than the live
    app would compute for the same rows.</p>
  </details>
  ${sel?.verification ? `<details><summary>Verification of the selected release</summary><pre class="mono">${esc(JSON.stringify(sel.verification, null, 2))}</pre></details>` : ''}
  ${sel?.error ? `<p><span class="tag bad">picker error</span> <span class="mono">${esc(sel.error)}</span></p>` : ''}
</div>

<h2>Query plan</h2>
<div class="card">
  <div class="grid" style="margin-bottom:11px">
    ${kv('Search stems', (probe.stemsBudget || []).map((s) => `<span class="tag">${esc(s)}</span>`).join('') || '—')}
    ${kv('Title priority', (probe.searchPriority || []).map((s) => `<span class="tag">${esc(s)}</span>`).join('') || '—')}
    ${kv('Mapping titles', (probe.mappingTitles || []).map((s) => `<span class="tag">${esc(s)}</span>`).join('') || '—')}
  </div>
  ${queryTable(probe.queriesBudget, probe.budgetQueryHits)}
</div>

<h2>Rows returned, by host</h2>
<div class="card">
  <table><thead><tr><th>Host</th><th class="right">Rows</th></tr></thead><tbody>${hostRows}</tbody></table>
  ${probe.torrentioSkipped ? '<p><span class="tag warn">Torrentio was unavailable and was skipped for this entry</span></p>' : ''}
</div>

<h2>Official upload</h2>
<div class="card">${official}</div>

<h2>Benchmark verification</h2>
<div class="card">${verification}</div>

<h2>Cross-checks</h2>
<div class="card">
  <div class="grid">
    ${kv('Groups the app found', (probe.groups_app || []).map((g) => `<span class="b b-group">${esc(g)}</span>`).join('') || '—')}
    ${kv('Groups the reference found', (probe.groups_reference || []).map((g) => `<span class="b b-group">${esc(g)}</span>`).join('') || '—')}
    ${kv('Missing vs reference', (probe.groups_missing_from_app || []).map((g) => `<span class="tag bad">${esc(g)}</span>`).join('') || '<span class="tag good">none</span>')}
    ${kv('Precision problems', probe.precisionBad ? `<span class="tag bad">${num(probe.precisionBad)}</span>` : '<span class="tag good">none</span>')}
  </div>
  ${probe.nyaaCompare ? `<details><summary>Nyaa comparison</summary><pre class="mono">${esc(JSON.stringify(probe.nyaaCompare, null, 2))}</pre></details>` : ''}
  ${probe.precision?.length ? `<details><summary>Precision detail</summary><pre class="mono">${esc(JSON.stringify(probe.precision, null, 2))}</pre></details>` : ''}
  ${probe.ripperCheck ? `<details><summary>Named-ripper check</summary><pre class="mono">${esc(JSON.stringify(probe.ripperCheck, null, 2))}</pre></details>` : ''}
  ${probe.foreignCheck ? `<details><summary>Foreign-language check</summary><pre class="mono">${esc(JSON.stringify(probe.foreignCheck, null, 2))}</pre></details>` : ''}
  ${probe.singleCheck ? `<details><summary>Single-episode check</summary><pre class="mono">${esc(JSON.stringify(probe.singleCheck, null, 2))}</pre></details>` : ''}
  ${probe.reference ? `<details><summary>Reference sweep</summary><pre class="mono">${esc(JSON.stringify(probe.reference, null, 2))}</pre></details>` : ''}
</div>

<h2>Everything recorded for this entry</h2>
<div class="card">
  <p class="muted">Every field above is rendered from the probe record. The record itself is
  <a href="../../probe-${esc(probe.id)}.json">probe-${esc(probe.id)}.json</a> — linked rather than
  inlined, because embedding it would double the size of every page to restate what is already
  on disk beside it.</p>
</div>

${navBar(nav)}
<p class="muted" style="margin-top:20px">Probed ${esc(probe.probedAt || '')} · scope <span class="mono">${esc(probe.benchmarkScope || '')}</span></p>
<script>
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input,textarea,select')) return;
  const go = (id) => { const a = document.getElementById(id); if (a) location.href = a.getAttribute('href'); };
  if (e.key === 'ArrowRight' || e.key === 'j' || e.key === 'n') go('navnext');
  else if (e.key === 'ArrowLeft' || e.key === 'k' || e.key === 'p') go('navprev');
  else if (e.key === 'u') location.href = '../index.html';
});
</script>
</div></body></html>`
}

function official_kind (upload) {
  if (!upload) return ''
  return upload.kind || upload.type || upload.source || 'official upload'
}

// ---------------------------------------------------------------- index page

function indexPage (rows, meta) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.title)}</title>
<link rel="stylesheet" href="style.css"></head><body><div class="wrap">
<h1>${esc(meta.title)}</h1>
<div class="sub">${esc(meta.subtitle)}</div>

<div class="grid" id="stats"></div>

<div class="bar" style="margin-top:18px">
  <input id="q" placeholder="Search title, id, group…" style="min-width:300px">
  <select id="status"><option value="">every verdict</option></select>
  <select id="format"><option value="">every format</option></select>
  <select id="sort">
    <option value="rank">MAL rank</option>
    <option value="members">members</option>
    <option value="accepted">accepted releases</option>
    <option value="rejected">rejected releases</option>
    <option value="modalRank">pick furthest down the modal order</option>
    <option value="title">title</option>
  </select>
  <span class="spacer"></span>
  <span class="muted" id="count"></span>
</div>

<div class="card" style="padding:0"><div class="scroll" style="max-height:none">
<table><thead><tr>
  <th class="right">MAL #</th><th>Title</th><th>Format</th><th class="right">Members</th>
  <th>Verdict</th><th class="right">Acc</th><th class="right">Rej</th>
  <th class="right">Modal #</th><th>Picked</th>
</tr></thead><tbody id="rows"></tbody></table>
</div></div>

<div class="pager">
  <button id="prev">← previous</button><span id="page"></span><button id="next">next →</button>
</div>

<script>
const ROWS = ${jsonScript(rows)};
const STATUS = ${jsonScript(STATUS)};
const PER = 200;
let page = 0, view = ROWS;

const el = (id) => document.getElementById(id);
const fmt = (n) => Number.isFinite(n) ? n.toLocaleString('en-US') : '—';

function fillSelects () {
  const statuses = [...new Set(ROWS.map(r => r.status).filter(Boolean))].sort();
  for (const s of statuses) {
    const o = document.createElement('option');
    o.value = s; o.textContent = (STATUS[s] || {}).label || s;
    el('status').append(o);
  }
  const formats = [...new Set(ROWS.map(r => r.format).filter(Boolean))].sort();
  for (const f of formats) {
    const o = document.createElement('option'); o.value = f; o.textContent = f;
    el('format').append(o);
  }
}

function stats () {
  const total = ROWS.length;
  const tally = {};
  for (const r of ROWS) tally[r.status] = (tally[r.status] || 0) + 1;
  const covered = Object.entries(tally)
    .filter(([s]) => (STATUS[s] || {}).covered === true)
    .reduce((a, [, n]) => a + n, 0);
  const judged = Object.entries(tally)
    .filter(([s]) => (STATUS[s] || {}).covered !== null && (STATUS[s] || {}).covered !== undefined)
    .reduce((a, [, n]) => a + n, 0);
  const pct = judged ? (covered / judged * 100).toFixed(2) : '—';
  const withPick = ROWS.filter(r => r.modalRank > 0).length;
  const topPick = ROWS.filter(r => r.modalRank === 1).length;
  const cards = [
    ['Entries probed', fmt(total)],
    ['Covered', fmt(covered)],
    ['Coverage', pct + '%'],
    ['Not a matcher question', fmt(total - judged)],
    ['Pick was modal #1', fmt(topPick) + (withPick ? ' / ' + fmt(withPick) : '')]
  ];
  for (const [s, n] of Object.entries(tally).sort((a, b) => b[1] - a[1])) {
    cards.push([(STATUS[s] || {}).label || s, fmt(n)]);
  }
  el('stats').innerHTML = cards.map(([k, v]) =>
    '<div class="kv"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
}

function apply () {
  const q = el('q').value.trim().toLowerCase();
  const st = el('status').value, fm = el('format').value, sort = el('sort').value;
  view = ROWS.filter(r =>
    (!st || r.status === st) && (!fm || r.format === fm) &&
    (!q || (r.title || '').toLowerCase().includes(q) || String(r.id).includes(q) ||
      (r.picked || '').toLowerCase().includes(q)));
  const cmp = {
    rank: (a, b) => (a.malRank || 1e9) - (b.malRank || 1e9),
    members: (a, b) => (b.members || 0) - (a.members || 0),
    accepted: (a, b) => (b.accepted || 0) - (a.accepted || 0),
    rejected: (a, b) => (b.rejected || 0) - (a.rejected || 0),
    modalRank: (a, b) => (b.modalRank || 0) - (a.modalRank || 0),
    title: (a, b) => String(a.title).localeCompare(String(b.title))
  }[sort];
  view = view.slice().sort(cmp);
  page = 0;
  render();
}

function render () {
  const start = page * PER;
  const slice = view.slice(start, start + PER);
  el('rows').innerHTML = slice.map(r => {
    const s = STATUS[r.status] || { label: r.status, tone: 'muted' };
    const mr = r.modalRank > 0
      ? '<span class="b ' + (r.modalRank === 1 ? 'b-trusted' : r.modalRank <= 5 ? 'b-res' : 'b-lowseed') + '">#' + r.modalRank + '</span>'
      : '<span class="muted">—</span>';
    return '<tr>' +
      '<td class="right mono muted">' + (r.malRank || '—') + '</td>' +
      '<td><a href="runs/' + r.id + '.html">' + escape_(r.title) + '</a></td>' +
      '<td class="muted">' + escape_(r.format || '—') + '</td>' +
      '<td class="right">' + fmt(r.members) + '</td>' +
      '<td><span class="tag ' + s.tone + '">' + escape_(s.label) + '</span>' +
        (r.missClass ? ' <span class="tag bad">' + escape_(r.missClass) + '</span>' : '') + '</td>' +
      '<td class="right">' + fmt(r.accepted) + '</td>' +
      '<td class="right">' + fmt(r.rejected) + '</td>' +
      '<td class="right">' + mr + '</td>' +
      '<td class="mono muted">' + (r.picked ? escape_(r.picked.slice(0, 52)) : '—') + '</td>' +
      '</tr>';
  }).join('');
  const pages = Math.max(1, Math.ceil(view.length / PER));
  el('page').textContent = 'page ' + (page + 1) + ' of ' + pages;
  el('count').textContent = fmt(view.length) + ' of ' + fmt(ROWS.length) + ' entries';
  el('prev').disabled = page === 0;
  el('next').disabled = page >= pages - 1;
}

function escape_ (s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

el('prev').onclick = () => { if (page > 0) { page--; render(); window.scrollTo(0, 0); } };
el('next').onclick = () => { page++; render(); window.scrollTo(0, 0); };
for (const id of ['q', 'status', 'format', 'sort']) el(id).addEventListener('input', apply);
fillSelects(); stats(); apply();
</script>
</div></body></html>`
}

// ---------------------------------------------------------------- main

function main () {
  const args = parseArgs(process.argv.slice(2))
  const runsOut = path.join(args.out, 'runs')
  fs.mkdirSync(runsOut, { recursive: true })
  fs.writeFileSync(path.join(args.out, 'style.css'), CSS, 'utf8')

  // MAL rank and member count live in the corpus, not in the probe output.
  const corpus = new Map()
  for (const name of ['library-all.json', 'library-tv.json']) {
    const file = path.join(args.dir, name)
    if (!fs.existsSync(file)) continue
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const entry of parsed.entries || parsed || []) {
      if (entry?.id) corpus.set(Number(entry.id), entry)
    }
    break
  }

  // Two passes: every probe is read and summarised before any page is written, because
  // prev/next needs the whole ordered list and a page cannot link to a neighbour it has
  // not met yet.
  const probeFiles = fs.readdirSync(args.dir).filter((n) => /^probe-\d+\.json$/.test(n))
  const loaded = []
  for (const name of probeFiles) {
    let probe
    try {
      probe = JSON.parse(fs.readFileSync(path.join(args.dir, name), 'utf8'))
    } catch {
      continue // a probe still being written; the next regeneration picks it up
    }
    if (!probe?.id) continue
    const entry = corpus.get(Number(probe.id)) || {}
    loaded.push({
      probe,
      summary: {
        malRank: entry.malRank ?? entry.rank ?? null,
        members: entry.members ?? entry.malMembers ?? null
      }
    })
  }

  // Reading order is MAL rank, so walking prev/next descends popularity the way the sweep did.
  loaded.sort((a, b) =>
    (a.summary.malRank ?? 1e9) - (b.summary.malRank ?? 1e9) || Number(a.probe.id) - Number(b.probe.id))

  const rows = []
  let written = 0
  for (const [i, { probe, summary }] of loaded.entries()) {
    const prev = loaded[i - 1]
    const next = loaded[i + 1]
    const nav = {
      position: i + 1,
      total: loaded.length,
      prev: prev ? { id: prev.probe.id, title: prev.probe.title || String(prev.probe.id) } : null,
      next: next ? { id: next.probe.id, title: next.probe.title || String(next.probe.id) } : null
    }
    fs.writeFileSync(path.join(runsOut, `${probe.id}.html`), runPage(probe, summary, nav), 'utf8')
    written++

    // The index needs the pick's position in modal order too. Recomputed from a fresh copy
    // rather than shared with `runPage`, so neither can quietly reorder the other's array.
    const ranked = rankAcceptedField(probe.acceptedLedger || probe.acceptedSample || [])
    const pickedTitle = probe.productionSelection?.selected?.title || null
    const modalRank = pickedTitle ? ranked.findIndex((r) => String(r.title || '') === pickedTitle) + 1 : 0

    rows.push({
      id: probe.id,
      title: probe.title || probe.english || String(probe.id),
      format: probe.format || null,
      status: probe.status || null,
      missClass: probe.missClass || null,
      malRank: summary.malRank,
      members: summary.members,
      accepted: ranked.length,
      rejected: (probe.rejectLedger || probe.rejectSample || []).length,
      modalRank,
      picked: pickedTitle
    })
  }

  const manifestPath = path.join(args.dir, 'benchmark-manifest.json')
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : null

  const title = args.title || `Seasonal search benchmark — ${path.basename(args.dir)}`
  const subtitle = [
    `${written.toLocaleString('en-US')} entries probed`,
    manifest ? `scope ${manifest.scope}` : null,
    manifest ? `git ${String(manifest.gitHead || '').slice(0, 9)}` : null,
    manifest?.createdAt ? `manifest ${manifest.createdAt}` : null
  ].filter(Boolean).join(' · ')

  fs.writeFileSync(path.join(args.out, 'index.html'), indexPage(rows, { title, subtitle }), 'utf8')
  process.stdout.write(`${written} run pages + index written to ${path.relative(root, args.out)}\n`)
}

main()
