/**
 * The subtitle font to keep in the settings: an imported font's family name. A value that is the file's name without its ending
 * (how it was stored before) becomes the family of that file; anything else stays.
 * @param {string} stored
 * @param {Array<{ name?: string, family?: string }>} fonts the imported fonts, as the player lists them
 * @returns {string}
 */
export function fontSettingByFamily (stored, fonts) {
  const list = Array.isArray(fonts) ? fonts : []
  if (!stored || list.some((f) => f?.family === stored)) return stored
  const file = list.find((f) => String(f?.name || '').replace(/\.[^.]+$/, '') === stored)
  return file?.family || stored
}
