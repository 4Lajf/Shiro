/**
 * The UI Kit's release window (R339: "the same code should be driving it"): a stand-in for the release index that answers the
 * real release window (ReleaseSearch.svelte, its `indexClient`) as the server would, one answer per state. The window, its tabs,
 * its cards and its empty and outage lines are the app's own; only the server's answer is made up here. Made-up releases only.
 */

/** A made-up 40-character hash, one per letter. @param {string} c */
const hex = (c) => c.repeat(40)
const uploaded = (daysAgo) => new Date(Date.now() - daysAgo * 86400_000).toISOString()

/**
 * One row as `POST /rank` serves it (rankedModal.js `modalRowOf` reads these fields).
 * @param {string} c @param {Record<string, any>} [o]
 */
function row (c, o = {}) {
  const group = o.group || 'Showcase'
  const title = o.title || `[${group}] Showcase Anime - 01 (1080p) [${c.toUpperCase().repeat(8)}].mkv`
  return {
    key: `kit:${c}`,
    title,
    hash: hex(c),
    kind: 'torrent',
    link: `magnet:?xt=urn:btih:${hex(c)}`,
    host: 'nyaa',
    size: 1_400_000_000,
    seeders: 120,
    seedersAt: uploaded(0),
    downloads: 2400,
    uploaded: uploaded(1),
    group,
    groupName: group,
    displayName: title,
    showSeeders: true,
    labels: [{ text: '1080p' }],
    ...o
  }
}

/** Every list of the window filled: Recommended (with an uncounted copy under its release, and a proven row nobody counted), Usenet, Private trackers, Other
 *  language, Possibly inaccurate, Unseeded and the raw list. */
function allSections () {
  const best = row('a', { cardType: 'best', group: 'SubsPlease', trusted: true })
  const second = row('b', { group: 'Erai-raws', seeders: 35 })
  // Proven by its files but nobody has counted its seeders: the window's "Seeders not confirmed" part.
  const uncounted = row('8', { group: 'Judas', seeders: null, seedersAt: null, showSeeders: false, verifiedUnmeasured: true })
  const copy = row('c', { group: 'SubsPlease', copyKey: 'kit:a', seeders: null, seedersAt: null, showSeeders: false })
  const nzb = row('d', { kind: 'nzb', hash: '', link: '', nzbUrl: 'https://example.invalid/kit.nzb', host: 'usenet', seeders: null, showSeeders: false, group: 'SubsPlease' })
  const foreign = row('e', { group: 'Fansub-FR', language: { foreign: true, label: 'French' } })
  const possible = row('f', { group: 'Unknown', possibleReason: 'episode-unclear', seeders: 8 })
  const dead = row('9', { group: 'OldGroup', seeders: 0, uploaded: uploaded(400) })
  return {
    recommended: [best, second, uncounted],
    unconfirmed: [copy],
    usenet: [nzb],
    private: [{ key: 'private:7', title: '[Private] Showcase Anime - 01 (1080p).mkv', hash: hex('7'), size: 1_500_000_000, trackerHosts: ['tracker.example.invalid'] }],
    foreign: [foreign],
    possible: [possible],
    unseeded: [dead],
    raw: [best, second, uncounted, copy, foreign, possible, dead]
  }
}

const EMPTY = { recommended: [], unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [] }

/** The scene's states, each the server's answer to the window's `POST /rank`. */
export const RELEASE_WINDOW_STATES = [
  { id: 'all', label: 'Every list', answer: () => ({ status: 'ok', body: { sections: allSections(), autoplay: 'kit:a' } }) },
  { id: 'recommended', label: 'Recommended only', answer: () => ({ status: 'ok', body: { sections: { ...EMPTY, recommended: [row('a', { cardType: 'best' })], raw: [row('a')] } } }) },
  { id: 'unshared', label: 'Nobody shares it', answer: () => ({ status: 'ok', body: { sections: { ...EMPTY, unseeded: [row('9', { seeders: 0 })], raw: [row('9', { seeders: 0 })] } } }) },
  { id: 'none', label: 'Nobody uploaded it yet', answer: () => ({ status: 'none' }) },
  { id: 'loading', label: 'Loading', answer: () => new Promise(() => {}) },
  { id: 'looking', label: 'Still looking', answer: () => ({ status: 'looking', retryAfterSeconds: 20 }) },
  { id: 'busy', label: 'Server busy', answer: () => ({ status: 'busy', retryAfterSeconds: 30 }) },
  { id: 'refused', label: 'Server refusing', answer: () => ({ status: 'refused', retryAfterSeconds: 3600 }) },
  { id: 'unreachable', label: 'Server unreachable', answer: () => ({ status: 'unreachable' }) }
]

/**
 * The stand-in index for one state: what the release window asks of the index (rankedModal.js `loadRankedModal`, and the Usenet
 * hand queue's `prefetch`/`answer`). No published list, so every state is the window's own ask.
 * @param {string} state
 */
export function standInIndex (state) {
  const entry = RELEASE_WINDOW_STATES.find((s) => s.id === state) || RELEASE_WINDOW_STATES[0]
  return {
    rankFile: async () => null,
    rank: async () => entry.answer(),
    prefetch: async () => {},
    answer: () => null
  }
}
