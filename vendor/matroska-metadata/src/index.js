import { inflateSync } from 'zlib'

import { arr2text } from 'uint8-util'
import { EbmlIteratorDecoder, EbmlTagId } from 'ebml-iterator'
import 'fast-readable-async-iterator'

import Util, { LIMITS } from './util.js'

export { LIMITS }

const SSA_TYPES = new Set(['ssa', 'ass'])
const SSA_KEYS = ['readOrder', 'layer', 'style', 'name', 'marginL', 'marginR', 'marginV', 'effect', 'text']

/**
 * @param {import('ebml-iterator').EbmlMasterTag} chunk
 * @param {number} tag
 */
function getChild (chunk, tag) {
  return chunk?.Children?.find(({ id }) => id === tag)
}
/**
 * @param {import('ebml-iterator').EbmlMasterTag} chunk
 * @param {number} tag
 */
function getData (chunk, tag) {
  return getChild(chunk, tag)?.data
}

export default class Metadata extends Util {
  implementsSlice = false
  timecodeScale = 1
  currentClusterTimecode = null

  destroyed = false

  /**
   * @type {Map<any, {number: string, language: string, type: string, _compressed: boolean, default: boolean, forced: boolean, name?: string, header?: string}>}
   */
  subtitleTracks = new Map()

  /**
   * @param {Blob} file
   */
  constructor (file) {
    super()
    this.file = file
    this.implementsSlice = !!file.slice

    // Shiru: a file the reader cannot make sense of has no segment, no index, no tracks. It is not an error that is thrown
    // into the engine with nobody to catch it (each of these is started here and awaited later, or never).
    this.segment = this.getSegment().catch(() => undefined)
    this.seekHead = this.getSeekHead().catch(() => null)
    this.duration = this.getDuration().catch(() => undefined)
    this.tracks = this.getTracks().catch(() => [])
    /** How many subtitle lines this file has sent (LIMITS.subtitles). */
    this.subtitlesSent = 0
  }

  /**
   * @returns {Promise<{filename: string, mimetype: string, data: Uint8Array}[]>}
   */
  async getAttachments () {
    try {
      return (await this.readSeekHeadTag('Attachments'))?.Children?.slice(0, LIMITS.attachmentFiles).map((/** @type {import("ebml-iterator").EbmlMasterTag} */ chunk) => ({
        filename: getData(chunk, EbmlTagId.FileName),
        mimetype: getData(chunk, EbmlTagId.FileMimeType),
        data: getData(chunk, EbmlTagId.FileData)
      })) || []
    } catch (_) {
      return []
    }
  }

  /**
   * @returns {Promise<{number: string, language: string, type: string, _compressed: boolean, default: boolean, forced: boolean, name?: string, header?: string}[]>}
   */
  async getTracks () {
    if (this.tracks) return await this.tracks
    const Tracks = await this.readSeekHeadTag('Tracks')

    if (!Tracks?.Children?.length) return []

    for (const entry of Tracks.Children.filter(c => c.id === EbmlTagId.TrackEntry)) {
      // Skip non subtitle tracks
      if (getData(entry, EbmlTagId.TrackType) !== 0x11) continue

      const codecID = getData(entry, EbmlTagId.CodecID) || ''
      if (codecID.startsWith('S_TEXT')) {
        const track = {
          number: getData(entry, EbmlTagId.TrackNumber),
          language: getData(entry, EbmlTagId.Language) ?? 'eng',
          type: codecID.substring(7).toLowerCase(),
          default: Boolean(getData(entry, EbmlTagId.FlagDefault) ?? 1),
          forced: Boolean(getData(entry, EbmlTagId.FlagForced) ?? 0),
          name: getData(entry, EbmlTagId.Name),
          // TODO: Assume zlib deflate compression
          _compressed: !!entry.Children.find(c =>
            c.id === EbmlTagId.ContentEncodings &&
            c.Children.find(cc =>
              cc.id === EbmlTagId.ContentEncoding &&
              getChild(cc, EbmlTagId.ContentCompression)
            )
          )
        }

        const header = getData(entry, EbmlTagId.CodecPrivate)
        if (header) track.header = arr2text(header)

        this.subtitleTracks.set(track.number, track)
      }
    }

    return [...this.subtitleTracks.values()]
  }

  async getChapters () {
    try {
      return await this.readChapters()
    } catch (_) {
      return []
    }
  }

  async readChapters () {
    const Chapters = await this.readSeekHeadTag('Chapters')

    const timecodeScale = this.timecodeScale || ((await this.readUntilTag(this.getFileStream(), EbmlTagId.TimecodeScale))?.data / 1000000)

    if (!Chapters?.Children?.length) return []

    const editions = Chapters.Children.filter(c => c.id === EbmlTagId.EditionEntry)

    // https://www.matroska.org/technical/chapters.html#default-edition
    // finds first default edition, or first entry
    const defaultEdition = editions.find(c => {
      return c.Children.some(cc => {
        return cc.id === EbmlTagId.EditionFlagDefault && Boolean(cc.data)
      })
    }) || editions[0]
    if (!defaultEdition) return []

    // exclude hidden atoms
    const atoms = defaultEdition.Children.filter(c => c.id === EbmlTagId.ChapterAtom && !getData(c, EbmlTagId.ChapterFlagHidden))

    const chapters = []
    for (let i = atoms.length - 1; i >= 0; --i) {
      const start = getData(atoms[i], EbmlTagId.ChapterTimeStart) / timecodeScale / 1000000
      const end = (getData(atoms[i], EbmlTagId.ChapterTimeEnd) / timecodeScale / 1000000) || chapters[i + 1]?.start || await this.duration || 0
      const disp = getChild(atoms[i], EbmlTagId.ChapterDisplay)

      chapters[i] = {
        start,
        end,
        text: getData(disp, EbmlTagId.ChapString),
        language: getData(disp, EbmlTagId.ChapLanguage)
      }
    }

    return chapters
  }

  /**
   * @returns {Promise<number | undefined>}
   */
  async getDuration () {
    if (this.duration) return this.duration
    const Info = await this.readSeekHeadTag('Info')

    if (!Info?.Children?.length) return undefined
    const Duration = getChild(Info, EbmlTagId.Duration)
    return Duration?.data
  }

  /**
   * @param {import("ebml-iterator").EbmlMasterTag} chunk
   */
  async handleBlockGroup (chunk, timecodeScale, currentClusterTimecode) {
    await this.tracks

    const block = getChild(chunk, EbmlTagId.Block)

    if (block && this.subtitleTracks.has(block.track)) {
      const blockDuration = getData(chunk, EbmlTagId.BlockDuration)
      const track = this.subtitleTracks.get(block.track)

      if (!track) return
      // Shiru: one line's text is held and sent whole, so it has a longest length, packed or not; a packed one that would
      // unpack past it is not unpacked to the end (LIMITS.subtitle). And a file sends only so many lines (LIMITS.subtitles).
      if (!block.payload || block.payload.length > LIMITS.subtitle || this.subtitlesSent >= LIMITS.subtitles) return

      let payload = block.payload
      if (track._compressed) {
        try {
          payload = inflateSync(block.payload, { maxOutputLength: LIMITS.subtitle })
        } catch (_) {
          return
        }
      }
      this.subtitlesSent++

      const subtitle = {
        text: arr2text(payload),
        time: (block.value + currentClusterTimecode) * timecodeScale,
        duration: blockDuration * timecodeScale
      }

      if (SSA_TYPES.has(track.type)) {
        // extract SSA/ASS keys
        const values = subtitle.text.split(',')

        for (let i = 0; i < 8; i++) {
          subtitle[SSA_KEYS[i]] = values[i]
        }

        subtitle.text = values.slice(8).join(',')
      }

      this.emit('subtitle', subtitle, block.track)
    }
  }

  destroy () {
    this.destroyed = true
  }

  /**
   * @param {AsyncIterable<Uint8Array>} stream
   */
  async * parseStream (stream, stable = false) {
    const decoder = new EbmlIteratorDecoder({
      bufferTagIds: [
        EbmlTagId.TimecodeScale,
        EbmlTagId.BlockGroup,
        EbmlTagId.Timecode
      ],
      maxTagSize: LIMITS.element,
      maxDepth: LIMITS.depth
    })
    // Shiru: the reader only looks at the bytes on their way to the player. Whatever it meets in them (an element it
    // cannot read, one nested too deep), the bytes still go on: from then on they are passed along unread.
    let unreadable = false
    const read = (bytes) => {
      if (unreadable) return
      try {
        for (const tag of decoder.parseTags(bytes)) {
          if (!tag.skipped) tagMap[tag.id]?.(tag)
        }
      } catch (_) {
        unreadable = true
      }
    }

    let timecodeScale = this.timecodeScale
    let currentClusterTimecode = this.currentClusterTimecode

    const tagMap = {
      // Segment Information
      [EbmlTagId.TimecodeScale]: tag => {
        this.timecodeScale = timecodeScale = tag.data / 1000000
      },
      // Assumption: This is a Cluster `Timecode`
      [EbmlTagId.Timecode]: tag => {
        this.currentClusterTimecode = currentClusterTimecode = tag.data
      },
      // Shiru: a block the reader cannot make sense of is one subtitle line less, not an error nobody catches.
      [EbmlTagId.BlockGroup]: data => this.handleBlockGroup(data, timecodeScale, currentClusterTimecode).catch(() => {})
    }

    for await (const chunk of stream) {
      if (!stable) {
        for (let i = 0; i < chunk.length - 12; i++) {
          // EbmlTagId.Cluster: 524531317 aka 0x1F43B675
          // https://matroska.org/technical/elements.html#LevelCluster
          if (chunk[i] === 0x1f && chunk[i + 1] === 0x43 && chunk[i + 2] === 0xb6 && chunk[i + 3] === 0x75) {
            // length of cluster size tag
            const len = 8 - Math.floor(Math.log2(chunk[i + 4]))
            // first tag in cluster is a valid EbmlTag
            if (EbmlTagId[chunk[i + 4 + len]]) {
              // okay this is probably a cluster
              stable = true
              read(chunk.slice(i))
              break
            }
          }
        }
        // Shiru: until a cluster is found nothing is kept. (Every chunk used to be added to a buffer nothing read: a file
        // with no cluster in it was held in memory whole as it played.)
      } else {
        read(chunk)
      }
      yield chunk
      if (this.destroyed) return null
    }
  }

  async parseFile () {
    this.stable = true
    // eslint-disable-next-line no-unused-vars
    for await (const _ of this.parseStream(this.getFileStream(), true)) {
      if (this.destroyed) return null
    }
  }
}
