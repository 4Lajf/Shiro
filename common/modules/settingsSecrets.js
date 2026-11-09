/**
 * Passwords and keys kept inside the settings object: the Usenet provider's sign-in, the download client's key and user
 * name, the ameNZB key, the Watch Together server passwords, and any password or key an extension asks for.
 * Everything that leaves the app (the copied device info, the log, a settings backup) passes through here first, so a
 * pasted bug report or backup never carries them.
 */
const SECRET_KEYS = new Set(['user', 'username', 'pass', 'clientUsername', 'clientApiKey', 'amenzbApiKey', 'syncplayServerPasswords'])
// Settings an extension defines are not known ahead of time, so those are matched by name.
const SECRET_NAME = /passw|passkey|passphrase|secret|token|api[-_]?key/i

/** @param {string} key */
export function isSecretKey (key) {
  return SECRET_KEYS.has(key) || SECRET_NAME.test(key)
}

const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const isSet = (value) => value != null && value !== '' && !(typeof value === 'object' && !Object.keys(value).length)

function copy (value, onSecret, onText) {
  if (Array.isArray(value)) return value.map((entry) => copy(entry, onSecret, onText))
  if (typeof value === 'string') return onText(value)
  if (!isPlainObject(value)) return value
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (isSecretKey(key)) onSecret(out, key, entry)
    else out[key] = copy(entry, onSecret, onText)
  }
  return out
}

/**
 * For the bug-report copy and the log: every secret that is set reads "(hidden)" (an empty one stays empty, so a report still
 * shows whether it was filled in), and a sign-in written into an address (`http://name:password@host`) is cut out of it.
 */
export function hideSecrets (settings) {
  return copy(settings, (out, key, entry) => { out[key] = isSet(entry) ? '(hidden)' : entry }, (text) => text.replace(/:[/][/][^/@ ]+@/g, '://'))
}

/** For a settings backup: the same settings with the secrets left out. */
export function withoutSecrets (settings) {
  return copy(settings, () => {}, (text) => text)
}

/**
 * For loading a backup: the backup's settings, with this device's own secrets put back in their places. A secret found in the
 * pasted text itself is never taken.
 */
export function keepLocalSecrets (imported, local) {
  const out = withoutSecrets(imported)
  restore(out, local)
  return out
}

function restore (out, local) {
  if (!isPlainObject(out) || !isPlainObject(local)) return
  for (const [key, entry] of Object.entries(local)) {
    if (isSecretKey(key)) out[key] = entry
    else restore(out[key], entry)
  }
}
