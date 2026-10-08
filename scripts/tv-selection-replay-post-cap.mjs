// Historical baseline certification does not determine whether a fresh replay
// needs a post-cap pick diagnostic. A current capped failure always does.
export function shouldDiagnoseSavedExclusions ({ baselineOutcome, deliveryReason }) {
  return baselineOutcome !== 'certified' || deliveryReason === 'delivery_attempt_limit'
}
