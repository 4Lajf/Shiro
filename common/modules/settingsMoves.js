/**
 * One-time changes to the settings of installs that existed before a default changed. Each move runs once and is then remembered
 * by its id inside the settings themselves (settings are stored per account, so each account's copy is moved once), and anything
 * the user changes afterwards stays. A fresh install, or an account's first start, begins on the current defaults: it only records
 * the moves as done.
 *
 * Owner 2026-11-11, asked about installs that keep Persist Files off and a seeding limit of 5 from older defaults:
 * "change / And seeding limit to 10".
 * Owner 2026-11-13: "Everyone gets a limit of 10." From 10 Nov to that day a new install started with no limit (0), so an
 * install that began in those days still holds 0 and the first move, recorded as done at its first start, never touched it. The
 * second move gives such an install 10. It changes only a stored "no limit": a limit of 1 to 10 stays, whether the first move
 * or the viewer set it. A stored 0 cannot be told from one the viewer chose by hand; that viewer gets 10 once, and a 0 they
 * set again stays.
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
  },
  {
    id: '2026-11-13-seed-limit-10-for-everyone',
    apply (settings) {
      if (!(Number(settings.seedingLimit) > 0)) settings.seedingLimit = 10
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
