/**
 * Resolve hook that lets a selftest run the real torrent worker (`client/core/webtorrent.js`) under Node, with the aliases
 * electron/webpack.config.cjs gives it. NAT traversal resolves to nothing, so a local-swarm test never asks the router to
 * open a port. Register it after shiru-node-hooks.mjs: `register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))`.
 */
const root = new URL('../', import.meta.url)

export async function resolve (specifier, context, nextResolve) {
  if (specifier.startsWith('@client/')) {
    return { shortCircuit: true, url: new URL(`client/${specifier.slice('@client/'.length)}`, root).href }
  }
  if (specifier === 'http-tracker') {
    return { shortCircuit: true, url: new URL('node_modules/bittorrent-tracker/lib/client/http-tracker.js', root).href }
  }
  if (specifier === '@silentbot1/nat-api') {
    return { shortCircuit: true, url: 'data:text/javascript,export default null' }
  }
  if (specifier === 'node-datachannel' || specifier === 'node-datachannel/polyfill') {
    return {
      shortCircuit: true,
      url: 'data:text/javascript,export default {}; export class PeerConnection {}; export class RtcpReceivingSession {}; export class Video {}; export class Audio {}; export const cleanup = () => {}; export const RTCPeerConnection = undefined; export const RTCSessionDescription = undefined; export const RTCIceCandidate = undefined;'
    }
  }
  return nextResolve(specifier, context)
}
