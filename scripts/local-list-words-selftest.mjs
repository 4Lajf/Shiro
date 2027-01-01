/**
 * The signed-out list's sign-in warning and Settings card (R344, step 4; item local-list-words): exactly the item's words, the
 * warning only when signing in from signed out with a list kept on this PC (Cancel keeps you signed out, Sign in goes on), the count
 * line, the delete, and the one-line seams in the original author's ProfilesModal.svelte and AppTab.svelte.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/local-list-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The app's cache loads more of the app in its own time, and on a busy computer that is in the middle of this test.
globalThis.window.addEventListener ??= () => {}
const words = await import('../common/modules/localList/words.js')
// Plain line endings: a Windows checkout has CRLF (core.autocrlf), as in ui-kit-update-window-selftest.mjs.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// The words, exactly as the item has them (words_on_screen).
assert.equal(words.WARNING_TITLE, 'Your list on this PC')
assert.equal(words.warningText('AniList'), "While you're signed in, your AniList list is shown instead of the one kept on this PC. The list on this PC stays saved and comes back when you sign out.")
assert.equal(words.warningText('MyAnimeList'), "While you're signed in, your MyAnimeList list is shown instead of the one kept on this PC. The list on this PC stays saved and comes back when you sign out.")
assert.deepEqual([words.WARNING_GO, words.WARNING_STOP], ['Sign in', 'Cancel'])
assert.equal(words.CARD_TITLE, 'List on this PC')
assert.equal(words.CARD_TEXT, 'Shows and episodes you track while signed out are kept here.')
assert.equal(words.CARD_DELETE, 'Delete list on this PC')
assert.equal(words.CONFIRM_TEXT, "Delete the list kept on this PC? This can't be undone.")
assert.deepEqual([words.CONFIRM_GO, words.CONFIRM_STOP], ['Delete', 'Cancel'])

// The count line: every show kept, the episodes watched across them.
assert.equal(words.countLine([{ progress: 3 }, { progress: 12 }, { progress: 0 }]), '3 shows · 15 episodes watched')
assert.equal(words.countLine([]), '0 shows · 0 episodes watched')

// When the warning shows: signed out with a list kept, only.
assert.equal(words.needsWarning({ signedIn: null, kept: 2 }), true)
assert.equal(words.needsWarning({ signedIn: null, kept: 0 }), false, 'no list kept on this PC: no warning')
assert.equal(words.needsWarning({ signedIn: { token: 'x' }, kept: 2 }), false, 'adding an account while signed in: the kept list is not shown anyway')

// No list kept: the sign-in goes on at once, nothing is asked.
assert.equal(await words.askBeforeSignIn('AniList', { signedIn: null, kept: 0 }), true)
assert.equal(words.signInAsk.value, null)

// A list kept: the warning waits; Cancel keeps you signed out.
let pending = words.askBeforeSignIn('AniList', { signedIn: null, kept: 1 })
assert.deepEqual(words.signInAsk.value, { service: 'AniList' })
words.answerSignIn(false)
assert.equal(await pending, false)
assert.equal(words.signInAsk.value, null)

// Sign in goes on.
pending = words.askBeforeSignIn('MyAnimeList', { signedIn: null, kept: 1 })
assert.deepEqual(words.signInAsk.value, { service: 'MyAnimeList' })
words.answerSignIn(true)
assert.equal(await pending, true)

// A second sign-in pressed while the first warning waits: the first is a Cancel, the second is asked.
const first = words.askBeforeSignIn('AniList', { signedIn: null, kept: 1 })
const second = words.askBeforeSignIn('MyAnimeList', { signedIn: null, kept: 1 })
assert.equal(await first, false)
assert.deepEqual(words.signInAsk.value, { service: 'MyAnimeList' })
words.answerSignIn(true)
assert.equal(await second, true)

// The app's side: signed out, the ask counts the list kept here; deleting it (the card) leaves nothing to warn about.
await import('fake-indexeddb/auto')
const { localList, askBeforeSignIn } = await import('../common/modules/localList/index.js')
localList.clear()
assert.equal(await askBeforeSignIn('AniList'), true, 'nothing kept: no warning')
localList.entry({ id: 5114, status: 'CURRENT', episode: 4 })
pending = askBeforeSignIn('AniList')
assert.deepEqual(words.signInAsk.value, { service: 'AniList' })
words.answerSignIn(false)
assert.equal(await pending, false)
assert.equal(words.countLine(localList.entries()), '1 shows · 4 episodes watched')
localList.clear()
assert.equal(localList.entries().length, 0)
assert.equal(await askBeforeSignIn('AniList'), true)

// The seams in the original author's files: one line each.
const profiles = read('common/modals/ProfilesModal.svelte')
assert.match(profiles, /async function confirmAnilist\(\) \{\r?\n(?:\s*if \(SUPPORTS\.isTV\) return\r?\n)?    if \(!await askBeforeSignIn\('AniList'\)\) return\r?\n/)
assert.match(profiles, /async function confirmMAL\(\) \{\r?\n(?:\s*if \(SUPPORTS\.isTV\) return\r?\n)?    if \(!await askBeforeSignIn\('MyAnimeList'\)\) return\r?\n/)
assert.match(profiles, /\n  <LocalListSignInWarning \/>\n/)
const appTab = read('common/routes/settings/tabs/AppTab.svelte')
assert.match(appTab, /\n<LocalListCard \/>\n/, 'the card is wired into AppTab')

// The components say nothing but the words above (no literal text of their own).
for (const file of ['common/components/localList/LocalListSignInWarning.svelte', 'common/components/localList/LocalListCard.svelte']) {
  const markup = read(file).replace(/<script>[\s\S]*?<\/script>/, '').replace(/<style>[\s\S]*?<\/style>/, '')
  let text = markup
  while (/\{[^{}]*\}/.test(text)) text = text.replace(/\{[^{}]*\}/g, ' ')
  text = text.replace(/<[^>]*>/g, ' ').trim()
  assert.equal(text, '', `${file} has words of its own: ${text}`)
}

// Sending the list kept on this PC (item p5-5-80-local-list-export): the two button words, exactly; each kept show saved through the
// service's own client (stand-ins here, never a real account), AniList with its score on 100, MyAnimeList on 10 and only shows it
// knows; a refused or throwing save is a failed one and the rest go on; the list on this PC is left as it was.
const send = await import('../common/modules/localList/send.js')
assert.deepEqual(send.SEND_WORDS, { AniList: 'Send to AniList', MyAnimeList: 'Send to MyAnimeList' })
localList.clear()
localList.entry({ id: 5114, status: 'COMPLETED', episode: 64, score: 95, startedAt: { year: 2024, month: 3, day: 2 }, completedAt: { year: 2024, month: 6 } })
localList.entry({ id: 21, status: 'CURRENT', episode: 12 })
localList.entry({ id: 99999, status: 'PLANNING' })
const shows = { 5114: { id: 5114, idMal: 5114 }, 21: { id: 21, idMal: 21 }, 99999: { id: 99999, idMal: null } }
const kept = JSON.stringify(localList.entries())

const toAniList = []
let res = await send.sendList({
  entries: localList.entries(),
  service: 'AniList',
  mediaOf: (id) => shows[id],
  entryOf: () => null,
  save: async (media, v) => { toAniList.push(v); return { data: { SaveMediaListEntry: { id: v.id } } } }
})
assert.deepEqual(res, { sent: [21, 5114, 99999], failed: [] }, 'every kept show, in the order kept (by show)')
assert.deepEqual(toAniList.find((v) => v.id === 5114), { id: 5114, status: 'COMPLETED', episode: 64, repeat: 0, score: 95, startedAt: { year: 2024, month: 3, day: 2 }, completedAt: { year: 2024, month: 6, day: null } })
assert.deepEqual(toAniList.find((v) => v.id === 99999), { id: 99999, status: 'PLANNING', episode: 0, repeat: 0, score: 0 }, 'no dates kept: none sent')

const toMal = []
res = await send.sendList({
  entries: localList.entries(),
  service: 'MyAnimeList',
  mediaOf: async (id) => shows[id],
  entryOf: () => null,
  save: async (media, v) => {
    toMal.push({ idMal: media.idMal, ...v })
    if (v.id === 21) return { data: { SaveMediaListEntry: { id: 21 } }, refusedBySite: true }
    return { data: { SaveMediaListEntry: { id: v.id } } }
  }
})
assert.deepEqual(res.sent, [5114])
assert.deepEqual(res.failed.map((f) => f.mediaId), [21, 99999], 'refused by the site, and a show with no MyAnimeList id')
assert.equal(toMal.length, 2, 'the show MyAnimeList does not know is never sent')
assert.equal(toMal.find((v) => v.id === 5114).score, 10, 'MyAnimeList takes the score on 10 (9.5 rounds to 10)')

res = await send.sendList({ entries: localList.entries(), service: 'AniList', mediaOf: (id) => shows[id], entryOf: () => null, save: async (m, v) => { if (v.id === 5114) throw new Error('offline'); return null } })
assert.deepEqual(res, { sent: [], failed: [{ mediaId: 21, media: shows[21] }, { mediaId: 5114, media: shows[5114] }, { mediaId: 99999, media: shows[99999] }] })
// Right after signing in the app's own copy of a show can lack the account's entry: the account's list decides, never that copy.
const finished = { 21: { status: 'completed', score: 9, num_episodes_watched: 64 } }
const accounts = {
  MyAnimeList: { data: { MediaList: Object.entries(finished).map(([id, my_list_status]) => ({ node: { id: Number(id), my_list_status } })) } },
  AniList: { data: { MediaListCollection: { lists: [{ status: null, entries: [{ media: { id: 21, mediaListEntry: { status: 'COMPLETED', progress: 64, score: 9 } } }] }] } } }
}
for (const [service, answer] of Object.entries(accounts)) {
  const written = []
  const sendTo = (lists) => send.sendList({ entries: localList.entries(), service, mediaOf: (id) => shows[id], entryOf: send.accountEntries(lists, service), save: async (m, v) => { written.push(v.id); return { data: { SaveMediaListEntry: {} } } } })
  res = await sendTo(answer)
  assert.ok(res.sent.includes(21) && !written.includes(21), `${service}: the finished show is left as the account has it`)
  written.length = 0
  for (const unread of [null, { errors: [{ message: 'no answer' }] }, { ...answer, fromStale: true }]) {
    res = await sendTo(unread)
    assert.deepEqual([res.sent, res.failed.length, written], [[], 3, []], 'a list that could not be read: nothing is written over it')
  }
}
assert.equal(JSON.stringify(localList.entries()), kept, 'sending leaves the list on this PC as it was')

// A show the account has already: what it has stays as it is, only what it lacks is added; and one being watched is not sent as rewatched.
localList.clear()
localList.entry({ id: 21, status: 'CURRENT', episode: 8, score: 60, startedAt: { year: 2026, month: 12, day: 3 }, notes: 'local' })
const sentOver = async (service, answer, show = { id: 21, idMal: 21, episodes: 12, status: 'FINISHED' }) => {
  const written = []
  await send.sendList({ entries: localList.entries(), service, mediaOf: () => show, entryOf: send.accountEntries(answer, service), save: async (m, v) => { written.push(v); return { data: { SaveMediaListEntry: {} } } } })
  return written
}
const malAnswer = (status) => ({ data: { MediaList: [{ node: { id: 21, my_list_status: { status: 'watching', is_rewatching: false, num_episodes_watched: 5, ...status } } }] } })
const aniAnswer = (entry) => ({ data: { MediaListCollection: { lists: [{ entries: [{ media: { id: 21, mediaListEntry: { status: 'CURRENT', progress: 5, ...entry } } }] }] } } })
const bare = { id: 21, status: 'CURRENT', episode: 8, repeat: 0 }
assert.deepEqual(await sentOver('MyAnimeList', malAnswer({ score: 9, start_date: '2019-01-01', comments: 'mine' })), [bare])
assert.deepEqual(await sentOver('AniList', aniAnswer({ score: 9, scoreRaw: 87, startedAt: { year: 2019, month: null, day: null }, notes: 'mine' })), [bare])
assert.deepEqual(await sentOver('AniList', aniAnswer({ score: 0, scoreRaw: 0, startedAt: { year: null }, notes: null })), [{ ...bare, score: 60, startedAt: { year: 2026, month: 12, day: 3 }, notes: 'local' }])
assert.equal('notes' in (await sentOver('MyAnimeList', malAnswer({ score: 0 })))[0], false, 'a note that was not read is not written over')
// The account is as far or further: its progress stays, and a rating, date or note it lacks is still sent. It was counted as sent and lost.
const sendOne = async (service, answer, readEntry) => {
  const written = []
  const { sent, failed } = await send.sendList({ entries: localList.entries(), service, mediaOf: () => ({ id: 21, idMal: 21, episodes: 12, status: 'FINISHED' }), entryOf: send.accountEntries(answer, service), readEntry, save: async (m, v) => { written.push(v); return { data: { SaveMediaListEntry: {} } } } })
  return { written, sent: sent.length, failed: failed.length }
}
const lacking = { id: 21, score: 60, startedAt: { year: 2026, month: 12, day: 3 }, notes: 'local' }
const done = { status: 'COMPLETED', progress: 12, score: 0, scoreRaw: 0, startedAt: null, completedAt: null }
const reads = (entry) => async () => ({ known: true, entry })
assert.deepEqual(await sendOne('AniList', aniAnswer(done), reads({ ...done, notes: null })), { written: [lacking], sent: 1, failed: 0 })
assert.deepEqual(await sendOne('MyAnimeList', malAnswer({ status: 'completed', num_episodes_watched: 12, score: 0 }), reads({ ...done })), { written: [{ ...lacking, score: 6 }], sent: 1, failed: 0 })
const own = { ...done, score: 9, scoreRaw: 87, startedAt: { year: 2019, month: null, day: null }, notes: 'mine' }
assert.deepEqual(await sendOne('AniList', aniAnswer({ ...own, notes: undefined }), reads(own)), { written: [], sent: 1, failed: 0 }, 'what the account has is never written over')
assert.deepEqual(await sendOne('AniList', aniAnswer({ ...own, notes: undefined }), async () => ({ known: false, entry: null })), { written: [], sent: 0, failed: 1 }, 'a note nobody could ask about is not counted as sent')
localList.entry({ id: 21, status: 'CURRENT', episode: 12 })
assert.deepEqual((await sentOver('MyAnimeList', malAnswer({}))).map((v) => [v.status, v.repeat]), [['COMPLETED', 0]], 'no rewatch that never happened')
assert.deepEqual((await sentOver('MyAnimeList', malAnswer({ is_rewatching: true }))).map((v) => [v.status, v.repeat]), [['COMPLETED', 1]])
localList.clear()

// The card: a send button only for the account signed in now, with the words above; none signed out.
const card = read('common/components/localList/LocalListCard.svelte')
assert.match(card, /const service = Helper\.isAniAuth\(\) \? 'AniList' : Helper\.isMalAuth\(\) \? 'MyAnimeList' : null/)
assert.match(card, /\{#if service\}\n\s*<button[^>]*disabled=\{sending\} use:click=\{send\}><span class='text-truncate'>\{SEND_WORDS\[service\]\}<\/span><\/button>\n\s*\{\/if\}/)
assert.match(card, /service === 'AniList' \? anilistClient\.entry\(variables\) : malClient\.malEntry\(media, variables\)/)

// An exported file: said to be there once it is. The page, the main process's part and a save window, without Electron.
{
  const { exportFile, FILE_SAVED } = await import('../common/modules/exportFile.js')
  const { tellSavedFiles } = await import('../electron/src/main/savedFiles.js')
  const { EventEmitter } = await import('node:events')
  const keep = { window: globalThis.window, document: globalThis.document }
  const page = new EventTarget()
  const session = new EventEmitter()
  const contents = { session, isDestroyed: () => false, executeJavaScript: async (code) => new Function('window', 'CustomEvent', code)(page, CustomEvent) }
  tellSavedFiles(contents)
  let item
  globalThis.window = page
  globalThis.document = { createElement: () => ({ click () {
    item = Object.assign(new EventEmitter(), { getURL: () => this.href, getSavePath: () => 'D:\\Lists\\list.xml', cancel () { this.emit('done', {}, 'cancelled') } })
    session.emit('will-download', {}, item, contents)
  } }) }
  const ask = () => {
    const state = { end: null }
    state.done = exportFile({ filename: 'list.xml', text: '<a/>', mime: 'application/xml' }).then((end) => { state.end = end }, () => { state.end = 'failed' })
    return state
  }
  try {
    const saved = ask()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(saved.end, null, 'nothing is said while the save window is open')
    page.dispatchEvent(new CustomEvent(FILE_SAVED, { detail: { url: 'blob:another', state: 'completed' } }))
    item.emit('done', {}, 'completed')
    await saved.done
    assert.deepEqual(saved.end, { isSaved: true, location: 'D:\\Lists\\list.xml' })
    const closed = ask()
    item.emit('done', {}, 'cancelled')
    await closed.done
    assert.deepEqual(closed.end, { isSaved: false, location: '' }, 'the save window was closed')
    const full = ask()
    item.emit('updated', {}, 'interrupted')
    await full.done
    assert.equal(full.end, 'failed', 'a full disk is a failure, not a closed window')
  } finally { Object.assign(globalThis, keep) }
}

console.log('local-list-words selftest: ok')
process.exit(0) // the app's cache starts its own timers (cache.js), as in local-list-wiring-selftest.mjs
