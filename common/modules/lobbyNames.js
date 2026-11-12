/**
 * The names a Watch Together lobby shows: unique within the lobby.
 *
 * A member picks its own name, so a member that proved its own key could say hello as "Smoke" beside a host called Smoke, and
 * its row and chat lines then read exactly like the host's (security audit 2026-11-12; coordinator's ruling: within one lobby a
 * shown name is unique). The member that stands earlier in the lobby keeps the name bare; a later one stating the same name
 * is shown with a number after it ("Smoke (2)") in the list, in chat and in every question. Who the host is, is the key
 * (lobbyHost.js): this is only what a row reads.
 */

/**
 * A name as two members' names are compared: capitals, accents, spaces and characters that show as nothing aside.
 * @param {unknown} name
 * @returns {string}
 */
export function foldName (name) {
  return String(typeof name === 'string' ? name : '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s\u00ad\u200b-\u200f\u2060-\u2064\ufeff]+/g, '')
}

/**
 * What each member is shown as.
 * @param {Array<{ id: string, name?: unknown }>} members in the order they stand in the lobby (the host's list; the earlier keeps a name bare)
 * @returns {Map<string, string>} id -> shown name; '' for a member that stated none
 */
export function shownNames (members) {
  const taken = new Set()
  const shown = new Map()
  for (const { id, name } of members) {
    const said = typeof name === 'string' ? name.trim() : ''
    if (!foldName(said)) { shown.set(id, ''); continue }
    let as = said
    for (let n = 2; taken.has(foldName(as)); n++) as = `${said} (${n})`
    taken.add(foldName(as))
    shown.set(id, as)
  }
  return shown
}
