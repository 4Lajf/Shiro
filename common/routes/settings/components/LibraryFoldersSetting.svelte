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
<SettingCard title='Library folders' description='More folders to look in for episodes, besides the download location.'>
  <div class='d-flex flex-column w-full mw-0' style='gap: 0.5rem;'>
    {#each settings.libraryFolders || [] as folder, i}
      <div class='lib-folder-row d-flex align-items-center mw-full mw-0'>
        <span class='text-truncate flex-1 mr-10 mw-0 font-size-13' title={folder}>{folder}</span>
        <button type='button' class='btn btn-danger btn-sm px-10 d-flex align-items-center flex-shrink-0 text-nowrap' use:click={() => {
          settings.libraryFolders = (settings.libraryFolders || []).filter((_, idx) => idx !== i)
        }}><Trash2 size='1.6rem' /><span class='ml-5'>Remove</span></button>
      </div>
    {/each}
    <button type='button' class='btn btn-primary d-flex align-items-center justify-content-center' use:click={() => {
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

<style>
  .lib-folder-row {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.4rem 0.4rem 0.4rem 0.9rem;
  }
</style>
