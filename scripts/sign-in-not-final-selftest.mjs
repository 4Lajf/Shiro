// A sign-in is marked "sign in again" only on the site's own refusal, a mark gets one more look, and a failed list read is not an
// empty list (common/modules/providers/signInVerdict.js; owner 2026-11-11: "doing anything as final is scary maybe we should likmit
// those cases to minimum, across the whole app?"). Before: the app being offline when the MyAnimeList refresh came due marked the
// sign-in expired for good.
// Run: node --experimental-default-type=module scripts/sign-in-not-final-selftest.mjs
import assert from 'node:assert/strict'
import {
  malRefreshVerdict, aniListSignInVerdict, askAniListWhoIsSignedIn, isMalListPage, hasMalList, createAskAgain, createSecondLook,
  MAL_REFRESH_RETRY_MS, ANILIST_ASK_RETRY_MS
} from '../common/modules/providers/signInVerdict.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
/** What networking.js hands back for an outside request while the app is offline. */
const OFFLINE = { message: 'failed to fetch: client is offline' }

// 1. MyAnimeList refresh: only its own refusal, or no refresh token at all, is "expired".
assert.equal(malRefreshVerdict({ refresh: 'r', response: { ok: true, status: 200 } }), 'ok')
assert.equal(malRefreshVerdict({ refresh: 'r', response: OFFLINE }), 'later', 'offline is no answer about the sign-in')
assert.equal(malRefreshVerdict({ refresh: 'r', response: undefined }), 'later', 'no answer at all')
for (const status of [403, 408, 429, 500, 502, 503, 504]) {
  assert.equal(malRefreshVerdict({ refresh: 'r', response: { ok: false, status } }), 'later', `status ${status} is tried again`)
}
assert.equal(malRefreshVerdict({ refresh: 'r', response: { ok: false, status: 400 } }), 'expired', 'MyAnimeList refused the refresh token')
assert.equal(malRefreshVerdict({ refresh: 'r', response: { ok: false, status: 401 } }), 'expired')
assert.equal(malRefreshVerdict({ refresh: '', response: undefined }), 'expired', 'nothing to refresh with: only signing in again helps')
assert.equal(malRefreshVerdict({ refresh: null }), 'expired')

// 2. "Asked a moment ago": a minute's pause per sign-in, lifted by an answer, and never for good.
{
  let t = 5_000
  const again = createAskAgain({ pauseMs: MAL_REFRESH_RETRY_MS, now: () => t })
  assert.equal(again.waiting('a'), false)
  again.noAnswer('a')
  assert.equal(again.waiting('a'), true)
  assert.equal(again.waiting('b'), false, 'another sign-in is not held')
  t += MAL_REFRESH_RETRY_MS - 1
  assert.equal(again.waiting('a'), true)
  t += 1
  assert.equal(again.waiting('a'), false, 'asked again once the pause is over')
  again.noAnswer('a')
  again.answered('a')
  assert.equal(again.waiting('a'), false, 'an answer lifts the pause')
}

// 3. AniList's answer to "who is signed in".
assert.equal(aniListSignInVerdict({ status: 200, json: { data: { Viewer: { id: 7 } } } }), 'ok')
assert.equal(aniListSignInVerdict({ status: 400, json: { data: null, errors: [{ message: 'Invalid token', status: 400 }] } }), 'refused')
assert.equal(aniListSignInVerdict({ status: 401, json: null }), 'refused')
assert.equal(aniListSignInVerdict({ status: 429, json: { errors: [{ message: 'Too Many Requests.' }] } }), 'unknown')
assert.equal(aniListSignInVerdict({ status: 500, json: null }), 'unknown')
assert.equal(aniListSignInVerdict({ status: null, json: null }), 'unknown', 'offline')
assert.equal(aniListSignInVerdict({ status: 400, json: { errors: [{ message: 'Syntax Error' }] } }), 'unknown', 'a 400 that is not about the token')
assert.equal(aniListSignInVerdict({ status: 200, json: { data: { Viewer: null } } }), 'unknown')

// 4. The ask itself: the token goes in the header as the client sends it; an offline stand-in is 'unknown', never a refusal.
{
  const calls = []
  const ok = await askAniListWhoIsSignedIn('tok', async (url, init) => { calls.push([url, init]); return { status: 200, json: async () => ({ data: { Viewer: { id: 1 } } }) } })
  assert.equal(ok, 'ok')
  assert.equal(calls[0][0], 'https://graphql.anilist.co')
  assert.equal(calls[0][1].headers.Authorization, 'tok')
  assert.match(calls[0][1].body, /Viewer/)
  assert.equal(await askAniListWhoIsSignedIn('tok', async () => OFFLINE), 'unknown')
  assert.equal(await askAniListWhoIsSignedIn('tok', async () => ({ status: 400, json: async () => ({ errors: [{ message: 'Invalid token' }] }) })), 'refused')
  assert.equal(await askAniListWhoIsSignedIn('tok', async () => ({ status: 502, json: async () => { throw new Error('not json') } })), 'unknown')
}

// 5. One more look at a sign-in: shared while it runs, repeated after a pause while there is no answer, acted on once.
{
  let t = 0
  const asked = []
  const answers = ['unknown', new Error('network'), 'ok']
  const okFor = []
  const refusedFor = []
  const look = createSecondLook({
    now: () => t,
    ask: async (token) => { asked.push(token); const a = answers[asked.length - 1]; if (a instanceof Error) throw a; return a },
    onOk: (token) => okFor.push(token),
    onRefused: (token) => refusedFor.push(token)
  })
  const [a, b] = await Promise.all([look.look('tok'), look.look('tok')])
  assert.deepEqual([a, b], ['unknown', 'unknown'])
  assert.equal(asked.length, 1, 'two callers at once: one ask')
  assert.equal(await look.look('tok'), 'waiting', 'no answer: not asked again at once')
  assert.equal(asked.length, 1)
  t += ANILIST_ASK_RETRY_MS
  assert.equal(await look.look('tok'), 'unknown', 'a request that failed is no answer either')
  assert.equal(asked.length, 2)
  t += ANILIST_ASK_RETRY_MS
  assert.equal(await look.look('tok'), 'ok')
  assert.deepEqual(okFor, ['tok'], 'the sign-in works: acted on once')
  assert.equal(await look.look('tok'), 'settled')
  assert.equal(asked.length, 3, 'a settled sign-in is not asked about again in this session')
  assert.deepEqual(refusedFor, [])
  assert.equal(await look.look(''), 'settled', 'no token: nothing to ask')
}
{
  const refusedFor = []
  const look = createSecondLook({ ask: async () => 'refused', onOk: () => assert.fail('not ok'), onRefused: (token) => refusedFor.push(token) })
  assert.equal(await look.look('gone'), 'refused')
  await tick()
  assert.deepEqual(refusedFor, ['gone'], "AniList's own refusal marks it")
  assert.equal(await look.look('gone'), 'settled')
}

// 6. MyAnimeList's list: an empty page is a list, a failed read is not.
assert.equal(isMalListPage({ data: [], paging: {} }), true, 'a viewer with no shows has a list')
assert.equal(isMalListPage({ data: [{ node: { id: 1 } }] }), true)
assert.equal(isMalListPage({}), false, 'what a request without a usable sign-in answers')
assert.equal(isMalListPage(null), false)
assert.equal(isMalListPage(OFFLINE), false)
assert.equal(isMalListPage({ error: 'invalid_token', message: 'token expired' }), false)
assert.equal(hasMalList({ data: { MediaList: [] } }), true)
assert.equal(hasMalList({ errors: [{ message: 'Failed to load your anime list.' }] }), false, 'a failed read never replaces the list the app has')
assert.equal(hasMalList(undefined), false)

console.log('sign-in-not-final-selftest: ok (when a sign-in is marked, the second look, and a failed list read)')
