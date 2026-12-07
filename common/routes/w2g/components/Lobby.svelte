<script>
  import { click } from '@/modules/lib/click.js'
  import User from '@/routes/w2g/components/User.svelte'
  import Message from '@/routes/w2g/components/Message.svelte'
  import { SendHorizontal, DoorOpen, UserPlus } from 'lucide-svelte'
  import { onDestroy } from 'svelte'
  import { HOST_MARK, MAKE_HOST, NOT_DOWNLOADED_LINE, NOT_DOWNLOADED_BUTTON, FINDING_HOST } from '@/modules/lobbyHostWords.js'
  export let invite

  /** @type {import('simple-store-svelte').Writable<import('./w2g.js').W2GClient | null>} */
  export let state

  function cleanup () {
    state.value?.destroy()
    state.value = null
  }

  $: peers = $state?.peers
  $: messages = $state?.messages
  $: declined = $state?.declinedPick

  // Who the host is (owner 2026-11-12: the creator is the host, can hand the role on, the next person takes it when the host
  // leaves): the member list marks the host and gives the host "Make host" on the others. The engine says when that changes.
  let hostChanges = 0
  /** @type {any} */
  let listening = null
  const hostChanged = () => { hostChanges++ }
  function listenTo (client) {
    if (client === listening) return
    for (const type of ['host', 'members', 'reach']) listening?.removeEventListener?.(type, hostChanged)
    // While this page is drawn the lobby says its lines here, not in a pop-up over the member list (w2g.js `inPage`).
    listening?.shownInPage?.(false)
    listening = client
    listening?.shownInPage?.(true)
    for (const type of ['host', 'members', 'reach']) listening?.addEventListener?.(type, hostChanged)
    hostChanges++
  }
  $: listenTo($state)
  onDestroy(() => listenTo(null))
  /** @param {string} peerId the key of the member list @param {number} _changes read so the row follows a change of host */
  function isHost (peerId, _changes) {
    const client = $state
    if (!client) return false
    if (peerId === String(client.self?.id)) return client.isHost === true
    return !!client.hostId && client.memberIdOf(peerId) === client.hostId
  }
  /** Whether this member knows of no host yet (just joined; or the creator left and the present host has not been heard). @param {number} _changes */
  function noHostKnown (_changes) {
    const client = $state
    return !!client && client.isHost !== true && !client.hostId
  }
  /** Whether the viewer, as host, can hand the role to this member. @param {string} peerId @param {number} _changes */
  function canMakeHost (peerId, _changes) {
    const client = $state
    // (Only a member that answers: one that is gone stays listed until its connection closes; w2g.js `canMakeHost`.)
    return !!client && client.isHost === true && peerId !== String(client.self?.id) && client.canMakeHost(client.memberIdOf(peerId))
  }

  /**
   * @param {{ message: string, user: import('@/modules/providers/anilist/al.d.ts').Viewer | {id: string }, type: 'incoming' | 'outgoing', date: Date }[]} messages
   */
  function groupMessages (messages) {
    if (!messages?.length) return []
    const grouped = []
    for (const { message, user, memberId, type, date } of messages.slice(-50)) {
      const senderKey = memberId ?? user?.id
      const last = grouped[grouped.length - 1]
      if (last && last.type === type && last.senderKey === senderKey) {
        last.messages.push(message)
      } else {
        grouped.push({ user, senderKey, messages: [message], type, date })
      }
    }
    return grouped
  }

  let message = ''
  let rows = 1

  function sendMessage () {
    if (message.trim()) {
      state.value.message(message.trim())
      message = ''
      rows = 1
    }
  }

  function checkInput (e) {
    if (e.key === 'Enter' && e.shiftKey === false && message.trim()) {
      sendMessage()
      e.preventDefault()
    } else {
      rows = message.split('\n').length || 1
    }
  }
</script>

<div class='d-flex flex-column root w-full position-relative px-md-20 h-full overflow-hidden'>
  <div class='d-flex flex-md-row flex-column-reverse w-full h-full pt-20 pb-transition'>
    <div class='d-flex flex-column justify-content-end overflow-hidden flex-grow-1 px-20 pb-md-20'>
      {#each groupMessages($messages) as { user, messages, type, date }, groupIndex (groupIndex)}
        {#if type === 'notice'}
          <!-- The lobby's own lines (who the host is now): plain lines between the messages, not a member's bubble. -->
          {#each messages as line, lineIndex (lineIndex)}
            <div class='lobby-notice text-muted font-size-14 text-center mt-15' role='status'>{line}</div>
          {/each}
        {:else}
          <Message time={date} {user} {messages} {type} />
        {/if}
      {/each}
      {#if $declined}
        <!-- A host the viewer said no to is playing something: said here with the way to take it (it stays while that is so). -->
        <div class='lobby-notice d-flex align-items-center justify-content-center text-muted font-size-14 mt-15' role='status'>
          <span class='mr-10'>{NOT_DOWNLOADED_LINE}{$declined.name ? ` ${$declined.name}` : ''}</span>
          <button type='button' class='btn btn-sm flex-shrink-0' use:click={() => $state?.downloadDeclined()}>{NOT_DOWNLOADED_BUTTON}</button>
        </div>
      {/if}
      <div class='d-flex my-10'>
        <button class='btn text-danger d-flex mt-auto align-items-center justify-content-center mr-10 border-0 px-0 shadow-none' title='Leave' type='button' use:click={cleanup} style='height: 3.75rem !important; width: 3.75rem !important;'>
          <DoorOpen size='1.8rem' strokeWidth={2.5} />
        </button>
        <button class='btn text-success d-flex mt-auto align-items-center justify-content-center mr-20 border-0 px-0 shadow-none' title='Invite' type='button' use:click={invite} style='height: 3.75rem !important; width: 3.75rem !important;'>
          <UserPlus size='1.8rem' strokeWidth={2.5} />
        </button>
        <textarea
          bind:value={message}
          class='form-control h-auto mt-20 px-15 d-flex align-items-center justify-content-center line-height-normal w-auto flex-grow-1 shadow-0 long-input'
          {rows}
          style='resize: none; min-height: 0 !important'
          autocomplete='off'
          maxlength='2048'
          placeholder='Message' on:keydown={checkInput} />
        <button class='btn d-flex mt-auto align-items-center justify-content-center ml-20 border-0 px-0 shadow-none' title='Send' type='button' use:click={sendMessage} style='height: 3.75rem !important; width: 3.75rem !important;'>
          <SendHorizontal size='1.8rem' strokeWidth={2.5} />
        </button>
      </div>
    </div>
    <div class='d-flex flex-column w-350 mw-full px-20 lobby-members'>
      {#if peers}
        <div class='font-size-20 font-weight-bold pl-5 pb-10'>
          {Object.values($peers).length} Member(s)
        </div>
        {#if noHostKnown(hostChanges)}
          <div class='text-muted font-size-14 pl-5 pb-10' role='status'>{FINDING_HOST}</div>
        {/if}
        <!-- Keyed by the list's own key: two members can state the same user id in their hello, and the page stopped on the duplicate. -->
        {#each Object.entries($peers) as [peerId, { user }] (peerId)}
          <div class='d-flex align-items-center'>
            <div class='flex-grow-1 mw-0'><User {user} /></div>
            {#if isHost(peerId, hostChanges)}
              <span class='text-muted font-size-14 ml-10 pb-10 flex-shrink-0'>{HOST_MARK}</span>
            {:else if canMakeHost(peerId, hostChanges)}
              <button type='button' class='btn btn-sm ml-10 mb-10 flex-shrink-0' use:click={() => $state?.makeHost($state.memberIdOf(peerId))}>{MAKE_HOST}</button>
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .pb-transition {
    transition: padding .4s ease;
    will-change: padding;
  }
</style>