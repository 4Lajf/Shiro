// Other catalogs' names for a work (`catalogAliases.json`, scripts/build-catalog-aliases.mjs): AniDB's title dump and the manami
// anime-offline-database. A name proves a release only when it names its work and no other, and it never reaches a search.
//   node --experimental-default-type=module common/modules/seasonal/grab/catalogAliases.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { addCatalogAliases, catalogAliasesFor, isStrongCatalogAlias, searchTargetOf, withCatalogAliasTitles } from './catalogAliases.js'
import { collectTitleSources, expandTitleVariants, foldAlnum, isLatinSearchable } from './titleNormalize.js'

const table = JSON.parse(fs.readFileSync(new URL('./catalogAliases.json', import.meta.url), 'utf8'))

// 1. The table: every name a strong Latin name of one source, and no name under two works.
const owner = new Map()
for (const [id, rows] of Object.entries(table.aliases)) {
  assert.ok(rows.length > 0, id)
  for (const [title, source] of rows) {
    assert.ok(['a', 'm'].includes(source), `${id}: ${source}`)
    assert.ok(isLatinSearchable(title) && isStrongCatalogAlias(title), `${id}: ${title}`)
    const key = foldAlnum(title)
    assert.ok(!owner.has(key) || owner.get(key) === id, `${title}: ${owner.get(key)} and ${id}`)
    owner.set(key, id)
  }
}
assert.ok(table.sources.anidb && table.sources.manami, 'the source dates are recorded')

// 2. The strength rule: a short or one-word name is no identity alone (`Batman`, `Daikon`, `Overture`).
for (const weak of ['Batman', 'Daikon', 'Overture', 'CB', 'Ulysses']) assert.equal(isStrongCatalogAlias(weak), false, weak)
for (const strong of ['Doraemon Movie 25', 'Monogatari Second Season', 'Attack on Titan: Crimson Bow and Arrow']) assert.ok(isStrongCatalogAlias(strong), strong)

// 3. Match titles gain each alias as written, never a name the expander derives from it: `MF Ghost: Staffel 2` (the second season)
// expands to the bare `MF Ghost`, the first season's own name; `Doraemon Movie 25: Nobita no Wan Nyan Jikuuden` to its cut
// `Doraemon Movie 25 Nobita no Wan`.
for (const [id, rows] of Object.entries(table.aliases)) {
  const keys = new Set(rows.map(([title]) => foldAlnum(title)))
  for (const spelling of withCatalogAliasTitles([], id)) assert.ok(keys.has(foldAlnum(spelling)), `${id}: ${spelling}`)
}
const derived = (alias) => expandTitleVariants([alias]).titles.filter((spelling) => foldAlnum(spelling) !== foldAlnum(alias))
assert.ok(derived('MF Ghost: Staffel 2').some((spelling) => foldAlnum(spelling) === 'mfghost'), 'the expander does derive the head')
assert.ok(!withCatalogAliasTitles([], 171642).some((spelling) => foldAlnum(spelling) === 'mfghost'), 'MF Ghost 2nd Season never gains `MF Ghost`')
// A name two sources cross-list between seasons is neither season's (`Nitengojigen no Ririsa`, given by manami to the second season
// of 2.5-jigen no Ririsa too).
for (const id of [158559, 185515]) assert.ok(!catalogAliasesFor(id).some((title) => foldAlnum(title) === 'nitengojigennoririsa'), String(id))
// Nor one the resolver reads, its installment words off, as another work's name (replay 9ceee63f opened the first season's
// `[Erai-raws] Komi-san wa Komyushou Desu - 01 ~ 12` for season 2 through `Komyushou Desu. Part 2`, and `Overture to a New War`
// for Golden Wings through `Legend of the Galactic Heroes Movie 3`).
const lacks = (id, key) => assert.ok(!catalogAliasesFor(id).some((title) => foldAlnum(title).startsWith(key)), `${id}: ${key}`)
lacks(142984, 'komyushoudesu')
lacks(142984, 'komisanwakomyushoudesupart')
lacks(3015, 'legendofthegalacticheroesmovie')
lacks(3015, 'legendofthegalacticheroesova')
// Nor an extra's name made of its franchise's head and a kind word, which the verifier holds as no identity on its own (gate
// h66ed9d4v2: `Blood Lad Ex` proved the `[JacobSwaggedUp] Blood Lad - EX` file of the TV pack for the OVA 18441, in neg:pk_rel
// cases 219647 and 83236; `Megalobox Shorts` proved `Shorts/[Grp] Megalo Box Shorts - 01` for Megalo Box Tokubetsu-hen 102309,
// whose file in r16:r15f3:d3:9017:102309:1 is `Specials/... SP01`).
lacks(18441, 'bloodladex')
for (const key of ['megaloboxshorts', 'megaloboxpicturedrama', 'megaloboxaudiodrama']) lacks(102309, key)
assert.deepEqual(withCatalogAliasTitles(['Show'], 'no-such-work'), ['Show'])

// 4. A built target gains them in its match and literal titles, and its search view (`searchTargetOf`) is the target as it was:
// the same title lists, string for string, while what a search learns (AnimeTosho's AniDB id) reaches the target itself.
{
  const id = Number(Object.keys(table.aliases)[0])
  const [alias] = catalogAliasesFor(id)
  const titles = ['Own Title', 'own title']
  const rawSearchTitles = ['Own Title']
  // One spelling already the catalog's own stays in the search view (it was searched before).
  const owned = withCatalogAliasTitles([], id)[0]
  const target = addCatalogAliases({ anilistId: id, titles: [...titles, owned], rawSearchTitles: rawSearchTitles.slice(), oversizeIdentity: { rawSearchTitles: rawSearchTitles.slice() } })
  assert.ok(target.titles.includes(alias) && target.rawSearchTitles.includes(alias) && target.oversizeIdentity.rawSearchTitles.includes(alias))
  const view = searchTargetOf(target)
  assert.deepEqual(view.titles, [...titles, owned])
  assert.deepEqual(view.rawSearchTitles, rawSearchTitles)
  assert.deepEqual(view.oversizeIdentity.rawSearchTitles, rawSearchTitles)
  assert.deepEqual({ ...view }.titles, [...titles, owned], 'a spread of the view reads the view')
  view.anidbAid = 4242
  assert.equal(target.anidbAid, 4242, 'a search writes through to the target')
  // A work without aliases is left as it is, and so is its search view.
  const plain = addCatalogAliases({ anilistId: -1, titles: ['X'], rawSearchTitles: ['X'] })
  assert.equal(plain.catalogAliasTitles, undefined)
  assert.equal(searchTargetOf(plain), plain)
}

// 5. Never a search: the catalog's search order and match set are AniList's and ani.zip's alone.
for (const id of Object.keys(table.aliases).slice(0, 200)) {
  const media = { id: Number(id), title: { romaji: `Romaji ${id}` }, synonyms: [] }
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, { mappingTitles: [] })
  for (const alias of catalogAliasesFor(id)) {
    assert.ok(!searchPriority.includes(alias) && !matchTitles.includes(alias), `${id}: ${alias}`)
  }
}

console.log('catalogAliases selftest ok')
