/**
 * The changes of one show on one account reach its site in the order the viewer made them. Only shows are kept in line, never one
 * behind another.
 *
 * A save that failed was sent again on its own before, seconds or a minute later, also after a newer one of the same show had been
 * taken: the older status or episode stood at the end. Here a change that has to be sent again takes the newer ones of its show along,
 * and what those name of it is no longer sent. One that was made earlier and comes later (from the queue of changes made offline) loses
 * what was taken meanwhile.
 *
 * Pure: how a change is sent, and how long a failed one waits, is given.
 */
import { mergeVariables, notOvertaken, noteTaken } from './changes.js'

/**
 * @typedef {{ type: 'entry' | 'delete', change: Record<string, any>, madeAt: number, queued?: boolean, tries: number, heldAt?: number, sent: Record<string, any>[], sentAt?: number }} Waiting
 *   `sent`: what went out and got no answer at all, so the site may have taken it, and `sentAt` when the first of it did; `heldAt`:
 *   the account's entry is known to be from then (seconds), 0 when it had none
 * @param {{
 *   send: (o: { type: 'entry' | 'delete', change: Record<string, any>, items: Waiting[], isAgain: boolean, ownAt: number, sending: (change: Record<string, any>) => void }) => Promise<any>,
 *   waitOf: (error: any, tries: number) => number | null,
 *   isRefused: (type: 'entry' | 'delete', answer: any) => boolean,
 *   pause?: (ms: number) => Promise<any>
 * }} o `send`: throws when it is to be sent again, and answers `{ taken, answer }` when only these of the items are done; `ownAt`: the time
 *   the site gave the last change it took from here; `sending`: told right before the change goes out; `waitOf`: milliseconds until the
 *   next try, null for none
 */
export function createWriteLine ({ send, waitOf, isRefused, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  /** @type {Map<string, any[]>} */
  const lines = new Map()
  /** What each show's site took in this run: when the change that named each part was made. @type {Map<string, { type: 'entry' | 'delete', parts: Record<string, number>, deletedAt: number, savedAt: number, answer: any }>} */
  const taken = new Map()

  async function run (key, line) {
    const leave = (item) => { line.splice(line.indexOf(item), 1) }
    while (line.length) {
      const before = taken.get(key)
      if (before) {
        for (const item of [...line]) {
          item.change = notOvertaken(item, before)
          if (!item.change) { leave(item); item.resolve(item.type === 'entry' && before.type === 'delete' ? { data: null, isTakenOff: true } : before.answer) }
        }
        if (!line.length) break
      }
      const first = line[0]
      const nextDelete = line.findIndex(({ type }) => type === 'delete')
      // The show is to be taken off the list: a save before that is not tried again.
      if (first.tries && first.type === 'entry' && nextDelete > 0) { leave(first); first.reject(first.error); continue }
      const items = first.type === 'delete' ? [first] : line.slice(0, nextDelete === -1 ? undefined : nextDelete)
      for (const item of items) item.isBeingSent = true
      let answer
      let sent = null
      let sentAt
      try {
        answer = await send({ type: first.type, change: [...items].sort((a, b) => a.madeAt - b.madeAt).map(({ change }) => change).reduce((older, newer) => mergeVariables(older, newer)), items, isAgain: first.tries > 0, ownAt: before?.savedAt || 0, sending: (change) => { sent = change; sentAt = Date.now() } })
      } catch (error) {
        for (const item of items) {
          Object.assign(item, { tries: item.tries + 1, error, isBeingSent: false })
          if (!sent || error?.status) continue
          item.sent.push(sent)
          item.sentAt = item.sentAt ?? sentAt
        }
        const ms = waitOf(error, first.tries - 1)
        if (ms == null) { leave(first); first.reject(error) } else await pause(ms)
        continue
      }
      for (const item of items) item.isBeingSent = false
      const done = answer?.taken || items
      if (answer?.taken) answer = answer.answer
      if (isRefused(first.type, answer)) {
        // Which of them it refused is not known: the oldest goes, and the others are asked for without it.
        leave(first)
        first.resolve(answer)
        continue
      }
      const savedAt = first.type === 'delete' ? 0 : Number(answer?.data?.SaveMediaListEntry?.updatedAt) || undefined
      taken.set(key, { ...done.reduce(noteTaken, before), type: first.type, savedAt: savedAt ?? before?.savedAt ?? 0, answer })
      for (const item of done) { leave(item); item.resolve(answer) }
      for (const item of line) item.heldAt = savedAt // the entry the next ones go out over is this one
    }
    lines.delete(key)
  }

  return {
    /**
     * @param {string} key the show and the account
     * @param {{ type: 'entry' | 'delete', change: Record<string, any>, madeAt: number, queued?: boolean, heldAt?: number }} item `madeAt`: when the viewer made it
     * @returns {Promise<any>} the site's answer to it, or to what overtook it (`isTakenOff`: a save the show's removal overtook, nothing
     *   was sent and nothing failed); rejects with the last failure
     */
    add: (key, item) => new Promise((resolve, reject) => {
      const waiting = { ...item, tries: 0, sent: [], resolve, reject }
      const line = lines.get(key)
      if (!line) {
        const own = [waiting]
        lines.set(key, own)
        run(key, own)
        return
      }
      let at = line.length
      while (at > 0 && line[at - 1].madeAt > waiting.madeAt && !line[at - 1].isBeingSent) at--
      line.splice(at, 0, waiting)
    })
  }
}
