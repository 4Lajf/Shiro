/**
 * Watch Together's words about the host (owner 2026-11-12: "person that creates lobby is the host but can transfer it and the
 * host gets trasfered to the next person when host leaves lobby"; "on the first file the user should be just asked do you trust
 * the host and the rest should be automatic switching"). One place, so the question, the member list and the lines say the
 * same thing. Who the host is, is the engine's (lobbyHost.js); these are only the words.
 */

const named = (/** @type {unknown} */ name) => (typeof name === 'string' && name.trim() ? name.trim() : '')

/** Beside the host's name in the member list. */
export const HOST_MARK = 'Host'
/** The host's action on another member. */
export const MAKE_HOST = 'Make host'
/** After a "No": what the lobby page says, and the button that takes that one pick. */
export const NOT_DOWNLOADED_LINE = 'The host is playing something you have not downloaded.'
export const NOT_DOWNLOADED_BUTTON = 'Download'
/**
 * In the member list while this member does not know the host yet: the moment after joining, and the first seconds in a lobby
 * whose creator has left (it then waits to hear from the present host before it believes anyone: lobbyHost.js).
 */
export const FINDING_HOST = 'Finding out who hosts this lobby…'
/**
 * What the question is about: who plays what. No code of the download beside it: the pick is one the host signed, a "yes" covers
 * that host's later picks too, and the host's own screen shows no code to compare one with (coordinator 2026-11-12). The whole
 * code is shown with "Show Error Details" on (lobbyAsks.js).
 * @param {{ hostName?: string | null, name?: string | null }} o `name`: the download's name; a pick may have none
 */
export function playingLine ({ hostName = null, name = null } = {}) {
  return `${named(hostName) || 'The host'} is playing ${named(name) || 'a download with no name'}.`
}
/** The word before a download's code (its info hash), where one is shown. Was "Fingerprint". */
export const DOWNLOAD_CODE = 'Download code'
/** The sentence under the question (what a yes means). */
export const TRUST_MEANS = 'Shiru will download what they choose.'


/**
 * The one question a viewer is asked per host, at that host's first pick.
 *
 * A host who did not create the lobby is asked about in other words, whenever the viewer hears of them: a newcomer can be told
 * of a host before it has heard from the lobby's creator (security audit 2026-11-12), and "Do you trust Alice?" alone would read
 * as if Alice were the person whose invite it followed. The plain question is the creator's only.
 * @param {{ hostName?: string | null, isNew?: boolean, notCreator?: boolean }} o `isNew`: this lobby had another host before;
 *   `notCreator`: the host is not the member whose key the lobby's code carries
 * @returns {{ title: string, yes: string, no: string }}
 */
export function trustQuestion ({ hostName = null, isNew = false, notCreator = false } = {}) {
  const name = named(hostName)
  const title = notCreator
    ? `${name ? `${name} is now this lobby's host.` : 'This lobby has a new host.'} They did not create it. Do you trust them?`
    : isNew
      ? (name ? `${name} is the host now. Do you trust them?` : 'This lobby has a new host. Do you trust them?')
      : (name ? `Do you trust ${name}?` : "Do you trust this lobby's host?")
  return { title, yes: 'Yes', no: 'No' }
}

/**
 * The line every member reads when the host changes; '' when there is nothing to say (the lobby's first host).
 * @param {{ why?: 'start' | 'handover' | 'left' | 'takeover', mine?: boolean, newName?: string | null, oldName?: string | null }} o
 *   `why`: 'handover' the host made another member the host and stays; 'left' the host's own signed word that it left reached
 *   this member; 'takeover' the host could not be reached by this member and the next in line hosts (it may have left, lost
 *   its connection, or only this member lost it: the app cannot tell, so it does not say "left"). `mine`: the viewer is the new host
 */
export function hostChangeLine ({ why = 'start', mine = false, newName = null, oldName = null } = {}) {
  if (why !== 'handover' && why !== 'left' && why !== 'takeover') return ''
  const left = why === 'left' ? `${named(oldName) || 'The host'} left. ` : why === 'takeover' ? `${named(oldName) || 'The host'} could not be reached. ` : ''
  if (mine) return `${left}You are now the host.`
  return `${left}${named(newName) || 'Another member'} is now the host.`
}
