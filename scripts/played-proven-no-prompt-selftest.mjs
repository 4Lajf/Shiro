/**
 * A played file that the server already proved (`servedPin` / `servedPlaybackFile`) overlays its proven show,
 * episode, and joined-file span before AnimeResolver runs, sets `seasonalRuntimeVerified: true` and `failed: false`,
 * and clears any stale `parseObject.failed`, so PlayerPage never triggers `resolvePrompt` (item 11.42).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/played-proven-no-prompt-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import { rowDeliveryStage, servedPlaybackFile, applyServedPlaybackProof } from '../common/modules/torrentDelivery.js'
import { recordSpan } from '../common/modules/anime/joinedFile.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const media = { id: 21804, title: { userPreferred: 'Saiki K.' } }

// 1. rowDeliveryStage with target carries both paths and joined-file span for playback.
const delivery = {
  selectedFiles: [{ index: 1, path: 'Pack/[Doki] Ambiguous - 02.mkv', joined: { lo: 6, hi: 10, episode: 7, place: 2, episodes: 5 } }],
  wantedEpisodes: [7]
}
const staged = rowDeliveryStage(delivery, { mediaId: media.id, episode: 7 })
assert.deepEqual(staged?.paths, ['Pack/[Doki] Ambiguous - 02.mkv'])
const span = staged?.opts?.fileIndexHints?.[0]?.span
assert.deepEqual(span, { first: 6, last: 10 })

// 2. applyServedPlaybackProof sets proven identity and clears stale failed flags so PlayerPage's resolvePrompt stays false.
const files = [
  { name: '[Doki] Ambiguous - 01.mkv', path: 'Root/Pack/[Doki] Ambiguous - 01.mkv' },
  {
    name: '[Doki] Ambiguous - 02.mkv',
    path: 'Root/Pack/[Doki] Ambiguous - 02.mkv',
    failed: true,
    parseObject: { file_name: '[Doki] Ambiguous - 02.mkv', failed: true },
    media: { failed: true, parseObject: { file_name: '[Doki] Ambiguous - 02.mkv', failed: true } }
  }
]
const pinned = servedPlaybackFile(files, staged.paths)
assert.equal(pinned, files[1])
assert.equal(applyServedPlaybackProof(pinned, { media, episode: 7, span }), true)
assert.equal(pinned.media.media, media)
assert.equal(pinned.media.episode, 7)
assert.deepEqual(pinned.media.episodeRange, { first: 6, last: 10 })
assert.equal(pinned.media.seasonalRuntimeVerified, true)
assert.equal(pinned.media.failed, false)
assert.equal(pinned.media.parseObject.failed, false)
assert.deepEqual(recordSpan(pinned.media), { first: 6, last: 10 }, 'joined file span is recognized by MediaHandler')

// PlayerPage.svelte:490 expression: resolvePrompt = current?.failed || current?.media?.failed || current?.parseObject?.failed
const resolvePrompt = !!(pinned?.failed || pinned?.media?.failed || pinned?.parseObject?.failed)
assert.equal(resolvePrompt, false, 'PlayerPage must not trigger resolvePrompt on a server-proven file')

// 3. Single-episode file without joined span: no episodeRange added, still verified and not failed.
const plainFile = { name: 'Obscure - 05.mkv', path: 'Obscure - 05.mkv' }
assert.equal(applyServedPlaybackProof(plainFile, { media, episode: 5 }), true)
assert.equal(plainFile.media.episode, 5)
assert.equal(plainFile.media.episodeRange, undefined)
assert.equal(plainFile.media.seasonalRuntimeVerified, true)
assert.equal(plainFile.media.failed, false)

// 4. Without a media.id, nothing is applied.
const unproved = { name: 'Unknown.mkv' }
assert.equal(applyServedPlaybackProof(unproved, { media: null, episode: 5 }), false)
assert.equal(unproved.media, undefined)

// 5. Seams & compilation: ReleaseSearch passes target to rowDeliveryStage in play(), and MediaHandler applies proof before AnimeResolver.
const releaseSrc = read('common/modals/torrent/components/ReleaseSearch.svelte')
const handlerSrc = read('common/components/MediaHandler.svelte')
assert.match(releaseSrc, /async function play \(result\)[\s\S]*rowDeliveryStage\(result\.delivery, \{ mediaId: search\?\.media\?\.id, episode: search\?\.episode \}\)/)
const proofIdx = handlerSrc.indexOf('applyServedPlaybackProof(')
const resolverIdx = handlerSrc.indexOf('AnimeResolver.resolveFileAnime(')
assert.ok(proofIdx > 0 && resolverIdx > 0 && proofIdx < resolverIdx, 'MediaHandler applies served proof BEFORE calling AnimeResolver')
assert.match(handlerSrc, /if \(file === servedPinned\) return true/, 'MediaHandler keeps servedPinned across TYPE_EXCLUSIONS')

for (const [name, source] of [['ReleaseSearch.svelte', releaseSrc], ['MediaHandler.svelte', handlerSrc]]) {
  const out = compile(source, { filename: name })
  assert.ok(out.js?.code?.length > 0, `${name} compiles cleanly`)
}

console.log('played-proven-no-prompt selftest: ok')
