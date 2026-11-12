export default class Event {
  payload = null
  type = ''
  constructor (type, payload) {
    this.type = type
    this.payload = payload
  }
}

export const EventTypes = {
  SessionInitEvent: 'init',
  SessionRejectEvent: 'reject',
  MagnetLinkEvent: 'magnet',
  MediaIndexEvent: 'index',
  PlayerStateEvent: 'player',
  MessageEvent: 'message',
  // Who the host is: keys, proofs and the host's signed records (common/modules/lobbyHost.js)
  HostEvent: 'host'
}
