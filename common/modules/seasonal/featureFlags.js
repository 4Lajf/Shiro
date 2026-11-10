import { derived } from 'svelte/store'
import { seasonalSettings } from './settings.js'

/** Seasonal on: the Seasonal home and the week schedule; off: the original home and schedule (the settings cut of 2026-11-10). */
export const useSeasonalHome = derived(seasonalSettings, ($s) => !!$s.enabled)

/** Week timetable instead of the original schedule page. */
export const useWeekSchedule = derived(seasonalSettings, ($s) => !!$s.enabled)
