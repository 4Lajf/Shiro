// A fan re-dub listed among a pack's contents is one part of the pack, not the release (refusal audit 2026-10-29, defect D7).
// The pack is admitted and left to its files; the re-dub's own files are never selected. A release that is itself a fandub,
// a gag dub or an abridged cut stays refused.
//
// Targets and refused rows are real, from the full-9a17c728 live run (scripts/derivative-pack.fixture.json):
// - R006 HELLSING: THE DAWN and HELLSING OVA, refused the `Complete ORIGINAL and ULTIMATE (OVAs, The Dawn, Abridged)` pack;
// - R330 Mermaid Melody `01 - The Lost Pearl (English Fandub)`, R331 Ookami Shoujo to Kuro Ouji `episode 1 english fandub`,
//   R001 Super Milk-chan `[Americanized Gag Dub]`: releases that are the re-dub, which stay refused.
// The pack's files were never read live (the pick refused it first, and Anime Tosho never listed them). The file-level guard below
// uses the real `[izu] Hellsing Ultimate Abridged` file names, from Anime Tosho's listing of that group's own torrent.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { parseReleaseTitle } from '../common/modules/anime/anitomyParse.js'
import { unaccountedDerivativeMarker } from '../common/modules/seasonal/grab/titleNormalize.js'
import { seasonalManifestDeliverySelection } from '../common/modules/seasonal/grab/deliveryPlan.js'

const fixture = JSON.parse(readFileSync(new URL('./derivative-pack.fixture.json', import.meta.url), 'utf8'))
const show = id => fixture.shows.find(entry => entry.audit === id)
const resolve = async (title, target) => resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title })

// --- The pick: a listed re-dub no longer refuses the pack; a re-dub release still does.
for (const id of ['R006', 'HELLSING-OVA']) {
  const { target, refused } = show(id)
  assert.ok(refused.length && refused.every(title => /\(OVAs, The Dawn, Abridged\)/.test(title)), id)
  for (const title of refused) {
    const resolved = await resolve(title, target)
    assert.notEqual(resolved.reason, 'derivative_work', `${id}: ${title}`)
    assert.equal(resolved.ok, true, `${id}: the pack is left to its files`)
  }
}
for (const id of ['R330', 'R331', 'R001']) {
  const { target, refused } = show(id)
  assert.ok(refused.length, id)
  for (const title of refused) assert.equal((await resolve(title, target)).reason, 'derivative_work', `${id} stays refused: ${title}`)
}

// --- The marker: only a lone item of a bracketed list is a listing.
const titles = ['Hellsing Ultimate', 'Hellsing OVA', 'HELLSING']
assert.equal(unaccountedDerivativeMarker('HELLSING Anime (2001-2018) - Complete ORIGINAL and ULTIMATE (OVAs, The Dawn, Abridged) TV Series', titles), null)
assert.equal(unaccountedDerivativeMarker('[Grp] Hellsing [TV + OVA + Abridged]', titles), null)
for (const title of [
  '[izu] Hellsing Ultimate Abridged - Episodes 01-10 [YT-Rip 480p 720p 1080p x264 AAC Eng]',
  'Hellsing Ultimate (Abridged Series)', // the release's own description, no list
  'Hellsing Ultimate (OVAs, Abridged Cut)', // an item naming more than the marker
  'Hellsing Ultimate - 01 (English Fandub)',
  'Hellsing (Abridged) (Dual Audio, 720p)' // the marker alone in its own bracket, a list elsewhere
]) assert.ok(unaccountedDerivativeMarker(title, titles), title)

// --- The files: the re-dub's are never selected, the pack's own episode is.
{
  const { target } = show('HELLSING-OVA')
  const root = 'HELLSING Anime (2001-2018) - Complete ORIGINAL and ULTIMATE (OVAs, The Dawn, Abridged) TV Series - 480p-720p DVDRip BluRay x264'
  const izu = n => `${root}/Hellsing Ultimate Abridged/[izu] Hellsing Ultimate Abridged - Episodes - ${n} [YT-Rip 1080p x264 AAC Eng].mkv`
  const files = [
    `${root}/Hellsing Ultimate Abridged/${izu('01').split('/').pop()}`, izu('02'),
    `${root}/Hellsing Ultimate/Hellsing Ultimate - 01 [BD 720p].mkv`, `${root}/Hellsing Ultimate/Hellsing Ultimate - 02 [BD 720p].mkv`
  ].map(path => ({ path, length: 300_000_000 }))
  const manifest = { infoHash: 'c'.repeat(40), name: root, files }
  const title = show('HELLSING-OVA').refused[0]
  const selection = seasonalManifestDeliverySelection(target, title, manifest)
  const redub = path => path.includes('/Hellsing Ultimate Abridged/')
  assert.ok(!selection.selectedFileIndexes.some(index => redub(files[index].path)), JSON.stringify(selection.selectedFileIndexes))
  assert.deepEqual(selection.selectedFileIndexes, [2], 'Hellsing Ultimate - 01, not the re-dub\'s 01')
  // With only the re-dub's files there is nothing to deliver, not a fallback onto them.
  const onlyRedub = { ...manifest, files: files.slice(0, 2) }
  const none = seasonalManifestDeliverySelection(target, title, onlyRedub)
  assert.deepEqual(none.selectedFileIndexes, [], JSON.stringify(none))
  assert.notEqual(none.wholePackFallback, true)
  // A target that owns the word still gets its own files.
  const own = { ...target, titles: ['Hellsing Ultimate Abridged'], rawSearchTitles: ['Hellsing Ultimate Abridged'], relatedTitles: [] }
  assert.deepEqual(seasonalManifestDeliverySelection(own, '[izu] Hellsing Ultimate Abridged - Episodes 01-10', onlyRedub).selectedFileIndexes, [0])
}

console.log('derivative-pack selftest: all checks passed')
