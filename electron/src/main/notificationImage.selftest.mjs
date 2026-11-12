// A notification's picture is kept under a name the app makes, never one built from the picture's address (security audit
// 2026-11-12: the last part of the address and the id were joined into a path, and a backslash is a folder separator on Windows).
// Run: node --experimental-default-type=module electron/src/main/notificationImage.selftest.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { notificationImageName } from './notificationImage.js'

const dir = path.win32.resolve('C:\\Users\\viewer\\AppData\\Roaming\\Shiru\\Cache\\Image_Data')
const cases = [
  ['https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21-abc.jpg', 21],
  ['https://img.example/a/..\\..\\..\\Startup\\run.png', 5],
  ['https://img.example/a/..%5C..%5Cx.png', '..\\..\\id'],
  ['https://img.example/a/x.png?name=..\\..\\y.exe', 7],
  ['https://img.example/a/setup.exe', 8],
  ['https://img.example/a/CON', 9],
  ['https://img.example/a/pic.JPEG#frag', 10],
  ['', ''],
  [null, undefined],
  ['https://img.example/' + 'a'.repeat(5000) + '.webp', 11]
]
for (const [url, id] of cases) {
  const name = notificationImageName(id, url)
  assert.match(name, /^[0-9a-f]{32}\.(png|jpg|jpeg|webp|gif|bmp)$/, `${url}: ${name}`)
  // Joined as Windows joins it, the file lies right inside the picture folder.
  assert.equal(path.win32.dirname(path.win32.join(dir, name)), dir, String(url))
}
// The hazard, as the name was built before: the same address left the folder.
const before = (id, url) => { const last = url.split('/').pop(); return `${last.replace(/\.[^/.]+$/, '')}_${id}.${last.split('.').pop()}` }
assert.notEqual(path.win32.dirname(path.win32.join(dir, before(5, cases[1][0]))), dir, 'the old name left the picture folder')
// The same picture for the same notification has the same name (it is found again); another id or address has another.
assert.equal(notificationImageName(21, cases[0][0]), notificationImageName(21, cases[0][0]))
assert.notEqual(notificationImageName(21, cases[0][0]), notificationImageName(22, cases[0][0]))
assert.notEqual(notificationImageName(21, cases[0][0]), notificationImageName(21, cases[0][0] + '?v=2'))
// Its ending is kept when it is a picture's, so the system shows it as one.
assert.ok(notificationImageName(1, 'https://x.example/a.JPG').endsWith('.jpg'))
assert.ok(notificationImageName(1, 'https://x.example/a.exe').endsWith('.png'))
console.log('notificationImage selftest: ok')
