<script>
  // Settings -> Client's Library section (ours; ClientTab.svelte is upstream's and shows it with one line): more folders the
  // Library looks in for episodes, besides the download location.
  import { click } from '@/modules/lib/click.js'
  import { COMMON } from '@/modules/bridge.js'
  import { toast } from 'svelte-sonner'
  import { Trash2 } from 'lucide-svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  export let settings
</script>

<h4 class='mb-10 font-weight-bold'>Library</h4>
<SettingCard title='Library folders' description='More folders to look in for episodes, besides the download location. Desktop only.'>
  <div class='d-flex flex-column gap-10 w-md-400 w-full mw-full mw-0'>
    {#each settings.libraryFolders || [] as folder, i}
      <div class='d-flex align-items-center mw-full mw-0'>
        <span class='text-truncate flex-1 mr-10 mw-0'>{folder}</span>
        <button type='button' class='btn btn-danger px-10 d-flex align-items-center flex-shrink-0 text-nowrap' use:click={() => {
          settings.libraryFolders = (settings.libraryFolders || []).filter((_, idx) => idx !== i)
        }}><Trash2 size='1.8rem' /><span class='ml-5'>Remove</span></button>
      </div>
    {/each}
    <button type='button' class='btn btn-primary' use:click={() => {
      COMMON.pickFolder('Select library folder').then(({ path, cancelled = false }) => {
        if (cancelled || !path) return
        const next = [...(settings.libraryFolders || [])]
        if (next.includes(path)) {
          toast('Folder already added')
          return
        }
        next.push(path)
        settings.libraryFolders = next
      })
    }}>Add Folder</button>
  </div>
</SettingCard>
