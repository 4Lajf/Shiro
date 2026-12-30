/**
 * Selftest for `capacitor/src/preload/webviewPolyfills.js`:
 * Simulates an older / frozen Android System WebView (Chrome ~80, e.g. Fire OS 6/7 or Android 7-9 TV)
 * where `Object.hasOwn`, `Array.prototype.at`, `String.prototype.at`, `findLast`, `findLastIndex`,
 * `toSorted`, `toReversed`, `toSpliced`, `with`, `replaceAll`, `structuredClone`,
 * `Promise.withResolvers`, `AbortSignal.timeout`, `AbortSignal.any`, and `crypto.randomUUID`
 * are missing, and verifies every polyfill behaves identically to the standard API.
 *
 * Run: node --experimental-default-type=module scripts/webview-polyfills-selftest.mjs
 */
import assert from 'node:assert/strict'
import vm from 'node:vm'
import crypto from 'node:crypto'
import { installWebViewPolyfills } from '../capacitor/src/preload/webviewPolyfills.js'

const ctx = vm.createContext({
  setTimeout,
  clearTimeout,
  AbortController,
  AbortSignal: function FakeAbortSignal () {},
  DOMException,
  crypto: {
    getRandomValues: (arr) => crypto.randomFillSync(arr)
  }
})

// Strip modern APIs inside the isolated VM realm to simulate Chromium WebView ~80.
vm.runInContext(`
  delete Object.hasOwn;
  delete Array.prototype.at;
  delete String.prototype.at;
  delete Uint8Array.prototype.at;
  delete Object.getPrototypeOf(Uint8Array.prototype).at;
  delete Array.prototype.findLast;
  delete Array.prototype.findLastIndex;
  delete Array.prototype.toSorted;
  delete Array.prototype.toReversed;
  delete Array.prototype.toSpliced;
  delete Array.prototype.with;
  delete String.prototype.replaceAll;
  delete Promise.withResolvers;
  delete globalThis.structuredClone;
`, ctx)

const realm = vm.runInContext('globalThis', ctx)
assert.equal(typeof realm.Object.hasOwn, 'undefined')
assert.equal(typeof realm.Array.prototype.at, 'undefined')
assert.equal(typeof realm.Array.prototype.findLast, 'undefined')
assert.equal(typeof realm.String.prototype.replaceAll, 'undefined')
assert.equal(typeof realm.structuredClone, 'undefined')
assert.equal(typeof realm.AbortSignal.timeout, 'undefined')
assert.equal(typeof realm.crypto.randomUUID, 'undefined')

installWebViewPolyfills(realm)

// 1. Object.hasOwn
const nullProto = vm.runInContext('Object.assign(Object.create(null), { a: 1 })', ctx)
assert.equal(realm.Object.hasOwn(nullProto, 'a'), true)
assert.equal(realm.Object.hasOwn(nullProto, 'b'), false)
assert.equal(realm.Object.hasOwn({}, 'toString'), false)

// 2. .at()
assert.equal(vm.runInContext('[10, 20, 30].at(-1)', ctx), 30)
assert.equal(vm.runInContext('[10, 20, 30].at(0)', ctx), 10)
assert.equal(vm.runInContext('[10, 20, 30].at(5)', ctx), undefined)
assert.equal(vm.runInContext('"shiro".at(-1)', ctx), 'o')
assert.equal(vm.runInContext('(new Uint8Array([4, 8, 15])).at(-1)', ctx), 15)

// 3. findLast / findLastIndex
assert.equal(vm.runInContext('[1, 2, 3, 2, 1].findLast(x => x > 1)', ctx), 2)
assert.equal(vm.runInContext('[1, 2, 3, 2, 1].findLastIndex(x => x > 1)', ctx), 3)
assert.equal(vm.runInContext('[1, 2].findLast(x => x > 9)', ctx), undefined)
assert.equal(vm.runInContext('[1, 2].findLastIndex(x => x > 9)', ctx), -1)

// 4. toSorted / toReversed / toSpliced / with (non-mutating)
assert.equal(vm.runInContext('(() => { const a = [3, 1, 2]; return JSON.stringify([a.toSorted((x,y)=>x-y), a]) })()', ctx), '[[1,2,3],[3,1,2]]')
assert.equal(vm.runInContext('(() => { const a = [1, 2, 3]; return JSON.stringify([a.toReversed(), a]) })()', ctx), '[[3,2,1],[1,2,3]]')
assert.equal(vm.runInContext('(() => { const a = [1, 2, 3]; return JSON.stringify([a.toSpliced(1, 1, 9), a]) })()', ctx), '[[1,9,3],[1,2,3]]')
assert.equal(vm.runInContext('(() => { const a = [1, 2, 3]; return JSON.stringify([a.with(-1, 9), a]) })()', ctx), '[[1,2,9],[1,2,3]]')

// 5. String.prototype.replaceAll
assert.equal(vm.runInContext('"a-b-c".replaceAll("-", " ")', ctx), 'a b c')
assert.equal(vm.runInContext('"foo1foo2".replaceAll(/foo/g, "bar")', ctx), 'bar1bar2')
assert.throws(() => vm.runInContext('"abc".replaceAll(/a/, "b")', ctx), TypeError)

// 6. structuredClone (nested, Date, RegExp, Map, Set, Uint8Array, circular)
const cloned = vm.runInContext(`
  const orig = { a: 1, d: new Date(1700000000000), r: /ab+/gi, m: new Map([['k', [1, 2]]]), s: new Set([3, 4]), b: new Uint8Array([7, 8]) };
  orig.self = orig;
  const copy = structuredClone(orig);
  orig.a = 99;
  orig.b[0] = 0;
  ({
    a: copy.a,
    dateMs: copy.d.getTime(),
    regex: copy.r.source + '/' + copy.r.flags,
    mapVal: copy.m.get('k')[1],
    setHas: copy.s.has(4),
    byte0: copy.b[0],
    circularOk: copy.self === copy && copy !== orig
  })
`, ctx)
assert.deepEqual({ ...cloned }, {
  a: 1,
  dateMs: 1700000000000,
  regex: 'ab+/gi',
  mapVal: 2,
  setHas: true,
  byte0: 7,
  circularOk: true
})

// 7. Promise.withResolvers
const wr = realm.Promise.withResolvers()
wr.resolve('ok-wr')
assert.equal(await wr.promise, 'ok-wr')

// 8. AbortSignal.timeout & AbortSignal.any
const sig = realm.AbortSignal.timeout(25)
assert.equal(sig.aborted, false)
await new Promise((resolve) => sig.addEventListener('abort', resolve, { once: true }))
assert.equal(sig.aborted, true)
assert.equal(sig.reason?.name, 'TimeoutError')

const c1 = new AbortController()
const c2 = new AbortController()
const combined = realm.AbortSignal.any([c1.signal, c2.signal])
assert.equal(combined.aborted, false)
c2.abort('manual-stop')
assert.equal(combined.aborted, true)
assert.equal(combined.reason, 'manual-stop')

// 9. crypto.randomUUID (RFC 4122 v4)
const uuid = realm.crypto.randomUUID()
assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)

console.log('webview-polyfills-selftest: ok (all 9 WebView 80+ polyfill groups verified)')
