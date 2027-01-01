import assert from 'node:assert/strict'
import http from 'node:http'
import { serverSubtitles, serverAudio, localAudio, audioToAdd, readServerSubtitle } from './sideFiles.js'

const AUDIO = 'http://pc:1/remote/v1/stream/abc/audio/2'

// What a server lists: by address with the video's sign-in, by path once it is saved here, and nothing without either.
const file = {
  headers: { Authorization: 'v' },
  remoteSubtitles: [{ url: 'http://pc:1/a.ass', name: 'A' }, { path: '/saved/b.ass' }, {}, null],
  remoteAudioTracks: [{ url: AUDIO, name: 'Dub', lang: 'pl' }, { url: 'http://nas/x.mka', headers: { Authorization: 'own' } }, { path: '/saved/c.mka' }, null]
}
assert.deepEqual(serverSubtitles(file), [{ url: 'http://pc:1/a.ass', headers: file.headers, name: 'A' }, { path: '/saved/b.ass', name: 'Subtitle.ass' }])
assert.deepEqual([serverSubtitles(null), serverAudio({})], [[], []])
const audio = serverAudio(file)
assert.deepEqual(audio[0], { url: AUDIO, headers: file.headers, name: 'Dub', label: 'Dub', language: 'pl' })
assert.deepEqual(audio.slice(1).map(({ url, path, headers }) => url ? [url, headers.Authorization] : path), [['http://nas/x.mka', 'own'], '/saved/c.mka'])

// A converted video starts later, and so does the audio its server cuts for it. Audio of another server is played from its own start.
assert.deepEqual(serverAudio(file, 90.7).map(({ url }) => url), [`${AUDIO}?start=90`, 'http://nas/x.mka', undefined])

// One file found twice is added once, and stays the one that was asked for.
const twice = audioToAdd([localAudio({ path: 'D:\\A\\1.pol.m4a', language: 'pl' }), localAudio({ path: 'd:\\a\\1.POL.m4a', label: 'Polish' }, 'D:\\a\\1.pol.m4a'), { name: 'no place' }])
assert.deepEqual([...twice.values()].map(({ language, select }) => [language, select]), [['pl', true]])

// Asked for without saying which: the viewer's language, else the first. Not asked for: none.
const two = () => [localAudio({ path: '/1', language: 'eng' }), localAudio({ path: '/2', language: 'pol' })]
const on = (o) => [...audioToAdd(two(), o).values()].filter(({ select }) => select).map(({ path }) => path)
assert.deepEqual([on({ picksOne: true, language: 'pl' }), on({ picksOne: true, language: 'de' }), on({ picksOne: true }), on({ language: 'pl' })], [['/2'], ['/1'], ['/1'], []])
assert.equal(audioToAdd([], { picksOne: true }).size, 0)

// A subtitle is read from its server, and by the app's own way when the page may not.
const server = http.createServer((req, res) => {
  if (req.url === '/missing') { res.statusCode = 404; return res.end('no') }
  if (req.url === '/huge') { res.setHeader('content-length', 16 * 1024 * 1024); return res.end() }
  res.end(req.headers.authorization === 'v' ? 'Zażółć' : 'refused')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const never = () => { throw new Error('asked the other way') }
assert.equal(await readServerSubtitle({ url: `${base}/ok`, headers: { Authorization: 'v' } }, never), 'Zażółć')
assert.equal(await readServerSubtitle({ url: `${base}/missing` }, never), '')
assert.equal(await readServerSubtitle({ url: `${base}/huge` }, never), '')
server.closeAllConnections()
await new Promise((resolve) => server.close(resolve))
const gone = { url: `${base}/ok` }
assert.equal(await readServerSubtitle(gone, async () => ({ ok: true, base64: Buffer.from('Zażółć').toString('base64') })), 'Zażółć')
assert.equal(await readServerSubtitle(gone, async () => ({ ok: true, text: 'plain' })), 'plain')
assert.equal(await readServerSubtitle(gone, async () => { throw new Error('offline') }), '')

console.log('sideFiles selftest passed')
