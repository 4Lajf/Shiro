/**
 * The signed-out list's sign-in warning and Settings card (R344, step 4; item local-list-words): exactly the item's words, the
 * warning only when signing in from signed out with a list kept on this PC (Cancel keeps you signed out, Sign in goes on), the count
 * line, the delete, and the one-line seams in the original author's ProfilesModal.svelte and AppTab.svelte.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/local-list-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const words = await import('../common/modules/localList/words.js')
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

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
assert.match(profiles, /async function confirmAnilist\(\) \{\n    if \(!await askBeforeSignIn\('AniList'\)\) return\n/)
assert.match(profiles, /async function confirmMAL\(\) \{\n    if \(!await askBeforeSignIn\('MyAnimeList'\)\) return\n/)
assert.match(profiles, /\n  <LocalListSignInWarning \/>\n/)
const appTab = read('common/routes/settings/tabs/AppTab.svelte')
assert.match(appTab, /<\/SettingCard>\n\n<LocalListCard \/>\n/, 'the card beside the list settings')

// The components say nothing but the words above (no literal text of their own).
for (const file of ['common/components/localList/LocalListSignInWarning.svelte', 'common/components/localList/LocalListCard.svelte']) {
  const markup = read(file).replace(/<script>[\s\S]*?<\/script>/, '').replace(/<style>[\s\S]*?<\/style>/, '')
  let text = markup
  while (/\{[^{}]*\}/.test(text)) text = text.replace(/\{[^{}]*\}/g, ' ')
  text = text.replace(/<[^>]*>/g, ' ').trim()
  assert.equal(text, '', `${file} has words of its own: ${text}`)
}

console.log('local-list-words selftest: ok')
process.exit(0) // the app's cache starts its own timers (cache.js), as in local-list-wiring-selftest.mjs
