<script>
  import { toast } from 'svelte-sonner'
  import ModalTorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { media, makeTorrentResult } from '../fixtures.js'
  import { possiblyInaccurateBadge, possiblyInaccurateWhy, possiblyInaccurateTone } from '@/modules/seasonal/grab/possiblyInaccurate.js'

  /**
   * Every chip the torrent modal's card can show, in the combinations the search produces, drawn by the real card
   * (owner 2026-11-01: "make a page that will allow me to look how different combinations of the labels look like").
   * Each row is a result object; the caption under the heading names the chips it is meant to show.
   */

  /** @type {string} */
  export let state = 'all'

  const STATES = [
    { id: 'all', label: 'All' },
    { id: 'route', label: 'Download route' },
    { id: 'sections', label: 'Section chips' },
    { id: 'seeders', label: 'Seeders' },
    { id: 'flags', label: 'Packs & flags' },
    { id: 'possible', label: 'Possibly inaccurate' },
    { id: 'trust', label: 'Trust & private' },
    { id: 'terms', label: 'Quality terms' },
    { id: 'worst', label: 'Worst case' }
  ]

  const episode = 3
  let n = 0
  /** A 40-hex hash so the seeder badge is the clickable kind, as on real rows. */
  const hash = () => (++n).toString(16).padStart(40, 'a')
  const nyaaUrl = 'https://nyaa.si/view/0'
  const nzbUrl = 'https://example.invalid/showcase.nzb'

  /**
   * @param {string} title
   * @param {string} group
   * @param {Record<string, any>} [extra]
   */
  function row (title, group, extra = {}) {
    const h = hash()
    return makeTorrentResult({
      title,
      hash: h,
      link: `magnet:?xt=urn:btih:${h}`,
      type: 'alt',
      trusted: false,
      seeders: 40,
      date: new Date(Date.now() - 3 * 86_400_000),
      parseObject: { file_name: title, release_group: group, anime_title: media.title.userPreferred, episode_number: String(episode).padStart(2, '0'), video_resolution: (title.match(/(2160|1080|720|480)p/) || [])[1] ? `${title.match(/(2160|1080|720|480)p/)[1]}p` : undefined },
      source: { name: 'Nyaa', icon: null, managed: false },
      ...extra
    })
  }

  /** The reason chip a "Possibly inaccurate" row carries, as TorrentResults builds it. @param {string} why @param {any} [row] */
  const reasonOf = (why, row = null) => ({ badge: possiblyInaccurateBadge(why), why: possiblyInaccurateWhy(why, [], row), cls: possiblyInaccurateTone(why) })
  const lastSeenAt = new Date(Date.now() - 23 * 86_400_000).toISOString()

  /** @type {Array<{ group: string, heading: string, chips: string, result: any, type?: string, reason?: any, findLinks?: boolean, defaultRoute?: string }>} */
  const CASES = [
    // Download route
    { group: 'route', heading: 'Plain torrent, nothing extra', chips: 'resolution only, Mirrors', result: row('[Doomdos] Showcase Anime - 03 [1080p]', 'Doomdos') },
    { group: 'route', heading: 'Torrent with its release page', chips: 'Mirrors', result: row('[SubsPlease] Showcase Anime - 03 (1080p) [D0EE360D].mkv', 'SubsPlease', { trusted: true, seeders: 286, nyaaUrl }) },
    { group: 'route', heading: 'Torrent that also has a Usenet copy', chips: 'Mirrors; right-click: torrent (default) or Usenet', result: row('[Erai-raws] Showcase Anime - 03 [1080p CR WEBRip HEVC AAC][MultiSub]', 'Erai-raws', { trusted: true, seeders: 85, nyaaUrl, nzbUrl }) },
    { group: 'route', heading: 'Usenet preferred (delivery setting)', chips: 'right-click: Usenet is the click route', defaultRoute: 'nzb', result: row('[SubsPlease] Showcase Anime - 03 (720p) [7E57AB12].mkv', 'SubsPlease', { trusted: true, seeders: 64, nyaaUrl, nzbUrl }) },
    { group: 'route', heading: 'Nothing known yet', chips: 'Mirrors (the dialog looks the release up)', result: row('[ASW] Showcase Anime - 03 [1080p HEVC x265 10Bit][AAC]', 'ASW', { seeders: 97 }), findLinks: true },
    { group: 'route', heading: 'NZB, Usenet ready', chips: 'no seeders; click downloads over Usenet', result: row('[Erai-raws] Showcase Anime - 03 [1080p].nzb', 'Erai-raws', { kind: 'nzb', nzbUrl, seeders: null }) },
    { group: 'route', heading: 'NZB, Usenet not set up', chips: 'no route chip, no seeders (the Usenet section notice explains it)', result: row('[Erai-raws] Showcase Anime - 03 [720p].nzb', 'Erai-raws', { kind: 'nzb', nzbUrl, usenetUnconfigured: true, seeders: null }) },
    // Section chips
    { group: 'sections', heading: 'Best', chips: 'Best first, then the terms', type: 'best', result: row('[SubsPlease] Showcase Anime - 03 (1080p) [D0EE360D].mkv', 'SubsPlease', { trusted: true, seeders: 286, nyaaUrl }) },
    { group: 'sections', heading: 'Recent', chips: 'Recent', result: row('[SubsPlease] Showcase Anime - 03 (720p) [11AA22BB].mkv', 'SubsPlease', { trusted: true, seeders: 120, nyaaUrl, ladderSection: 'recent' }) },
    { group: 'sections', heading: 'SeaDex, curated best', chips: 'Curated Best (tooltip: SeaDex best)', result: row('[Okay-Subs] Showcase Anime - 03 (BD 1080p) [ABCD1234]', 'Okay-Subs', { seadex: true, seadexBest: true, seeders: 33, nyaaUrl, ladderSection: 'seadex' }) },
    { group: 'sections', heading: 'SeaDex, curated alt', chips: 'Curated Alt (tooltip: SeaDex alt) + Fansub', result: row('[Chihiro] Showcase Anime - 03 [BD 1080p Hi10 FLAC]', 'Chihiro', { seadex: true, seeders: 12, nyaaUrl }) },
    { group: 'sections', heading: 'Fansub section', chips: 'Fansub (one chip)', result: row('[Kaleido-subs] Showcase Anime - 03 [WEB 1080p] [5A2F9E01]', 'Kaleido-subs', { seeders: 44, nyaaUrl, ladderSection: 'fansub' }) },
    { group: 'sections', heading: 'Fansub, no section', chips: 'Fansub', result: row('[Commie] Showcase Anime - 03 [1080p] [C0FFEE00].mkv', 'Commie', { seeders: 21, nyaaUrl }) },
    { group: 'sections', heading: 'Blu-ray pick', chips: 'Blu-ray (one chip, no separate term)', result: row('[Beatrice-Raws] Showcase Anime 03 [BDRip 1920x1080 HEVC TrueHD]', 'Beatrice-Raws', { seeders: 9, nyaaUrl, ladderSection: 'disc' }) },
    { group: 'sections', heading: 'Simulcast section', chips: 'no section chip; Crunchyroll last, in its colour', result: row('[Erai-raws] Showcase Anime - 03 [1080p CR WEB-DL AVC AAC][MultiSub]', 'Erai-raws', { trusted: true, seeders: 99, nyaaUrl, ladderSection: 'ripper' }) },
    { group: 'sections', heading: 'Held after Check seeders', chips: 'no note; it moves on the next search', result: row('[ASW] Showcase Anime - 03 [1080p HEVC x265 10Bit][AAC]', 'ASW', { seeders: 14, nyaaUrl, pendingSection: 'results' }) },
    // Seeders
    { group: 'seeders', heading: 'Seeders unknown', chips: 'Seeders unknown', result: row('[Doomdos] Showcase Anime - 03 [1080p IQ WEB-DL]', 'Doomdos', { seeders: null, nyaaUrl }) },
    { group: 'seeders', heading: 'Dead', chips: '0 Seeders', result: row('[Yameii] Showcase Anime - S01E03 [English Dub] [CR WEB-DL 720p H264 AAC]', 'Yameii', { seeders: 0, nyaaUrl }) },
    { group: 'seeders', heading: 'Low', chips: '2 Seeders', result: row('[Kotobuki] Showcase Anime 03 [1080p HEVC Multisub]', 'Kotobuki', { seeders: 2, nyaaUrl }) },
    { group: 'seeders', heading: 'OK', chips: '15 Seeders', result: row('[ASW] Showcase Anime - 03 [1080p HEVC x265 10Bit][AAC]', 'ASW', { seeders: 15, nyaaUrl }) },
    { group: 'seeders', heading: 'Good', chips: '261 Seeders', result: row('[Erai-raws] Showcase Anime - 03 [1080p CR WEBRip HEVC AAC][MultiSub]', 'Erai-raws', { trusted: true, seeders: 261, nyaaUrl }) },
    { group: 'seeders', heading: 'Old index count', chips: 'dimmed count, hover: Seeders as of 4 days ago', result: row('[SubsPlease] Showcase Anime - 03 (1080p) [5EED0123].mkv', 'SubsPlease', { trusted: true, seeders: 77, seedersAt: new Date(Date.now() - 4 * 86_400_000).toISOString(), nyaaUrl }) },
    { group: 'seeders', heading: 'Size unknown', chips: 'a dash for the size', result: row('[Doomdos] Showcase Anime - 03 [1080p]', 'Doomdos', { size: null, seeders: 12, nyaaUrl }) },
    // Packs & flags
    { group: 'flags', heading: 'Season pack', chips: 'batch icon, size of one episode (whole pack on hover)', result: row('[Judas] Showcase Anime (Season 1) [1080p][HEVC x265 10bit][Multi-Subs] (Batch)', 'Judas', { batch: true, episodesCovered: 12, size: 6_200_000_000, seeders: 58, nyaaUrl }) },
    { group: 'flags', heading: 'Re-encode (nyaa remake flag)', chips: 're-encode', result: row('[Anime Time] Showcase Anime - 03 [1080p][HEVC 10bit x265][AAC][Multi Sub]', 'Anime Time', { remake: true, seeders: 30, nyaaUrl }) },
    { group: 'flags', heading: 'Whole-disc image', chips: 'raw disc', result: row('[BDMV] Showcase Anime Vol.1 BD50', 'BDMV', { rawDisc: true, batch: true, episodesCovered: 6, size: 45_000_000_000, seeders: 4, nyaaUrl }) },
    { group: 'flags', heading: 'Foreign release', chips: 'resolution, no extra badge', result: row('[Tsundere-Raws] Showcase Anime - 03 VOSTFR [CR 1080p]', 'Tsundere-Raws', { fromExtended: true, seeders: 6, nyaaUrl }) },
    { group: 'flags', heading: 'No group', chips: 'A dash for the group, nothing else', result: row('Showcase Anime 03 1080p', '', { seeders: 3 }) },
    // Possibly inaccurate (reason chip; only "Episode not confirmed" and the adult-site row carry a tooltip)
    { group: 'possible', heading: 'Wrong episode', chips: 'Other episode? + Mirrors', reason: reasonOf('wrong_episode'), result: row('[Erai-raws] Showcase Anime - 18 [1080p CR WEBRip HEVC AAC][MultiSub]', 'Erai-raws', { trusted: true, seeders: 261, nyaaUrl, nzbUrl, possibleMatch: true }) },
    { group: 'possible', heading: 'Wrong season', chips: 'Other season?', reason: reasonOf('wrong_season'), result: row('[SubsPlease] Showcase Anime S2 - 03 (1080p) [AB12CD34].mkv', 'SubsPlease', { seeders: 140, nyaaUrl, possibleMatch: true }) },
    { group: 'possible', heading: 'Files did not prove it', chips: 'Episode not confirmed', reason: reasonOf('files_unproven'), result: row('[Judas] Showcase Anime (Season 1) [1080p][HEVC x265 10bit] (Batch)', 'Judas', { batch: true, episodesCovered: 12, size: 6_200_000_000, seeders: 22, nyaaUrl, possibleMatch: true }) },
    { group: 'possible', heading: 'Index name match only', chips: 'Name match only, unknown seeders', reason: reasonOf('index_name_only'), result: row('[Doomdos] Showcase Anime - 03 [1080p IQ WEB-DL]', 'Doomdos', { seeders: null, possibleMatch: true }) },
    { group: 'possible', heading: 'Stale (the index no longer lists it)', chips: 'Stale in red, first in the section; hover: Last picked <date>, then why (here: a newer check picked another copy)', reason: reasonOf('stale', { lastSeenAt, staleReason: 'still found, another copy was picked' }), result: row('[Judas] Showcase Anime - 03 [1080p][HEVC x265 10bit][Multi-Subs]', 'Judas', { seeders: 6, nyaaUrl, possibleMatch: true, rejectReason: 'stale', lastSeenAt }) },
    // Trust & private
    { group: 'trust', heading: 'Trusted on Nyaa', chips: 'green check (hover: Trusted on Nyaa)', result: row('[SubsPlease] Showcase Anime - 03 (1080p) [7A57E000].mkv', 'SubsPlease', { trusted: true, seeders: 210, nyaaUrl }) },
    { group: 'trust', heading: 'A group you trust', chips: 'green check (hover: A group you trust)', result: row('[ASW] Showcase Anime - 03 [1080p HEVC x265 10Bit][AAC]', 'ASW', { trusted: true, trustedBy: 'group', seeders: 97, nyaaUrl }) },
    { group: 'trust', heading: 'Private tracker only', chips: 'the tracker domain, unknown seeders; no click, no menu', reason: { badge: 'bakabt.me', cls: 'chip-neutral' }, result: row('[Kametsu] Showcase Anime - 03 (BD 1080p Hi10 FLAC) [5E6F7A8B].mkv', 'Kametsu', { link: '', seeders: null, privateTracker: 'bakabt.me', host: 'bakabt.me' }) },
    // Quality terms
    { group: 'terms', heading: 'Web release', chips: 'resolution, source, service, codec, audio, language — in that order', result: row('[Erai-raws] Showcase Anime - 03 [1080p CR WEB-DL AVC AAC][MultiSub]', 'Erai-raws', { seeders: 99, nyaaUrl }) },
    { group: 'terms', heading: 'Blu-ray encode', chips: 'BD, 10bit, HEVC, FLAC, dual audio', result: row('[Okay-Subs] Showcase Anime - 03 (BD 1080p HEVC 10bit FLAC) [Dual Audio]', 'Okay-Subs', { seeders: 33, nyaaUrl }) },
    { group: 'terms', heading: 'Remux, surround audio', chips: 'Remux, TrueHD 5.1, DTS-HD MA', result: row('[Beatrice-Raws] Showcase Anime 03 [BDRemux 1080p AVC TrueHD 5.1 DTS-HD MA]', 'Beatrice-Raws', { seeders: 9, nyaaUrl }) },
    { group: 'terms', heading: '4K stream', chips: '2160p, HDR, AV1, E-AC-3', result: row('[Doomdos] Showcase Anime - 03 [2160p NF WEB-DL AV1 HDR E-AC-3]', 'Doomdos', { seeders: 7, nyaaUrl }) },
    { group: 'terms', heading: '720p', chips: '720p in amber', result: row('[SubsPlease] Showcase Anime - 03 (720p) [49ABCDEF].mkv', 'SubsPlease', { seeders: 119, nyaaUrl }) },
    { group: 'terms', heading: '480p', chips: '480p in red', result: row('[SubsPlease] Showcase Anime - 03 (480p) [A0BCDEF1].mkv', 'SubsPlease', { seeders: 40, nyaaUrl }) },
    // Worst case
    { group: 'worst', heading: 'Every chip at once', chips: 'Fansub, Curated Best, re-encode, raw disc, terms in order', type: 'best', result: row('[Kaleido-subs] Showcase Anime - 03 (BD 1080p HEVC 10bit FLAC TrueHD 5.1) [Dual Audio][Multi Sub]', 'Kaleido-subs', { trusted: true, seadex: true, seadexBest: true, remake: true, rawDisc: true, seeders: 0, nyaaUrl, nzbUrl, ladderSection: 'fansub', pendingSection: 'deadResults', fromExtended: true }) },
    { group: 'worst', heading: 'Pack with every chip', chips: 'batch + size of one episode + Mirrors + terms, Crunchyroll last', result: row('[Erai-raws] Showcase Anime (01-12) [1080p CR WEB-DL AVC AAC][MultiSub] (Batch)', 'Erai-raws', { trusted: true, batch: true, episodesCovered: 12, size: 8_400_000_000, seeders: 140, nyaaUrl, nzbUrl, ladderSection: 'ripper' }) }
  ]

  $: shown = state === 'all' ? CASES : CASES.filter((c) => c.group === state)

  /** A card action that only says what it would have done. @param {string} what */
  function noop (what) {
    return (/** @type {any} */ result) => toast.message(`${what} (showcase)`, { description: result?.title, duration: 2500 })
  }
  const scrapeRow = noop('Check seeders')
</script>

<SceneShell
  title='Torrent badges'
  hint='Real torrent-modal cards with fixture rows, one per chip combination. The caption names the chips each row should show. Right-click a card for its download routes; Usenet acts as if it were set up.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='h-full w-full overflow-y-auto px-15 pb-20'>
    {#each STATES.filter((s) => s.id !== 'all' && (state === 'all' || state === s.id)) as section (section.id)}
      <h2 class='section-head font-weight-bold mt-20 mb-10'>{section.label}</h2>
      {#each shown.filter((c) => c.group === section.id) as c (c.result.hash)}
        <div class='case mb-5'>
          <div class='case-head d-flex align-items-baseline flex-wrap'>
            <span class='font-weight-bold font-size-14 mr-10'>{c.heading}</span>
            <span class='text-muted font-size-12'>{c.chips}</span>
          </div>
          <ModalTorrentCard
            result={c.result}
            {media}
            {episode}
            type={c.type || 'default'}
            reason={c.reason || null}
            play={noop('Play')}
            queue={(result, route) => noop(route === 'nzb' ? 'Usenet download' : route === 'torrent' ? 'Torrent download' : 'Click (default route)')(result)}
            defaultRoute={c.defaultRoute || 'torrent'}
            openMirrors={noop('Mirrors')}
            {scrapeRow}
            usenetReady={!c.result.usenetUnconfigured}
          />
        </div>
      {/each}
    {/each}
  </div>
</SceneShell>

<style>
  .section-head {
    font-size: 1.7rem;
  }
  .case-head {
    padding: 0 0.5rem 0.3rem;
  }
</style>
