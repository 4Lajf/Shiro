// The subtitle renderer's fallback fonts are handed over as full addresses beside the app's page (subtitleFonts.js), so the
// worker that fetches them asks for the same file whatever its own base is.
// Run: node --experimental-default-type=module common/modules/subtitleFonts.selftest.mjs
import assert from 'node:assert/strict'
import { fallbackFonts } from './subtitleFonts.js'

const pages = [
  ['file:///D:/Apps/Shiru/resources/app.asar/build/app.html', 'file:///D:/Apps/Shiru/resources/app.asar/build/'],
  ['file:///home/viewer/app/electron/build/app.html', 'file:///home/viewer/app/electron/build/'],
  ['http://localhost:5000/app.html', 'http://localhost:5000/'],
  ['https://localhost/', 'https://localhost/'],
  ['https://localhost/index.html?x=1#/settings', 'https://localhost/']
]
// What a worker does with an address it is given: reads it against its own base. These are bases a worker has had.
const workerBases = ['file:///D:/', 'blob:file:///2f1c0a52-0d7e-4c1e-9b0a-0d2a6b1f7f10', 'file:///D:/Apps/Shiru/resources/app.asar/build/93a7fa81b6182f847636.js', 'https://localhost/assets/worker.js']
for (const [page, folder] of pages) {
  const fonts = fallbackFonts(page)
  assert.deepEqual(Object.keys(fonts), ['roboto medium', 'noto sans cjk regular'])
  assert.equal(fonts['roboto medium'], folder + 'Roboto.ttf', page)
  assert.equal(fonts['noto sans cjk regular'], folder + 'NotoSansCJK.otf', page)
  for (const base of workerBases) for (const font of Object.values(fonts)) assert.equal(new URL(font, base).href, font, `the same file for a worker based at ${base}`)
}
// What it was: read against the drive's root, the address the look saw the worker ask for.
assert.equal(new URL('./Roboto.ttf', 'file:///D:/').href, 'file:///D:/Roboto.ttf')
// No page address at all (a test without a window): the old relative form, and nothing thrown.
assert.deepEqual(fallbackFonts(''), { 'roboto medium': './Roboto.ttf', 'noto sans cjk regular': './NotoSansCJK.otf' })
console.log('subtitleFonts selftest: ok')
