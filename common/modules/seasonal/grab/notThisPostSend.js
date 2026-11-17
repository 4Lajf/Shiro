/**
 * What the menu entry "Not this Usenet post" does (notThisPost.js has the rules; R471): marks the post on this install and sends
 * the report to the connected release server's log. Nothing is shown either way.
 */
import { COMMON } from '@/modules/bridge.js'
import { releaseIndexClient } from './releaseIndexClient.js'
import { markNotThisPost, createNotThisPostReporter } from './notThisPost.js'

/**
 * @param {{ post: string, mediaId: number, episode: number }} mark
 * @returns {boolean} whether the post was marked
 */
export function notThisPost (mark) {
  const marked = markNotThisPost(mark)
  if (!marked) return false
  const client = releaseIndexClient()
  createNotThisPostReporter({
    post: client?.postNotThisPost ? (indexer, id, body) => client.postNotThisPost(indexer, id, body) : null,
    version: () => COMMON.getAppVersion()
  }).send(mark)
  return true
}
