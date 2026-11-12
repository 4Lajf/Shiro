// What a show's description and the update notes may hold when they are drawn as a page (descriptionHtml.js; security audit
// 2026-11-11 row 21 and 2026-11-12): text formatting and links, no pictures, no form fields, none of the app's own styles; a
// link keeps only a web address. The list and the link rule are the app's; the cleaner that applies them needs a browser page
// and is not run here.
// Run: node --experimental-default-type=module common/modules/descriptionHtml.selftest.mjs
import assert from 'node:assert/strict'
import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly, clickedLink } from './descriptionHtml.js'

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
  for (const href of ['javascript:alert(1)', 'shiru://torrent/magnet:?xt=urn:btih:x', 'file:///C:/Windows/win.ini', 'data:text/html,<b>x</b>', 'magnet:?xt=urn:btih:x', 'ms-settings:', '', null]) {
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

console.log(`descriptionHtml selftest: ${passed} passed`)
