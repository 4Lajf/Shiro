/**
 * Build a Node-loadable anitomyscript package that matches the app's WASM parser.
 *
 * Emscripten's ESM glue expects CJS `require`/`__dirname` under Node while Electron's
 * renderer uses the browser path. This module only adapts the test bootstrap; production code
 * still imports `anitomyscript` normally.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(here, '..', 'common', 'package.json'))
let packageDir
try {
  packageDir = dirname(require.resolve('anitomyscript/package.json'))
} catch {
  packageDir = dirname(createRequire(import.meta.url).resolve('anitomyscript/package.json'))
}
const outputDir = join(here, 'vendor-anitomyscript')

export function ensureAnitomyscriptVendor () {
  mkdirSync(outputDir, { recursive: true })
  const distJs = join(packageDir, 'dist', 'anitomyscript.js')
  const distWasm = join(packageDir, 'dist', 'anitomyscript.wasm')
  if (!existsSync(distJs) || !existsSync(distWasm)) {
    throw new Error(`anitomyscript dist missing under ${packageDir}`)
  }

  const source = readFileSync(distJs, 'utf8')
  // Provide require/__dirname for Node ESM, and leave `_scriptDir` false so Emscripten uses
  // the local filesystem path rather than a file URL.
  const body = source.replace('var _scriptDir = import.meta.url;', 'var _scriptDir = "";')
  const patched = `import { createRequire as __anitomyCreateRequire } from 'node:module';
import { fileURLToPath as __anitomyFileURLToPath } from 'node:url';
const require = __anitomyCreateRequire(import.meta.url);
const __filename = __anitomyFileURLToPath(import.meta.url);
const __dirname = require('path').dirname(__filename);
${body}
`
  writeFileSync(join(outputDir, 'anitomyscript.js'), patched)
  copyFileSync(distWasm, join(outputDir, 'anitomyscript.wasm'))

  // Match node_modules/anitomyscript/index.js, but supply a Node filesystem locateFile.
  writeFileSync(join(outputDir, 'index.js'), `import AnitomyNative from './anitomyscript.js'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const __dirname = dirname(fileURLToPath(import.meta.url))
let anitomyModule

export default async function (file) {
  if (!Array.isArray(file) && typeof file !== 'string') {
    return new Error('Input must be either an Array or a string')
  }
  if (anitomyModule) return parse(file)
  anitomyModule = await AnitomyNative({ locateFile: (name) => join(__dirname, name) })
  return parse(file)
}

async function parse (file) {
  if (Array.isArray(file)) {
    const vector = mapArray(file)
    const result = mapVector(anitomyModule.parseMultiple(vector))
    vector.delete()
    return result.map((each) => elements(each))
  }
  return elements(anitomyModule.parseSingle(file))
}

function elements (elements) {
  const result = {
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
  return result
}

function elementEntry (elements, key) {
  return elements.count(key) > 1 ? mapVector(elements.get_all(key)) : elements.get(key) || undefined
}

function mapArray (items) {
  const vector = new anitomyModule.StringVector()
  items.forEach((item, index) => {
    if (typeof item !== 'string') throw new Error(\`Element at index \${index} is not a string\`)
    vector.push_back(item)
  })
  return vector
}

function mapVector (vector) {
  const items = []
  for (let index = 0; index < vector.size(); index++) items.push(vector.get(index))
  vector.delete()
  return items
}
`)

  writeFileSync(join(outputDir, 'package.json'), JSON.stringify({
    name: 'anitomyscript',
    type: 'module',
    main: 'index.js'
  }, null, 2))

  return pathToFileURL(join(outputDir, 'index.js')).href
}
