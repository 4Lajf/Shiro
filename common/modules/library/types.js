/**
 * @typedef {Object} DiskFile
 * @property {string} path
 * @property {number} episode
 * @property {number} mtime
 * @property {number} size
 * @property {'scan'|'torrent'} source
 */

/**
 * @typedef {Object} LibraryCard
 * @property {any} media
 * @property {number} watched
 * @property {number} onDisk
 * @property {number} aired
 * @property {number} total
 * @property {DiskFile[]} files
 * @property {number[]} torrentEpisodes
 * @property {string[]} torrentHashes
 */

/**
 * @typedef {Object} BarWidths
 * @property {number} total
 * @property {number} aired
 * @property {number} onDisk
 * @property {number} watched
 * @property {boolean} overflowDisk
 */

export {}
