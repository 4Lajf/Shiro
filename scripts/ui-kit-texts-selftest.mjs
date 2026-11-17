/**
 * The UI Kit's lists of pop-ups and hover texts (common/routes/showcase/texts.generated.js) are the app's own, as its code stands:
 * a pop-up or hover text added, changed or removed without running common/routes/showcase/collectTexts.mjs fails here (R339: the same code drives
 * the kit). Also: every reason code the poster mark can show is listed by reasons.js for the kit's reasons scene.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-texts-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { collect, render } from '../common/routes/showcase/collectTexts.mjs'

const written = readFileSync(new URL('../common/routes/showcase/texts.generated.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const now = collect()
assert.equal(written, render(now), 'texts.generated.js is behind the code: run node common/routes/showcase/collectTexts.mjs')
assert.ok(now.popups.length > 50 && now.hovers.length > 50, `pop-ups ${now.popups.length}, hover texts ${now.hovers.length}`)
assert.ok(now.popups.some((p) => p.title === 'Could not open the file'), 'a known pop-up is found')

const reasons = await import('../common/modules/seasonal/grab/reasons.js')
assert.ok(reasons.REASON_CODES.length > 40, `reason codes: ${reasons.REASON_CODES.length}`)
for (const code of reasons.REASON_CODES) assert.notEqual(reasons.reasonInfo(code).label, reasons.reasonInfo('no-such-code').label, `${code} has its own words`)
for (const cause of reasons.ENQUEUE_CAUSE_CODES) assert.ok(reasons.enqueueCauseInfo(cause).label, cause)
console.log(`ui-kit-texts selftest: ok (${now.popups.length} pop-ups, ${now.hovers.length} hover texts, ${reasons.REASON_CODES.length} reasons)`)
