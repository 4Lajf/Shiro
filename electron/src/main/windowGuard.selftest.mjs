/**
 * A clicked link never takes over an app window (security audit 2026-11-11, second pass, row 21). Runs the real guard, opener and
 * description rules against a stand-in window and shell:
 *   node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module electron/src/main/windowGuard.selftest.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { dnsTemplate, guardAppWindow, makeOpener } from './windowGuard.js'
import { webAddress, samePage } from '@/modules/outsideLinks.js'
import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink } from '@/modules/descriptionHtml.js'

let checks = 0
const ok = (name, fn) => Promise.resolve(fn()).then(() => { checks++; console.log(`  ok  ${name}`) })

/** A window's contents as the guard uses them: a current page, the two navigation events and the new-window handler. */
function fakeWindow (url) {
  const contents = new EventEmitter()
  contents.getURL = () => url
  contents.setWindowOpenHandler = (handler) => { contents.windowOpen = handler }
  return contents
}
/** Sends a navigation event the way Electron does; returns whether the guard stopped it. */
function navigate (contents, type, url, { mainFrame = true } = {}) {
  let stopped = false
  contents.emit(type, { url, isMainFrame: mainFrame, preventDefault: () => { stopped = true } }, url, false, mainFrame)
  return stopped
}
function fakeShell () {
  const opened = []
  return { opened, openExternal: async (url) => { opened.push(url) } }
}

const APP_PAGE = 'file:///C:/Program%20Files/Shiro/resources/app.asar/build/app.html'
const NOT_WEB = [
  'file:///C:/Windows/System32/calc.exe', 'C:\\Windows\\System32\\calc.exe', '\\\\evil.example\\share\\run.exe', 'javascript:alert(1)',
  'ms-msdt:/id PCWDiagnostic', 'shiro://update/', 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', 'data:text/html,<script>1</script>',
  'smb://evil.example/share', 'http://', '', null, undefined, 42, { href: 'https://example.com' }
]

await ok('the opener hands only web addresses to the system', async () => {
  const shell = fakeShell()
  const open = makeOpener(shell)
  assert.equal(await open('https://anilist.co/anime/1'), true)
  assert.equal(await open(' http://example.com/a?b=c#d '), true)
  for (const uri of NOT_WEB) assert.equal(await open(uri), false, `refused: ${String(uri)}`)
  assert.deepEqual(shell.opened, ['https://anilist.co/anime/1', 'http://example.com/a?b=c#d'])
})

await ok('a notification button may also carry the app\'s own link, and nothing more', async () => {
  const shell = fakeShell()
  const open = makeOpener(shell, { appLinks: true })
  assert.equal(await open('shiro://anime/21'), true)
  assert.equal(await open('https://example.com/'), true)
  assert.equal(await open('file:///C:/Windows/System32/calc.exe'), false)
  assert.equal(await open('shiro-evil://anime/21'), false)
  assert.deepEqual(shell.opened, ['shiro://anime/21', 'https://example.com/'])
})

await ok('a failing system call is an answer, not a crash', async () => {
  const open = makeOpener({ openExternal: async () => { throw new Error('no browser') } })
  assert.equal(await open('https://example.com/'), false)
})

await ok('a link clicked in the main window never loads there; a web link goes to the system browser', () => {
  const contents = fakeWindow(APP_PAGE)
  const opened = []
  guardAppWindow(contents, (uri) => opened.push(uri))
  assert.equal(navigate(contents, 'will-navigate', 'https://evil.example/takeover.html'), true, 'a web page is stopped')
  assert.equal(navigate(contents, 'will-navigate', 'file:///C:/Users/me/Downloads/page.html'), true, 'another local page is stopped')
  assert.equal(navigate(contents, 'will-navigate', 'file:///C:/Program%20Files/Shiro/resources/app.asar/build/background.html'), true, 'another page of the app is stopped')
  assert.equal(navigate(contents, 'will-redirect', 'https://evil.example/redirected'), true, 'a redirect elsewhere is stopped')
  assert.deepEqual(opened, ['https://evil.example/takeover.html', 'file:///C:/Users/me/Downloads/page.html', 'file:///C:/Program%20Files/Shiro/resources/app.asar/build/background.html', 'https://evil.example/redirected'],
    'each stopped address is offered to the checked opener, which opens only the web ones')
})

await ok('with the real opener behind the guard, only the web link reaches the system', async () => {
  const contents = fakeWindow(APP_PAGE)
  const shell = fakeShell()
  guardAppWindow(contents, makeOpener(shell))
  navigate(contents, 'will-navigate', 'file:///C:/Users/me/Downloads/page.html')
  navigate(contents, 'will-navigate', 'https://anilist.co/anime/1')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(shell.opened, ['https://anilist.co/anime/1'])
})

await ok('the app reloading its own page goes through', () => {
  const contents = fakeWindow(APP_PAGE)
  const opened = []
  guardAppWindow(contents, (uri) => opened.push(uri))
  assert.equal(navigate(contents, 'will-navigate', APP_PAGE), false)
  assert.equal(navigate(contents, 'will-navigate', `${APP_PAGE}#skipAlLogin`), false)
  const dev = fakeWindow('http://localhost:5000/app.html')
  guardAppWindow(dev, (uri) => opened.push(uri))
  assert.equal(navigate(dev, 'will-navigate', 'http://localhost:5000/app.html?x=1'), false)
  assert.equal(navigate(dev, 'will-navigate', 'http://localhost:5001/app.html'), true, 'another port is another page')
  assert.deepEqual(opened, ['http://localhost:5001/app.html'])
})

await ok('a frame inside the page (a trailer) is left alone', () => {
  const contents = fakeWindow(APP_PAGE)
  const opened = []
  guardAppWindow(contents, (uri) => opened.push(uri))
  assert.equal(navigate(contents, 'will-redirect', 'https://www.youtube-nocookie.com/embed/x', { mainFrame: false }), false)
  assert.deepEqual(opened, [])
})

await ok('no new window is ever opened; a web link asked for in a new window goes to the system browser', () => {
  const contents = fakeWindow(APP_PAGE)
  const opened = []
  guardAppWindow(contents, (uri) => opened.push(uri))
  assert.deepEqual(contents.windowOpen({ url: 'https://nyaa.si/view/1' }), { action: 'deny' })
  assert.deepEqual(contents.windowOpen({ url: 'file:///C:/x.html' }), { action: 'deny' })
  assert.deepEqual(opened, ['https://nyaa.si/view/1', 'file:///C:/x.html'])
})

await ok('the hidden engine window: nothing opens and nothing leaves its page', () => {
  const contents = fakeWindow('file:///C:/Program%20Files/Shiro/resources/app.asar/build/background.html')
  guardAppWindow(contents)
  assert.equal(navigate(contents, 'will-navigate', 'https://evil.example/'), true)
  assert.equal(navigate(contents, 'will-navigate', 'file:///C:/Program%20Files/Shiro/resources/app.asar/build/background.html'), false)
  assert.deepEqual(contents.windowOpen({ url: 'https://evil.example/' }), { action: 'deny' })
})

await ok('a secure DNS address keeps its template part; anything but https is none', () => {
  assert.equal(dnsTemplate(' https://dns.example/dns-query{?dns} '), 'https://dns.example/dns-query{?dns}')
  assert.equal(dnsTemplate('https://dns.example/dns-query'), 'https://dns.example/dns-query')
  assert.equal(dnsTemplate('http://dns.example/dns-query{?dns}'), '')
  assert.equal(dnsTemplate('dns.example'), '')
  assert.ok(!/\s/.test(dnsTemplate('https://dns.example/a https://other.example/{?dns}')), 'one address, not two')
})

await ok('same page means same file or same address, whatever follows # or ?', () => {
  assert.equal(samePage('file:///C:/a/app.html#x', 'file:///C:/a/app.html'), true)
  assert.equal(samePage('file:///C:/a/other.html', 'file:///C:/a/app.html'), false)
  assert.equal(samePage('https://evil.example/app.html', 'file:///C:/a/app.html'), false)
  assert.equal(samePage('https://evil.example/', ''), false, 'a window with no page yet allows nothing')
  assert.equal(samePage(undefined, undefined), false)
  assert.equal(webAddress('HTTPS://Example.com/a'), 'https://example.com/a')
})

/** An element as the cleaner hands it to the link rule. */
function fakeElement (tagName, attributes) {
  const attrs = new Map(Object.entries(attributes))
  return { tagName, attrs, getAttribute: (name) => attrs.get(name) ?? null, setAttribute: (name, value) => attrs.set(name, value), removeAttribute: (name) => attrs.delete(name) }
}

await ok('a description link keeps only a web address and opens outside the app', () => {
  const web = fakeElement('A', { href: 'https://anilist.co/anime/1' })
  webLinksOnly(web)
  assert.deepEqual(Object.fromEntries(web.attrs), { href: 'https://anilist.co/anime/1', target: '_blank', rel: 'noopener noreferrer' })
  for (const href of ['file:///C:/Windows/System32/calc.exe', '/relative/page.html', 'javascript:alert(1)', 'shiro://update/', 'magnet:?xt=urn:btih:abc', '#top']) {
    const link = fakeElement('a', { href, target: '_self' })
    webLinksOnly(link)
    assert.deepEqual(Object.fromEntries(link.attrs), {}, `no address is left for ${href}`)
  }
  const other = fakeElement('B', { href: 'https://example.com' })
  webLinksOnly(other)
  assert.deepEqual(Object.fromEntries(other.attrs), { href: 'https://example.com' }, 'only links are touched')
})

await ok('a description holds no picture, no form field and none of the app\'s styles', () => {
  for (const tag of ['img', 'input', 'iframe', 'script', 'style', 'form', 'object', 'embed', 'video', 'svg', 'button']) assert.ok(!DESCRIPTION_TAGS.includes(tag), `${tag} is not allowed`)
  for (const attr of ['src', 'class', 'id', 'style', 'type', 'checked', 'onclick', 'srcset', 'action']) assert.ok(!DESCRIPTION_ATTR.includes(attr), `${attr} is not allowed`)
  // What real descriptions use (1,008 read from AniList on 2026-11-11) still shows.
  for (const tag of ['br', 'i', 'b', 'em', 'a']) assert.ok(DESCRIPTION_TAGS.includes(tag), `${tag} stays`)
  assert.ok(DESCRIPTION_ATTR.includes('href'))
})

await ok('a click in the description: a link is taken out of the window\'s hands, other clicks are left alone', () => {
  const span = { tagName: 'I' }
  const anchor = fakeElement('A', { href: 'https://myanimelist.net/anime/1' })
  assert.equal(clickedLink({ composedPath: () => [span, anchor, { tagName: 'DIV' }] }), 'https://myanimelist.net/anime/1')
  assert.equal(clickedLink({ composedPath: () => [fakeElement('A', { href: 'file:///C:/x.html' })] }), '', 'a link without a web address opens nothing')
  assert.equal(clickedLink({ composedPath: () => [fakeElement('A', {})] }), '')
  assert.equal(clickedLink({ composedPath: () => [span, { tagName: 'DIV' }] }), null)
  assert.equal(clickedLink({}), null)
})

console.log(`windowGuard selftest: ${checks} checks passed`)
