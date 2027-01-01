/**
 * The built-in Usenet download's calls into the main process answer the app's own window only (security audit 2026-11-12, open
 * work 5.48): handing a post over, starting the built-in download, its outcome, and stopping it. Read from the handlers'
 * source: each one's first line asks `fromAppWindow`.
 *
 * Run: node --experimental-default-type=module scripts/usenet-callers-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../electron/src/main/seasonal/ipc.js', import.meta.url), 'utf8')
for (const name of ['seasonal:enqueueNzb', 'seasonal:nzbJobOutcome', 'seasonal:downloadNzbDirect', 'seasonal:cancelNzbDirect']) {
  const at = src.indexOf(`ipcMain.handle('${name}'`)
  assert.ok(at >= 0, `${name} is there`)
  const firstLine = src.slice(src.indexOf('\n', at) + 1).split('\n')[0]
  assert.match(firstLine, /^\s*if \(!fromAppWindow\((_e|e)\)\) return /, `${name} refuses a caller that is not the app's window`)
}
// A post taken by hand downloads for minutes. What comes of it belongs to the episode asked for, also when the window has been moved
// to another episode or closed by then, and only a window still on that episode is closed by it.
{
  const { askedEpisode } = await import('../common/modules/seasonal/grab/askedEpisode.js')
  let search = { media: { id: 7 }, episode: 5 }
  const asked = askedEpisode(() => search)
  assert.equal(asked.stillShown(), true)
  for (const now of [{ media: { id: 7 }, episode: 6 }, { media: { id: 8 }, episode: 5 }, null]) {
    search = now
    assert.deepEqual([asked.mediaId, asked.episode, asked.stillShown()], [7, 5, false])
  }
  // The window moves its own episode in place.
  search = { media: { id: 7 }, episode: 5 }
  const again = askedEpisode(() => search)
  search.episode = 6
  assert.deepEqual([again.episode, again.stillShown()], [5, false])
}
// The release window's own download functions, run with stand-ins: the window is closed while the release's link is being checked, or
// while the last Usenet file is being written. The download is still filed under the show and episode that were clicked.
{
  const { askedEpisode } = await import('../common/modules/seasonal/grab/askedEpisode.js')
  const window_ = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const bodyOf = (name) => {
    const at = window_.indexOf(`  async function ${name} (`)
    assert.ok(at >= 0, `${name} is there`)
    return window_.slice(at, window_.indexOf('\n  }\n', at) + 4)
  }
  /** One function of the window, with `state` as the window's variables and `state.search` what it shows. */
  const load = (name, state) => new Function('state', `with (state) { ${bodyOf(name)}; return ${name} }`)(new Proxy(state, {
    has: (t, k) => typeof k === 'string' && k !== 'undefined' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : undefined)
  }))
  const { groupQueuedWords } = await import('../common/modules/seasonal/grab/groupEpisodes.js')
  let state
  const media = { id: 7 }
  const quiet = { success () {}, message () {}, error () {}, warning () {}, loading: () => 1, dismiss () {} }
  const base = (more) => ({
    askedEpisode, usenetPresses: { take: () => () => {} }, usenetKey: () => '', toast: quiet, SUPPORTS: {}, starting: false, search: { media, episode: 5 }, closed: 0,
    $settings: { torrentStreamedDownload: true, seasonal: {}, torrentPathNew: 'C:/downloads' },
    $remoteServerLabel: '', chooseDownloadTarget: async () => 'local', nzbRowBlocked: () => null, rememberGroup () {}, rememberTaken () {}, namesOneEpisode: () => true, releaseLineOf () {},
    cache: { getEntry: () => ({}), setEntry () {} }, caches: {}, handQueueDelivery: async () => null, linkAnsweredWrong () {}, rowDeliveryStage: () => null,
    usenetJobOf: () => null, noteHandedOver: async () => {}, LINK_NOT_CHECKED: 'not checked', DIRECT_FAILURE: { no_provider: 'no account', incomplete: 'parts are missing', episode_unclear: 'which one is not known' }, groupQueuedWords,
    openUsenetJob: () => ({ id: 'job', run: (opts) => state.SEASONAL.downloadNzbDirect(opts), stop () {}, close () {} }),
    close () { this.closed++ }, ...more
  })

  for (const now of [null, { media, episode: 6 }]) {
    const staged = []
    state = base({
      handQueueDelivery: async () => { state.search = now; return null },
      clickedRowPayload: async () => ({ id: 'magnet:?x' }),
      stage: async (...args) => { staged.push(args[1]); return { queued: true } }
    })
    await load('queueRow', state)({ link: 'magnet:?x', hash: 'a'.repeat(40), parseObject: { episode_number: '5' } }, 'torrent')
    assert.deepEqual(staged, [{ media, episode: 5 }], 'the download keeps the show and episode clicked')
    assert.equal(state.closed, 0, 'a window on something else is not closed by it')
  }

  const recorded = []
  const item = { episode: 5, result: { kind: 'nzb', title: 'Show - 05' } }
  state = base({
    groupModalQueueing: false, groupModalOpen: true, groupModalToken: 1, groupModalQueuedCount: 0, groupModalName: 'Group', activeGroupNzb: null,
    groupEpisodeItems: [item, { ...item, episode: 6 }], groupSelectedEps: new Set([5, 6]), routeOf: () => 'nzb', usenetConfigured: true,
    nzbDownloadUrl: () => 'https://example.com/a.nzb', nzbFetchAuth: () => ({}), fastPrettyBytes: String,
    handQueueSelectionWithMeta: async () => ({ selection: null, proven: false, span: null }),
    recordDownloadedFile: (file) => recorded.push(file),
    SEASONAL: {
      downloadNzbDirect: async () => { state.groupModalToken++; state.groupModalOpen = false; state.search = null; return { ok: true, path: 'C:/downloads/Show - 05.mkv', bytes: 9 } }
    }
  })
  state.$settings.seasonal = { usenet: { provider: { host: 'news.example.com', user: 'me' } } }
  await load('downloadSelectedGroupEpisodes', state)()
  assert.deepEqual(recorded, [{ path: 'C:/downloads/Show - 05.mkv', mediaId: 7, episode: 5, size: 9 }], 'a finished file is on the Library list, and nothing after the stop is fetched')

  // Nothing of it is silent: with some queued the notice names the others and why, and with none at all it says why too.
  for (const [failing, title, description, closes] of [
    [[6], 'Queued 1 of 2 episodes from Group', 'Episode 6: parts are missing.', 1],
    [[5, 6], 'No episodes were queued', 'Episodes 5, 6: parts are missing.', 0],
    [[], 'Queued 2 episodes from Group', undefined, 1]
  ]) {
    const said = []
    let asking = 4
    Object.assign(state, {
      groupModalQueueing: false, groupModalOpen: true, groupModalToken: 1, search: { media, episode: 5 }, closed: 0, closeGroupModal () {},
      toast: { ...quiet, success: (text, o) => said.push([text, o?.description]), warning: (text, o) => said.push([text, o?.description]), error: (text, o) => said.push([text, o?.description]) },
      SEASONAL: { downloadNzbDirect: async () => (failing.includes(++asking) ? { ok: false, reason: 'incomplete' } : { ok: true, path: 'C:/downloads/x.mkv', bytes: 1 }) }
    })
    await load('downloadSelectedGroupEpisodes', state)()
    assert.deepEqual([said, state.closed], [[[title, description]], closes])
  }

  // A post in which the asked episode cannot be told is not handed to the viewer's Usenet app in its place, as one with missing parts is.
  for (const [reason, handed] of [['episode_unclear', 0], ['incomplete', 2]]) {
    let sent = 0
    Object.assign(state, {
      groupModalQueueing: false, groupModalOpen: true, groupModalToken: 1, toast: quiet, usenetAppSignIn: () => ({}),
      SEASONAL: { downloadNzbDirect: async () => ({ ok: false, reason }), enqueueNzb: async () => { sent++; return { ok: true, id: '1' } } }
    })
    state.$settings.seasonal = { usenet: { enabled: true, provider: { host: 'news.example.com', user: 'me' }, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' } }
    await load('downloadSelectedGroupEpisodes', state)()
    assert.equal(sent, handed, reason)
  }
}
console.log('usenet-callers selftest: ok')
