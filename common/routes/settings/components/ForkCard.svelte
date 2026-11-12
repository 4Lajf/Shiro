<script>
  /**
   * Settings → App: the fork note, readable at any time (forkNoticeCore.js: the pop-up shows once; these are the same words).
   */
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { click } from '@/modules/lib/click.js'
  import { FORK_NOTICE } from '@/modules/forkNoticeCore.js'
  import { openOriginalSupport } from '@/modules/forkNotice.js'
</script>

<SettingCard title={FORK_NOTICE.cardTitle} description={`${FORK_NOTICE.title}. ${FORK_NOTICE.text}`}>
  <button type='button' class='btn btn-primary d-flex align-items-center justify-content-center' use:click={openOriginalSupport}><span>{FORK_NOTICE.support}</span></button>
</SettingCard>
