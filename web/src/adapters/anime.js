/**
 * The web build's stand-in for `@/modules/anime/anime.js` (aliased in web/webpack.config.cjs).
 *
 * The web page imports TorrentCard.svelte only for its exported chip and name helpers (`sanitiseTerms`, `orderedTerms`,
 * `simplifyFilename`). The card component itself imports two image lookups from `anime.js`, which reaches the whole app (the
 * player, the torrent client, every route). The web never renders that component, so the lookups answer nothing. No ranking or
 * identity code is here: `scripts/web-search-drift-selftest.mjs` fails if this file grows a copy of one.
 */
export async function getEpisodeMetadataForMedia () { return null }
export async function getKitsuMappings () { return null }
