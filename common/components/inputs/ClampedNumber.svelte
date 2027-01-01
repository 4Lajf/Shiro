<script>
  import { clamp, isValidNumber } from '@/modules/util.js'

  export let min = 0
  export let max = 100
  export let step = 1
  export let bindTo

  let input = bindTo
  let invalid = false
  // A value that arrives or changes later is shown too: a field left on the old one wrote it back.
  $: input = bindTo
  /** How many decimals the steps have: 0 for whole numbers. */
  $: decimals = (String(step).split('.')[1] || '').length

  /**
   * Handles the blur (focus loss) event for the number input.
   * Ensures the value is clamped to the defined [min, max] range when the user leaves the field.
   *
   * If the value cannot be parsed as a number (e.g., empty or invalid input),
   * it falls back to the minimum allowed value. A field that was only passed through changes nothing.
   *
   * @param {FocusEvent} event - The blur event triggered when the input loses focus.
   */
  function handleBlur(event) {
    if (event.target.value === String(input ?? '')) return
    const value = decimals ? Number(parseFloat(event.target.value).toFixed(decimals)) : parseInt(event.target.value, 10)
    if (isValidNumber(value)) bindTo = clamp(value, min, max)
    else bindTo = min
    input = bindTo
    event.target.value = input
    invalid = false
  }

  /**
   * Checks if the input value is outside the min and max range, then sets the invalid flag accordingly.
   *
   * @param {Event} event - The input event from the number field.
   */
  function handleInput(event) {
    const value = event.target.value
    invalid = value !== '' && (+value < min || +value > max)
  }
</script>

<input
  type='number'
  inputmode={decimals ? 'decimal' : 'numeric'}
  pattern={decimals ? undefined : '[0-9]*'}
  min={min}
  max={max}
  step={step}
  value={input}
  on:blur={handleBlur}
  on:input={handleInput}
  class={`clamped-number ${$$restProps.class || ''} ${invalid ? 'invalid' : ''}`}
/>

<style>
  .clamped-number {
    font-variant-numeric: tabular-nums;
  }
  .invalid {
    border-color: var(--danger-border) !important;
  }
</style>