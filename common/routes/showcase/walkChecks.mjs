/**
 * The UI Kit walk's checks (R7, his choice U8 of 14 Nov: "Do that walk as part of the UI Kit work and show me what fails"; R339).
 * The walker (scripts/uikit-walk.mjs) reads each scene and state of a development build and hands what it read to these functions,
 * so the rules are the same code that scripts/uikit-walk-selftest.mjs tests.
 *
 * - Repeated labels: inside one card, row, dialog or menu (an element with 2 to 12 pieces of text), two pieces saying the same thing:
 *   the same words (case, spaces and a trailing colon or full stop ignored), or a bare number beside the same number with a word
 *   ("12" beside "12 episodes" or "Episode 12").
 * - Silent presses: a button pressed once whose page shows no change within 1 s (its text, open menus, dialogs, pop-ups and the
 *   scene's markup all the same before and after).
 *
 * `collectBoxes` and `pageSignature` run inside the page (the walker sends their source), so they use nothing from this module.
 */

/** @param {string} s */
export function normLabel (s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[:.]+$/, '').trim()
}

/** The number a piece names when it is a bare number or a number with one or two words ("12", "12 episodes", "Episode 12"). */
function numberOf (s) {
  const m = s.match(/^(\d+)$/) || s.match(/^(\d+) [^\d\s]+( [^\d\s]+)?$/) || s.match(/^[^\d\s]+( [^\d\s]+)? (\d+)$/)
  if (!m) return null
  return m[1] && /^\d+$/.test(m[1]) ? m[1] : m[2]
}

/**
 * Pairs of pieces in one box that say the same thing.
 * @param {string[]} pieces the text of each child of the box
 * @returns {Array<{ words: string, other: string }>}
 */
export function repeatedLabels (pieces) {
  const texts = pieces.map(normLabel).filter((t) => t && t.length < 80)
  if (texts.length < 2 || texts.length > 12) return []
  const found = []
  const reported = new Set()
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i]
      const b = texts[j]
      let same = a === b
      if (!same) {
        // A bare number beside the same number with a word: one of the two must be the bare number, or "3 days" beside
        // "3 episodes" would count.
        const na = numberOf(a)
        const nb = numberOf(b)
        same = na !== null && na === nb && (/^\d+$/.test(a) || /^\d+$/.test(b))
      }
      const key = [a, b].sort().join('\u0000')
      if (same && !reported.has(key)) {
        reported.add(key)
        found.push({ words: b, other: a })
      }
    }
  }
  return found
}

/**
 * Runs in the page: every visible box under `root` with 2 to 12 pieces of text among its children, with a short name for it.
 * @param {Element} root
 */
export function collectBoxes (root) {
  const out = []
  for (const box of root.querySelectorAll('div, li, tr, button, a, label, section, [role=menu], [role=dialog]')) {
    const r = box.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    const pieces = [...box.children].map((c) => (c.innerText || '').trim()).filter((t) => t && t.length < 80)
    if (pieces.length < 2 || pieces.length > 12) continue
    const cls = typeof box.className === 'string' ? box.className.trim().split(/\s+/).slice(0, 3).join('.') : ''
    out.push({ box: `${box.tagName.toLowerCase()}${cls ? '.' + cls : ''}`, pieces })
  }
  return out
}

/**
 * Runs in the page: one string that changes when anything a viewer could see changes (the page's text, open menus, dialogs,
 * pop-ups, the scene's markup).
 * @param {Document} doc
 */
export function pageSignature (doc) {
  const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h }
  const open = doc.querySelectorAll('[class*=open], [aria-expanded=true], [role=dialog], [data-sonner-toast], [role=menu], [role=tooltip]').length
  const main = doc.querySelector('.showcase-main')
  return `${hash(doc.body.innerText || '')}:${open}:${hash(main ? main.innerHTML : '')}`
}

/**
 * The boxes' repeated labels for one place of the walk, each pair once even when nested boxes show it again.
 * @param {string} where scene and state
 * @param {Array<{ box: string, pieces: string[] }>} boxes
 */
export function repeatedIn (where, boxes) {
  const out = []
  const seen = new Set()
  for (const { box, pieces } of boxes) {
    for (const r of repeatedLabels(pieces)) {
      const key = `${r.words}\u0000${r.other}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ where, box, ...r })
    }
  }
  return out
}

/**
 * The walk's report for him (R7: "show me what fails"): every failure by scene, state, element and words, with its picture.
 * @param {{ scenes: Array<{ scene: string, states: string[] }>, repeated: any[], silent: any[], notes: string[], at?: string, commit?: string }} out
 */
export function reportMarkdown (out) {
  const states = out.scenes.reduce((n, s) => n + Math.max(1, s.states.length), 0)
  const questions = out.questions || []
  return [
    '# UI Kit walk (R7, U8)',
    '',
    `${out.at ? `Walked ${out.at}` : 'Walked'}${out.commit ? ` on commit ${out.commit}` : ''}: ${out.scenes.length} scenes, ${states} states; ` +
      `repeated labels: ${out.repeated.length}; presses with no visible change: ${out.silent.length}; page questions: ${questions.length}.`,
    '',
    '## Scenes and states walked',
    ...out.scenes.map((s) => `- ${s.scene}: ${s.states.length ? s.states.join(', ') : '(one state)'}`),
    '',
    '## Repeated labels',
    ...(out.repeated.length ? out.repeated.map((r) => `- ${r.where}: "${r.words}" beside "${r.other}" (${r.box})${r.picture ? ` [${r.picture}]` : ''}`) : ['- none found']),
    '',
    '## Presses with no visible change within 1 s',
    ...(out.silent.length ? out.silent.map((s) => `- ${s.where}: "${s.button}"${s.picture ? ` [${s.picture}]` : ''}`) : ['- none found']),
    '',
    '## Page questions a press raised (each answered Cancel)',
    ...(questions.length ? questions.map((q) => `- ${q.where}: "${q.button}" raised a ${q.type}: "${q.words}"`) : ['- none']),
    '',
    '## Notes',
    ...(out.notes.length ? out.notes.map((n) => `- ${n}`) : ['- none']),
    ''
  ].join('\n')
}
