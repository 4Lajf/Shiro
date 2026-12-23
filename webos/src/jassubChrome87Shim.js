// On Chrome 80-93 (LG webOS 22 / Chrome 87), OffscreenCanvas WebGL2/WebGL1 presentation stays blank
// (0 painted alpha pixels), whereas JASSUB's built-in Canvas2DRenderer renders full styled libass `.ass`
// subtitles cleanly. Force Canvas2DRenderer on Chrome < 94 by declining WebGL contexts in the worker.
const chromeMatch = /Chrome\/(\d+)/i.exec(self.navigator?.userAgent || '')
if (chromeMatch && Number(chromeMatch[1]) < 94 && typeof OffscreenCanvas !== 'undefined') {
  const origGetContext = OffscreenCanvas.prototype.getContext
  if (typeof origGetContext === 'function') {
    OffscreenCanvas.prototype.getContext = function (type, opts) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return origGetContext.call(this, type, opts)
    }
  }
}
