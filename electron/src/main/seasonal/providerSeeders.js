/** Missing/malformed availability is unknown; an explicitly measured zero remains zero. */
export function measuredSeederCount (value) {
  if (typeof value === 'string') {
    value = value.trim()
    if (!/^\d+$/.test(value)) return null
    value = Number(value)
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}
