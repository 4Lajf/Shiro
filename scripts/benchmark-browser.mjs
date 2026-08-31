/**
 * Build a browsable static site over a benchmark run.
 *
 * A coverage percentage is a summary of ten thousand individual decisions, and a summary is
 * exactly the form in which a wrong decision is invisible. This turns the run into something
 * a person can actually walk through: every entry gets a page carrying the queries that were
 * sent, the rows each host returned, the full accepted and rejected ledgers with the reason
 * for every rejection, and which release the production picker would have taken.
 *
 * Static files, no server and no build step. The index embeds a compact summary of every
 * entry so filtering and sorting are instant, and each entry links out to its own page — so
 * `file://` works, which a fetch-based single-page viewer would not (the browser refuses
 * cross-file XHR). Ten thousand small pages cost about as much disk as the probe JSON they
 * are generated from.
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

const CSS = `
:root{color-scheme:dark;--bg:#0b0d12;--panel:#141821;--panel2:#1b2029;--line:#262d3a;--fg:#e6e9ef;--dim:#98a2b3;--faint:#6b7583;--good:#3fb950;--bad:#f85149;--warn:#d29922;--accent:#58a6ff;--pick:#bc8cff}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 ui-sans-serif,system-ui,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1500px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 10px;color:var(--fg);letter-spacing:.02em}
.sub{color:var(--dim);font-size:13px;margin-bottom:18px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.kv{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:9px 11px}
.kv .k{color:var(--faint);font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.kv .v{font-size:15px;margin-top:3px;word-break:break-word}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;color:var(--faint);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:7px 9px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--panel)}
td{padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
tr:hover td{background:#1a1f29}
.scroll{overflow-x:auto;max-height:640px;overflow-y:auto}
.tag{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid var(--line);background:var(--panel2);color:var(--dim);white-space:nowrap;margin:1px 3px 1px 0}
.tag.good{color:var(--good);border-color:#1c6b2b}.tag.bad{color:var(--bad);border-color:#7d2620}
.tag.warn{color:var(--warn);border-color:#7a5a12}.tag.pick{color:var(--pick);border-color:#5b3f8a}
.tag.acc{color:var(--accent);border-color:#1f4f80}
.mono{font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:12px}
.q{word-break:break-all;color:var(--dim)}
.muted{color:var(--faint)}
.right{text-align:right}
input,select{background:var(--panel2);border:1px solid var(--line);color:var(--fg);border-radius:7px;padding:7px 10px;font:inherit}
input:focus,select:focus{outline:1px solid var(--accent)}
.bar{display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
.bar .spacer{flex:1}
details{margin-top:9px}summary{cursor:pointer;color:var(--dim);font-size:13px}
pre{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:11px;overflow:auto;max-height:460px;font-size:12px}
.pager{display:flex;gap:7px;align-items:center;justify-content:center;margin:16px 0;color:var(--dim)}
button{background:var(--panel2);border:1px solid var(--line);color:var(--fg);border-radius:7px;padding:6px 12px;cursor:pointer;font:inherit}
button:hover:not(:disabled){border-color:var(--accent)}button:disabled{opacity:.4;cursor:default}
.sel{background:#1d2530;border-left:2px solid var(--pick)}
.nowrap{white-space:nowrap}
.back{display:inline-block;margin-bottom:14px;font-size:13px}
`

// ---------------------------------------------------------------- run pages

function tagsFor (release) {
  const tags = []
  if (release.seadex) tags.push(['pick', 'SeaDex'])
  if (release.trusted) tags.push(['good', 'trusted'])
  if (release.isPack) tags.push(['acc', 'pack'])
  if (release.resolution) tags.push(['', `${release.resolution}p`])
  if (release.group) tags.push(['', release.group])
  if (Number.isFinite(Number(release.episode))) tags.push(['', `ep ${release.episode}`])
  if (release.languageLabel) tags.push(['warn', release.languageLabel])
  return tags.map(([cls, text]) => `<span class="tag ${cls}">${esc(text)}</span>`).join('')
}

function releaseTable (rows, { picked = null } = {}) {
  if (!rows?.length) return '<p class="muted">None.</p>'
  const pickedTitle = picked ? String(picked.title || '') : null
  const body = rows.map((r, i) => {
    const isPick = pickedTitle && String(r.title || '') === pickedTitle
    return `<tr class="${isPick ? 'sel' : ''}">
      <td class="right muted mono">${i + 1}</td>
      <td><div class="mono">${esc(r.title)}</div><div>${tagsFor(r)}</div>${isPick ? '<span class="tag pick">production pick</span>' : ''}</td>
      <td class="right nowrap">${num(r.seeders)}</td>
    </tr>`
  }).join('')
  return `<div class="scroll"><table><thead><tr><th class="right">#</th><th>Release</th><th class="right">Seeders</th></tr></thead><tbody>${body}</tbody></table></div>`
}

function rejectTable (rows) {
  if (!rows?.length) return '<p class="muted">Nothing was rejected.</p>'
  const byReason = new Map()
  for (const r of rows) byReason.set(r.reason || 'unknown', (byReason.get(r.reason || 'unknown') ?? 0) + 1)
  const summary = [...byReason].sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `<span class="tag bad">${esc(reason)} × ${n}</span>`).join('')
  const body = rows.map((r, i) => `<tr>
      <td class="right muted mono">${i + 1}</td>
      <td class="mono">${esc(r.title)}</td>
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
  for (const h of hits || []) hitBy.set(`${h.role} ${h.q}`, h.count)
  const body = queries.map((q, i) => {
    const count = hitBy.get(`${q.role} ${q.q}`)
    return `<tr>
      <td class="right muted mono">${i + 1}</td>
      <td><span class="tag acc">${esc(q.role)}</span></td>
      <td class="q mono">${esc(q.q)}</td>
      <td class="right nowrap">${count === undefined ? '<span class="muted">—</span>' : num(count)}</td>
    </tr>`
  }).join('')
  return `<div class="scroll"><table><thead><tr><th class="right">#</th><th>Role</th><th>Query sent to the indexer</th><th class="right">Rows</th></tr></thead><tbody>${body}</tbody></table></div>`
}

function runPage (probe, summary, opts) {
  const status = STATUS[probe.status] || { label: probe.status || '?', tone: 'muted' }
  const sel = probe.productionSelection || null
  const picked = sel?.selected || null
  const accepted = probe.acceptedLedger || probe.acceptedSample || []
  const rejects = probe.rejectLedger || probe.rejectSample || []
  const host = probe.hostRows || {}
  const title = probe.title || probe.english || `#${probe.id}`

  const hostRows = Object.entries(host)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="right">${num(v)}</td></tr>`).join('')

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
<a class="back" href="../index.html">← all runs</a>
<h1>${esc(title)}</h1>
<div class="sub">
  ${probe.english && probe.english !== title ? `${esc(probe.english)} · ` : ''}
  ${probe.native ? `${esc(probe.native)} · ` : ''}
  AniList <a href="https://anilist.co/anime/${esc(probe.id)}" target="_blank" rel="noopener">${esc(probe.id)}</a>
  ${summary?.malRank ? ` · MAL rank ${num(summary.malRank)} · ${num(summary.members)} members` : ''}
</div>

<div class="grid">
  ${kv('Verdict', `<span class="tag ${status.tone}">${esc(status.label)}</span>`)}
  ${kv('Miss class', probe.missClass ? `<span class="tag bad">${esc(probe.missClass)}</span>` : '<span class="muted">—</span>')}
  ${kv('Format', esc(probe.format || '—'))}
  ${kv('Year', esc(probe.seasonYear ?? '—'))}
  ${kv('Episodes', esc(probe.episodes ?? '—'))}
  ${kv('Duration', probe.duration ? `${esc(probe.duration)} min` : '—')}
  ${kv('Episode probed', esc(probe.episode ?? '—'))}
  ${kv('Season hint', esc(probe.seasonHint ?? '—'))}
  ${kv('Absolute episode', esc(probe.absoluteEpisode ?? '—'))}
  ${kv('Accepted (non-SeaDex)', num(probe.nonSeadexCount))}
  ${kv('Accepted (SeaDex)', num(probe.seadexAccepted))}
  ${kv('Rejected', num(rejects.length))}
</div>

<h2>Choosing strategy</h2>
<div class="card">
  ${sel
    ? `<div class="grid">
         ${kv('Picker', `<span class="mono">${esc(sel.picker)}</span>`)}
         ${kv('Policy', `<span class="mono">${esc(sel.policy)}</span>`)}
         ${kv('Result', sel.ok ? '<span class="tag good">selected</span>' : `<span class="tag bad">${esc(sel.reason || 'no result')}</span>`)}
         ${kv('File manifest', sel.selectedFileManifestAvailable ? '<span class="tag good">available</span>' : '<span class="muted">title-level only</span>')}
       </div>
       ${picked
         ? `<div style="margin-top:11px"><div class="k muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.06em">Release the production picker took</div>
            <div class="mono" style="margin-top:5px">${esc(picked.title)}</div><div>${tagsFor(picked)}</div></div>`
         : ''}
       ${sel.verification ? `<details><summary>Verification of the selected release</summary><pre class="mono">${esc(JSON.stringify(sel.verification, null, 2))}</pre></details>` : ''}
       ${sel.error ? `<p><span class="tag bad">picker error</span> <span class="mono">${esc(sel.error)}</span></p>` : ''}`
    : '<p class="muted">The production picker was not run for this entry.</p>'}
</div>

<h2>Accepted releases, ranked (${accepted.length})</h2>
<div class="card">${releaseTable(accepted, { picked })}</div>

<h2>Rejected releases (${rejects.length})</h2>
<div class="card">${rejectTable(rejects)}</div>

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
    ${kv('Groups the app found', (probe.groups_app || []).map((g) => `<span class="tag">${esc(g)}</span>`).join('') || '—')}
    ${kv('Groups the reference found', (probe.groups_reference || []).map((g) => `<span class="tag">${esc(g)}</span>`).join('') || '—')}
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

<p class="muted" style="margin-top:20px">Probed ${esc(probe.probedAt || '')} · scope <span class="mono">${esc(probe.benchmarkScope || '')}</span></p>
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
    <option value="title">title</option>
  </select>
  <span class="spacer"></span>
  <span class="muted" id="count"></span>
</div>

<div class="card" style="padding:0"><div class="scroll" style="max-height:none">
<table><thead><tr>
  <th class="right">MAL #</th><th>Title</th><th>Format</th><th class="right">Members</th>
  <th>Verdict</th><th class="right">Acc</th><th class="right">Rej</th><th>Picked</th>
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
  const cards = [
    ['Entries probed', fmt(total)],
    ['Covered', fmt(covered)],
    ['Coverage', pct + '%'],
    ['Not a matcher question', fmt(total - judged)]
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
    return '<tr>' +
      '<td class="right mono muted">' + (r.malRank || '—') + '</td>' +
      '<td><a href="runs/' + r.id + '.html">' + escape_(r.title) + '</a></td>' +
      '<td class="muted">' + escape_(r.format || '—') + '</td>' +
      '<td class="right">' + fmt(r.members) + '</td>' +
      '<td><span class="tag ' + s.tone + '">' + escape_(s.label) + '</span>' +
        (r.missClass ? ' <span class="tag bad">' + escape_(r.missClass) + '</span>' : '') + '</td>' +
      '<td class="right">' + fmt(r.accepted) + '</td>' +
      '<td class="right">' + fmt(r.rejected) + '</td>' +
      '<td class="mono muted">' + (r.picked ? escape_(r.picked.slice(0, 60)) : '—') + '</td>' +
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

  const probeFiles = fs.readdirSync(args.dir).filter((n) => /^probe-\d+\.json$/.test(n))
  const rows = []
  let written = 0

  for (const name of probeFiles) {
    let probe
    try {
      probe = JSON.parse(fs.readFileSync(path.join(args.dir, name), 'utf8'))
    } catch {
      continue // a probe still being written; the next regeneration picks it up
    }
    if (!probe?.id) continue
    const entry = corpus.get(Number(probe.id)) || {}
    const summary = {
      malRank: entry.malRank ?? entry.rank ?? null,
      members: entry.members ?? entry.malMembers ?? null
    }
    const accepted = probe.acceptedLedger || probe.acceptedSample || []
    const rejects = probe.rejectLedger || probe.rejectSample || []
    rows.push({
      id: probe.id,
      title: probe.title || probe.english || String(probe.id),
      format: probe.format || null,
      status: probe.status || null,
      missClass: probe.missClass || null,
      malRank: summary.malRank,
      members: summary.members,
      accepted: accepted.length,
      rejected: rejects.length,
      picked: probe.productionSelection?.selected?.title || null
    })
    fs.writeFileSync(path.join(runsOut, `${probe.id}.html`), runPage(probe, summary, args), 'utf8')
    written++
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
