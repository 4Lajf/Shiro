/**
 * An extension keeps to the code the viewer added (security audit 2026-11-11, second pass, row 26).
 *
 * An extension is code from an address, run in a worker that can use the network. The manager (manager.js, the original app's) read
 * each extension's description again at every start, and when the version there differed it fetched the new code and ran it,
 * telling the viewer afterwards. It also fetched code afresh whenever its stored copy was missing or looked empty. So whoever
 * holds the address could swap the code at any time, with nobody asked.
 *
 * Two rules, through small seams in the manager:
 * - an update waits for the viewer's yes (`approvedUpdates`): until then the stored copy keeps running;
 * - the code of an extension is pinned by its fingerprint (SHA-256) the first time it is fetched or found stored
 *   (`checkedCode`, `pinStored`). Code fetched later that does not match the pin is not run and not stored: the viewer is asked,
 *   and the stored copy, when there is one, keeps running.
 * - the pin covers the code the app fetched, not code that code loads from elsewhere each time it runs. So before code
 *   becomes the pinned code (an extension just added, an approved update), it is read for such loads (`remoteLoads`); when it
 *   has any, the viewer is told where from and asked first, and nothing is refused (security audit 2026-11-12).
 * A yes to an update lets the code fetched next set a new pin. An extension loaded from the viewer's own folder (`locale`) is the
 * viewer's own file and is not pinned.
 *
 * Where the pins and the viewer's answers are kept (security audit 2026-11-12): an extension's code runs in a worker of the
 * app's page, and such a worker can open the page's own storage, where they used to be kept beside the stored copies of the
 * code. Any extension could rewrite a fingerprint, or another extension's stored code. So on the desktop app they are kept by
 * the main process (extensionApprovalStore.js), which no worker can ask, and the stored copy of an extension's code is held to
 * its pin every time it is loaded (`storedCode`): a copy that no longer matches is not run, and the code is fetched again and
 * held to the pin like any fetched code.
 *
 * `createExtensionPins` is pure (its storage, its question and its rerun are given); `extensionPins` at the end is the app's own.
 */
import { cache, caches } from '@/modules/cache.js'
import { extensionQuestions } from '@/modules/extensions/extensionQuestions.js'
import { noteExtensionCode } from '@/modules/extensions/extensionCodeNotes.js'
import { makeApprovalStore } from '@/modules/extensions/extensionApprovalStore.js'

/** The fingerprint of an extension's code. @param {string} code @returns {Promise<string>} */
export async function codeFingerprint (code) {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(code))))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const REMOTE = /^(?:https?:)?\/\/([^/?#\s]+)/i
/** Between a word and its opening bracket: spaces and comments (`import/**\/("...")` is still an import). */
const GAP = '(?:\\s|\\/\\*[\\s\\S]*?\\*\\/)*'
const STATIC_LOAD = /\b(?:import|export)\b(?:[^"'`;()]*?\bfrom\b)?\s*(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g
const DYNAMIC_LOAD = new RegExp(`\\bimport${GAP}\\(`, 'g')
const SCRIPT_LOAD = new RegExp(`\\bimportScripts${GAP}\\(`, 'g')
const WORKER = new RegExp(`\\bnew\\s+(?:Shared)?Worker${GAP}\\(`, 'g')
const TIMER = new RegExp(`\\bset(?:Timeout|Interval)${GAP}\\(`, 'g')
/** Ways to make code out of text or bytes while running: eval (also `(0, eval)(...)`), the Function constructor reached by name or through `.constructor(...)`, and WebAssembly. */
const BUILDERS = [
  new RegExp(`\\beval${GAP}(?:\\)${GAP})?\\(`, 'g'),
  new RegExp(`\\bFunction${GAP}\\(`, 'g'),
  new RegExp(`\\.${GAP}constructor${GAP}\\(`, 'g'),
  /\bWebAssembly\s*\.\s*(?:instantiate|instantiateStreaming|compile|compileStreaming|Module)\b/g
]

/**
 * The other code an extension's code loads or can build each time it runs, read from its text. The app fetched, checked and
 * pinned only the code it was given; what that code loads from elsewhere can change at any time and is never seen by the app.
 * - `hosts`: where a load's address is written out in one piece: a static `import ... from "https://..."` (or `export ... from`),
 *   `import("https://...")`, `importScripts("https://...")`, `new Worker("https://...")`, also written `//host/...` or with
 *   escapes in it;
 * - `unnamed`: loads whose address the code works out as it runs: `import(address)`, an address joined from pieces or with a
 *   value put into it, a blob made from fetched text;
 * - `builds`: ways to make code out of text or bytes while running: `eval`, `new Function`, `.constructor(...)`, a timer given
 *   text instead of a function, a worker made from anything but a written address, WebAssembly, a `data:` module.
 * Read from the text, so on the careful side (such a line inside a comment or a string counts too) and never complete: code can
 * hide any of these, and an extension can fetch anything from the network without loading it as code. The question says so.
 * @param {unknown} code
 * @returns {{ count: number, hosts: string[], unnamed: number, builds: number }} `count`: everything found
 */
export function remoteLoads (code) {
  const text = typeof code === 'string' ? code : ''
  const hosts = []
  let named = 0
  let unnamed = 0
  let builds = 0
  /** A string as the engine would read it: its escapes turned into the characters they stand for. */
  const plain = (literal) => literal.replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})|\\([\s\S])/gi, (_, a, b, c, d) => {
    if (d !== undefined) return d
    try { return String.fromCodePoint(parseInt(a || b || c, 16)) } catch { return '' }
  })
  /** One written address: a place to load from, code carried in the address itself, or neither (a file of the extension's own). */
  const address = (literal) => {
    const value = plain(literal).trim()
    const remote = REMOTE.exec(value)
    if (remote) { named++; const host = remote[1].toLowerCase(); if (!hosts.includes(host)) hosts.push(host) } else if (/^(?:data|javascript):/i.test(value)) builds++
    else if (/^blob:/i.test(value)) unnamed++
  }
  /** Skip spaces and comments from `at`. */
  const skip = (at) => {
    for (;;) {
      while (at < text.length && /\s/.test(text[at])) at++
      if (text.startsWith('/*', at)) { const end = text.indexOf('*/', at + 2); at = end < 0 ? text.length : end + 2 } else return at
    }
  }
  /**
   * The first argument after an opening bracket at `at`: `{ literal }` when it is one string written out and nothing else,
   * `{ worked: true }` when it is anything the code works out (a name, a call, pieces joined, a value put into a template),
   * `{ start }` with how it begins for the rest, null when there is none.
   */
  const firstArgument = (at) => {
    at = skip(at)
    const quote = text[at]
    if (quote === ')' || at >= text.length) return null
    if (quote !== '"' && quote !== "'" && quote !== '`') return { worked: true, start: text.slice(at, at + 12) }
    let end = at + 1
    while (end < text.length && text[end] !== quote) end += text[end] === '\\' ? 2 : 1
    const literal = text.slice(at + 1, end)
    const next = text[skip(end + 1)]
    if ((quote === '`' && literal.includes('${')) || (next !== ')' && next !== ',' && next !== undefined)) return { worked: true, start: quote }
    return { literal }
  }

  for (const match of text.matchAll(STATIC_LOAD)) address(match[2])
  for (const match of text.matchAll(DYNAMIC_LOAD)) {
    const argument = firstArgument(match.index + match[0].length)
    if (argument?.worked) unnamed++
    else if (argument) address(argument.literal)
  }
  for (const match of text.matchAll(SCRIPT_LOAD)) {
    // Every argument is a script: read the written addresses up to the closing bracket; with none written, it is worked out.
    const from = match.index + match[0].length
    const upTo = text.indexOf(')', from)
    const written = [...text.slice(from, upTo < 0 ? text.length : upTo).matchAll(/(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)]
    const before = named + builds + unnamed
    for (const literal of written) address(literal[2])
    if (named + builds + unnamed === before) unnamed++
  }
  for (const match of text.matchAll(WORKER)) {
    const argument = firstArgument(match.index + match[0].length)
    if (!argument) continue
    if (argument.worked) builds++
    else address(argument.literal)
  }
  for (const match of text.matchAll(TIMER)) {
    // A timer given text runs that text as code; one given a function (a name, an arrow, `function`) does not.
    const argument = firstArgument(match.index + match[0].length)
    if (argument && (argument.literal !== undefined || /^["'`]|^await\b/.test(argument.start || ''))) builds++
  }
  for (const builder of BUILDERS) builds += [...text.matchAll(builder)].length
  return { count: named + unnamed + builds, hosts, unnamed, builds }
}

/**
 * What of a reading is ASKED about, and what is only noted (coordinator 2026-11-12, after the reader was run on real extensions):
 * - code that loads more code from another place (a written host, or an address it works out) is asked about before it runs: a
 *   viewer can act on "it fetches code from X";
 * - code that can only build more code while it runs (`eval`, `new Function`, `.constructor(...)`, a timer given text,
 *   WebAssembly) is NOT asked about: bundled libraries commonly hold such lines, and a question most extensions would trip
 *   teaches people to press "Use it" without reading. It is one quiet line on the extension's card (`BUILDS_NOTE`).
 * @param {ReturnType<typeof remoteLoads> | null | undefined} loads
 */
export const asksAboutLoads = (loads) => !!(loads?.hosts?.length || loads?.unnamed)
export const BUILDS_NOTE = 'Shiru read its code: it can build more code while it runs.'
/** The closing sentence of every question about an extension's code. */
export const CLOSING = 'An extension can fetch anything from the network while it runs. Use it only if you trust where it comes from.'

/**
 * The question's words for what the reading found, '' when it found nothing. Honest about its limit: the app read the text it
 * was given, and an extension can fetch anything from the network while it runs.
 * @param {ReturnType<typeof remoteLoads>} loads
 */
export function remoteLoadsSentence (loads) {
  if (!loads?.count) return ''
  const places = [...loads.hosts.slice(0, 3), ...(loads.hosts.length > 3 ? [`${loads.hosts.length - 3} more place${loads.hosts.length - 3 === 1 ? '' : 's'}`] : []),
    ...(loads.unnamed && !loads.hosts.length ? ['an address it picks as it runs'] : loads.unnamed ? ['addresses it picks as it runs'] : [])]
  const from = places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0]
  const found = [
    ...(places.length ? [`It loads more code from ${from} every time it runs.`] : []),
    // Said only when it is all the reading found (the "changed" question): a question that names a place the code loads from
    // is long enough, and the building case is the line on the extension's card (`BUILDS_NOTE`).
    ...(loads.builds && !places.length ? ['It can build or load more code while it runs.'] : [])
  ]
  return `Shiru read this extension's code. ${found.join(' ')} ${CLOSING}`
}

/** What marks one version of an extension's description: its version, update addresses, and main code URLs. @param {any} config */
const stampOf = (config) => `${config?.version ?? ''}|${JSON.stringify([config?.update].flat())}|${JSON.stringify([config?.main].flat())}`
const isCode = (code) => typeof code === 'string' && code.trim().length > 0
const isLocalExtension = (ext) => {
  if (!ext || typeof ext.locale !== 'string' || !ext.locale.startsWith('extension://')) return false
  const mains = [ext.main].flat().filter(Boolean)
  return mains.length === 0 || mains.every((u) => typeof u === 'string' && u.startsWith('extension://'))
}
/** The key the manager files an extension under (manager.js `getKey`). @param {any} source */
const keyOf = (source) => (source?.locale || [source?.update]?.flat()?.[0]) + '/' + source?.id
/** Whether a newer description keeps the code: the same version, update addresses, code files, locale and key. @param {any} a @param {any} b */
const sameCode = (a, b) => !!a && !!b && stampOf(a) === stampOf(b) && (a.locale || '') === (b.locale || '') && keyOf(a) === keyOf(b)

/**
 * @param {{
 *   read: (name: 'extensionPins' | 'extensionUpdateApprovals' | 'extensionLoadsAccepted' | 'extensionPinsState') => Record<string, string>,
 *   write: (name: 'extensionPins' | 'extensionUpdateApprovals' | 'extensionLoadsAccepted' | 'extensionPinsState', value: Record<string, string>) => void,
 *   ready?: () => Promise<any>,
 *   outOfReach?: () => boolean,
 *   ask: (question: { kind: 'update' | 'changed', title: string, description: string, yes: string, no: string, onYes: () => any }) => void,
 *   updated: (manager: any) => any,
 *   changed: (manager: any, key: string) => any,
 *   note?: (key: string, found: { builds: boolean }) => void
 * }} deps `updated`: run the manager's update pass again (an update was approved); `changed`: drop the stored copy of `key` and
 *   load again (changed code was approved); `note`: what the reading of the code that runs found and is not asked about (the
 *   card's quiet line); `ready`: resolves once the records can be read (awaited before anything is decided); `outOfReach`:
 *   whether the records are kept where an extension's worker cannot reach them (the desktop app)
 */
export function createExtensionPins ({ read, write, ask, updated, changed, note, ready = () => Promise.resolve(), outOfReach = () => false }) {
  /** Questions already put this run, so a start asks once. */
  const asked = new Set()
  /** Extensions whose update the viewer approved: the code fetched next for one of these sets its pin. */
  const renewing = new Set()
  /**
   * Approved updates whose code is not taken yet, by the key they were found under: the version said yes to, and the keys its
   * code may come under. The manager fetches an approved version's code before it takes the update, and that code can still wait
   * for the viewer's answer about the code it loads; until it is taken, a pass again over the same version still has the yes.
   * @type {Map<string, { stamp: string, keys: string[] }>}
   */
  const taking = new Map()
  /** The code of `key` was taken: its approved update is used up. @param {string} key */
  const taken = (key) => { for (const [oldId, update] of taking) if (update.keys.includes(key)) taking.delete(oldId) }
  const pins = () => ({ ...(read('extensionPins') || {}) })
  const approvals = () => ({ ...(read('extensionUpdateApprovals') || {}) })

  return {
    /**
     * Of the updates the manager found, the ones the viewer said yes to. The rest are asked about (once per run and version) and
     * left for now.
     * @param {Array<{ oldId: string, latest: any }>} found @param {Record<string, any>} current the installed extensions by key
     * @param {any} manager
     * @returns {Promise<Array<{ oldId: string, latest: any }>>}
     */
    async approvedUpdates (found, current, manager) {
      await ready()
      const said = approvals()
      // The manager counts any change of an extension's description as an update. One that keeps its code (the same version,
      // addresses and code files) brings no new code, so it is not asked about.
      const plain = found.filter(({ oldId, latest }) => sameCode(current?.[oldId], latest))
      found = found.filter((update) => !plain.includes(update))
      const approved = ({ oldId, latest }) => said[oldId] === stampOf(latest) || taking.get(oldId)?.stamp === stampOf(latest)
      const yes = found.filter(approved)
      const waiting = found.filter((update) => !approved(update))
      if (yes.length) {
        // Used up once its code is taken: the code fetched next for these sets their pin (an update may also move the extension to
        // a new key).
        for (const { oldId, latest } of yes) {
          renewing.add(oldId); renewing.add(keyOf(latest)); delete said[oldId]
          taking.set(oldId, { stamp: stampOf(latest), keys: [oldId, keyOf(latest)] })
        }
        write('extensionUpdateApprovals', said)
      }
      const fresh = waiting.filter(({ oldId, latest }) => !asked.has(`update:${oldId}:${stampOf(latest)}`))
      if (fresh.length) {
        for (const { oldId, latest } of fresh) asked.add(`update:${oldId}:${stampOf(latest)}`)
        const label = ({ oldId, latest }, includeName) => {
          const name = current?.[oldId]?.name || latest?.name || latest?.id || oldId
          const from = current?.[oldId]?.version
          const range = from && latest?.version && from !== latest.version ? `${from} → ${latest.version}` : ''
          if (!includeName) return range || 'A new version is available.'
          return range ? `${name} ${range}` : name
        }
        ask({
          kind: 'update',
          title: fresh.length > 1 ? `Update ${fresh.length} extensions?` : `Update ${current?.[fresh[0].oldId]?.name || fresh[0].latest?.name || 'this extension'}?`,
          description: fresh.length > 1 ? fresh.map((item) => label(item, true)).join(', ') : label(fresh[0], false),
          yes: 'Update',
          no: 'Not now',
          onYes: () => {
            const next = approvals()
            for (const { oldId, latest } of fresh) next[oldId] = stampOf(latest)
            write('extensionUpdateApprovals', next)
            return updated(manager)
          }
        })
      }
      return [...plain, ...yes]
    },

    /**
     * Code just fetched for an extension, when it may be run: the same code. Not when it differs from the extension's pin: then
     * null (the manager falls back to its stored copy, or does not run the extension), and the viewer is asked.
     * @param {string} key @param {any} extension its description @param {unknown} code @param {any} manager
     * @returns {Promise<any>}
     */
    clearRenewal (oldId, newKey) {
      if (oldId) {
        renewing.delete(oldId)
        taking.delete(oldId)
      }
      if (newKey) {
        renewing.delete(newKey)
        taken(newKey)
      }
    },

    async checkedCode (key, extension, code, manager) {
      if (!isCode(code) || isLocalExtension(extension)) return code
      await ready()
      const fingerprint = await codeFingerprint(/** @type {string} */ (code))
      const held = pins()
      const name = extension?.name || extension?.id || 'An extension'
      const loads = remoteLoads(code)
      if (!held[key] || renewing.has(key)) {
        // About to become the pinned code (just added, or an approved update). When it loads more code from elsewhere, the viewer
        // is told where from first; until the answer it does not run (an update's old copy keeps running). Code that can only
        // build more code is not asked about (`asksAboutLoads`).
        if (asksAboutLoads(loads) && (read('extensionLoadsAccepted') || {})[key] !== fingerprint) {
          if (!asked.has(`loads:${key}:${fingerprint}`)) {
            asked.add(`loads:${key}:${fingerprint}`)
            ask({
              kind: 'loads',
              title: `${name} loads more code`,
              description: remoteLoadsSentence(loads),
              yes: 'Use it',
              no: "Don't use it",
              onYes: () => {
                write('extensionLoadsAccepted', { ...(read('extensionLoadsAccepted') || {}), [key]: fingerprint })
                // An approved update's code: the update is taken now; an extension just added: it is loaded again.
                return renewing.has(key) ? updated(manager) : changed(manager, key)
              }
            })
          }
          return null
        }
        renewing.delete(key)
        taken(key)
        write('extensionPins', { ...held, [key]: fingerprint })
        note?.(key, { builds: loads.builds > 0 })
        return code
      }
      if (held[key] === fingerprint) {
        note?.(key, { builds: loads.builds > 0 })
        return code
      }
      if (!asked.has(`changed:${key}:${fingerprint}`)) {
        asked.add(`changed:${key}:${fingerprint}`)
        ask({
          kind: 'changed',
          title: `${name} changed`,
          description: ['Its code is no longer what you added, and no update was announced. Shiru does not run the new code unless you say so.', remoteLoadsSentence(loads) || CLOSING].join(' '),
          yes: 'Use the new code',
          no: 'Keep it out',
          onYes: () => {
            write('extensionPins', { ...pins(), [key]: fingerprint })
            return changed(manager, key)
          }
        })
      }
      return null
    },

    /**
     * Pin the stored copy of every extension that has one and no pin yet (an extension added before pins existed), so code
     * fetched later is held to it.
     * @param {Record<string, any>} extensions by key @param {(key: string) => Promise<unknown>} stored the stored code of a key
     */
    async pinStored (extensions, stored) {
      await ready()
      // Where the pins are out of an extension's reach this is done once: for the copies stored before pins were kept there.
      // After that a stored copy always has a pin (code is pinned before it is stored), so one without is not the app's own
      // doing and is not given a pin (`storedCode` then has the code fetched again).
      if (outOfReach() && (read('extensionPinsState') || {}).stored === 'pinned') return
      const held = pins()
      let added = false
      for (const [key, extension] of Object.entries(extensions || {})) {
        if (held[key] || isLocalExtension(extension)) continue
        let code = null
        try { code = await stored(key) } catch (_) { code = null }
        if (!isCode(code)) continue
        held[key] = await codeFingerprint(/** @type {string} */ (code))
        added = true
      }
      if (added) write('extensionPins', held)
      if (outOfReach()) write('extensionPinsState', { ...(read('extensionPinsState') || {}), stored: 'pinned' })
    },

    /**
     * The stored copy of an extension's code, when it may be run: the same code. Null when it is not the code the extension is
     * pinned to (the storage it lies in can be written by any extension's worker): the manager then fetches the code again, and
     * that is held to the pin like any fetched code.
     * @param {string} key @param {any} extension its description @param {unknown} code the stored copy
     * @returns {Promise<any>}
     */
    async storedCode (key, extension, code) {
      if (!isCode(code) || isLocalExtension(extension)) return code
      await ready()
      const pin = pins()[key]
      if (!pin) return outOfReach() && (read('extensionPinsState') || {}).stored === 'pinned' ? null : code
      return (await codeFingerprint(/** @type {string} */ (code))) === pin ? code : null
    }
  }
}

/**
 * The app's own: pins and approvals kept with the extensions' other records, the question as a toast with two buttons that also
 * waits in Settings > Extensions until it is answered (extensionQuestions.js).
 */
const approvalStore = makeApprovalStore({
  // The desktop app's main process (electron preload `extensionApprovals`); nothing on Android or in a web build.
  remote: globalThis.window?.extensionApprovals || null,
  legacyRead: (name) => cache.getEntry(caches.EXTENSIONS, name) || {},
  legacyWrite: (name, value) => cache.setEntry(caches.EXTENSIONS, name, value)
})

export const extensionPins = createExtensionPins({
  read: (name) => approvalStore.read(name),
  write: (name, value) => approvalStore.write(name, value),
  ready: () => approvalStore.ready(),
  outOfReach: () => approvalStore.outOfReach,
  ask: (question) => { extensionQuestions.put(question) },
  note: (key, found) => noteExtensionCode(key, found),
  updated: async (manager) => {
    const sources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const updated = await manager.updateExtensions(sources, cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}, { suppressUpdatedToast: true })
    if (updated) {
      await manager.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') ?? sources)
    }
    return updated
  },
  changed: async (manager, key) => {
    // The stored copies of its code: the manager keeps one per version (`<key>:<version>`), and an older one under the key alone.
    const stored = Object.keys(cache.extensions?.value || {}).filter((name) => name === key || name.startsWith(`${key}:`))
    await Promise.all(stored.map((name) => cache.deleteEntry(caches.EXTENSIONS, name)))
    return manager.reloadExtensions()
  }
})
