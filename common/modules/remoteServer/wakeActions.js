import { toast } from 'svelte-sonner'
import {
  remoteServerState,
  wakeRemotePc,
  wakeRemoteApp,
  refreshRemoteLibrary
} from '@/modules/remoteServer/client.js'

let wakeFollowupTimers = []

export function clearRemoteWakeFollowups () {
  for (const t of wakeFollowupTimers) clearTimeout(t)
  wakeFollowupTimers = []
}

remoteServerState.subscribe((st) => {
  if (st?.status === 'connected' && wakeFollowupTimers.length) {
    clearRemoteWakeFollowups()
  }
})

export async function startRemoteShiro () {
  await wakeRemoteApp({ quiet: false, waitForReady: true })
}

export async function wakeRemoteHostPc (serverLabel = 'PC') {
  const res = await wakeRemotePc()
  if (res?.ok) {
    clearRemoteWakeFollowups()
    toast.success(`Wake signal sent to ${serverLabel}`, { description: 'Waiting for your PC to come online…' })
    const checkAndAutoStart = async () => {
      const check = await refreshRemoteLibrary({ quiet: true }).catch(() => null)
      if (check?.standby || remoteServerState.value?.status === 'standby') {
        await wakeRemoteApp({ quiet: false, waitForReady: true }).catch(() => {})
        return true
      }
      return Boolean(check?.ok || check?.starting || remoteServerState.value?.status === 'connected')
    }
    const t1 = setTimeout(() => {
      checkAndAutoStart().catch(() => {})
    }, 4500)
    const t2 = setTimeout(async () => {
      wakeFollowupTimers = []
      if (remoteServerState.value?.status === 'connected') return
      const ready = await checkAndAutoStart().catch(() => false)
      if (!ready && remoteServerState.value?.status !== 'connected' && remoteServerState.value?.status !== 'standby') {
        toast.info(`${serverLabel} did not wake up`, {
          description: 'Check that Wake on LAN / Wake on PCI-E is enabled in your PC BIOS (often off by default, especially on laptops) and your PC is on Ethernet + AC power.'
        })
      }
    }, 10_000)
    wakeFollowupTimers = [t1, t2]
  } else {
    toast.error('Could not wake PC', { description: res?.error || 'Check Wake-on-LAN settings in Settings > Client.' })
  }
  return res
}
