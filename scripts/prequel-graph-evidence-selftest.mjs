// The prequel graph a benchmark probe freezes must hold every node the prior-part walk reads (`prequelWalkEdges`).
//
// Real case (full-9a17c728): `Baki (2018)` (AniList 97888) is an ONA after two TV seasons, `Grappler Baki` (287, 24 episodes) and
// `Grappler Baki: Saidai Tournament-hen` (551, 24). The probe's walk counted 48 episodes before it, but froze only ONA prequels, so the
// report rebuilt no chain and filed the right delivery `[Erai-raws] Baki (2018) - 01 ~ 26` as an integrity issue (26 rows of the run).
// Fixture: the four library nodes, relations cut to PREQUEL/SEQUEL edges.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chainEpisodesOf, priorPartOffset, prequelWalkEdges } from '../common/modules/seasonal/grab/episodeMapping.js'

const nodes = JSON.parse(fs.readFileSync(new URL('./prequel-graph-evidence.fixture.json', import.meta.url), 'utf8'))
const library = new Map(Object.values(nodes).map((node) => [Number(node.id), node]))

// The probe's freezer (`frozenPrequelMedia`): every node the walk's edges reach.
function freeze (entry, edgesOf) {
  const seen = new Set([Number(entry.id)])
  const pending = [entry]
  const media = []
  while (pending.length) {
    for (const edge of edgesOf(pending.shift())) {
      const id = Number(edge.node.id)
      if (seen.has(id)) continue
      seen.add(id)
      const next = library.get(id)
      if (next) { media.push(next); pending.push(next) }
    }
  }
  return media
}
const chainFrom = (entry, frozen) => {
  const byId = new Map([[Number(entry.id), entry], ...frozen.map((node) => [Number(node.id), node])])
  return chainEpisodesOf(priorPartOffset(entry, { resolveMedia: (id) => byId.get(Number(id)) || null, titles: [entry.title.romaji] }))
}

const baki = nodes['97888']
// The live walk, over the whole library, counts both TV seasons.
assert.equal(chainEpisodesOf(priorPartOffset(baki, { resolveMedia: (id) => library.get(Number(id)) || null, titles: [baki.title.romaji] })), 48)
// Frozen by the walk's own edges, the report rebuilds the same count.
const frozen = freeze(baki, (node) => prequelWalkEdges(node, baki.format))
assert.deepEqual(frozen.map((node) => node.id), [551, 287])
assert.equal(chainFrom(baki, frozen), 48)
// The defect: freezing same-format prequels only left the report no chain.
const sameFormat = freeze(baki, (node) => (node.relations.edges || []).filter((edge) => edge.relationType === 'PREQUEL' && edge.node.format === node.format))
assert.deepEqual(sameFormat, [])
assert.equal(chainFrom(baki, sameFormat), null)
// The sequel ONA reaches the TV seasons through its ONA prequel (13 episodes after 26 + 48).
const season2 = nodes['108522']
assert.equal(chainFrom(season2, freeze(season2, (node) => prequelWalkEdges(node, season2.format))), 74)

// The walk's edges: its own format first; another serial format only where a node has none; never past a TV or ONA entry.
assert.deepEqual(prequelWalkEdges(baki, 'ONA').map((edge) => edge.node.id), [551])
assert.deepEqual(prequelWalkEdges(season2, 'ONA').map((edge) => edge.node.id), [97888])
assert.deepEqual(prequelWalkEdges(baki, 'OVA'), [])
assert.deepEqual(prequelWalkEdges({ relations: { edges: [{ relationType: 'PREQUEL', node: { id: 1, format: 'OVA' } }] } }, 'TV'), [])

console.log('prequel-graph-evidence selftest: ok')
