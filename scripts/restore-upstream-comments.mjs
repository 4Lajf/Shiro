// Gives upstream files their own comments back, so a merge from upstream does not conflict on comment wording.
// For every file that exists at the fork base, lines of code that are the same at the base and here are paired;
// between two neighbouring pairs there are only comments and blank lines, and there the base's text is put back.
// Next to code we changed the pairing is ambiguous; there the copy from just before the 2026-11-09 comment pass decides,
// and only for text that is upstream's. Comment lines we added without touching upstream's stay.
//
//   node scripts/restore-upstream-comments.mjs                 list what would change
//   node scripts/restore-upstream-comments.mjs --write         change the files
//   node scripts/restore-upstream-comments.mjs --verify [rev]  prove the files differ from that commit (HEAD) in comments only
//   node scripts/restore-upstream-comments.mjs --left          count comment lines that still differ from the base
//   --all   also the paths in SKIP below     --list-skipped   show them without changing them
//   --only <path-prefix>   one file or folder     --show   print the lines     --drop-ours   also remove comments we added
import { execFile, execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import * as acorn from 'acorn'
import { parse as svelteParse, compile as svelteCompile } from 'svelte/compiler'
import ts from 'typescript'

const root = fileURLToPath(new URL('..', import.meta.url))
const BASE = 'e5c17df6'
// The last commit before the 2026-11-09 pass that reworded comments everywhere (e9842f22..d0729b11 is that pass and nothing else).
// Where our code sits right beside an upstream comment the pass changed, this copy shows where the comment stood.
const BEFORE_REWORDING = 'e9842f22'
const args = process.argv.slice(2)
const flag = name => args.includes(name)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null

// Paths other work was changing when this ran (2026-11-10). --all includes them.
const SKIP = [
  'client/', 'common/modules/torrent.js', 'common/css.css', 'common/modules/lib/click.js', 'common/modules/settings.js',
  'common/modules/util.js', 'common/routes/settings/', 'common/routes/library/', 'common/routes/torrentManager/',
  'common/components/navigation/', 'common/routes/w2g/', 'common/routes/Router.svelte', 'common/App.svelte',
  'common/components/ShowContextMenu.svelte', 'electron/src/main/util.js', 'electron/src/main/libraryFs.js',
  'electron/src/main/dialog.js', 'common/modules/seasonal/', 'common/routes/seasonal/'
]
const skipped = path => SKIP.some(prefix => path === prefix || (prefix.endsWith('/') && path.startsWith(prefix)))

const run = promisify(execFile)
const git = (...argv) => execFileSync('git', ['-c', 'core.autocrlf=false', ...argv], { cwd: root, maxBuffer: 1 << 28 }).toString('utf8')

// A comment that a tool reads is code for this purpose: it is never dropped, added or reworded.
const DIRECTIVE = /eslint|webpack|@ts-|ts-check|prettier-ignore|svelte-ignore|__PURE__|@vite-ignore|sourceMappingURL|@license|@preserve|istanbul|c8 ignore|^\s*globals? |^\/\s*</
const MARK = '␟'

function kind (path) {
  if (/\.ts$/.test(path)) return 'ts'
  if (/\.(js|mjs|cjs)$/.test(path)) return 'js'
  if (/\.svelte$/.test(path)) return 'svelte'
  if (/\.css$/.test(path)) return 'css'
  return null
}

function parseJs (source, extra = {}) {
  const options = { ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, ...extra }
  try { return acorn.parse(source, { ...options, sourceType: 'module' }) } catch (moduleError) {
    if (Array.isArray(extra.onToken)) extra.onToken.length = 0
    try { return acorn.parse(source, { ...options, sourceType: 'script' }) } catch { throw moduleError }
  }
}

/** Marks comment characters in `mask` and the lines a multi-line token (template text) covers in `verbatim`. */
function markJs (source, mask, verbatim, lineOf) {
  const comments = []
  const tokens = []
  parseJs(source, { onComment: (block, text, start, end) => comments.push({ text, start, end }), onToken: tokens })
  for (const { text, start, end } of comments) {
    if (DIRECTIVE.test(text) || (start === 0 && source.startsWith('#!'))) continue
    mask.fill(1, start, end)
  }
  for (const token of tokens) {
    const first = lineOf(token.start)
    const last = lineOf(token.end)
    if (last > first) for (let line = first; line <= last; line++) verbatim.add(line)
  }
}

function markCss (source, from, to, mask) {
  let quote = null
  for (let i = from; i < to; i++) {
    const char = source[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote || char === '\n') quote = null
    } else if (char === '"' || char === "'") quote = char
    else if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end < 0 || end + 2 > to ? to : end + 2
      mask.fill(1, i, stop)
      i = stop - 1
    }
  }
}

function markSvelte (source, mask, verbatim, lineOf) {
  const ast = svelteParse(source)
  for (const script of [ast.instance, ast.module]) {
    if (!script) continue
    if (script.attributes?.some(attribute => attribute.name === 'lang')) throw new Error('script with a lang attribute')
    const { start, end } = script.content
    const padded = source.slice(0, start).replace(/[^\n]/g, ' ') + source.slice(start, end)
    markJs(padded, mask, verbatim, lineOf)
  }
  if (ast.css) markCss(source, ast.css.content.start, ast.css.content.end, mask)
  const seen = new Set()
  const walk = node => {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) { for (const child of node) walk(child); return }
    if (node.type === 'Comment' && typeof node.data === 'string') {
      if (!DIRECTIVE.test(node.data)) mask.fill(1, node.start, node.end)
      return
    }
    for (const list of [node.leadingComments, node.trailingComments]) {
      for (const comment of list || []) {
        if (Number.isInteger(comment.start) && Number.isInteger(comment.end) && !DIRECTIVE.test(comment.value) && /^\/[/*]/.test(source.slice(comment.start, comment.start + 2))) mask.fill(1, comment.start, comment.end)
      }
    }
    for (const key in node) if (key !== 'leadingComments' && key !== 'trailingComments') walk(node[key])
  }
  walk(ast.html)
}

function markTs (source, mask) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source)
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) continue
    const start = scanner.getTokenPos()
    const end = scanner.getTextPos()
    if (!DIRECTIVE.test(source.slice(start + 2, end))) mask.fill(1, start, end)
  }
}

/** Per line: the raw text and `key`, the line's code with comments taken out ('' for a comment-only or blank line). */
function describe (path, source) {
  const mask = new Uint8Array(source.length)
  const verbatim = new Set()
  const starts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
  const lineOf = offset => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= offset) low = middle; else high = middle - 1
    }
    return low
  }
  const type = kind(path)
  if (type === 'js') markJs(source, mask, verbatim, lineOf)
  else if (type === 'svelte') markSvelte(source, mask, verbatim, lineOf)
  else if (type === 'css') markCss(source, 0, source.length, mask)
  else if (type === 'ts') markTs(source, mask)
  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1] - 1 : source.length
    const raw = source.slice(start, end)
    if (verbatim.has(index)) return { raw, key: MARK + raw }
    let code = ''
    for (let i = start; i < end; i++) if (!mask[i]) code += source[i]
    return { raw, key: code.trimEnd() }
  })
}

const scratch = mkdtempSync(join(tmpdir(), 'upstream-comments-'))
let scratchCount = 0

/** `git diff -U0` between two texts ('' when they are equal). */
async function diffText (a, b, ...options) {
  const fileA = join(scratch, `${++scratchCount}.txt`)
  const fileB = join(scratch, `${++scratchCount}.txt`)
  writeFileSync(fileA, a)
  writeFileSync(fileB, b)
  try {
    await run('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '-U0', ...options, fileA, fileB], { maxBuffer: 1 << 28 })
    return ''
  } catch (error) {
    if (error.code !== 1) throw error
    return error.stdout
  }
}

/** Pairs of equal entries [indexInA, indexInB], from git's own line matching. */
async function pairUp (a, b) {
  const diff = await diffText(a.join('\n') + '\n', b.join('\n') + '\n', '--diff-algorithm=histogram')
  const pairs = []
  let nextA = 0
  let nextB = 0
  const same = (untilA, untilB) => {
    if (untilA - nextA !== untilB - nextB) throw new Error('uneven unchanged run')
    while (nextA < untilA) pairs.push([nextA++, nextB++])
  }
  for (const [, startA, countA = '1', startB, countB = '1'] of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const lengthA = Number(countA)
    const lengthB = Number(countB)
    const fromA = lengthA ? Number(startA) - 1 : Number(startA)
    const fromB = lengthB ? Number(startB) - 1 : Number(startB)
    same(fromA, fromB)
    nextA = fromA + lengthA
    nextB = fromB + lengthB
  }
  same(a.length, b.length)
  return pairs
}

/**
 * `oursSource` with `theirsSource`'s comments wherever the code around them is the same in both.
 * With `upstream` (the base's lines), `theirsSource` is our own older copy: only text that is upstream's is taken from it.
 */
async function restore (path, theirsPath, theirsSource, oursSource, upstream = null) {
  const base = describe(theirsPath, theirsSource)
  const head = describe(path, oursSource)
  const baseCode = base.map((line, index) => index).filter(index => base[index].key.trim() !== '')
  const headCode = head.map((line, index) => index).filter(index => head[index].key.trim() !== '')
  const pairs = await pairUp([MARK + 'start', ...baseCode.map(index => base[index].key), MARK + 'end'], [MARK + 'start', ...headCode.map(index => head[index].key), MARK + 'end'])
  // Positions in the code lists back to line numbers; the two ends sit just outside the file.
  const baseLine = position => position === 0 ? -1 : position === baseCode.length + 1 ? base.length : baseCode[position - 1]
  const headLine = position => position === 0 ? -1 : position === headCode.length + 1 ? head.length : headCode[position - 1]
  // Comment lines we added where upstream had none, or beside upstream's untouched ones, are ours and stay (--drop-ours removes them too).
  const text = lines => lines.map(line => line.raw.trim()).filter(Boolean)
  const onlyAdded = (theirs, ours) => {
    let found = 0
    for (const line of ours) if (found < theirs.length && line === theirs[found]) found++
    return found === theirs.length && ours.length > theirs.length
  }
  const keepOurs = (theirs, ours) => !flag('--drop-ours') && onlyAdded(text(theirs), text(ours))
  const isUpstream = lines => !upstream || (text(lines).length > 0 && lines.every(line => line.raw.trim() === '' || upstream.has(line.raw)))
  const sameText = (theirs, ours) => text(theirs).join('\n') === text(ours).join('\n')
  const out = []
  for (let i = 0; i < pairs.length; i++) {
    const [positionBase, positionHead] = pairs[i]
    if (positionBase !== 0 && positionBase !== baseCode.length + 1) {
      const theirs = base[baseLine(positionBase)]
      const ours = head[headLine(positionHead)]
      const weAddedOne = theirs.raw.trimEnd() === theirs.key && ours.raw.trimEnd() !== ours.key
      const take = upstream ? upstream.has(theirs.raw) && !weAddedOne : !weAddedOne || flag('--drop-ours')
      out.push(take ? theirs.raw : ours.raw)
    }
    if (i + 1 === pairs.length) break
    const [nextBase, nextHead] = pairs[i + 1]
    const theirs = base.slice(baseLine(positionBase) + 1, baseLine(nextBase))
    const ours = head.slice(headLine(positionHead) + 1, headLine(nextHead))
    const neighbours = nextBase === positionBase + 1 && nextHead === positionHead + 1
    const take = neighbours && isUpstream(theirs) && !keepOurs(theirs, ours) && !(upstream && sameText(theirs, ours))
    for (const line of take ? theirs : ours) out.push(line.raw)
  }
  return out.join('\n')
}

/** Comment lines only one side has, after the restore: what stayed ours and what of upstream's stayed out. */
async function commentsLeft (path, basePath, baseSource, source) {
  const base = describe(basePath, baseSource)
  const ours = describe(path, source)
  const pairs = await pairUp(base.map(line => line.raw), ours.map(line => line.raw))
  const inBase = new Set(pairs.map(pair => pair[0]))
  const inOurs = new Set(pairs.map(pair => pair[1]))
  const isComment = line => line.key.trim() === '' && line.raw.trim() !== ''
  return {
    upstreamOut: base.filter((line, index) => !inBase.has(index) && isComment(line)).map(line => line.raw),
    oursIn: ours.filter((line, index) => !inOurs.has(index) && isComment(line)).map(line => line.raw)
  }
}

/** Many files' text at one commit, from one git call. */
function blobs (names) {
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd: root, input: names.join('\n') + '\n', maxBuffer: 1 << 28 })
  const texts = []
  let at = 0
  for (const name of names) {
    const lineEnd = out.indexOf(10, at)
    const header = out.subarray(at, lineEnd).toString('utf8')
    if (header.endsWith(' missing')) { texts.push(null); at = lineEnd + 1; continue }
    const size = Number(header.split(' ')[2])
    if (!Number.isFinite(size)) throw new Error(`${name}: ${header}`)
    texts.push(out.subarray(lineEnd + 1, lineEnd + 1 + size).toString('utf8'))
    at = lineEnd + 1 + size + 1
  }
  return texts
}

// ---- the proof: a changed file means the same to the tools that read it ----

const strip = node => JSON.stringify(node, (key, value) => (key === 'start' || key === 'end' || key === 'loc' || key === 'range') ? undefined : (typeof value === 'bigint' ? String(value) : value))
const bareCss = source => {
  const mask = new Uint8Array(source.length)
  markCss(source, 0, source.length, mask)
  return [...source].filter((char, index) => !mask[index]).join('').replace(/\s+/g, ' ').trim()
}

function sameMeaning (path, before, after) {
  const type = kind(path)
  if (type === 'js') return strip(parseJs(before)) === strip(parseJs(after)) ? null : 'the parsed program differs'
  if (type === 'ts') {
    const print = source => ts.createPrinter({ removeComments: true }).printFile(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true))
    return print(before) === print(after) ? null : 'the printed declarations differ'
  }
  if (type === 'css') return bareCss(before) === bareCss(after) ? null : 'the rules differ'
  if (type === 'svelte') {
    const build = source => {
      const { js, css, warnings } = svelteCompile(source, { filename: path, dev: false, css: 'external', cssHash: () => 'svelte-same' })
      return { js: strip(parseJs(js.code)), css: bareCss(css.code || ''), warnings: warnings.map(warning => warning.code).sort().join(',') }
    }
    const a = build(before)
    const b = build(after)
    if (a.js !== b.js) return 'the compiled component differs'
    if (a.css !== b.css) return 'the compiled styles differ'
    if (a.warnings !== b.warnings) return `the compile warnings differ (${a.warnings} | ${b.warnings})`
    return null
  }
  return 'no check for this kind of file'
}

// ---- run ----

const toLf = text => text.replace(/\r\n/g, '\n')
let failed = 0
try {
  if (flag('--verify')) {
    const since = args[args.indexOf('--verify') + 1] || 'HEAD'
    const listed = git('diff', '--name-only', '--diff-filter=M', since).split('\n').filter(Boolean).filter(path => kind(path))
    const before = blobs(listed.map(path => `${since}:${path}`))
    let changed = 0
    listed.forEach((path, index) => {
      const now = toLf(readFileSync(join(root, path), 'utf8'))
      if (now === before[index]) return
      changed++
      const problem = sameMeaning(path, before[index], now)
      if (problem) { failed++; console.log(`DIFFERS  ${path}: ${problem}`) }
    })
    console.log(`${changed} files changed since ${since}, ${failed} differ in more than comments`)
  } else {
    const rows = git('diff', '--name-status', '-M', BASE, 'HEAD').split('\n').filter(Boolean).map(row => row.split('\t'))
      .filter(([status]) => status === 'M' || status.startsWith('R'))
      .map(([, from, to]) => ({ from, path: to || from }))
      .filter(({ path }) => kind(path) && (!only || path.startsWith(only)))
      .map(row => ({ ...row, isSkipped: !flag('--all') && (skipped(row.path) || skipped(row.from)) }))
      .filter(row => !row.isSkipped || flag('--list-skipped'))
    const baseTexts = blobs(rows.map(row => `${BASE}:${row.from}`))
    const olderTexts = blobs(rows.map(row => `${BEFORE_REWORDING}:${row.path}`))
    const results = await Promise.all(rows.map(async ({ from, path, isSkipped }, index) => {
      const baseSource = baseTexts[index]
      const onDisk = readFileSync(join(root, path), 'utf8')
      const headSource = toLf(onDisk)
      if (baseSource.includes('\r') || headSource.includes('\r')) return `SKIP     ${path}: stray carriage returns`
      if (flag('--left')) {
        try { return { path, isSkipped, left: await commentsLeft(path, from, baseSource, headSource) } } catch (error) { return `SKIP     ${path}: ${String(error.message).split('\n')[0]}` }
      }
      let restored
      try {
        restored = await restore(path, from, baseSource, headSource)
        const older = olderTexts[index]
        if (older && !older.includes('\r') && !flag('--base-only')) restored = await restore(path, path, older, restored, new Set(baseSource.split('\n')))
      } catch (error) { return `SKIP     ${path}: ${String(error.message).split('\n')[0]}` }
      if (restored === headSource) return null
      const problem = sameMeaning(path, headSource, restored)
      if (problem) { failed++; return `REFUSED  ${path}: ${problem}` }
      const text = await diffText(headSource, restored)
      if (flag('--write') && !isSkipped) writeFileSync(join(root, path), onDisk.includes('\r\n') ? restored.replace(/\n/g, '\r\n') : restored)
      return { path, isSkipped, text, hunks: (text.match(/^@@ /gm) || []).length }
    }))
    let files = 0
    let hunks = 0
    let upstreamOut = 0
    let oursIn = 0
    for (const result of results) {
      if (!result) continue
      if (typeof result === 'string') { console.log(result); continue }
      if (result.left) {
        if (!result.left.upstreamOut.length && !result.left.oursIn.length) continue
        files++
        upstreamOut += result.left.upstreamOut.length
        oursIn += result.left.oursIn.length
        console.log(`${result.path}: ${result.left.upstreamOut.length} upstream comment lines not here, ${result.left.oursIn.length} comment lines of ours`)
        if (flag('--show')) console.log([...result.left.upstreamOut.map(line => '- ' + line), ...result.left.oursIn.map(line => '+ ' + line)].join('\n'))
        continue
      }
      files++
      hunks += result.hunks
      console.log(`${result.isSkipped ? 'LEFT     ' : flag('--write') ? 'RESTORED ' : 'WOULD    '}${result.path}: ${result.hunks} places`)
      if (flag('--show')) console.log(result.text.split('\n').slice(4).join('\n'))
    }
    console.log(flag('--left') ? `${files} files: ${upstreamOut} upstream comment lines not here, ${oursIn} comment lines of ours` : `${files} files, ${hunks} places`)
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
