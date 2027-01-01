/**
 * The index belongs to this device, the private server behind it to the account it was set up under: its address is a key. Another
 * account that uses the index finds that server set aside, and it is back once the first account uses the index again.
 */
const serverOf = ({ remoteIndexUrl = '', extensionKey = '', indexSetting = 'indexUrl' }) => ({ remoteIndexUrl, extensionKey, indexSetting })

/**
 * The index's settings as the account that uses it now has them.
 * @param {any} config
 * @param {string} account
 * @param {boolean} isWired its extension asks this index already. Then a server whose account nobody noted (an earlier version) is its
 *   own as well: it asked that one until now. It stays noted for the next account that did. Coming from being signed out it is the one
 *   from there: the settings came along.
 * @param {boolean} isWiredItself it was not being signed out that set that extension up: after a time signed out without a server the one
 *   nobody noted is still its own
 */
export function configForAccount (config, account, isWired = false, isWiredItself = false) {
  const before = config.account || ''
  if (!account || account === before) return config
  const setAside = { ...config.setAside, [before]: serverOf(config) }
  const isOfGuest = before === 'default' && (!!setAside.default.remoteIndexUrl || !isWiredItself)
  const own = setAside[account] || (isWired ? setAside[isOfGuest ? 'default' : ''] : null)
  delete setAside[account]
  if (!setAside['']?.remoteIndexUrl) delete setAside['']
  return { ...config, ...(own || { remoteIndexUrl: '' }), account, setAside }
}

/** An extension that was removed leaves no address behind, whichever account it was from. @param {any} config @param {string} key */
export function configWithoutExtension (config, key) {
  // The same address noted under the key it had before an update goes as well.
  const isGone = (server) => server.extensionKey === key || (config.extensionKey === key && server.remoteIndexUrl === config.remoteIndexUrl)
  const setAside = Object.fromEntries(Object.entries(config.setAside || {}).filter(([, server]) => !isGone(server)))
  return { ...config, setAside, ...(config.extensionKey === key ? { remoteIndexUrl: '' } : {}) }
}

/** The servers set aside as they were saved, each address looked at again. @param {any} saved @param {(raw: unknown) => string} sanitize */
export function cleanSetAside (saved, sanitize) {
  const entries = saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.entries(saved) : []
  return Object.fromEntries(entries.filter(([, server]) => server && typeof server === 'object').map(([account, server]) => [account, { ...serverOf(server), remoteIndexUrl: sanitize(server.remoteIndexUrl) }]))
}

/**
 * The ports this index had before: an extension set up then, of this account or another one, can still have its address there. Not one
 * where the viewer has a private server now.
 * @param {any} before @param {any} now the index's settings before and after a change
 * @returns {number[]}
 */
export function portsBefore (before, now) {
  const ports = new Set(before.formerPorts)
  if (before.extensionKey) ports.add(before.port)
  ports.delete(now.port)
  const [, port] = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::(\d+))?(?:\/|$)/i.exec(now.remoteIndexUrl) || []
  ports.delete(Number(port || 80))
  return [...ports]
}

/** @param {any} saved @returns {number[]} */
export const cleanPorts = (saved) => (Array.isArray(saved) ? saved.filter((port) => Number.isInteger(port) && port > 0 && port < 65536) : [])

/** What the app's page is told: nothing of what is set aside. @param {any} config */
export function shownConfig ({ setAside, ...config }) {
  return config
}
