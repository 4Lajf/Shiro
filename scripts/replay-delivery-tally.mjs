/**
 * One rule for filing a replayed delivery, shared by the offline replay
 * (tv-selection-replay.mjs) and the unattended runner (benchmark-unresolved-run.mjs), so the
 * runner's progress counts never merge deliveries the replay keeps apart.
 */

/**
 * The replay's tally key for one delivery. A delivery replayed without the nyaa deletion gate
 * (every profile before v9: the gate is live-only and those runs recorded no receipts) is
 * counted apart, `_ungated`, so the headline never mixes it with deletion-checked deliveries.
 * Rows journaled before the gate existed carry no `existenceGate` and are ungated too.
 * @param {{ ok?: boolean, reason?: string | null, existenceGate?: string } | null | undefined} delivery
 */
export function deliveryTallyKey (delivery) {
  if (!delivery?.ok) return `delivery_${delivery?.reason}`
  const key = delivery.reason === 'verified_delivery_availability_unknown' ? 'file_verified_availability_unknown' : 'retained_delivery_diagnostic_ok'
  return delivery.existenceGate === 'recorded_receipts' ? key : `${key}_ungated`
}
