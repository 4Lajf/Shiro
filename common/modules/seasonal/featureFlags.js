import { derived } from 'svelte/store'
import { seasonalSettings } from './settings.js'

/** Seasonal feature pack master switch */
export const seasonalEnabled = derived(seasonalSettings, ($s) => !!$s.enabled)

/** Use seasonal home instead of stock HomePage */
export const useSeasonalHome = derived(seasonalSettings, ($s) => !!$s.enabled && $s.homeMode === 'seasonal')

/** Use week timetable instead of stock SchedulePage */
export const useWeekSchedule = derived(seasonalSettings, ($s) => !!$s.enabled && $s.scheduleView === 'week')
