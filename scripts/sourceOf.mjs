/**
 * The source of what is split over several files, as one text, for the tests that look for a thing in it wherever it is.
 */
import { readdirSync, readFileSync } from 'node:fs'

const ROOT = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8')
const filesIn = (folder, type) => readdirSync(new URL(folder, ROOT)).filter((name) => type.test(name) && !/selftest/.test(name)).sort().map((name) => folder + name)

/** The download engine: client/core/webtorrent.js and its parts. */
export const engineSource = () => ['client/core/webtorrent.js', ...filesIn('client/core/engine/', /\.js$/)].map(read).join('\n')

/** The player: common/routes/player/PlayerPage.svelte and the panels over it. */
export const playerSource = () => ['common/routes/player/PlayerPage.svelte', ...filesIn('common/routes/player/panels/', /\.(svelte|css|js)$/)].map(read).join('\n')
