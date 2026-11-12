/**
 * The app's display of "Add this download?" (linkDownload.js `askLinkDownload`): the app's pop-up message, with the question's
 * text drawn by components/LinkQuestionText.svelte so the whole fingerprint sits behind the short one (hover, click to copy).
 * Anything else shown through it (the refusal of a link that is not a magnet link) is the plain pop-up.
 */
import { toast } from 'svelte-sonner'
import LinkQuestionText from '@/components/LinkQuestionText.svelte'

/** @param {string} title @param {Record<string, any>} [options] */
function show (title, options = {}) {
  const { name, fingerprint, ...rest } = options
  if (!fingerprint) return toast(title, rest)
  // `ending`: the sentence after the code, for a question that is not about a link from outside (the lobby's). `lead`: that
  // question's own first sentence in place of the name; `showCode`: false leaves the code out (the lobby's, by default).
  const { ending, lead, showCode, ...options2 } = rest
  return toast(title, { ...options2, description: LinkQuestionText, componentProps: { name: name || '', fingerprint, ...(ending ? { ending } : {}), ...(lead ? { lead } : {}), ...(showCode === false ? { showCode: false } : {}) } })
}

export const showLinkQuestion = Object.assign(show, { error: (title, options) => toast.error(title, options), dismiss: (id) => toast.dismiss(id) })
