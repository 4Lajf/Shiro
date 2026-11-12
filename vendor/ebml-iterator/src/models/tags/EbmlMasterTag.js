import EbmlTag from '../EbmlTag.js'
import EbmlElementType from '../enums/EbmlElementType.js'
import EbmlTagPosition from '../enums/EbmlTagPosition.js'
import Tools from '../../tools.js'
import EbmlTagFactory from '../EbmlTagFactory.js'

export default class EbmlMasterTag extends EbmlTag {
  constructor (id, position = EbmlTagPosition.Content) {
    super(id, EbmlElementType.Master, position)
    this._children = []
  }

  get Children () {
    return this._children
  }

  set Children (value) {
    this._children = value
  }

  encodeContent () {
    return Buffer.concat(this._children.map(child => child.encode()))
  }

  /**
   * @param {Buffer} content
   * @param {{ depth: number, maxDepth: number, left: number }} [guard] Shiru (security audit 2026-11-12): how deep the
   *   elements inside may nest and how many there may be in all. Past either the parse stops with an error; a file can no
   *   longer make this recurse until the stack is gone or build millions of objects from one held element.
   */
  parseContent (content, guard = { depth: 0, maxDepth: 64, left: 1000000 }) {
    if (guard.depth > guard.maxDepth) throw new Error(`EBML elements nested deeper than ${guard.maxDepth}`)
    while (content.length > 0) {
      const tag = Tools.readVint(content)
      const size = tag && Tools.readVint(content, tag.length)
      // Cut short in the middle of an element's first bytes: what was read so far stands.
      if (!tag || !size) break
      if (--guard.left < 0) throw new Error('Too many EBML elements in one element')
      const tagIdHex = Tools.readHexString(content, 0, tag.length)
      const tagId = Number.parseInt(tagIdHex, 16)
      const tagObject = EbmlTagFactory.create(tagId)
      tagObject.sizeLength = size.length
      tagObject.size = size.value
      const totalTagLength = tag.length + size.length + size.value
      guard.depth++
      tagObject.parseContent(content.slice(tag.length + size.length, totalTagLength), guard)
      guard.depth--
      this._children.push(tagObject)
      content = content.slice(totalTagLength)
    }
  }
}
