/**
 * The end-of-run transient retry of a strict probe run (library-search-audit.mjs `--transient-retry`).
 *
 * The app holds a show whose stronger release did not answer and asks again at its next poll. A
 * probe asks once: a magnet swarm that served no metadata within its 60 s window is a recorded,
 * stored silence (`magnet_metadata_timeout_no_peers` / `magnet_metadata_timeout`), and the walk moved
 * on. After the main pass, this retry probes each such miss row once more, with only that silence
 * asked again (the transport's `retryUnanswered`): every other stored answer is served as recorded,
 * a 404 included, and answers about the present (nyaa existence, seeders) are measured again for the
 * row as on any later pass, so a release nyaa deleted since is refused (fail closed).
 *
 * The plan (`<progress>/transient-retry/plan.json`) is made once per run, from the terminal rows; each
 * planned row's first probe is kept under `transient-retry/first/`, and its retried row carries the
 * `transientRetry` label (the first outcome), which the report shows. A planned row is retried once:
 * a later pass finds its labelled row and leaves it.
 *
 * Nothing here is used by the Electron app.
 */
import fs from 'node:fs'
import path from 'node:path'

export const TRANSIENT_RETRY_VERSION = 'transient-retry-v1'
export const TRANSIENT_RETRY_DIRECTORY = 'transient-retry'
export const TRANSIENT_RETRY_PLAN_FILE = 'plan.json'
/** Where a retried row's first probe is kept (never read as a probe row: not in the progress directory itself). */
export const TRANSIENT_RETRY_FIRST_DIRECTORY = 'first'
/** The manifest fetch reasons of a magnet swarm that did not answer within its window: transient. */
export const TRANSIENT_DELIVERY_FETCH_REASONS = Object.freeze(['magnet_metadata_timeout', 'magnet_metadata_timeout_no_peers'])
/** The nyaa existence verdict of a release nyaa deleted (nyaaExistence.js): never retried. */
const NYAA_DELETED_VERDICT = 'deleted'

const normalizedHash = value => {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/**
 * The delivery attempts of a row that ended on a transient failure: the walk inspected the release
 * and its magnet swarm served no metadata. Only a miss row (a delivered row keeps its delivery), only
 * a v11 row (`reexecutable`: its silence is a stored answer the retry can ask again), never the row that
 * captured the run's relations artifact, never a release nyaa answered deleted for.
 * @param {any} row a probe row @param {{ reexecutable: (row: any) => boolean }} opts
 * @returns {Array<{ hash: string, title: string | null, fetchReason: string }>}
 */
export function transientDeliveryAttempts (row, { reexecutable }) {
  if (row?.status !== 'miss' || row?.transientRetry || !reexecutable(row)) return []
  if (row?.strictReplay?.runtimeCache?.relations?.mode === 'capturing_fresh') return []
  const out = []
  for (const attempt of row?.productionSelection?.deliverySelection?.attempts || []) {
    const inspection = attempt?.selectedFileVerification
    if (attempt?.reason !== 'delivery_unavailable' || inspection?.source !== 'magnet_metadata') continue
    if (!TRANSIENT_DELIVERY_FETCH_REASONS.includes(String(inspection?.fetchReason || ''))) continue
    if (attempt?.nyaaExistence?.verdict === NYAA_DELETED_VERDICT) continue
    const hash = normalizedHash(attempt?.selected?.infoHash) || normalizedHash(inspection?.expectedInfoHash)
    if (!hash) continue
    out.push({ hash, title: attempt?.selected?.title ?? null, fetchReason: String(inspection.fetchReason) })
  }
  return out
}

/** The first outcome a retried row's label keeps. @param {any} row */
function firstOutcome (row) {
  const walk = row?.productionSelection?.deliverySelection
  return { status: row?.status ?? null, missClass: row?.missClass ?? null, probedAt: row?.probedAt ?? null,
    walkEnd: walk?.reason ?? row?.productionSelection?.reason ?? null }
}

const planDir = progress => path.join(progress, TRANSIENT_RETRY_DIRECTORY)
const planPath = progress => path.join(planDir(progress), TRANSIENT_RETRY_PLAN_FILE)
const firstPath = (progress, id) => path.join(planDir(progress), TRANSIENT_RETRY_FIRST_DIRECTORY, `probe-${Number(id)}.json`)
const probePath = (progress, id) => path.join(progress, `probe-${Number(id)}.json`)

function writeJsonAtomic (file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.partial`
  fs.writeFileSync(staged, JSON.stringify(value, null, 2))
  fs.renameSync(staged, file)
}

/** The run's retry plan, or null before one is made. @param {string} progress */
export function readTransientRetryPlan (progress) {
  const file = planPath(progress)
  if (!fs.existsSync(file)) return null
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (plan?.version !== TRANSIENT_RETRY_VERSION || !Array.isArray(plan.ids) || !plan.rows || typeof plan.rows !== 'object') {
    throw new Error(`transient_retry_plan_invalid:${file}`)
  }
  return plan
}

/**
 * Make the run's plan (once) and set each planned row's first probe aside, so the scan probes it
 * again. Idempotent: a resumed pass re-reads the plan and moves only what is still in place; a row
 * already retried (its probe carries `transientRetry`) is left. Returns the plan and the ids still
 * to probe.
 * @param {{ progress: string, ids: number[], readRow: (id: number) => any, reexecutable: (row: any) => boolean, now?: () => number }} opts
 *   `ids`: the run's workload ids; `readRow`: the row's probe (null when it has none)
 */
export function prepareTransientRetry ({ progress, ids, readRow, reexecutable, now = Date.now }) {
  let plan = readTransientRetryPlan(progress)
  if (!plan) {
    const rows = {}
    for (const id of ids) {
      const row = readRow(id)
      const attempts = row ? transientDeliveryAttempts(row, { reexecutable }) : []
      if (attempts.length) rows[String(id)] = { first: firstOutcome(row), attempts }
    }
    plan = { version: TRANSIENT_RETRY_VERSION, createdAt: new Date(now()).toISOString(), ids: Object.keys(rows).map(Number), rows }
    writeJsonAtomic(planPath(progress), plan)
  }
  const pending = []
  for (const id of plan.ids) {
    const live = probePath(progress, id)
    const first = firstPath(progress, id)
    const row = fs.existsSync(live) ? JSON.parse(fs.readFileSync(live, 'utf8')) : null
    if (row?.transientRetry) continue
    if (row) {
      if (fs.existsSync(first)) throw new Error(`transient_retry_first_probe_exists:${id}`)
      fs.mkdirSync(path.dirname(first), { recursive: true })
      // One rename: the row is either still the first probe (planned, not moved) or pending again.
      fs.renameSync(live, first)
    } else if (!fs.existsSync(first)) {
      throw new Error(`transient_retry_first_probe_missing:${id}`)
    }
    pending.push(id)
  }
  return { plan, pending }
}

/**
 * The label a retried row carries: the first outcome and the attempts that ended transient.
 * @param {any} planned `plan.rows[id]`
 */
export function transientRetryLabel (planned) {
  return { version: TRANSIENT_RETRY_VERSION, pass: 1, first: planned.first, attempts: planned.attempts }
}

/**
 * The report's view of a row's label, or null for a row that was not retried.
 * @param {any} row a probe row
 */
export function reportTransientRetry (row) {
  const label = row?.transientRetry
  if (!label || label.version !== TRANSIENT_RETRY_VERSION) return null
  return { firstStatus: label.first?.status ?? null, firstMissClass: label.first?.missClass ?? null,
    attempts: Array.isArray(label.attempts) ? label.attempts.length : 0 }
}
