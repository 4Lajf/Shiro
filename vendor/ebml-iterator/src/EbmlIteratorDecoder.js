import Tools from './tools.js'
import EbmlElementType from './models/enums/EbmlElementType.js'
import EbmlTagPosition from './models/enums/EbmlTagPosition.js'
import EbmlTagFactory from './models/EbmlTagFactory.js'

export default class EbmlIteratorDecoder {
  constructor (options = {}) {
    this._stream = options.stream
    this._currentBufferOffset = 0
    this._tagStack = []
    this._buffer = Buffer.alloc(0)
    this._bufferTagIds = []
    this._bufferTagIds = options.bufferTagIds || []
    // Shiru (security audit 2026-11-12): what a file can make this decoder hold. An element is held whole until its last
    // byte has arrived, and its length is whatever the file says: one line of a file could ask for all of the file in memory.
    // - maxTagSize: an element that says it is longer is passed over as its bytes arrive, never held (it is reported once,
    //   with `skipped: true` and no content). Default: no limit, as the library was.
    // - maxDepth: elements nested deeper than this stop the parse with an error (real files nest less than ten deep).
    // - maxElements: how many elements one held element may contain, all levels counted.
    this._maxTagSize = options.maxTagSize > 0 ? options.maxTagSize : Infinity
    this._maxDepth = options.maxDepth > 0 ? options.maxDepth : 64
    this._maxElements = options.maxElements > 0 ? options.maxElements : 1000000
    this._skip = 0
  }

  get buffer () {
    return this._buffer
  }

  async * [Symbol.asyncIterator] (stream = this._stream) {
    for await (const chunk of stream) {
      yield * this.parseTags(chunk)
    }
  }

  * parseTags (chunk) {
    this._buffer = Buffer.concat([this._buffer, Buffer.from(chunk)])
    while (true) {
      if (this._skip > 0) {
        // The bytes of an element too long to hold: let go as they come.
        const taken = Math.min(this._skip, this._buffer.length)
        this.advanceBuffer(taken)
        this._skip -= taken
        if (this._skip > 0) return null
        yield * this.endedTags()
      }
      const currentTag = this.readTagHeader(this._buffer)
      if (!currentTag) {
        return null
      }
      if (currentTag.type === EbmlElementType.Master && !this._bufferTagIds.some(i => i === currentTag.id)) {
        if (this._tagStack.length >= this._maxDepth) throw new Error(`EBML elements nested deeper than ${this._maxDepth}`)
        this._tagStack.push(currentTag)
        yield this.createTag(currentTag, EbmlTagPosition.Start)
        this.advanceBuffer(currentTag.tagHeaderLength)
      } else {
        if (currentTag.size > this._maxTagSize) {
          this._skip = currentTag.tagHeaderLength + currentTag.size
          yield this.skippedTag(currentTag)
          continue
        }
        if (this._buffer.length < currentTag.tagHeaderLength + currentTag.size) {
          return null
        }
        const data = this._buffer.slice(currentTag.tagHeaderLength, currentTag.tagHeaderLength + currentTag.size)
        yield this.createTag(currentTag, EbmlTagPosition.Content, data)
        this.advanceBuffer(currentTag.tagHeaderLength + currentTag.size)
        yield * this.endedTags()
      }
    }
  }

  /** The elements whose last byte has now been passed. */
  * endedTags () {
    while (this._tagStack.length > 0) {
      const nextTag = this._tagStack[this._tagStack.length - 1]
      if (this._currentBufferOffset < (nextTag.absoluteStart + nextTag.tagHeaderLength + nextTag.size)) {
        break
      }
      yield this.createTag(nextTag, EbmlTagPosition.End)
      this._tagStack.pop()
    }
  }

  /** An element that is passed over, not held: where it is and how long it says it is, and nothing of its content. */
  skippedTag (tag) {
    const emittedTag = EbmlTagFactory.create(tag.id)
    emittedTag.absoluteStart = tag.absoluteStart
    emittedTag.tagHeaderLength = tag.tagHeaderLength
    emittedTag.size = tag.size
    emittedTag.sizeLength = tag.sizeLength
    emittedTag.position = EbmlTagPosition.Content
    emittedTag.skipped = true
    return emittedTag
  }

  advanceBuffer (length) {
    this._currentBufferOffset += length
    this._buffer = this._buffer.slice(length)
  }

  readTagHeader (buffer, offset = 0) {
    if (buffer.length === 0) return null

    const tag = Tools.readVint(buffer, offset)
    if (tag == null) return null

    const size = Tools.readVint(buffer, offset + tag.length)
    if (size == null) return null

    const tagIdHex = Tools.readHexString(buffer, offset, offset + tag.length)
    const tagId = Number.parseInt(tagIdHex, 16)
    const tagObject = EbmlTagFactory.create(tagId)
    tagObject.size = size.value
    tagObject.sizeLength = size.length
    return Object.assign(tagObject, {
      absoluteStart: this._currentBufferOffset + offset,
      tagHeaderLength: tag.length + size.length
    })
  }

  createTag (tag, position, data) {
    const emittedTag = EbmlTagFactory.create(tag.id)
    emittedTag.absoluteStart = tag.absoluteStart
    emittedTag.tagHeaderLength = tag.tagHeaderLength
    emittedTag.size = tag.size
    emittedTag.sizeLength = tag.sizeLength
    emittedTag.position = position
    if (position === EbmlTagPosition.Content) {
      emittedTag.parseContent(data, { depth: 0, maxDepth: this._maxDepth, left: this._maxElements })
    }
    return emittedTag
  }
}
