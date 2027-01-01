import { toast } from 'svelte-sonner'

/** Copies a text, and says so once it is there. @returns {Promise<boolean>} whether it was copied */
export async function copyToClipboard(text, detail) {
  if (!text) return false
  try {
    await navigator.clipboard.writeText(text)
  } catch (error) {
    toast.error(detail ? `Could not copy ${detail}` : 'Could not copy', { description: 'This device did not let Shiro copy it. Try again.', raw: error, duration: 5_000 })
    return false
  }
  toast.success(detail ? `Copied ${detail}` : 'Copied', { duration: 5_000 })
  return true
}

export default new class extends EventTarget {
  constructor () {
    super()
    window.addEventListener('drop', this.handleTransfer.bind(this))
    window.addEventListener('paste', this.handleTransfer.bind(this))
    window.addEventListener('dragover', e => e.preventDefault())
  }

  async handleTransfer (event) {
    if (!event || event.defaultPrevented) return
    if (event.type === 'paste') {
      const target = event.target
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return
      }
    }
    const { dataTransfer, clipboardData } = event
    const transfer = dataTransfer || clipboardData
    if (!transfer?.items) return
    const promises = [...transfer.items].map(item => {
      const type = item.type
      return new Promise(resolve => item.kind === 'string' ? item.getAsString(text => resolve({ text, type })) : resolve(item.getAsFile()))
    })

    const items = await Promise.all(promises)

    const files = []
    const text = []
    for (const item of items) {
      if (item instanceof Blob) {
        files.push(item)
      } else {
        text.push(item)
      }
    }
    if (files.length) this.dispatchEvent(new CustomEvent('files', { detail: files }))
    if (text.length) this.dispatchEvent(new CustomEvent('text', { detail: text }))
  }
}()