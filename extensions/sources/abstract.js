/** @typedef {import('../').TorrentSource} TorrentSource */

/** @implements {TorrentSource} */
export default class AbstractSource {
  /**
   * Query results for a single episode.
   * @type {import('../').SearchFunction}
   */
  single (options) {
    throw new Error('Source does not implement method #single()')
  }

  /**
   * Query results for a batch of episodes.
   * @type {import('../').SearchFunction}
   */
  batch (options) {
    throw new Error('Source does not implement method #batch()')
  }

  /**
   * Query results for a movie.
   * @type {import('../').SearchFunction}
   */
  movie (options) {
    throw new Error('Source does not implement method #movie()')
  }

  /**
   * Optional: return a structured release list (`.list.json` v2 or `RankResponse`) for Shiro's local ranker.
   * Return `null` (or omit) to use standard `single()` / `batch()` / `movie()` results.
   * @type {import('../').ListFunction}
   */
  list (options) {
    return Promise.resolve(null)
  }

  /**
   * Validates the source url. If you require user configuration for settings, you should validate this.settings here.
   * @type {Promise<boolean>}
   */
  validate () {
    throw new Error('Source does not implement method #validate()')
  }
}