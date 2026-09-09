// Read-only inventory for batching fixes after a frozen benchmark run.
// These are live-gate diagnostics, not independent certification or ground truth.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { classifyProbeGates, GATE_METRIC } from '../.local/scripts/probe-gates.mjs'

const directory = process.argv[2]
if (!directory) throw new Error('Usage: node --experimental-default-type=module scripts/benchmark-miss-ledger.mjs <probe-directory>')
const outcomes = {}
const groups = new Map()
const rows = []
for (const name of fs.readdirSync(directory).filter(name => /^probe-\d+\.json$/.test(name)).sort()) {
  const bytes = fs.readFileSync(path.join(directory, name))
  const probe = JSON.parse(bytes)
  const gate = classifyProbeGates(probe)
  outcomes[gate.outcome] = (outcomes[gate.outcome] || 0) + 1
  if (gate.outcome === 'certified') continue
  const selection = probe.productionSelection
  const attempts = (selection?.deliverySelection?.attempts || []).map(attempt => {
    const proof = attempt.selectedFileVerification?.verification
    return {
      hash: attempt.selected?.infoHash, title: attempt.selected?.title,
      reason: attempt.reason, verdict: proof?.verdict,
      conflicts: proof?.conflicts || [], uncertainties: proof?.uncertainties || []
    }
  })
  const reasons = new Set(attempts.flatMap(attempt => [...attempt.conflicts, ...attempt.uncertainties]))
  const stopReason = selection?.deliverySelection?.reason || probe.missClass || probe.status
  reasons.add(`stop:${stopReason}`)
  for (const reason of reasons) {
    if (!groups.has(reason)) groups.set(reason, [])
    groups.get(reason).push(probe.id)
  }
  rows.push({ id: probe.id, title: probe.title, file: name,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    outcome: gate.outcome, why: gate.why, stopReason, attempts })
}
console.log(JSON.stringify({ diagnosticOnly: true, metric: GATE_METRIC,
  capturedAt: new Date().toISOString(), directory: path.resolve(directory), outcomes,
  note: 'Each reason counts an entry once; groups overlap. A rejected candidate does not prove a wrong download. Live files are read individually, not an atomic corpus snapshot.',
  groups: [...groups].map(([reason, ids]) => ({ reason, count: ids.length, ids }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)), rows
}, null, 2))
