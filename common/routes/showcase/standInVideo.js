/**
 * A made-up video for the UI Kit's player scene (R339): a few seconds drawn on a canvas and recorded in the page itself, so the
 * kit needs no video file. The browser's recorder writes a WebM with no length in it (the player would show an endless seek bar),
 * so `addWebmDuration` writes the recorded length into the file's Info part before the player gets it.
 */

const INFO_ID = [0x15, 0x49, 0xa9, 0x66]
const DURATION_ID = [0x44, 0x89]

/** Reads an EBML size (a variable-length number) at `at`: its byte length and value (null for "unknown size"). */
export function readVint (bytes, at) {
  const first = bytes[at]
  let length = 1
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++
  if (length > 8) throw new Error('bad EBML size')
  let value = first & (0xff >> length)
  let allOnes = value === (0xff >> length)
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i]
    if (bytes[at + i] !== 0xff) allOnes = false
  }
  return { length, value: allOnes ? null : value }
}

/** Writes `value` as an EBML size of exactly `length` bytes. */
export function writeVint (value, length) {
  if (value >= 2 ** (7 * length) - 1) throw new Error('size does not fit')
  const out = new Uint8Array(length)
  let rest = value
  for (let i = length - 1; i >= 0; i--) {
    out[i] = rest % 256
    rest = Math.floor(rest / 256)
  }
  out[0] |= 0x80 >> (length - 1)
  return out
}

function findId (bytes, id, from = 0) {
  outer: for (let i = from; i <= bytes.length - id.length; i++) {
    for (let j = 0; j < id.length; j++) if (bytes[i + j] !== id[j]) continue outer
    return i
  }
  return -1
}

/**
 * Returns a copy of the WebM `bytes` whose Info part names the length `ms` (milliseconds, for the recorder's default time scale of
 * 1 ms). A file that already names a length, or has no Info part, comes back unchanged.
 */
export function addWebmDuration (bytes, ms) {
  const at = findId(bytes, INFO_ID)
  if (at < 0) return bytes
  const size = readVint(bytes, at + INFO_ID.length)
  if (size.value === null) return bytes
  const start = at + INFO_ID.length + size.length
  const end = start + size.value
  if (findId(bytes.subarray(start, end), DURATION_ID) >= 0) return bytes
  const duration = new Uint8Array(11)
  duration.set(DURATION_ID, 0)
  duration[2] = 0x88 // an 8-byte number follows
  new DataView(duration.buffer).setFloat64(3, ms)
  const newSize = size.value + duration.length
  const sizeBytes = newSize < 2 ** (7 * size.length) - 1 ? writeVint(newSize, size.length) : writeVint(newSize, 8)
  const out = new Uint8Array(bytes.length + duration.length + sizeBytes.length - size.length)
  let o = 0
  out.set(bytes.subarray(0, at + INFO_ID.length), o); o += at + INFO_ID.length
  out.set(sizeBytes, o); o += sizeBytes.length
  out.set(bytes.subarray(start, end), o); o += end - start
  out.set(duration, o); o += duration.length
  out.set(bytes.subarray(end), o)
  return out
}

/**
 * Records `seconds` of a drawn picture (a moving bar, the label and the second) into a WebM blob with its length written in.
 * @param {{ seconds?: number, label?: string }} [opts]
 * @returns {Promise<Blob>}
 */
export async function makeStandInVideo ({ seconds = 8, label = 'UI Kit' } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const ctx = canvas.getContext('2d')
  const stream = canvas.captureStream(30)
  // A silent sound track too: the player says a video with no sound track "cannot be played" (its sound check), and that message
  // over the scene's state buttons kept the other states from being chosen (the look of 18 Nov 12:26).
  const audio = new AudioContext()
  const tone = audio.createOscillator()
  const quiet = audio.createGain()
  quiet.gain.value = 0
  const sound = audio.createMediaStreamDestination()
  tone.connect(quiet)
  quiet.connect(sound)
  tone.start()
  audio.resume().catch(() => {})
  for (const track of sound.stream.getAudioTracks()) stream.addTrack(track)
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
  const chunks = []
  recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data) }
  const started = performance.now()
  const draw = () => {
    const t = (performance.now() - started) / 1000
    ctx.fillStyle = '#17191c'
    ctx.fillRect(0, 0, 640, 360)
    ctx.fillStyle = '#3db4f2'
    ctx.fillRect(((t / seconds) * 640) % 640, 300, 80, 12)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 40px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(label, 320, 160)
    ctx.font = '28px sans-serif'
    ctx.fillText(`${Math.floor(t)} s`, 320, 215)
  }
  // A timer, not animation frames: frames stop while the window is hidden and the recording would hang.
  const timer = setInterval(draw, 1000 / 30)
  draw()
  const stopped = new Promise(resolve => { recorder.onstop = resolve })
  recorder.start(250)
  await new Promise(resolve => setTimeout(resolve, seconds * 1000))
  recorder.stop()
  await stopped
  clearInterval(timer)
  stream.getTracks().forEach(track => track.stop())
  tone.stop()
  audio.close().catch(() => {})
  const raw = new Uint8Array(await new Blob(chunks).arrayBuffer())
  const ms = performance.now() - started
  return new Blob([addWebmDuration(raw, ms)], { type: 'video/webm' })
}
