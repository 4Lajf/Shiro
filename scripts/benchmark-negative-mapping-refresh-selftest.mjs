import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { digest, readSavedResponse, validateMappingPage, classifyMappingCandidate } from './benchmark-negative-mapping-refresh.mjs'

const media = { id: 199353, idMal: 60597, type: 'ANIME', format: 'ONA', episodes: 12 }
const body = rows => ({ data: { Page: { media: rows, pageInfo: { hasNextPage: false } } } })
test('direct pages require exact native MAL identity and anime type', () => {
  assert.deepEqual(validateMappingPage(body([media]), [60597]).media, [media])
  for (const patch of [{ idMal: 1 }, { idMal: '60597' }, { id: '199353' }, { type: 'MANGA' }]) assert.throws(() => validateMappingPage(body([{ ...media, ...patch }]), [60597]), /binding/)
  assert.throws(() => validateMappingPage(body([media, media]), [60597]), /binding/)
  assert.throws(() => validateMappingPage({ errors: [{ message: 'failed' }] }, [60597]))
})
test('precise AniList lead cannot imply a missing MAL identity', () => {
  const candidate = { ...media, idMal: null }
  assert.equal(validateMappingPage({ data: { Media: candidate } }, [], 199353).media[0].id, 199353)
  assert.throws(() => validateMappingPage({ data: { Media: candidate } }, [], 199354), /binding/)
  assert.ok(classifyMappingCandidate({ malId: 60597, type: 'ONA', episodes: 12 }, [candidate], new Set()).reasons.includes('exact_mal_identity_not_bound'))
})
test('many-to-one, format and episode mismatches remain held', () => {
  const source = { malId: 60597, type: 'ONA', episodes: 12 }
  assert.equal(classifyMappingCandidate(source, [media], new Set()).status, 'identity_bound_candidate')
  assert.ok(classifyMappingCandidate(source, [media], new Set([199353])).reasons.includes('already_assigned_anilist_identity'))
  assert.ok(classifyMappingCandidate(source, [{ ...media, format: 'TV' }], new Set()).reasons.includes('format_scope_mismatch'))
  assert.ok(classifyMappingCandidate(source, [{ ...media, episodes: 24 }], new Set()).reasons.includes('episode_count_scope_mismatch'))
  assert.equal(classifyMappingCandidate(source, [media, { ...media, id: 1 }], new Set()).status, 'ambiguous_multiple_direct_candidates')
})
test('resume uses exact request, scope, status and raw response hashes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'negative-mapping-'))
  try {
    const request = { query: 'fixture', variables: { ids: [60597], page: 1 } }, scope = 'scope'
    assert.equal(readSavedResponse(dir, request, scope), null)
    const raw = JSON.stringify(body([media])), responseSha256 = digest(raw), responseFile = `${responseSha256}.response.txt`
    fs.writeFileSync(path.join(dir, responseFile), raw)
    const receipt = { endpoint: 'https://graphql.anilist.co', request, requestSha256: digest(JSON.stringify(request)), scopeSha256: scope, responseSha256, responseFile, status: 200 }
    const file = path.join(dir, `${receipt.requestSha256}.complete.json`)
    const save = value => fs.writeFileSync(file, JSON.stringify(value))
    save(receipt)
    assert.equal(readSavedResponse(dir, request, scope).resumed, true)
    assert.throws(() => readSavedResponse(dir, request, 'wrong'), /binding/)
    for (const patch of [{ status: 429 }, { responseFile: '../escape' }, { request: { ...request, variables: { ids: [1] } } }, { endpoint: 'https://example.com' }]) {
      save({ ...receipt, ...patch }); assert.throws(() => readSavedResponse(dir, request, scope))
    }
    save(receipt); fs.writeFileSync(path.join(dir, responseFile), '{}')
    assert.throws(() => readSavedResponse(dir, request, scope), /digest/)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
