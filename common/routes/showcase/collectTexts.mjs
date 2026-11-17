/**
 * The UI Kit's lists of pop-up messages and hover texts (R339: "the pop-up messages and the hover texts" in the UI Kit), read from
 * the app's own code so the kit never keeps its own copy: every `toast.<kind>(...)` call and every hover text (`use:hoverTip=` and
 * `title=` with words) under common/, with the file it is written in. Words built at run time keep their `${...}` parts.
 *
 * Writes common/routes/showcase/texts.generated.js, a list as of the moment it was run: run it again to bring the kit up to date.
 * It is not compared with the code by a test: other work changes pop-ups and hover texts, and must not fail on the kit's list.
 *
 * Run: node common/routes/showcase/collectTexts.mjs            (writes the file)
 *      node common/routes/showcase/collectTexts.mjs --print    (prints what it would write)
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const OUT = join(root, 'common/routes/showcase/texts.generated.js')
const SKIP = new Set(['node_modules', 'showcase'])
// A folder of the original author's that the app never shows: it holds one card that nothing imports (the guard no-leech-text
// keeps that card out of every list).
const NOT_SHOWN_DIR = 'common/routes/torrentManager/components/'

function files (dir) {
  const out = []
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...files(path))
    else if (/\.(svelte|js)$/.test(name) && !/\.selftest\.|\.d\.ts$/.test(name)) out.push(path)
  }
  return out
}

/** The string literal starting at `at` (', " or `), as written between its quotes, and where it ends; null when none starts there. */
function literal (src, at) {
  const q = src[at]
  if (q !== "'" && q !== '"' && q !== '`') return null
  let i = at + 1
  let depth = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') { i += 2; continue }
    if (q === '`' && c === '$' && src[i + 1] === '{') { depth++; i += 2; continue }
    if (q === '`' && depth && c === '}') { depth--; i++; continue }
    if (c === q && !depth) return { text: src.slice(at + 1, i), end: i + 1 }
    if (c === '\n' && q !== '`') return null
    i++
  }
  return null
}

const skipSpace = (src, at) => { while (/\s/.test(src[at] || '')) at++; return at }
const words = (text) => /[A-Za-z]{2,}/.test(text)

export function collect () {
  const popups = []
  const hovers = []
  for (const path of files(join(root, 'common'))) {
    const src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
    const file = relative(root, path).split(sep).join('/')
    if (file.startsWith(NOT_SHOWN_DIR)) continue
    for (const m of src.matchAll(/\btoast\.(error|warning|success|message|info)\(/g)) {
      const start = skipSpace(src, m.index + m[0].length)
      const title = literal(src, start)
      const entry = { kind: m[1], file, title: title ? title.text : null, description: null }
      if (title) {
        // The description, when the options follow at once and give it as written words.
        const rest = src.slice(title.end, title.end + 400)
        const d = /^\s*,\s*\{[^}]*?\bdescription:\s*/.exec(rest)
        if (d) {
          const desc = literal(src, title.end + d[0].length)
          if (desc) entry.description = desc.text
        }
      }
      popups.push(entry)
    }
    if (!path.endsWith('.svelte')) continue
    for (const m of src.matchAll(/use:hoverTip=\{\s*|\btitle=(?=['"{])\{?\s*/g)) {
      const start = m.index + m[0].length
      const text = literal(src, start)
      if (text ? !words(text.text) : false) continue
      // A hover text given as a name (`use:hoverTip={groupTip}`) is kept as that name: its words are made at run time.
      const name = text ? null : (/^[\w.?]+/.exec(src.slice(start)) || [''])[0]
      if (!text && !name) continue
      hovers.push({ file, kind: m[0].startsWith('use:') ? 'hoverTip' : 'title', text: text ? text.text : null, madeBy: name })
    }
  }
  return { popups, hovers }
}

export function render ({ popups, hovers }) {
  return [
    '// Written by common/routes/showcase/collectTexts.mjs from the app\'s own code, as it stood when run; run it again to refresh.',
    `export const POPUPS = ${JSON.stringify(popups, null, 1)}`,
    `export const HOVER_TEXTS = ${JSON.stringify(hovers, null, 1)}`,
    ''
  ].join('\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = render(collect())
  if (process.argv.includes('--print')) process.stdout.write(text)
  else { writeFileSync(OUT, text); console.log(`wrote ${relative(root, OUT)}`) }
}
