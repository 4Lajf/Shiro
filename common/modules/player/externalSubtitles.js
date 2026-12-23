import { decodeSubtitleBytes } from '@/modules/player/subtitleEncoding.js'
import clipboard from '@/modules/lib/clipboard.js'
import { subRx } from '@/modules/util.js'

/**
 * Listens for pasted subtitle files / raw ASS text and delivers them to the active `PlayerEngine`.
 *
 * @param {(source: { content?: string, name: string }, select?: boolean) => Promise<any>} onAddSubtitle
 * @returns {{ destroy: () => void }}
 */
export function attachClipboardSubtitles (onAddSubtitle) {
  const handleClipboardText = async ({ detail }) => {
    for (const { text } of detail || []) {
      if (typeof text === 'string' && text.startsWith('[Script Info]')) {
        await onAddSubtitle({ content: text, name: 'Clipboard.ass' }, true)
      }
    }
  }

  const handleClipboardFiles = async ({ detail }) => {
    for (const file of detail || []) {
      if (file?.name && subRx.test(file.name)) {
        try {
          const content = decodeSubtitleBytes(await file.arrayBuffer())
          if (content?.trim()) await onAddSubtitle({ content, name: file.name }, true)
        } catch {}
      }
    }
  }

  clipboard.addEventListener('text', handleClipboardText)
  clipboard.addEventListener('files', handleClipboardFiles)

  return {
    destroy () {
      clipboard.removeEventListener('text', handleClipboardText)
      clipboard.removeEventListener('files', handleClipboardFiles)
    }
  }
}
