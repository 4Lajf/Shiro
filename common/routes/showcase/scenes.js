/**
 * The UI Kit's scenes, in one table (R339: every state of the app, easy to see; a walker visits every scene from this list). Each
 * scene mounts the app's own components with made-up data (seed.js, fixtures.js) or lists the app's own words (reasons.js,
 * texts.generated.js).
 */
import LibraryScene from './scenes/LibraryScene.svelte'
import SeasonalScene from './scenes/SeasonalScene.svelte'
import WeekScene from './scenes/WeekScene.svelte'
import ReleaseWindowScene from './scenes/ReleaseWindowScene.svelte'
import TorrentBadgesScene from './scenes/TorrentBadgesScene.svelte'
import DownloadsScene from './scenes/DownloadsScene.svelte'
import HomeCardsScene from './scenes/HomeCardsScene.svelte'
import NotificationsScene from './scenes/NotificationsScene.svelte'
import ReasonsScene from './scenes/ReasonsScene.svelte'
import PopupsScene from './scenes/PopupsScene.svelte'
import HoverTextsScene from './scenes/HoverTextsScene.svelte'
import SettingsScene from './scenes/SettingsScene.svelte'
import DialogsScene from './scenes/DialogsScene.svelte'
import ReasonPostersScene from './scenes/ReasonPostersScene.svelte'
import PosterStatesScene from './scenes/PosterStatesScene.svelte'
import PlayerScene from './scenes/PlayerScene.svelte'
import UpdateWindowScene from './scenes/UpdateWindowScene.svelte'
import ControlsScene from './scenes/ControlsScene.svelte'
import InstallationScene from './scenes/InstallationScene.svelte'
import DesignCanvasScene from './scenes/DesignCanvasScene.svelte'

/** @type {Array<{ id: string, label: string, component: any }>} */
export const SCENES = [
  { id: 'library', label: 'Library', component: LibraryScene },
  { id: 'seasonal', label: 'Seasonal', component: SeasonalScene },
  { id: 'week', label: 'Week schedule', component: WeekScene },
  { id: 'torrents', label: 'Release window', component: ReleaseWindowScene },
  { id: 'badges', label: 'Torrent badges', component: TorrentBadgesScene },
  { id: 'downloads', label: 'Downloads', component: DownloadsScene },
  { id: 'home', label: 'Home cards', component: HomeCardsScene },
  { id: 'controls', label: 'Controls', component: ControlsScene },
  { id: 'notifications', label: 'Notifications', component: NotificationsScene },
  { id: 'reasons', label: 'Why not downloaded', component: ReasonsScene },
  { id: 'reason-posters', label: 'Reasons on posters', component: ReasonPostersScene },
  { id: 'poster-states', label: 'Poster states', component: PosterStatesScene },
  { id: 'popups', label: 'Pop-up messages', component: PopupsScene },
  { id: 'hovers', label: 'Hover texts', component: HoverTextsScene },
  { id: 'settings', label: 'Settings', component: SettingsScene },
  { id: 'dialogs', label: 'Questions', component: DialogsScene },
  { id: 'installation', label: 'Installation screens', component: InstallationScene },
  { id: 'update', label: 'Update window', component: UpdateWindowScene },
  { id: 'player', label: 'Player', component: PlayerScene },
  { id: 'design-canvas', label: 'Design canvas', component: DesignCanvasScene }
]
