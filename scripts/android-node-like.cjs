// Loaded before a script (node --require): makes this Node like the one in the Android app, which is built without ICU
// (`v8_enable_i18n_support: 0`). There \p{...} is no part of a RegExp, there is no Intl, and TextDecoder knows only UTF-8 and UTF-16.
const Plain = globalThis.RegExp
const refuse = (source, flags) => { if (/[uv]/.test(String(flags ?? '')) && /\\[pP]\{/.test(String(source?.source ?? source))) throw new SyntaxError(`Invalid regular expression: /${source}/${flags}: Invalid property name`) }
globalThis.RegExp = new Proxy(Plain, {
  construct (target, args, self) { refuse(args[0], args[1] ?? args[0]?.flags); return Reflect.construct(target, args, self) },
  apply (target, self, args) { refuse(args[0], args[1] ?? args[0]?.flags); return Reflect.apply(target, self, args) }
})
delete globalThis.Intl
String.prototype.normalize = function () { return String(this) } // eslint-disable-line no-extend-native
const Decoder = globalThis.TextDecoder
globalThis.TextDecoder = class extends Decoder {
  constructor (label = 'utf-8', options) {
    if (!/^(?:utf-?8|unicode-1-1-utf-8|utf-?16(?:le)?)$/i.test(label)) throw new RangeError(`The "${label}" encoding is not supported`)
    super(label, options)
  }
}
// The app's own module of the bridge to the page, which only exists there. With ANDROID_NODE_START it does what the page does
// (capacitor/src/main/app.js): it asks for the torrent engine, and the parent process hears what is said.
const Module = require('node:module')
const load = Module._load
let hasAsked = false
Module._load = function (name, ...rest) {
  if (name !== 'bridge') return load.call(this, name, ...rest)
  const channel = Object.assign(new (require('node:events'))(), {
    send (what) {
      process.send?.(what)
      if (what === 'webtorrent-heartbeat' && !hasAsked) { hasAsked = true; setImmediate(() => channel.emit('main-heartbeat', { torrentPathNew: process.env.ANDROID_DATA_DIR, trackers: [] })) }
    }
  })
  if (process.env.ANDROID_NODE_START) setTimeout(() => channel.emit('port-init'), 200)
  return { channel, getDataPath: () => process.env.ANDROID_DATA_DIR || require('node:os').tmpdir() }
}
