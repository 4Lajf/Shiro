/**
 * How the app signs in to the viewer's Usenet app (SABnzbd or NZBGet), the same for every hand-over and for asking how a job
 * ended (pure): which app, its address, the key, and for NZBGet the user name with the key as its password.
 *
 * NZBGet signs a caller in by user name and password (its own default user is "nzbget"). Until 2026-11-12 no setting could hold
 * the user name and the release window's hand-over sent none, so an NZBGet that asks for a user name refused every hand-over and
 * no setting fixed it (half-built audit HB08). SABnzbd reads the key alone, and is sent no user name.
 * @param {any} usenet `settings.seasonal.usenet`
 * @returns {{ client: 'sabnzbd' | 'nzbget', url: string, apiKey: string, username: string, password: string }}
 */
export function usenetAppSignIn (usenet) {
  const client = usenet?.client === 'nzbget' ? 'nzbget' : 'sabnzbd'
  const key = String(usenet?.clientApiKey || '')
  return {
    client,
    url: String(usenet?.clientUrl || ''),
    apiKey: key,
    username: client === 'nzbget' ? String(usenet?.clientUsername || '').trim() : '',
    password: key
  }
}
