import EventEmitter from 'events'

import { EbmlIteratorDecoder, Tools, EbmlTagId, EbmlElementType } from 'ebml-iterator'

function getChild (chunk, tag) {
  return chunk?._children?.find(({ id }) => id === tag)
}

/**
 * Shiru (security audit 2026-11-12): what a file can make the reader hold. The reader runs on a file an untrusted release
 * controls, and every length in it is the file's own word.
 * - element: the longest element held whole (tracks, chapters, a subtitle's block; a video frame while playing). A longer one
 *   is passed over as its bytes arrive.
 * - attachments: the same for the attachments (the fonts), which are held together. Longer: the file plays without them.
 * - subtitle: the longest text of one subtitle line, packed or unpacked (a packed one can say 1 KB and unpack to gigabytes).
 * - subtitles: how many subtitle lines one file may send before the reader stops sending.
 * - attachmentFiles: how many attached files are handed on.
 * - depth: how deep elements may nest.
 */
export const LIMITS = Object.freeze({
  element: 64 * 1024 * 1024,
  attachments: 256 * 1024 * 1024,
  subtitle: 8 * 1024 * 1024,
  subtitles: 1000000,
  attachmentFiles: 2000,
  depth: 64
})

export default class Util extends EventEmitter {
  /** @type {Blob} */
  file

  destroyed = false
  implementsSlice = false
  /** @type {Promise<import('ebml-iterator').EbmlMasterTag>} */
  seekHead
  /** @type {Promise<import('ebml-iterator').EbmlMasterTag | undefined>} */
  segment
  /** @type {Promise<number | undefined>} */
  duration
  /** @type {Promise<{ number: string, language: string, type: string, _compressed: boolean, default: boolean, forced: boolean, name?: string, header?: string }[]>} */
  tracks
  segmentStart = 0
  tagCache = {}

  processTags (tag) {
    if (tag.data && (tag.type === EbmlElementType.String || tag.type === EbmlElementType.UTF8 || tag.type == null)) {
      tag.data = tag.data.toString()
    }
    if (tag.Children) {
      for (const child of tag.Children) {
        this.processTags(child)
      }
    }
    return tag
  }

  /**
   * @param {AsyncIterable<Uint8Array>} stream
   * @param {number} tagId
   */
  async readUntilTag (stream, tagId, bufferTag = true) {
    if (!tagId) throw new Error('tagId is required')

    const decoder = new EbmlIteratorDecoder({
      stream,
      bufferTagIds: bufferTag ? [tagId] : [],
      maxTagSize: tagId === EbmlTagId.Attachments ? LIMITS.attachments : LIMITS.element,
      maxDepth: LIMITS.depth
    })

    for await (const tag of decoder) {
      // Too long to hold: the file goes without it (the rest of the file is not read to look for another).
      if (tag.id === tagId) return tag.skipped ? null : this.processTags(tag)
    }
    return null
  }

  /**
   * @param {AsyncIterable<Uint8Array>} seekHeadStream
   * @param {number} segmentStart
   */
  async readSeekHead (seekHeadStream, segmentStart, recurse = true) {
    const seekHead = await this.readUntilTag(seekHeadStream, EbmlTagId.SeekHead)
    if (this.destroyed) return null
    if (!seekHead) throw new Error('Couldn\'t find seek head')

    const transformedHead = {}

    for (const child of seekHead.Children) {
      if (child.id !== EbmlTagId.Seek) continue // CRC32 elements will appear, currently we don't check them
      const tagName = EbmlTagId[Tools.readUnsigned(getChild(child, EbmlTagId.SeekID).data)]
      transformedHead[tagName] = getChild(child, EbmlTagId.SeekPosition)
    }

    // Determines if there is a second SeekHead referenced by the first SeekHead.
    // See: https://www.matroska.org/technical/ordering.html#seekhead
    // Note: If true, the first *must* contain a reference to the second, but other tags can be in the first.
    if (transformedHead.SeekHead && recurse) {
      const seekHeadStream = this.getFileStream(transformedHead.SeekHead.data + seekHead.absoluteStart)
      const secondSeekHead = await this.readSeekHead(seekHeadStream, segmentStart, false)
      return { ...secondSeekHead, ...transformedHead }
    } else {
      return transformedHead
    }
  }

  /**
   * @param {number | undefined} [start]
   */
  getFileStream (start) {
    // some file-likes might not implement slice: webtorrent
    // if they dont implement async iterator, error
    if (this.implementsSlice) {
      return this.file.slice(start).stream()[Symbol.asyncIterator]()
    } else {
      return this.file[Symbol.asyncIterator]({ start })
    }
  }

  /**
   * @returns {Promise<import('ebml-iterator').EbmlMasterTag| undefined>}
   */
  async getSegment () {
    if (this.segment) return await this.segment

    const segment = await this.readUntilTag(this.getFileStream(), EbmlTagId.Segment, false)
    if (!segment) return
    this.segmentStart = segment.absoluteStart + segment.tagHeaderLength
    return segment
  }

  async getSeekHead () {
    if (this.seekHead) return await this.seekHead

    await this.segment

    const seekHeadStream = this.getFileStream()
    return await this.readSeekHead(seekHeadStream, 0)
  }

  /**
   * @param {string} tag
   * @returns {Promise<null|import('ebml-iterator').EbmlMasterTag>}
   */
  async readSeekHeadTag (tag) {
    const seekHead = await this.seekHead

    const storedTag = tag.toLowerCase()
    if (!this.tagCache[storedTag] && seekHead?.[tag]) {
      const stream = this.getFileStream()
      const child = await this.readUntilTag(stream, EbmlTagId[tag])
      if (!child) return null
      child.absoluteStart = this.segmentStart + (seekHead[tag]?.data || 0)
      this.tagCache[storedTag] = child

      return this.tagCache[storedTag]
    }
    return this.tagCache[storedTag]
  }
}
