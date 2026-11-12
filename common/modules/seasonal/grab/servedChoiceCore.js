/**
 * The server's file choice for a release that is started outside the release window (coordinator 2026-11-11, on the owner's
 * "so that should never happen becuaseour server chooses for everything right?"): the download / watch icon on an episode card or
 * an Inbox row, and a feed notification's click (through `add` in torrent.js: rss.js itself stays upstream's file, byte for
 * byte). The show and the episode are known there, so the episode's list is read and,
 * when it lists the release (by its hash), the files the server proved for it are what is downloaded or played, as for a row
 * clicked in the release window (torrentDelivery.js `rowDeliveryStage`). Not listed, no list, or no answer in time: as before
 * (the engine picks by file name).
 *
 * No store and no DOM: servedChoice.js is the app's side. Selftest: scripts/served-choice-selftest.mjs.
 */
import { rowDeliveryStage } from '../../torrentDelivery.js'

const HEX40 = /^[a-f0-9]{40}$/

/** A click waits for the server at most this long before it starts as it always did. */
export const SERVED_CHOICE_TIMEOUT_MS = 6_000

/**
 * The file choice (`delivery`) the episode's list carries for this release, or null: not listed, or listed with none.
 * @param {any} body the list as served (`sections`: lists of rows, each with `hash` and maybe `delivery`)
 * @param {string} hash
 */
export function deliveryOfHash (body, hash) {
  const wanted = String(hash || '').toLowerCase()
  if (!HEX40.test(wanted)) return null
  for (const rows of Object.values(body?.sections || {})) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (String(row?.hash || '').toLowerCase() === wanted && row?.delivery && typeof row.delivery === 'object') return row.delivery
    }
  }
  return null
}

/**
 * What a start is given for this release: the wanted episodes, the options and the paths (`rowDeliveryStage`), or null. Reads the
 * episode's prebuilt list first (a file); asks for the list only when there is none. Never rejects.
 * @param {{ anilistId: number, episode: number, hash: string }} o
 * @param {{ client: { rankFile?: Function, rank: Function } | null, prefs?: any, timeoutMs?: number }} deps
 * @returns {Promise<ReturnType<typeof rowDeliveryStage>>}
 */
export async function servedChoiceFor ({ anilistId, episode, hash }, { client, prefs = {}, timeoutMs = SERVED_CHOICE_TIMEOUT_MS }) {
  const id = Number(anilistId)
  const ep = Number(episode)
  if (!client || !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0 || !HEX40.test(String(hash || '').toLowerCase())) return null
  const read = (async () => {
    const file = typeof client.rankFile === 'function' ? await client.rankFile({ anilistId: id, episode: ep }) : null
    if (file) return rowDeliveryStage(deliveryOfHash(file, hash))
    // A start by hand: the files the server proved for this release are what is downloaded, so the ask says it is for a download.
    const got = await client.rank({ anilistId: id, episode: ep }, prefs, { timeoutMs, forDownload: true })
    return got?.status === 'ok' ? rowDeliveryStage(deliveryOfHash(got.body, hash)) : null
  })().catch(() => null)
  let timer = null
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Whether a start names one episode of one show and one release: only then is the server asked.
 * @param {{ media?: { id?: number }, episode?: any, episodeRange?: any } | null | undefined} search @param {any} hash
 */
export function canAskFor (search, hash) {
  const ep = Number(search?.episode)
  return !!search?.media?.id && Number.isSafeInteger(ep) && ep > 0 && !search.episodeRange && HEX40.test(String(hash || '').toLowerCase())
}
