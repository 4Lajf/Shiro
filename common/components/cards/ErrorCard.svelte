<script>
  import ErrorLine from '@/components/cards/ErrorLine.svelte'
  import { isOwnShownLine, plainShownError } from '@/modules/plainWords.js'
  export let promise
</script>

{#await promise then res}
  {#if !res || res?.errors}
    {@const errors = res?.errors}
    <div class='p-20 d-flex align-items-center justify-content-center w-full h-410'>
      <div>
        {#if errors}
          <div class='font-size-22 text-center text-muted'>
            {#if JSON.stringify(errors)?.match(/found no results/i)}
              No results found.
            {:else if JSON.stringify(errors)?.match(/will be released on|hasn't released yet/i)}
              <!-- The message below says when it airs. -->
            {:else if (JSON.stringify(errors)?.match(/extension is not enabled/i) && !errors?.filter(error => !error?.message.match(/extension is not enabled/i))?.length) || JSON.stringify(errors)?.match(/sources configured/i)}
              No Extensions Installed
            {:else if errors?.length === 1 && Array.isArray(errors[0].message)}
              {errors[0].message[0]}
            {:else if errors && !errors.every((error) => /^Something went wrong/.test(plainShownError(error?.message)))}
              <!-- Left out when every line below already begins this way (seen in a build 2026-11-12, said twice). -->
              Something went wrong.
            {/if}
          </div>
        {/if}
        <div class='font-size-20 text-center text-muted'>
          {#if !res?.errors}
            Nothing here.
          {:else if JSON.stringify(errors)?.match(/extension is not enabled/i) && !errors?.filter(error => !error?.message.match(/extension is not enabled/i))?.length}
            Add an extension source in Settings → Extensions.
          {:else if JSON.stringify(errors)?.match(/found no results/i)}
            <!-- "No results found." above says it all. -->
          {:else if errors?.length === 1 && Array.isArray(errors[0].message)}
           {#each errors[0].message.slice(1) as message}
             <div>{message}</div>
           {/each}
          {:else}
            {#each errors?.filter(error => !error.message.match(/found no results|extension is not enabled/i)) as error}
              <ErrorLine message={error.message} />
            {/each}
          {/if}
        </div>
      </div>
    </div>
  {/if}
{:catch error}
  <div class='p-20 d-flex align-items-center justify-content-center w-full h-410'>
    <div>
      <!-- Said once: the line under it already begins this way for an error with no better words (seen in a build 2026-11-12:
           "Something went wrong." over "Something went wrong. Try again in a minute."). -->
      {#if !isOwnShownLine(error?.message) && !/^Something went wrong/.test(plainShownError(error?.message))}
      <div class='font-size-20 text-center text-muted'>
        Something went wrong.
      </div>
      {/if}
      <div class='font-size-20 text-center text-muted'>
        <ErrorLine message={error.message} />
      </div>
    </div>
  </div>
{/await}

<style>
  .h-410 {
    height: 41rem;
  }
</style>