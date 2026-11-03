import { SEASONAL } from '@/modules/bridge.js'
import { indexerApiKey, indexerHashRows } from './usenetIndexers.js'

/**
 * One indexer's NZBs of one torrent (`info_hash=`), with the user's key for that indexer only (usenetIndexers.js): the dead-torrent
 * Usenet lookup of AutoGrab's delivery (client.js `deadHashLookup`). Only rows the indexer states that hash for are kept, and each
 * carries the torrent's own trust (`indexerHashRows`). Never throws.
 * @param {string} hash
 * @param {'amenzb'|'aninzb'} indexer
 * @param {any} usenet `settings.seasonal.usenet`
 * @param {any[]} [pool] the rows the torrent came in
 * @returns {Promise<{ ok: boolean, rows: any[], error?: string }>}
 */
export async function searchIndexerHash (hash, indexer, usenet, pool = []) {
  try {
    const res = await SEASONAL.searchNewznab({ indexer, apikey: indexerApiKey(usenet, indexer) || undefined, infoHash: hash })
    if (res?.code === 100) return { ok: false, rows: [], error: res.error || 'error 100' }
    if (res && res.ok === false) return { ok: false, rows: [], error: res.error || 'newznab failed' }
    return { ok: true, rows: indexerHashRows(res?.items || [], hash, indexer, pool) }
  } catch (e) {
    return { ok: false, rows: [], error: e?.message || String(e) }
  }
}
