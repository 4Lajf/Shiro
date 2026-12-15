/**
 * The page's side of the viewer's answers about extensions (fingerprints, approved updates, accepted "loads more code").
 *
 * On the desktop app they are kept by the main process (electron/src/main/extensionApprovals.js), where an extension's
 * worker cannot reach; this is the page's copy of them: loaded once, read from memory, every change sent on. Records that
 * an earlier version kept in the page's own storage are moved over once and then emptied there.
 *
 * Where there is no main process to keep them (the Android app, a web build), they stay in the page's storage as before:
 * there an extension's worker can still reach them.
 *
 * @param {{
 *   remote?: { load: () => Promise<any>, save: (name: string, value: Record<string, string>) => Promise<any>, moveIn: (records: Record<string, any>) => Promise<any> } | null,
 *   legacyRead: (name: string) => Record<string, string> | undefined,
 *   legacyWrite: (name: string, value: Record<string, string>) => void
 * }} deps `remote`: the main process's store (the preload's `extensionApprovals`), when there is one
 */
export const APPROVAL_NAMES = Object.freeze(['extensionPins', 'extensionUpdateApprovals', 'extensionLoadsAccepted', 'extensionPinsState'])

export function makeApprovalStore ({ remote, legacyRead, legacyWrite }) {
  /** @type {Record<string, Record<string, string>> | null} what the main process keeps, once loaded */
  let kept = null
  let loading = null
  const hasEntries = (record) => !!record && typeof record === 'object' && Object.keys(record).length > 0
  return {
    /** Whether the answers are kept out of an extension's reach. */
    get outOfReach () { return !!remote },
    /** Resolves once the answers can be read. Asked before every read that decides something. */
    ready () {
      if (!remote) return Promise.resolve()
      if (!loading) loading = (async () => {
        let loaded = await remote.load()
        if (loaded && !loaded.moved) {
          // The one-time move. What the page's storage holds is handed over; the main process takes each record only where it
          // has none yet, and from then on the page's storage is not read for them.
          const old = Object.fromEntries(APPROVAL_NAMES.map((name) => [name, legacyRead(name) || {}]))
          const moved = await remote.moveIn(old)
          if (moved) {
            for (const name of APPROVAL_NAMES) if (hasEntries(old[name])) legacyWrite(name, {})
          }
          loaded = await remote.load()
        }
        // No answer from the main process (it refused, or is an older one): nothing is known, and nothing from the page's
        // storage is trusted in its place.
        kept = Object.fromEntries(APPROVAL_NAMES.map((name) => [name, { ...(loaded?.[name] || {}) }]))
      })()
      return loading
    },
    /** @param {string} name */
    read (name) {
      if (!remote) return legacyRead(name) || {}
      return { ...(kept?.[name] || {}) }
    },
    /** @param {string} name @param {Record<string, string>} value */
    write (name, value) {
      if (!remote) return legacyWrite(name, value)
      // Before the records were loaded nothing was read, so nothing can be replaced: the new entries are added once they are.
      if (!kept) return this.ready().then(() => this.write(name, { ...kept[name], ...value }))
      kept[name] = { ...value }
      return remote.save(name, kept[name])
    }
  }
}
