/**
 * The app's side of the "wrong episode" report (wrongEpisodeReportCore.js has the rules): sent through the connected release
 * server's client. Nothing when no server is connected.
 */
import { COMMON } from '@/modules/bridge.js'
import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { createWrongEpisodeReporter } from './wrongEpisodeReportCore.js'

/**
 * Tell the release server's log, once per mark, that this download is not that episode of that show (R346).
 * @param {{ hash: string, mediaId: number, episode: number }} mark
 */
export function sendWrongEpisodeReport (mark) {
  const client = releaseIndexClient()
  const reporter = createWrongEpisodeReporter({
    post: client?.postWrongEpisode ? (btih, body) => client.postWrongEpisode(btih, body) : null,
    version: () => COMMON.getAppVersion()
  })
  return reporter.send(mark)
}
