import assert from 'node:assert/strict'
import { shouldDiagnoseSavedExclusions } from './tv-selection-replay-post-cap.mjs'

const baselineCertifiedCurrentUnresolved = {
  baselineOutcome: 'certified', deliveryReason: 'delivery_attempt_limit'
}
assert.equal(shouldDiagnoseSavedExclusions(baselineCertifiedCurrentUnresolved), true,
  'historical certification must not hide a current capped failure')
assert.equal(shouldDiagnoseSavedExclusions({ baselineOutcome: 'certified', deliveryReason: null }), false)
assert.equal(shouldDiagnoseSavedExclusions({ baselineOutcome: 'unproven', deliveryReason: 'no_result' }), true,
  'existing non-certified diagnostics remain in scope')
console.log('tv-selection-replay post-cap scope selftest passed')
