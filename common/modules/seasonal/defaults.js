
/** @typedef {import('./types.js').SeasonalSettings} SeasonalSettings */

/** @type {SeasonalSettings} */
export const DEFAULT_SEASONAL = {
  listStatuses: ['CURRENT', 'REPEATING'],
  groups: ['SubsPlease', 'Erai-raws', 'ASW', 'New-raws'],
  /**
   * How `groups` is read.
   *
   * `equivalent` stays the default: the list is a membership set, order means nothing, and a
   * non-listed group is demoted by ranking rather than refused. Switching to `ladder` is a real
   * change of contract — the list becomes a priority order *and* a hard gate for unattended
   * grabs — so it is opt-in.
   *
   * Settings shows it as the "Last group" setting (owner R334, R495; "One after another" folded in, R426): `equivalent` is
   * "Prefer" (the group a show was last taken in is waited for `lastGroupWaitMins` after the episode airs, then any good
   * download is taken, listed or not); `ladder` is "Always wait" (only your groups are taken; the pending-decisions banner
   * asks 24 hours after the episode aired).
   *
   * @type {'equivalent' | 'ladder'}
   */
  groupPriority: 'equivalent',
  /**
   * Minutes an episode must age past its AniList broadcast time before the next ladder rung becomes admissible: rung 1 alone at
   * broadcast, rungs 1-2 at +3h, 1-3 at +6h, and so on until the ladder is fully open (180 = three hours).
   *
   * Measured from broadcast rather than from the sweep, so a user who opens the app a day late does not get every rung at once
   * and lose the lock entirely.
   */
  groupLadderStepMins: 180,
  /**
   * The "Last group" setting's wait (Settings, Releases; owner 2026-11-13 R334: "the default being 1h"): under "Prefer"
   * (`groupPriority: 'equivalent'`), minutes after an episode airs during which an automatic download waits for the group the show
   * was last taken in; after it any good download is taken (`grabPrefs.js` `lastGroupWait`). The app's own: never sent to the server.
   */
  lastGroupWaitMins: 60,
  /** Fansub groups AutoGrab never accepts (unless a per-show preferredGroup overrides). */
  blacklistGroups: [],
  /**
   * The groups the user trusts by name (owner 2026-11-03), sent to the index server as `trustedGroups` (rankPrefs.js), which
   * decides trust. Trusted means one of three: a Nyaa trusted uploader, a release listed on SeaDex (owner 2026-11-06:
   * "SeaDex is trusted"), or a release whose group, read from its name, is on this list. A listed group is a name, not a Nyaa
   * account: anyone can upload under it. The safety checks still run on every trusted release.
   */
  trustedGroups: [],
  /**
   * Untrusted torrents (not a Nyaa trusted uploader, not on SeaDex, not a trusted group) in every automatic download (AutoGrab of an
   * airing or a finished show): 'last' takes one only after every trusted release (as the oversized tier is taken after the in-band
   * one), 'allow' ranks them with the trusted ones, 'never' refuses them. One setting (owner 2026-11-03: "only one level and one
   * setting"); per-show `allowUntrusted` overrides it (`untrustedPolicy` in the release index's grab/filters.js; owner 2026-11-05:
   * "apply that to every auto-downloaded show even that ended airing / the trust setting"). Downloads the user starts by hand
   * (context menu, library, search modal) may always take untrusted rows.
   * @type {'allow' | 'last' | 'never'}
   */
  untrustedDownloads: 'last',
  /** Accept Nyaa remake-flagged torrents (often re-encodes / lossy). */
  allowRemake: true,
  resolution: '1080',
  /**
   * Download size to prefer when committing without the search modal, by per-episode band: tiny under 300 MB, mini under 500 MB,
   * standard 1500 MB or below, huge above (megabytes, the release index's variety.js). Default `standard` steers away from huge
   * remuxes / BD boxes while still taking a full-quality encode.
   *
   * The ceilings are calibrated for ~24-minute TV episodes and scale with AniList `duration` (a 110-minute movie's "standard" is
   * ~6,900 MB), otherwise every movie encode lands in `huge` and the preference finds nothing. The setting stores only the band's
   * name, so changed ceilings reach every install with no migration. A pack is judged by the bytes the streamed delivery downloads
   * (the episode's selected files plus every non-video file, which always downloads) when streamed download is on, otherwise by
   * its whole size per episode. Applies to automatic AutoGrab and to context-menu / library download actions (user-initiated
   * picks may be untrusted, but still should not land a huge file by default). Empty `''` means no preference.
   *
   * An order, never a refusal (the release index's pick.js `sizeOrdersOnly`): among releases of the same standing (SeaDex, the
   * pinned group, a known group) and health, those at or under the band are tried first, then unknown sizes, then bigger ones,
   * least overshoot first. A bigger release of higher standing still comes before a smaller no-name one. An NZB is ordered the
   * same way, by the files it would download (the selected episode files, read from the NZB, plus their PAR2 sets). There is
   * deliberately no separate on/off setting for that fallback: a new key here would change the canonical benchmark settings and
   * their digest. The picker's `oversizeFallback` call option covers the places (discovery probes, historical replays) that need
   * the strict refusal.
   *
   * @type {'' | 'tiny' | 'mini' | 'standard' | 'huge'}
   */
  autoGrabSize: 'standard',
  quietHours: null,
  /**
   * Automatic downloads. Off on a new install and offered once on the Seasonal home (`autoGrabOffered` records that it was), so
   * nothing downloads by itself before the viewer says so (coordinator decision #130). An install that has run before keeps its own
   * value: the full Seasonal settings are written at every start (settings.js ensureSeasonalSettings).
   */
  autoGrab: false,
  autoGrabOffered: false,
  /** Continue Watching: recent (on-disk then last watch) | behind | title | watched */
  catchUpSort: 'recent',
  /** Optional AutoGrab download folder; falls back to settings.torrentPathNew */
  downloadPath: '',
  /** Queue Shiru notifications when a grab becomes ready */
  grabNotify: true,
  /**
   * Usenet / NZB archives (optional): the NZBs Anime Tosho posts of a release, downloaded by a provider or a client.
   * The user's ameNZB key downloads an NZB the release index names; the app never searches with it and never sends it anywhere
   * but ameNZB (owner 2026-11-03: "user still needs their own NZB keys to download the episodes tho we wont share ours").
   * @type {{
   *   enabled: boolean,
   *   preferDelivery: 'auto' | 'torrent' | 'usenet',
   *   client: 'sabnzbd' | 'nzbget',
   *   clientUrl: string,
   *   clientApiKey: string,
   *   clientUsername?: string,
   *   category: string,
   *   amenzbApiKey: string
   * }}
   */
  usenet: {
    // Off by default. NZB rows must not compete with torrents under stock AutoGrab —
    // turning Usenet on is an explicit choice once a client or NNTP provider is set up.
    enabled: false,
    preferDelivery: 'auto',
    client: 'sabnzbd',
    clientUrl: 'http://127.0.0.1:8080',
    clientApiKey: '',
    clientUsername: '',
    category: '',
    // The user's ameNZB key, sent to ameNZB only (grab/usenetIndexers.js), which caps a day's use: the app counts its own and stops first.
    amenzbApiKey: '',
    /**
     * NNTP account for the built-in downloader.
     *
     * An NZB says *where* an article lives; a provider is what actually serves the bytes. With no
     * provider the built-in path cannot run at all and NZBs fall through to SABnzbd /
     * NZBGet, which is why every failure message names both routes.
     */
    provider: {
      host: '',
      port: 563,
      tls: true,
      user: '',
      pass: '',
      connections: 8
    }
  },
  perShow: {}
}
