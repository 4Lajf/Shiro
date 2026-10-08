// Fresh public mapping evidence only; never edits a library or certification ledger.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import './windows-fs-retry.mjs'

export const digest = value => createHash('sha256').update(value).digest('hex')
const endpoint = 'https://graphql.anilist.co'
const fields = 'id idMal type title { romaji english native } format episodes status startDate { year month day }'
const query = `query($ids:[Int],$page:Int){Page(page:$page,perPage:50){pageInfo{hasNextPage}media(idMal_in:$ids,type:ANIME){${fields}}}}`
const leadQuery = `query($id:Int){Media(id:$id,type:ANIME){${fields}}}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const atomic = (file, value) => { const tmp = `${file}.tmp-${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file) }

export function validateMappingPage (body, requestedIds, exactId = null) {
  if (!body || body.errors?.length) throw new Error('graphql_errors_or_missing_body')
  const media = exactId == null ? body.data?.Page?.media : body.data?.Media ? [body.data.Media] : []
  if (!Array.isArray(media) || media.length > 50 || exactId == null && typeof body.data?.Page?.pageInfo?.hasNextPage !== 'boolean') throw new Error('mapping_page_invalid')
  const seen = new Set()
  for (const row of media) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0 || row.type !== 'ANIME' || seen.has(row.id) ||
        exactId != null && row.id !== exactId || exactId == null && (!Number.isSafeInteger(row.idMal) || !requestedIds.includes(row.idMal))) throw new Error('mapping_identity_binding_invalid')
    seen.add(row.id)
  }
  return { media, hasNextPage: exactId == null ? body.data.Page.pageInfo.hasNextPage : false }
}

export function classifyMappingCandidate (source, candidates, existingIds) {
  if (!candidates.length) return { status: 'no_direct_mapping', candidates: [] }
  if (candidates.length !== 1) return { status: 'ambiguous_multiple_direct_candidates', candidates }
  const row = candidates[0], reasons = []
  if (row.idMal !== source.malId) reasons.push('exact_mal_identity_not_bound')
  if (existingIds.has(row.id)) reasons.push('already_assigned_anilist_identity')
  const formats = { TV: ['TV', 'TV_SHORT'], 'TV SPECIAL': ['SPECIAL'], MOVIE: ['MOVIE'], OVA: ['OVA'], ONA: ['ONA'], SPECIAL: ['SPECIAL', 'OVA', 'MUSIC'], MUSIC: ['MUSIC'], CM: ['SPECIAL', 'MUSIC'], PV: ['SPECIAL', 'MUSIC'] }
  if (!(formats[String(source.type).toUpperCase()] || []).includes(row.format)) reasons.push('format_scope_mismatch')
  if (source.episodes != null && row.episodes != null && source.episodes !== row.episodes) reasons.push('episode_count_scope_mismatch')
  if (source.startDate?.year != null && row.startDate?.year != null &&
      (source.startDate.year !== row.startDate.year || source.startDate.month != null && row.startDate.month != null && source.startDate.month !== row.startDate.month)) reasons.push('start_date_scope_mismatch')
  return { status: reasons.length ? 'identity_candidate_requires_scope_review' : 'identity_bound_candidate', reasons, candidates }
}

export function readSavedResponse (directory, request, scopeSha256) {
  const requestSha256 = digest(JSON.stringify(request))
  const file = path.join(directory, `${requestSha256}.complete.json`)
  if (!fs.existsSync(file)) return null
  const receipt = JSON.parse(fs.readFileSync(file))
  if (receipt.requestSha256 !== requestSha256 || receipt.scopeSha256 !== scopeSha256 || receipt.endpoint !== endpoint ||
      JSON.stringify(receipt.request) !== JSON.stringify(request) || !/^[a-f0-9]{64}\.response\.txt$/.test(receipt.responseFile)) throw new Error('resume_request_binding_mismatch')
  const raw = fs.readFileSync(path.join(directory, receipt.responseFile))
  if (digest(raw) !== receipt.responseSha256 || receipt.status !== 200) throw new Error('resume_response_digest_mismatch')
  return { body: JSON.parse(raw), receiptPath: file, receiptSha256: digest(fs.readFileSync(file)), responsePath: path.join(directory, receipt.responseFile), responseSha256: receipt.responseSha256, resumed: true }
}

export async function runRefresh ({ libraryPath, outputDirectory }) {
  const libraryBytes = fs.readFileSync(libraryPath), library = JSON.parse(libraryBytes)
  const sourceRows = library.unmappedMalRows
  if (library.malRanking?.sourceRows?.length !== 10000 || sourceRows?.length !== 345 ||
      new Set(sourceRows.map(row => row.malId)).size !== 345 || sourceRows.some(row => !Number.isSafeInteger(row.malId) || row.malId <= 0)) throw new Error('expected_original_345_negative_scope')
  const ids = sourceRows.map(row => row.malId).sort((a, b) => a - b)
  const sourceById = new Map(library.malRanking.sourceRows.map(row => [row.malId, row]))
  for (const row of sourceRows) {
    if (sourceById.get(row.malId)?.rank !== row.rank || row.anizipResolution?.outcome !== 'unmapped' ||
        digest(JSON.stringify(row.anizipResolution.response)) !== row.anizipResolution.responseSha256) throw new Error('negative_scope_evidence_invalid')
  }
  fs.mkdirSync(outputDirectory, { recursive: true })
  const evidenceDirectory = path.join(outputDirectory, 'evidence'); fs.mkdirSync(evidenceDirectory, { recursive: true })
  const identity = { version: 'negative-mal-direct-refresh-v1', diagnosticOnly: true, librarySha256: digest(libraryBytes), malIds: ids,
    endpoint, pageSize: 50, maxPagesPerBatch: 20, maxAttempts: 5, minimumRequestGapMs: 5000,
    scriptSha256: digest(fs.readFileSync(fileURLToPath(import.meta.url))), ioHelperSha256: digest(fs.readFileSync(new URL('./windows-fs-retry.mjs', import.meta.url))), lead: { malId: 60597, anilistId: 199353 } }
  const scopeSha256 = digest(JSON.stringify(identity)), manifestPath = path.join(outputDirectory, 'manifest.json')
  if (fs.existsSync(manifestPath)) {
    const old = JSON.parse(fs.readFileSync(manifestPath))
    if (old.scopeSha256 !== scopeSha256 || digest(JSON.stringify(old.identity)) !== scopeSha256) throw new Error('resume_scope_or_source_changed')
  } else atomic(manifestPath, { identity, scopeSha256, startedAt: new Date().toISOString() })
  const lockPath = path.join(outputDirectory, 'refresh.lock')
  const lock = fs.openSync(lockPath, 'wx'); fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }))
  let nextRequestAt = 0
  const requestReceipts = [], mediaByMal = new Map(), failures = []
  const log = value => { console.log(JSON.stringify(value)); atomic(path.join(outputDirectory, 'progress.json'), { ...value, at: new Date().toISOString(), pid: process.pid, scopeSha256 }) }
  const waitUntil = async at => { while (Date.now() < at) { log({ phase: 'rate_limit_wait', remainingMs: at - Date.now() }); await sleep(Math.min(30000, at - Date.now())) } }
  async function request (payload) {
    const saved = readSavedResponse(evidenceDirectory, payload, scopeSha256)
    if (saved) { requestReceipts.push({ path: saved.receiptPath, sha256: saved.receiptSha256, responsePath: saved.responsePath, responseSha256: saved.responseSha256 }); return saved.body }
    const serialized = JSON.stringify(payload), requestSha256 = digest(serialized)
    for (let attempt = 1; attempt <= identity.maxAttempts; attempt++) {
      await waitUntil(nextRequestAt)
      const startedAt = new Date().toISOString()
      let response, raw, error = null
      try {
        response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: serialized, signal: AbortSignal.timeout(20000) })
        raw = await response.text()
        if (Buffer.byteLength(raw) > 5 * 1024 * 1024) throw new Error('response_too_large')
      } catch (caught) { error = caught.name === 'TimeoutError' ? 'request_timeout' : String(caught.message).slice(0, 200) }
      const finishedAt = new Date().toISOString(), status = response?.status ?? null
      const responseSha256 = raw == null ? null : digest(raw), responseFile = raw == null ? null : `${responseSha256}.response.txt`
      if (responseFile && !fs.existsSync(path.join(evidenceDirectory, responseFile))) fs.writeFileSync(path.join(evidenceDirectory, responseFile), raw, { flag: 'wx' })
      const headers = Object.fromEntries(['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].map(name => [name, response?.headers.get(name) ?? null]))
      const receipt = { endpoint, request: payload, requestSha256, scopeSha256, startedAt, finishedAt, attempt, status, headers, responseFile, responseSha256, error }
      const receiptFile = path.join(evidenceDirectory, `${requestSha256}.${Date.now()}.${attempt}.attempt.json`)
      fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2), { flag: 'wx' })
      nextRequestAt = Date.now() + identity.minimumRequestGapMs
      if (headers['x-ratelimit-remaining'] === '0') nextRequestAt = Math.max(nextRequestAt, Number(headers['x-ratelimit-reset']) * 1000 + 1000 || 0)
      if (!Number.isFinite(nextRequestAt) || nextRequestAt - Date.now() > 15 * 60 * 1000) throw new Error('server_rate_reset_exceeds_run_budget')
      let body
      try { body = raw == null ? null : JSON.parse(raw) } catch {}
      if (!error && status === 200 && body && !body.errors?.length) {
        // Structural and identity validation happens before a success can be resumed.
        validateMappingPage(body, payload.variables.ids || [], payload.variables.id ?? null)
        const complete = path.join(evidenceDirectory, `${requestSha256}.complete.json`)
        atomic(complete, receipt)
        requestReceipts.push({ path: complete, sha256: digest(fs.readFileSync(complete)), responsePath: path.join(evidenceDirectory, responseFile), responseSha256 })
        return body
      }
      const retryable = error || status === 429 || status >= 500 || body?.errors?.some(row => [429, 500, 502, 503, 504].includes(row.status))
      if (!retryable || attempt === identity.maxAttempts) throw new Error(`request_failed:${status || error || 'invalid_json'}`)
      const retryAfter = headers['retry-after'], seconds = Number(retryAfter)
      const deadline = retryAfter ? Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(retryAfter) : 0
      const delay = Math.max(5000 * 2 ** (attempt - 1), deadline - Date.now() || 0)
      if (delay > 15 * 60 * 1000) throw new Error('server_retry_after_exceeds_run_budget')
      nextRequestAt = Math.max(nextRequestAt, Date.now() + delay)
    }
  }
  try {
    for (let offset = 0; offset < ids.length; offset += 50) {
      const batch = ids.slice(offset, offset + 50), collected = [], seen = new Set()
      try {
        for (let page = 1; page <= identity.maxPagesPerBatch; page++) {
          log({ phase: 'mapping_batch', completed: offset, total: ids.length, batch: offset / 50 + 1, page })
          const body = await request({ query, variables: { ids: batch, page } })
          const decoded = validateMappingPage(body, batch)
          for (const media of decoded.media) { if (seen.has(media.id)) throw new Error('duplicate_cross_page_identity'); seen.add(media.id); collected.push(media) }
          if (!decoded.hasNextPage) break
          if (page === identity.maxPagesPerBatch || !decoded.media.length) throw new Error('incomplete_mapping_pages')
        }
        for (const id of batch) mediaByMal.set(id, collected.filter(media => media.idMal === id))
      } catch (error) { failures.push({ ids: batch, error: error.message }) }
    }
    let lead = null
    try { lead = validateMappingPage(await request({ query: leadQuery, variables: { id: 199353 } }), [], 199353).media[0] ?? null }
    catch (error) { failures.push({ lead: 199353, error: error.message }) }
    const existingIds = new Set(library.entries.map(row => row.id)), counts = {}
    const rows = sourceRows.map(source => {
      const candidates = mediaByMal.get(source.malId)
      const direct = candidates ? classifyMappingCandidate(source, candidates, existingIds) : { status: 'request_unproven', candidates: [] }
      const row = { malId: source.malId, title: source.title, certified: false, ...direct }
      if (source.malId === 60597) row.exactIdLead = lead ? classifyMappingCandidate(source, [lead], existingIds) : { status: 'no_exact_id_lead' }
      counts[row.status] = (counts[row.status] || 0) + 1
      return row
    })
    if (digest(fs.readFileSync(libraryPath)) !== identity.librarySha256 || digest(fs.readFileSync(fileURLToPath(import.meta.url))) !== identity.scriptSha256 || digest(fs.readFileSync(new URL('./windows-fs-retry.mjs', import.meta.url))) !== identity.ioHelperSha256) throw new Error('input_changed_during_refresh')
    for (const receipt of requestReceipts) if (digest(fs.readFileSync(receipt.path)) !== receipt.sha256 || digest(fs.readFileSync(receipt.responsePath)) !== receipt.responseSha256) throw new Error('request_receipt_changed')
    const result = { diagnosticOnly: true, certified: false, scopeSha256, completedAt: new Date().toISOString(), counts, failures, requestReceipts, rows,
      limitation: 'Fresh exhaustive direct AniList idMal observations plus one exact-ID lead. No ani.zip refresh, title inference, library update or certification promotion. Bound candidates still require target construction and complete benchmark evidence.' }
    atomic(path.join(outputDirectory, 'report.json'), result)
    log({ phase: 'complete', completed: 345, total: 345, counts, failures: failures.length })
    return result
  } finally { fs.closeSync(lock); fs.unlinkSync(lockPath) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [libraryPath, outputDirectory] = process.argv.slice(2)
  if (!libraryPath || !outputDirectory) throw new Error('Usage: node scripts/benchmark-negative-mapping-refresh.mjs <full-library.json> <separate-output-directory>')
  runRefresh({ libraryPath: path.resolve(libraryPath), outputDirectory: path.resolve(outputDirectory) }).then(result => { process.exitCode = result.failures.length ? 2 : 0 }).catch(error => { console.error(error.message); process.exitCode = 1 })
}
