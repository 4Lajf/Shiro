/**
 * Pure Franchise Watch-Order Graph builder (AniList-style relation timeline).
 * Builds an ordered timeline of prequels -> main entry -> sequels plus branched
 * side stories, OVAs, movies, and spin-offs so users can switch between traditional
 * relation cards and a connected franchise graph in DetailsModal.
 *
 * Pure and import-free so plain-Node selftests verify it directly.
 */

const CORE_PREQUEL_TYPES = new Set(['PREQUEL'])
const CORE_SEQUEL_TYPES = new Set(['SEQUEL'])
const SIDE_TYPES = new Set(['SIDE_STORY', 'ALTERNATIVE', 'SPIN_OFF', 'SUMMARY', 'PARENT', 'OTHER', 'CONTAINS', 'COMPILATION'])

function relationLabel (type) {
  return String(type || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
}

function sortChrono (a, b) {
  const ya = Number(a?.seasonYear || a?.startDate?.year) || 9999
  const yb = Number(b?.seasonYear || b?.startDate?.year) || 9999
  if (ya !== yb) return ya - yb
  const ma = Number(a?.startDate?.month) || 12
  const mb = Number(b?.startDate?.month) || 12
  if (ma !== mb) return ma - mb
  return (Number(a?.id) || 0) - (Number(b?.id) || 0)
}

function getListStatus (node, mediaLookup = {}) {
  const cached = mediaLookup?.[node?.id] || mediaLookup?.[String(node?.id)] || node
  return cached?.mediaListEntry?.status || null
}

function normalizeNode (raw, { relationType = 'CURRENT', isCurrent = false, mediaLookup = {}, titleOf = null } = {}) {
  const cached = mediaLookup?.[raw?.id] || mediaLookup?.[String(raw?.id)] || null
  const merged = cached ? { ...raw, ...cached, coverImage: cached.coverImage || raw.coverImage, title: cached.title || raw.title } : raw
  return {
    id: Number(merged.id),
    title: titleOf?.(merged) || merged.title?.userPreferred || merged.title?.romaji || merged.title?.english || `Anime #${merged.id}`,
    cover: merged.coverImage?.medium || merged.coverImage?.large || '',
    format: merged.format || 'ANIME',
    year: Number(merged.seasonYear || merged.startDate?.year) || null,
    episodes: Number(merged.episodes) || null,
    status: merged.status || '',
    listStatus: getListStatus(merged, mediaLookup),
    relationType,
    relationLabel: isCurrent ? 'Current' : relationLabel(relationType),
    isCurrent,
    media: merged
  }
}

/**
 * The shows AniList was asked about and has none to show for. An answer it did not give (the app's own stand-in, or an error) says
 * nothing of a show, so none is missing then.
 * @param {number[]} ids the shows asked about @param {Record<string | number, any>} held the app's show data
 * @param {any} answer the answer of `searchAllIDS`
 */
export function missingShows (ids, held, answer) {
  if (!answer?.data || answer.fromFallback || answer.errors?.length) return []
  return ids.filter((id) => !held?.[id])
}

/**
 * Build a structured Franchise Watch-Order Graph from a root media object and any cached neighbor relations.
 *
 * Walks available prequel/sequel links in `mediaLookup` (up to 6 hops each direction) so multi-season
 * franchises display their full chronological main chain alongside branched OVAs / Movies / Side Stories.
 *
 * @param {any} rootMedia
 * @param {{ mediaLookup?: Record<string | number, any>, allowedEdges?: Array<{ relationType: string, node: any }>, isAllowed?: (node: any) => boolean, titleOf?: ((media: any) => string) | null }} [opts]
 *   `allowedEdges`: the root's own relations to show; `isAllowed`: whether a show further along the chain may be shown (adult setting);
 *   `titleOf`: a show's title in the viewer's language
 * @returns {{ mainChain: Array<any>, sideBranches: Array<any>, totalCount: number, completedCount: number }}
 */
export function buildFranchiseWatchOrder (rootMedia, { mediaLookup = {}, allowedEdges = null, isAllowed = () => true, titleOf = null } = {}) {
  if (!rootMedia?.id) {
    return { mainChain: [], sideBranches: [], totalCount: 0, completedCount: 0 }
  }
  const rootId = Number(rootMedia.id)
  const edgesOf = (m) => {
    if (Number(m?.id) === rootId && Array.isArray(allowedEdges)) return allowedEdges
    const raw = m?.relations?.edges
    if (!Array.isArray(raw)) return []
    return raw.filter((e) => e?.node?.id && (!e.node.type || e.node.type === 'ANIME') && e.node.format !== 'MUSIC' && e.relationType !== 'CHARACTER' && isAllowed(e.node))
  }

  const visitedMain = new Set([rootId])
  const prequels = []
  const sequels = []

  // Walk backwards through PREQUEL links (up to 6 hops via mediaLookup)
  let cursor = rootMedia
  for (let hop = 0; hop < 6; hop += 1) {
    const preEdges = edgesOf(cursor)
      .filter((e) => CORE_PREQUEL_TYPES.has(e.relationType) && !visitedMain.has(Number(e.node.id)))
      .sort((a, b) => sortChrono(b.node, a.node))
    if (!preEdges.length) break
    const chosen = preEdges[0]
    const id = Number(chosen.node.id)
    visitedMain.add(id)
    prequels.unshift(normalizeNode(chosen.node, { relationType: 'PREQUEL', mediaLookup, titleOf }))
    cursor = mediaLookup?.[id] || mediaLookup?.[String(id)] || chosen.node
  }

  // Walk forwards through SEQUEL links (up to 6 hops via mediaLookup)
  cursor = rootMedia
  for (let hop = 0; hop < 6; hop += 1) {
    const seqEdges = edgesOf(cursor)
      .filter((e) => CORE_SEQUEL_TYPES.has(e.relationType) && !visitedMain.has(Number(e.node.id)))
      .sort((a, b) => sortChrono(a.node, b.node))
    if (!seqEdges.length) break
    const chosen = seqEdges[0]
    const id = Number(chosen.node.id)
    visitedMain.add(id)
    sequels.push(normalizeNode(chosen.node, { relationType: 'SEQUEL', mediaLookup, titleOf }))
    cursor = mediaLookup?.[id] || mediaLookup?.[String(id)] || chosen.node
  }

  const currentNode = normalizeNode(rootMedia, { relationType: 'CURRENT', isCurrent: true, mediaLookup, titleOf })
  const mainChain = [...prequels, currentNode, ...sequels].map((node, idx) => ({
    ...node,
    orderIndex: idx + 1
  }))

  // Collect side stories, movies, OVAs, spin-offs, and any secondary prequels/sequels not already on mainChain
  const seenSide = new Set(visitedMain)
  const sideRaw = []
  for (const e of edgesOf(rootMedia)) {
    const id = Number(e?.node?.id)
    if (!id || seenSide.has(id)) continue
    if (!SIDE_TYPES.has(e.relationType) && !CORE_PREQUEL_TYPES.has(e.relationType) && !CORE_SEQUEL_TYPES.has(e.relationType)) continue
    seenSide.add(id)
    sideRaw.push({ edge: e, node: normalizeNode(e.node, { relationType: e.relationType, mediaLookup, titleOf }) })
  }
  sideRaw.sort((a, b) => sortChrono(a.node.media, b.node.media))
  const sideBranches = sideRaw.map((x) => x.node)

  const allNodes = [...mainChain, ...sideBranches]
  const completedCount = allNodes.filter((n) => n.listStatus === 'COMPLETED').length

  return {
    mainChain,
    sideBranches,
    totalCount: allNodes.length,
    completedCount
  }
}
