/**
 * Build a Node-loadable anitomyscript package that matches the app's WASM parser.
 * Emscripten's ESM glue expects CJS `require`/`__dirname` under Node; the Electron
 * renderer uses the browser fetch path instead. This only fixes the Node bootstrap
 * so `import 'anitomyscript'` + `anitomyParse.js` behave identically.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const pkgDir = dirname(require.resolve('anitomyscript/package.json'))
const outDir = join(__dirname, 'vendor-anitomyscript')

export function ensureAnitomyscriptVendor () {
  mkdirSync(outDir, { recursive: true })
  const distJs = join(pkgDir, 'dist', 'anitomyscript.js')
  const distWasm = join(pkgDir, 'dist', 'anitomyscript.wasm')
  if (!existsSync(distJs) || !existsSync(distWasm)) {
    throw new Error(`anitomyscript dist missing under ${pkgDir}`)
  }

  const src = readFileSync(distJs, 'utf8')
  // 1) Provide require/__dirname for Node ESM.
  // 2) Force _scriptDir falsy so emscripten uses __dirname (not path.dirname(fileURL)).
  const body = src.replace(
    'var _scriptDir = import.meta.url;',
    'var _scriptDir = "";'
  )
  const patched = `import { createRequire as __anitomyCreateRequire } from 'node:module';
import { fileURLToPath as __anitomyFileURLToPath } from 'node:url';
const require = __anitomyCreateRequire(import.meta.url);
const __filename = __anitomyFileURLToPath(import.meta.url);
const __dirname = require('path').dirname(__filename);
${body}
`
  writeFileSync(join(outDir, 'anitomyscript.js'), patched)
  copyFileSync(distWasm, join(outDir, 'anitomyscript.wasm'))

  // Same public API as node_modules/anitomyscript/index.js
  // Node: pass locateFile so emscripten does not use new URL(..., import.meta.url)
  // (fs.readFileSync cannot open file:// URLs and mangles them on Windows).
  writeFileSync(join(outDir, 'index.js'), `import AnitomyNative from './anitomyscript.js'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const __dirname = dirname(fileURLToPath(import.meta.url))
let anitomyModule

export default async function (file) {
  if (!Array.isArray(file) && typeof file !== 'string') {
    return new Error('Input must be either an Array or a string')
  }

  if (anitomyModule) {
    return parse(file)
  }

  anitomyModule = await AnitomyNative({
    locateFile: (name) => join(__dirname, name)
  })
  return parse(file)
}

async function parse (file) {
  if (Array.isArray(file)) {
    const vector = mapArray(file)
    const result = mapVector(anitomyModule.parseMultiple(vector))
    vector.delete()
    return result.map((each) => elements(each))
  } else {
    return elements(anitomyModule.parseSingle(file))
  }
}

function elements (elements) {
  const returnObj = {
    anime_season: elementEntry(elements, anitomyModule.ElementCategory.kElementAnimeSeason),
    season_prefix: elementEntry(elements, anitomyModule.ElementCategory.kElementAnimeSeasonPrefix),
    anime_title: elementEntry(elements, anitomyModule.ElementCategory.kElementAnimeTitle),
    anime_type: elementEntry(elements, anitomyModule.ElementCategory.kElementAnimeType),
    anime_year: elementEntry(elements, anitomyModule.ElementCategory.kElementAnimeYear),
    audio_term: elementEntry(elements, anitomyModule.ElementCategory.kElementAudioTerm),
    device_compatibility: elementEntry(elements, anitomyModule.ElementCategory.kElementDeviceCompatibility),
    episode_number: elementEntry(elements, anitomyModule.ElementCategory.kElementEpisodeNumber),
    episode_prefix: elementEntry(elements, anitomyModule.ElementCategory.kElementEpisodePrefix),
    episode_title: elementEntry(elements, anitomyModule.ElementCategory.kElementEpisodeTitle),
    file_checksum: elementEntry(elements, anitomyModule.ElementCategory.kElementFileChecksum),
    file_extension: elementEntry(elements, anitomyModule.ElementCategory.kElementFileExtension),
    file_name: elementEntry(elements, anitomyModule.ElementCategory.kElementFileName),
    language: elementEntry(elements, anitomyModule.ElementCategory.kElementLanguage),
    other: elementEntry(elements, anitomyModule.ElementCategory.kElementOther),
    release_group: elementEntry(elements, anitomyModule.ElementCategory.kElementReleaseGroup),
    release_information: elementEntry(elements, anitomyModule.ElementCategory.kElementReleaseInformation),
    release_version: elementEntry(elements, anitomyModule.ElementCategory.kElementReleaseVersion),
    source: elementEntry(elements, anitomyModule.ElementCategory.kElementSource),
    subtitles: elementEntry(elements, anitomyModule.ElementCategory.kElementSubtitles),
    video_resolution: elementEntry(elements, anitomyModule.ElementCategory.kElementVideoResolution),
    video_term: elementEntry(elements, anitomyModule.ElementCategory.kElementVideoTerm),
    volume_number: elementEntry(elements, anitomyModule.ElementCategory.kElementVolumeNumber),
    volume_prefix: elementEntry(elements, anitomyModule.ElementCategory.kElementVolumePrefix),
    unknown: elementEntry(elements, anitomyModule.ElementCategory.kElementUnknown)
  }
  elements.delete()
  return returnObj
}

function elementEntry (elements, key) {
  if (elements.count(key) > 1) {
    return mapVector(elements.get_all(key))
  } else {
    return elements.get(key) || undefined
  }
}

function mapArray (array) {
  const vector = new anitomyModule.StringVector()
  array.forEach((element, index) => {
    if (typeof element !== 'string') {
      throw new Error(\`Element at index \${index} is not a string\`)
    }
    vector.push_back(element)
  })
  return vector
}

function mapVector (vector) {
  const array = []
  for (let index = 0; index < vector.size(); index++) {
    array.push(vector.get(index))
  }
  vector.delete()
  return array
}
`)

  writeFileSync(join(outDir, 'package.json'), JSON.stringify({
    name: 'anitomyscript',
    type: 'module',
    main: 'index.js'
  }, null, 2))

  return pathToFileURL(join(outDir, 'index.js')).href
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = ensureAnitomyscriptVendor()
  const mod = await import(url)
  const r = await mod.default('[Erai-raws] Rent-a-Girlfriend 3rd Season - 01 [1080p][Multiple Subtitle].mkv')
  console.log(JSON.stringify(r, null, 2))
}
