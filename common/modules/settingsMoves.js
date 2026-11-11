/**
 * One-time changes to the settings of installs that existed before a default changed. Each move runs once and is then remembered
 * by its id inside the settings themselves (settings are stored per account, so each account's copy is moved once), and anything
 * the user changes afterwards stays. A fresh install, or an account's first start, begins on the current defaults: it only records
 * the moves as done.
 *
 * Owner 2026-11-11, asked about installs that keep Persist Files off and a seeding limit of 5 from older defaults:
 * "change / And seeding limit to 10".
 */
export const SETTINGS_MOVES_KEY = 'settingsMovesDone'

/** @type {{ id: string, apply: (settings: Record<string, any>) => void }[]} */
export const SETTINGS_MOVES = [
  {
    id: '2026-11-11-keep-files-seed-10',
    apply (settings) {
      settings.torrentPersist = true
      settings.seedingLimit = 10
    }
  }
]

/**
 * @param {Record<string, any>} settings the settings the app is about to start with; changed in place
 * @param {boolean} fresh true when nothing was stored for this account yet (the stored settings are the defaults themselves)
 * @returns {string[]} the ids of the moves applied now
 */
export function applySettingsMoves (settings, fresh) {
  const done = Array.isArray(settings[SETTINGS_MOVES_KEY]) ? settings[SETTINGS_MOVES_KEY].filter((id) => typeof id === 'string') : []
  const applied = []
  for (const move of SETTINGS_MOVES) {
    if (done.includes(move.id)) continue
    if (!fresh) {
      move.apply(settings)
      applied.push(move.id)
    }
    done.push(move.id)
  }
  settings[SETTINGS_MOVES_KEY] = done
  return applied
}
