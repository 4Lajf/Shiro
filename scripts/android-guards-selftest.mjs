/**
 * Android runtime & manifest guard selftest (H3 / B1 / B5):
 * 1. Walks the import graph of `client/core/webtorrent.js` and `capacitor/src/background/background.js`
 *    to guarantee no Unicode property escape (`\p{...}` / `\P{...}`) enters the Android Node background
 *    bundle, because nodejs-mobile on Android is compiled `--without-intl` and crashes at parse time.
 * 2. Verifies Android static launcher shortcuts (`main` and `debug`) match the Gradle applicationId
 *    and applicationIdSuffix so shortcuts never silently dead-end on either release or debug APKs.
 * 3. Builds a small page with the app's own page build settings and reads the result as a web view 80 does.
 * 4. Has the installed Capacitor read the app's config: in no build may it log what plugins are called with (tokens are among it).
 *
 * Run: node --experimental-default-type=module scripts/android-guards-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function resolveLocalImport (fromFile, spec) {
  let target = null
  if (spec.startsWith('@/')) {
    target = path.join(ROOT, 'common', spec.slice(2))
  } else if (spec.startsWith('@client/')) {
    target = path.join(ROOT, 'client', spec.slice(8))
  } else if (spec.startsWith('./') || spec.startsWith('../')) {
    target = path.resolve(path.dirname(fromFile), spec)
  } else {
    return null
  }
  const candidates = [
    target,
    `${target}.js`,
    `${target}.mjs`,
    `${target}.cjs`,
    path.join(target, 'index.js'),
    path.join(target, 'index.mjs')
  ]
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

function extractImports (code) {
  const specs = []
  const importRe = /(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm
  for (const m of code.matchAll(importRe)) specs.push(m[1])
  const dynRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of code.matchAll(dynRe)) specs.push(m[1])
  const reqRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of code.matchAll(reqRe)) specs.push(m[1])
  return specs
}

/**
 * Strip comments AND quoted string contents so we inspect regex literals accurately.
 * Why: on Android nodejs-mobile (`--without-intl`), a regex *literal* containing `\p{...}` / `\P{...}`
 * crashes V8 at script parse time (preventing the background engine from even booting), whereas a
 * `try { new RegExp('\\p{L}', 'u') } catch { ... }` or `!SUPPORTS.isAndroid ? new RegExp(...) : ...`
 * string only runs at runtime when guarded.
 */
function stripCommentsAndStrings (src) {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const ch = src[i]
    const next = src[i + 1]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out += quote
      i++
      while (i < n) {
        const c = src[i]
        if (c === '\\') {
          i += 2
          continue
        }
        if (c === '\n') out += '\n'
        if (c === quote) {
          out += quote
          i++
          break
        }
        i++
      }
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n'
        i++
      }
      i += 2
      continue
    }
    out += ch
    i++
  }
  return out
}

function walkImportGraph (entryPaths) {
  const visited = new Set()
  const queue = entryPaths.map((p) => path.resolve(ROOT, p)).filter((p) => fs.existsSync(p))
  while (queue.length) {
    const file = queue.shift()
    if (visited.has(file)) continue
    visited.add(file)
    const src = fs.readFileSync(file, 'utf8')
    for (const spec of extractImports(src)) {
      const resolved = resolveLocalImport(file, spec)
      if (resolved && !visited.has(resolved)) queue.push(resolved)
    }
  }
  return [...visited]
}

// 1. No regex literals with \p{...} / \P{...} in Android nodejs-mobile bundle graph.
const entries = [
  'client/core/webtorrent.js',
  'capacitor/src/background/background.js'
]
const graphFiles = walkImportGraph(entries)
assert.ok(graphFiles.length >= 10, `expected >= 10 files in Android Node import graph, found ${graphFiles.length}`)

const offenders = []
const unguardedNewRegExpOffenders = []
const unicodePropRe = /\\[pP]\{[^}]+\}/
// In a text as well, wherever it becomes a RegExp: put together from a constant it stands in another line.
const unicodePropTextRe = /\\\\[pP]\{/
for (const file of graphFiles) {
  const raw = fs.readFileSync(file, 'utf8')
  const stripped = stripCommentsAndStrings(raw)
  const rawLines = raw.split(/\r?\n/)
  const strippedLines = stripped.split(/\r?\n/)
  for (let idx = 0; idx < strippedLines.length; idx++) {
    if (unicodePropRe.test(strippedLines[idx])) {
      offenders.push(`${path.relative(ROOT, file)}:${idx + 1}: ${(rawLines[idx] || '').trim().slice(0, 120)}`)
    }
    // Also guard texts for `new RegExp('...\\p{...}', 'u')` so they are never unguarded at runtime on Android.
    if (unicodePropTextRe.test((rawLines[idx] || '').replace(/^\s*(?:\/\/|\*).*/, ''))) {
      const contextWindow = rawLines.slice(Math.max(0, idx - 6), idx + 1).join('\n')
      const isGuarded = /\btry\s*\{/.test(contextWindow) || /\.includes\('\\\\p\{'\)/.test(rawLines[idx])
      if (!isGuarded) {
        unguardedNewRegExpOffenders.push(`${path.relative(ROOT, file)}:${idx + 1}: ${(rawLines[idx] || '').trim().slice(0, 120)}`)
      }
    }
  }
}
assert.deepEqual(offenders, [], `Regex literal Unicode property escapes crash Android nodejs-mobile (--without-intl) at parse time:\n${offenders.join('\n')}`)
assert.deepEqual(unguardedNewRegExpOffenders, [], `Unguarded new RegExp('\\p{...}') throws at runtime on Android nodejs-mobile (--without-intl):\n${unguardedNewRegExpOffenders.join('\n')}`)

// The very modules in a Node like the one there: whatever they do when they are loaded has to work without ICU as well. (The bundle that
// goes into an APK is started the same way before each build, see android-node-bundle-check.mjs.)
{
  const loadable = graphFiles.filter((file) => /[\\/](?:common[\\/]modules|client[\\/]lib|localIndex)[\\/]/.test(file) || /background[\\/]localIndex\.js$/.test(file))
  assert.ok(loadable.length >= 20, `${loadable.length} modules of the Android engine`)
  const script = `(await import('node:module')).register('${pathToFileURL(path.join(ROOT, 'scripts/torrent-worker-node-hook.mjs')).href}')\nfor (const file of ${JSON.stringify(loadable.map((file) => pathToFileURL(file).href))}) await import(file)\nprocess.exit(0)`
  const { status, stderr } = spawnSync(process.execPath, ['--require', path.join(ROOT, 'scripts/android-node-like.cjs'), '--import', './scripts/shiro-node-hooks.mjs', '--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(status, 0, `A module of the Android engine cannot be loaded there:\n${(stderr.match(/^\w*Error.*$/m) || [stderr.slice(-800)])[0]}`)
}

// 2. Android static shortcuts match Gradle applicationId & debug applicationIdSuffix.
const gradleSrc = fs.readFileSync(path.join(ROOT, 'capacitor/android/app/build.gradle'), 'utf8')
const appIdMatch = gradleSrc.match(/applicationId\s*=\s*["']([^"']+)["']/)
assert.ok(appIdMatch, 'applicationId must be defined in capacitor/android/app/build.gradle')
const releasePkg = appIdMatch[1]
const debugSuffixMatch = gradleSrc.match(/debug\s*\{[\s\S]*?applicationIdSuffix\s*=\s*["']([^"']+)["']/)
assert.ok(debugSuffixMatch, 'debug applicationIdSuffix must be defined in capacitor/android/app/build.gradle')
const debugPkg = `${releasePkg}${debugSuffixMatch[1]}`

const mainShortcutsPath = path.join(ROOT, 'capacitor/android/app/src/main/res/xml/shortcuts.xml')
const debugShortcutsPath = path.join(ROOT, 'capacitor/android/app/src/debug/res/xml/shortcuts.xml')
assert.ok(fs.existsSync(mainShortcutsPath), 'main shortcuts.xml must exist')
assert.ok(fs.existsSync(debugShortcutsPath), 'debug shortcuts.xml override must exist')

const mainShortcuts = fs.readFileSync(mainShortcutsPath, 'utf8')
const mainTargets = [...mainShortcuts.matchAll(/android:targetPackage="([^"]+)"/g)].map((m) => m[1])
assert.ok(mainTargets.length >= 3, 'main shortcuts.xml must define static shortcuts')
for (const pkg of mainTargets) {
  assert.equal(pkg, releasePkg, `main shortcuts.xml targetPackage must equal ${releasePkg}, got ${pkg}`)
}

const debugShortcuts = fs.readFileSync(debugShortcutsPath, 'utf8')
const debugTargets = [...debugShortcuts.matchAll(/android:targetPackage="([^"]+)"/g)].map((m) => m[1])
assert.ok(debugTargets.length >= 3, 'debug shortcuts.xml must define static shortcuts')
for (const pkg of debugTargets) {
  assert.equal(pkg, debugPkg, `debug shortcuts.xml targetPackage must equal ${debugPkg}, got ${pkg}`)
}

// 3. Phone UI isolation guard: SUPPORTS.isPhone & :root.phone exist and stay strictly disjoint from TV (:root.tv).
const capSupport = fs.readFileSync(path.join(ROOT, 'capacitor/src/main/support.js'), 'utf8')
const commonSupport = fs.readFileSync(path.join(ROOT, 'common/modules/support.js'), 'utf8')
const capMain = fs.readFileSync(path.join(ROOT, 'capacitor/src/main/main.js'), 'utf8')
const themesSrc = fs.readFileSync(path.join(ROOT, 'common/styles/themes.css'), 'utf8')
assert.match(capSupport, /isPhone:\s*!isTV/, 'capacitor support.js must define isPhone: !isTV')
assert.match(commonSupport, /isPhone:\s*emulateMobile/, 'common support.js must define isPhone: emulateMobile')
assert.match(capMain, /classList\.add\('phone'\)/, 'capacitor main.js must mark non-TV Android devices with html.phone')
assert.match(themesSrc, /:root\.phone(?::not\(\.tv\))?\s*\{/, 'common/styles/themes.css must scope phone design tokens under :root.phone')

// 4. Low-RAM TV stick guards: manual CapacitorNodeJS startMode, V8 heap cap, WebView polyfills loaded first, and Android 11 TV setFrameRate guard.
const capConfig = fs.readFileSync(path.join(ROOT, 'capacitor/capacitor.config.js'), 'utf8')
const capApp = fs.readFileSync(path.join(ROOT, 'capacitor/src/main/app.js'), 'utf8')
const capPreload = fs.readFileSync(path.join(ROOT, 'capacitor/src/preload/preload.js'), 'utf8')
const mpvKt = fs.readFileSync(path.join(ROOT, 'capacitor/android/app/src/main/java/watch/shiro/plugin/MpvPlayer.kt'), 'utf8')
assert.match(capConfig, /startMode:\s*['"]manual['"]/, 'capacitor.config.js must enable manual CapacitorNodeJS startup for lazy TV boot')
assert.match(capApp, /--max-old-space-size=/, 'capacitor app.js must cap nodejs-mobile V8 heap via NODE_OPTIONS')
assert.doesNotMatch(capApp, /await\s+NodeJS\.start\s*\(/, 'capacitor app.js must NOT await NodeJS.start() because CapacitorNodeJS resolves start() only after node::Start() exits')
assert.match(capApp, /if\s*\(SUPPORTS\.isTV\)\s*\{\s*ipcWire\.once\(['"]common:windowReady['"]/, 'capacitor app.js must resolve loadingClient on windowReady for lazy TV boot')
assert.match(capPreload, /^import '\.\/webviewPolyfills\.js'/, 'capacitor preload.js must install WebView polyfills as its first import')
assert.match(capMain, /^import '\.\.\/preload\/webviewPolyfills\.js'/, 'capacitor main.js must install WebView polyfills as its first import')
assert.match(mpvKt, /if\s*\(isTelevisionDevice\(\)\)\s*return/, 'MpvPlayer.kt must skip non-seamless Android 11 Surface.setFrameRate on TV devices')
assert.match(mpvKt, /in pictureOptions\(drawsStraightToScreen\(\)\)\) player\.setOptionString\(name, value\)\s*player\.addObserver/, 'MpvPlayer.kt must set the picture options of 32-bit TVs after all others (what they are: MpvDirectDrawTest)')
assert.match(mpvKt, /\.put\("supported",\s*!drawsStraightToScreen\(\)\)/, 'MpvPlayer.kt must report picture filters as unsupported where they cannot run')
assert.match(mpvKt, /if\s*\(!takesPictureSetting\(name, drawsStraightToScreen\(\)\)\)\s*return@synchronized/, 'MpvPlayer.kt must ignore saved picture filters where they cannot run')
const w2gPageSrc = fs.readFileSync(path.join(ROOT, 'common/routes/w2g/WatchTogetherPage.svelte'), 'utf8')
assert.match(w2gPageSrc, /ensureTorrentEngineStarted[\s\S]{0,220}openDirectStream/, 'WatchTogetherPage must wake dormant Android TV nodejs-mobile via ensureTorrentEngineStarted before openDirectStream')

// 5. WebView 80-84 JS syntax guard: ES2021 logical assignment operators (??=, ||=, &&=) require Chrome 85+ and fail at parse time on WebView 80-84.
const logicalAssignOffenders = []
function scanCommonForLogicalAssign (dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules') continue
      scanCommonForLogicalAssign(full)
    } else if (/\.(js|mjs|svelte)$/.test(ent.name) && !/\.selftest\.mjs$/.test(ent.name)) {
      const src = fs.readFileSync(full, 'utf8')
      const lines = src.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (/^\s*\/\//.test(line)) continue
        if (/(\?\?=|\|\|=|&&=)/.test(line)) {
          logicalAssignOffenders.push(`${path.relative(ROOT, full)}:${i + 1}: ${line.trim()}`)
        }
      }
    }
  }
}
scanCommonForLogicalAssign(path.join(ROOT, 'common'))
assert.deepEqual(logicalAssignOffenders, [], `ES2021 logical assignment (??=, ||=, &&=) fails to parse on Android WebView 80-84:\n${logicalAssignOffenders.join('\n')}`)

// The whole page script is read before any of it runs: one newer construct and web view 80 draws nothing. What the app's page build
// makes of newer syntax, in a debug and a release build, must be readable there (a small page, not the whole app).
{
  const configPath = path.join(ROOT, 'capacitor', 'webpack.config.cjs')
  const capacitorRequire = createRequire(configPath)
  const webpack = capacitorRequire('webpack')
  const { parse } = createRequire(capacitorRequire.resolve('webpack'))('acorn')
  /** ES2020, and the class fields and `#private` fields web view 80 knows: what acorn calls 2022 without methods, accessors, `in` and static blocks. */
  const readable = (code) => {
    const tree = parse(code, { ecmaVersion: 2022, sourceType: 'script' })
    const newer = []
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const one of node) walk(one); return }
      if (node.type === 'StaticBlock') newer.push('static block')
      if (node.type === 'MethodDefinition' && node.key.type === 'PrivateIdentifier') newer.push('private method')
      if (node.type === 'BinaryExpression' && node.left.type === 'PrivateIdentifier') newer.push('#x in y')
      if (node.type === 'AssignmentExpression' && /^(\?\?|\|\||&&)=$/.test(node.operator)) newer.push(node.operator)
      if (node.type === 'Literal' && typeof node.value === 'number' && /_/.test(node.raw)) newer.push('1_000')
      if (node.type === 'Literal' && node.regex && /[dv]/.test(node.regex.flags)) newer.push('regex flag')
      for (const key of Object.keys(node)) if (key !== 'type') walk(node[key])
    }
    walk(tree)
    return newer
  }
  const sample = `
    class Saved { static made = 0; static { Saved.made = 1 } #value = 1; #read () { return this.#value } get #twice () { return this.#read() * 2 } has (o) { return #value in o } twice () { return this.#twice } }
    const saved = new Saved(); let a = null; a ??= { b: 1_000 }; a.b ||= 2; a.b &&= 3
    globalThis.pageSample = [saved.twice(), saved.has(saved), a?.b ?? 0]
  `
  assert.ok(readable(sample).length >= 6, 'the sample is not readable by itself')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-page-syntax-'))
  const savedEnv = process.env.NODE_ENV
  try {
    fs.writeFileSync(path.join(dir, 'page.js'), sample)
    for (const mode of ['development', 'production']) {
      process.env.NODE_ENV = mode
      delete capacitorRequire.cache[configPath]
      const page = capacitorRequire(configPath).find((config) => config.target === 'web')
      assert.ok(page, 'the page\'s own build settings')
      await new Promise((resolve, reject) => webpack({
        mode: page.mode, target: page.target, devtool: page.devtool, optimization: page.optimization, context: dir, entry: './page.js', output: { path: path.join(dir, mode), filename: 'page.js' }
      }, (error, stats) => error || stats.hasErrors() ? reject(error || new Error(stats.toString('errors-only'))) : resolve(undefined)))
      const built = fs.readFileSync(path.join(dir, mode, 'page.js'), 'utf8')
      assert.deepEqual(readable(built), [], `the ${mode} page is not readable by web view 80`)
      delete globalThis.pageSample
      new Function(built)()
      assert.deepEqual(globalThis.pageSample, [2, true, 3], `the ${mode} page still does the same`)
    }
  } finally {
    if (savedEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedEnv
    delete capacitorRequire.cache[configPath]
    delete globalThis.pageSample
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// What Capacitor makes of the config of each kind of build, by the rule of the version that is installed (CapConfig.java).
{
  const capacitorRequire = createRequire(path.join(ROOT, 'capacitor', 'package.json'))
  const rules = fs.readFileSync(path.join(path.dirname(capacitorRequire.resolve('@capacitor/android/package.json')), 'capacitor/src/main/java/com/getcapacitor/CapConfig.java'), 'utf8')
  assert.match(rules, /"android\.loggingBehavior"/, 'Capacitor still has this setting')
  const none = /LOG_BEHAVIOR_NONE = "(\w+)"/.exec(rules)?.[1]
  assert.match(rules, /case LOG_BEHAVIOR_NONE:\s+loggingEnabled = false;/)
  for (const env of [{ NODE_ENV: 'development' }, { NODE_ENV: 'development', CAP_BUNDLED: '1' }, { NODE_ENV: 'production' }, { NODE_ENV: 'production', CAP_BUNDLED: '1' }]) {
    const { NODE_ENV, CAP_BUNDLED, ...rest } = process.env
    const read = spawnSync(process.execPath, ['-p', "JSON.stringify(require('./capacitor.config.js'))"], { cwd: path.join(ROOT, 'capacitor'), env: { ...rest, ...env }, encoding: 'utf8' })
    assert.equal(JSON.parse(read.stdout).android.loggingBehavior, none, `plugin calls are logged with ${JSON.stringify(env)}`)
  }
}

console.log(`android-guards-selftest: ok (${graphFiles.length} graph files scanned, shortcuts ${releasePkg} / ${debugPkg}, phone isolation & TV/WebView-80 compat guards ok)`)
