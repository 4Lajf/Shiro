// "Show error details" (owner 2026-11-11: "actually show raw errors behind a toggle for the entire app for easier reporting bugs
// and debugging"): off, the viewer reads the app's own line and nothing else; on, the raw error is under that line with a Copy
// button, and never in its place. The rules (common/modules/errorDetailsCore.js) and that every place that words an error goes
// through them.
// Run: node --experimental-default-type=module scripts/error-details-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rawText, popupOptions, detailsToCopy, RAW_MAX } from '../common/modules/errorDetailsCore.js'

// ---- an error as text ----
assert.equal(rawText(new TypeError("Cannot read properties of undefined (reading 'MediaListCollection')")), "TypeError: Cannot read properties of undefined (reading 'MediaListCollection')")
assert.equal(rawText(new Error('boom')), 'boom')
assert.equal(rawText({ status: 429, message: 'Too Many Requests.' }), 'HTTP 429 · Too Many Requests.')
assert.equal(rawText({ status: 503, statusText: 'Service Unavailable', url: 'https://graphql.anilist.co/' }), 'HTTP 503 Service Unavailable · https://graphql.anilist.co/')
assert.equal(rawText('Error: ECONNRESET at TCP.onStreamRead'), 'Error: ECONNRESET at TCP.onStreamRead')
assert.equal(rawText({ reason: 'usenet_not_ready', n: 2 }), '{"reason":"usenet_not_ready","n":2}')
assert.equal(rawText(['Search Failed: Failed making request to Anilist! Try again in a minute.', { status: 500, message: 'Internal Server Error' }]), 'Search Failed: Failed making request to Anilist! Try again in a minute.\nHTTP 500 · Internal Server Error')
for (const none of [null, undefined, '', false, {}, [], '   ']) assert.equal(rawText(none), '', JSON.stringify(none))
assert.equal(rawText('x'.repeat(RAW_MAX + 50)).length, RAW_MAX + 1, 'a long text is cut')

// ---- a pop-up message ----
const copied = []
const copy = (t) => copied.push(t)
const asked = { description: 'Could not get this episode. Try again, or pick a release yourself.', raw: new Error('rank 502'), duration: 5000 }
// Off: exactly what the app showed before, and the raw error is not handed to the pop-up at all.
const off = popupOptions('Sousou no Frieren', asked, { on: false, copy })
assert.deepEqual(off, { description: asked.description, duration: 5000 })
assert.ok(!('raw' in off) && !('action' in off))
// On: the app's own line first, the raw text under it, a Copy button, time to read it.
const on = popupOptions('Sousou no Frieren', asked, { on: true, copy })
assert.equal(on.description, 'Could not get this episode. Try again, or pick a release yourself.\nrank 502')
assert.ok(on.description.startsWith(asked.description), 'the raw text never replaces the own line')
assert.equal(on.action.label, 'Copy')
assert.equal(on.duration, 15_000)
assert.ok(!('raw' in on))
let prevented = false
on.action.onClick({ preventDefault: () => { prevented = true } })
assert.ok(prevented, 'pressing Copy leaves the message open')
assert.deepEqual(copied, ['Sousou no Frieren\nCould not get this episode. Try again, or pick a release yourself.\nrank 502'])
// A message with no description gets the raw text as its second line; one that already says the raw text is left alone.
assert.equal(popupOptions('Failed to sign in with AniList. Please try again.', { raw: [{ message: 'Invalid token', status: 400 }] }, { on: true, copy }).description, 'HTTP 400 · Invalid token')
assert.deepEqual(popupOptions('Downloads', { description: 'No peers found, try using a different torrent.', raw: 'No peers found, try using a different torrent.' }, { on: true, copy }), { description: 'No peers found, try using a different torrent.' })
// A message's own button stays; a longer stay stays; nothing raw: nothing added.
const own = { label: 'Retry', onClick () {} }
assert.equal(popupOptions('t', { raw: 'x', action: own, duration: Infinity }, { on: true, copy }).action, own)
assert.equal(popupOptions('t', { raw: 'x', duration: Infinity }, { on: true, copy }).duration, Infinity)
assert.deepEqual(popupOptions('t', { description: 'd', raw: null }, { on: true, copy }), { description: 'd' })
// Options without `raw`, or no options: handed on untouched (every other pop-up of the app).
const plain = { description: 'd' }
assert.equal(popupOptions('t', plain, { on: true, copy }), plain)
assert.equal(popupOptions('t', undefined, { on: true, copy }), undefined)
assert.equal(detailsToCopy('Title', 'Line', 'raw'), 'Title\nLine\nraw')

// ---- the app: one switch, one component, every worded error through them ----
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')
// The switch: off by default, a plain name, in Settings -> App -> Troubleshooting.
assert.match(read('common/modules/util.js'), /\n {2}showErrorDetails: false,\n/)
const appTab = read('common/routes/settings/tabs/AppTab.svelte')
assert.ok(appTab.indexOf("<SettingCard title='Show Error Details'") > appTab.indexOf('>Troubleshooting</h4>'))
assert.ok(appTab.includes("<input type='checkbox' id='show-error-details' bind:checked={settings.showErrorDetails} />"))
assert.ok(!/raw|stack|exception|debug|log\b/i.test(appTab.match(/<SettingCard title='Show Error Details' description="([^"]*)"/)[1]), 'no technical word in its description')
// Pop-ups: every error and warning pop-up goes through the rules, wherever it is raised.
const side = read('common/modules/errorDetails.js')
assert.ok(side.includes("for (const kind of ['error', 'warning']) {") && side.includes('popupOptions(title, opts, { on: errorDetailsOn(), copy: copyErrorDetails })'))
assert.ok(side.includes('settings.value?.showErrorDetails === true'))
assert.ok(read('common/modules/networking.js').includes("import '@/modules/errorDetails.js'"), 'loaded with the module every screen loads')
// Pages: the one component, shown only while the switch is on, under the own line.
const comp = read('common/components/ErrorDetails.svelte')
assert.ok(comp.includes('$: shown = $settings.showErrorDetails === true && !!text && text !== String(line || \'\').trim()'))
assert.ok(comp.includes('{#if shown}') && comp.includes('>Copy</button>'))
const line = read('common/components/cards/ErrorLine.svelte')
assert.ok(line.includes('<div>{plain}</div>') && line.includes('<ErrorDetails {raw} line={plain} />'), 'the own line, then the details')
assert.ok(line.indexOf('<div>{plain}</div>') < line.indexOf('<ErrorDetails'))
// No fold of its own anywhere: a <details> element showing an error is the old way.
function * sources (dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) { if (!['node_modules', 'showcase', 'public'].includes(name)) yield * sources(path) } else if (/\.svelte$/.test(name)) yield path
  }
}
const folds = []
const users = []
for (const path of sources(join(root, 'common'))) {
  const src = readFileSync(path, 'utf8')
  const rel = relative(root, path).replace(/\\/g, '/')
  if (/<details[\s>][\s\S]{0,200}(error|raw|message)/i.test(src)) folds.push(rel)
  if (/<ErrorDetails\b/.test(src)) users.push(rel)
}
assert.deepEqual(folds, [], `an error fold of its own: ${folds.join(', ')}`)
assert.deepEqual(users.sort(), ['common/components/cards/ErrorLine.svelte', 'common/modals/AirDatesModal.svelte', 'common/modals/torrent/components/LinkNote.svelte', 'common/modals/torrent/components/ReleaseSearch.svelte', 'common/routes/w2g/SyncplayPage.svelte'])
// The places that word an error and have the raw one at hand pass it (a new place that drops it is not caught here; these are).
const passes = {
  'common/modules/networking.js': 2, // every failed request's note (AniList, MyAnimeList, schedule, extensions), and the outage note
  'common/modules/torrent.js': 2, // the download engine's warnings and errors
  'common/components/MediaHandler.svelte': 2,
  'common/modals/torrent/components/ReleaseSearch.svelte': 4, // two Usenet hand-offs, a refused click, a link that answered with another file
  'common/routes/player/PlayerPage.svelte': 3,
  'common/modules/settings.js': 4, // sign-in
  'common/modals/ProfilesModal.svelte': 1,
  'common/routes/w2g/SyncplayPage.svelte': 1,
  'common/components/ShowContextMenu.svelte': 1,
  'common/routes/library/LibraryPage.svelte': 1,
  'common/routes/library/components/LibraryDetailsPanel.svelte': 1,
  'common/routes/library/components/DownloadDrawer.svelte': 1,
  'common/routes/settings/tabs/AppTab.svelte': 2,
  'common/routes/settings/tabs/PlayerTab.svelte': 1,
  'common/modules/anime/animeschedule.js': 1
}
for (const [file, n] of Object.entries(passes)) {
  const got = (read(file).match(/\braw(: [^,}\n]+|)\s*[,}\n]/g) || []).filter((m) => /^raw(:| *[,}])/.test(m)).length
  assert.ok(got >= n, `${file}: ${got} pop-ups pass the raw error, expected at least ${n}`)
}
// The release window's own outage lines carry what the server answered, shown by the component under the card.
const win = read('common/modals/torrent/components/ReleaseSearch.svelte')
assert.ok(win.includes('<ErrorDetails raw={errorResult.raw} />') && win.includes('raw: `search service: $' + '{got.status}'))

console.log('error-details selftest: PASS')
