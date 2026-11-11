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
  return toast(title, { ...rest, description: LinkQuestionText, componentProps: { name: name || '', fingerprint } })
}

export const showLinkQuestion = Object.assign(show, { error: (title, options) => toast.error(title, options) })
