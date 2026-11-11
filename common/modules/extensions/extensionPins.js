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
 * A yes to an update lets the code fetched next set a new pin. An extension loaded from the viewer's own folder (`locale`) is the
 * viewer's own file and is not pinned.
 *
 * `createExtensionPins` is pure (its storage, its question and its rerun are given); `extensionPins` at the end is the app's own.
 */
import { cache, caches } from '@/modules/cache.js'
import { toast } from 'svelte-sonner'

/** The fingerprint of an extension's code. @param {string} code @returns {Promise<string>} */
export async function codeFingerprint (code) {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(code))))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What marks one version of an extension's description: its version and where its updates come from. @param {any} config */
const stampOf = (config) => `${config?.version ?? ''}|${JSON.stringify([config?.update].flat())}`
const isCode = (code) => typeof code === 'string' && code.trim().length > 0
/** The key the manager files an extension under (manager.js `getKey`). @param {any} source */
const keyOf = (source) => (source?.locale || [source?.update]?.flat()?.[0]) + '/' + source?.id

/**
 * @param {{
 *   read: (name: 'extensionPins' | 'extensionUpdateApprovals') => Record<string, string>,
 *   write: (name: 'extensionPins' | 'extensionUpdateApprovals', value: Record<string, string>) => void,
 *   ask: (question: { kind: 'update' | 'changed', title: string, description: string, yes: string, no: string, onYes: () => any }) => void,
 *   updated: (manager: any) => any,
 *   changed: (manager: any, key: string) => any
 * }} deps `updated`: run the manager's update pass again (an update was approved); `changed`: drop the stored copy of `key` and
 *   load again (changed code was approved)
 */
export function createExtensionPins ({ read, write, ask, updated, changed }) {
  /** Questions already put this run, so a start asks once. */
  const asked = new Set()
  /** Extensions whose update the viewer approved: the code fetched next for one of these sets its pin. */
  const renewing = new Set()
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
      const said = approvals()
      const yes = found.filter(({ oldId, latest }) => said[oldId] === stampOf(latest))
      const waiting = found.filter(({ oldId, latest }) => said[oldId] !== stampOf(latest))
      if (yes.length) {
        // Used up: the code fetched next for these sets their pin (an update may also move the extension to a new key).
        for (const { oldId, latest } of yes) { renewing.add(oldId); renewing.add(keyOf(latest)); delete said[oldId] }
        write('extensionUpdateApprovals', said)
      }
      const fresh = waiting.filter(({ oldId, latest }) => !asked.has(`update:${oldId}:${stampOf(latest)}`))
      if (fresh.length) {
        for (const { oldId, latest } of fresh) asked.add(`update:${oldId}:${stampOf(latest)}`)
        const names = fresh.map(({ oldId, latest }) => {
          const name = current?.[oldId]?.name || latest?.name || latest?.id || oldId
          const from = current?.[oldId]?.version
          return from && latest?.version && from !== latest.version ? `${name} ${from} to ${latest.version}` : name
        })
        ask({
          kind: 'update',
          title: fresh.length > 1 ? `Update ${fresh.length} extensions?` : `Update ${current?.[fresh[0].oldId]?.name || fresh[0].latest?.name || 'this extension'}?`,
          description: `${names.join(', ')}. An extension can use the network for you. Update only if you trust where it comes from. Until then the version you have keeps running.`,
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
      return yes
    },

    /**
     * Code just fetched for an extension, when it may be run: the same code. Not when it differs from the extension's pin: then
     * null (the manager falls back to its stored copy, or does not run the extension), and the viewer is asked.
     * @param {string} key @param {any} extension its description @param {unknown} code @param {any} manager
     * @returns {Promise<any>}
     */
    async checkedCode (key, extension, code, manager) {
      if (!isCode(code) || extension?.locale) return code
      const fingerprint = await codeFingerprint(/** @type {string} */ (code))
      const held = pins()
      if (!held[key] || renewing.has(key)) {
        renewing.delete(key)
        write('extensionPins', { ...held, [key]: fingerprint })
        return code
      }
      if (held[key] === fingerprint) return code
      if (!asked.has(`changed:${key}:${fingerprint}`)) {
        asked.add(`changed:${key}:${fingerprint}`)
        const name = extension?.name || extension?.id || 'An extension'
        ask({
          kind: 'changed',
          title: `${name} changed`,
          description: 'Its code is no longer what you added, and no update was announced. Shiru does not run the new code unless you say so.',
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
      const held = pins()
      let added = false
      for (const [key, extension] of Object.entries(extensions || {})) {
        if (held[key] || extension?.locale) continue
        let code = null
        try { code = await stored(key) } catch (_) { code = null }
        if (!isCode(code)) continue
        held[key] = await codeFingerprint(/** @type {string} */ (code))
        added = true
      }
      if (added) write('extensionPins', held)
    }
  }
}

/** The app's own: pins and approvals kept with the extensions' other records, the question as a toast with two buttons. */
export const extensionPins = createExtensionPins({
  read: (name) => cache.getEntry(caches.EXTENSIONS, name) || {},
  write: (name, value) => cache.setEntry(caches.EXTENSIONS, name, value),
  ask: ({ title, description, yes, no, onYes }) => {
    toast(title, { description, duration: 120_000, action: { label: yes, onClick: () => onYes() }, cancel: { label: no, onClick: () => {} } })
  },
  updated: (manager) => {
    const sources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    return manager.updateExtensions(sources, cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {})
      .then((update) => manager.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') ?? sources, update))
  },
  changed: async (manager, key) => {
    await cache.deleteEntry(caches.EXTENSIONS, key)
    return manager.reloadExtensions()
  }
})
