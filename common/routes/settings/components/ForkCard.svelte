<script>
  /**
   * Settings → App: the fork note, readable at any time (owner 2026-11-12: "actually leave there too"). The pop-up comes only on a
   * press of Donate (forkNoticeCore.js); these are the same words, and the button opens the original author's support page.
   */
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { click } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { FORK_NOTICE } from '@/modules/forkNoticeCore.js'
  import { openOriginalSupport } from '@/modules/forkNotice.js'
</script>

<SettingCard title={FORK_NOTICE.cardTitle} description={`${FORK_NOTICE.title}. ${FORK_NOTICE.text}`}>
  {#if !SUPPORTS.isTV}
    <button type='button' class='ui-btn ui-btn-primary' use:click={openOriginalSupport}><span>{FORK_NOTICE.support}</span></button>
  {/if}
</SettingCard>
