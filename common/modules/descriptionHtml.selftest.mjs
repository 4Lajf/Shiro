// What a show's description and the update notes may hold when they are drawn as a page (descriptionHtml.js; security audit
// 2026-11-11 row 21 and 2026-11-12): text formatting and links, no pictures, no form fields, none of the app's own styles; a
// link keeps only a web address. The list and the link rule are the app's; the cleaner that applies them needs a browser page
// and is not run here.
// Run: node --experimental-default-type=module common/modules/descriptionHtml.selftest.mjs
import assert from 'node:assert/strict'
import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink, collapseEmptyDescriptionLines } from './descriptionHtml.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

/** A stand-in for a page element, as the cleaner hands it to the link rule. */
function element (tagName, attributes = {}) {
  const held = { ...attributes }
  return {
    tagName,
    held,
    getAttribute: (name) => (name in held ? held[name] : null),
    setAttribute: (name, value) => { held[name] = String(value) },
    removeAttribute: (name) => { delete held[name] }
  }
}

ok('the allowed list holds text formatting and links: no picture, no form field, nothing that runs or loads', () => {
  for (const tag of ['img', 'picture', 'source', 'video', 'audio', 'iframe', 'object', 'embed', 'svg', 'math', 'input', 'form', 'button', 'select', 'textarea', 'script', 'style', 'link', 'meta', 'base']) {
    assert.ok(!DESCRIPTION_TAGS.includes(tag), `${tag} is not allowed`)
  }
  for (const attribute of ['src', 'srcset', 'style', 'class', 'id', 'type', 'checked', 'onclick', 'onerror', 'formaction', 'background', 'poster', 'width', 'height']) {
    assert.ok(!DESCRIPTION_ATTR.includes(attribute), `${attribute} is not allowed`)
  }
  for (const tag of ['p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'li', 'h2', 'code', 'blockquote']) assert.ok(DESCRIPTION_TAGS.includes(tag), `${tag} stays`)
  assert.deepEqual([...DESCRIPTION_ATTR].sort(), ['align', 'href', 'rel', 'target', 'title'])
})

ok('a link keeps a web address and opens outside the app; any other address is taken off it', () => {
  for (const href of ['https://example.com/page', 'http://example.com/a?b=1#c']) {
    const link = element('A', { href })
    webLinksOnly(link)
    assert.deepEqual(link.held, { href: new URL(href).href, target: '_blank', rel: 'noopener noreferrer' }, href)
  }
  for (const href of ['javascript:alert(1)', 'shiro://torrent/magnet:?xt=urn:btih:x', 'file:///C:/Windows/win.ini', 'data:text/html,<b>x</b>', 'magnet:?xt=urn:btih:x', 'ms-settings:', '', null]) {
    const link = element('a', { href, target: '_self' })
    webLinksOnly(link)
    assert.deepEqual(Object.keys(link.held), [], `${href}: no address and no target left`)
  }
  // Only links are touched.
  const bold = element('B', { title: 'x' })
  webLinksOnly(bold)
  assert.deepEqual(bold.held, { title: 'x' })
})

ok('a click is read as its link\'s web address, or as nothing', () => {
  const link = element('A', { href: 'https://example.com/' })
  assert.equal(clickedLink({ composedPath: () => [element('B'), link, element('DIV')] }), 'https://example.com/')
  assert.equal(clickedLink({ composedPath: () => [element('B'), element('DIV')] }), null, 'not on a link')
  assert.equal(clickedLink({ composedPath: () => [element('A', { href: 'javascript:alert(1)' })] }) || '', '', 'a link with no web address opens nothing')
  assert.equal(clickedLink({}), null)
})

ok('empty new lines in a synopsis collapse to a single line break while preserving single new lines', () => {
  assert.equal(collapseEmptyDescriptionLines(''), '')
  assert.equal(collapseEmptyDescriptionLines(null), '')
  assert.equal(collapseEmptyDescriptionLines('Line one.\nLine two.'), 'Line one.<br>Line two.', 'single newline preserved')
  assert.equal(collapseEmptyDescriptionLines('Line one.<br>Line two.'), 'Line one.<br>Line two.', 'single <br> preserved')
  assert.equal(collapseEmptyDescriptionLines('Para one.\n\nPara two.\n\n\n(Source: AniList)'), 'Para one.<br>Para two.<br>(Source: AniList)', 'blank lines collapse to single <br>')
  assert.equal(collapseEmptyDescriptionLines('Para one.\r\n\r\nPara two.\r\n  \t \r\nPara three.'), 'Para one.<br>Para two.<br>Para three.', 'CRLF and whitespace-only blank lines collapse')
  assert.equal(collapseEmptyDescriptionLines('A<br><br>B<br />\n<br />C<br>&nbsp;<br>D'), 'A<br>B<br>C<br>D', 'multiple <br> and &nbsp; blank lines collapse')
  assert.equal(collapseEmptyDescriptionLines('<p>First.</p>\n\n<p>Second.</p><p>&nbsp;</p><p>Third.</p>'), '<p>First.</p><p>Second.</p><p>Third.</p>', 'empty paragraphs and <br> between <p> collapse')
  assert.equal(collapseEmptyDescriptionLines('\n<br><br>Hello world.<br>\n'), 'Hello world.', 'leading and trailing breaks stripped')
  assert.equal(collapseEmptyDescriptionLines('&nbsp;<br>Hello world.<br>&nbsp;'), 'Hello world.', 'leading and trailing &nbsp; blank lines stripped')
})

console.log(`descriptionHtml selftest: ${passed} passed`)
