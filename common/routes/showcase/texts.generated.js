// Written by common/routes/showcase/collectTexts.mjs from the app's own code, as it stood when run; run it again to refresh.
export const POPUPS = [
 {
  "kind": "error",
  "file": "common/components/MediaHandler.svelte",
  "title": "Could not open the file",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/MediaHandler.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/MediaHandler.svelte",
  "title": "Could not open the file",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": "No Changes to List",
  "description": "Title: ${anilistClient.title(media)}\\nStatus: ${Helper.statusName[status]}\\nEpisode: ${episode} / ${totalEpisodes}${score !== 0 ? `\\nYour Score: ${score}` : ''}"
 },
 {
  "kind": "success",
  "file": "common/components/Scoring.svelte",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/Scoring.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": "${showName()} · Episode ${picker.episode}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Sign-in cancelled",
  "description": "The sign-in window was closed. Try again if you did not mean to."
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Sign-in failed",
  "description": "Signing in did not work. Try again."
 },
 {
  "kind": "success",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "title": "Episode updated",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "The seeders of this one can't be counted.",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "${pinned} stays first because you chose it in Fix the search",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This download was not started",
  "description": "Its link leads to a different file. Choose another one."
 },
 {
  "kind": "warning",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Queued for download",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet isn't set up",
  "description": "Settings → Seasonal → Usenet"
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Add your ameNZB key",
  "description": "This download needs your ameNZB key in Settings → Seasonal → Usenet."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This can't be downloaded over Usenet",
  "description": "Try the torrent instead."
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Downloaded",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download cancelled",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet download didn't finish",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Add your ameNZB key",
  "description": "This download needs your ameNZB key in Settings → Seasonal → Usenet."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This can't be downloaded over Usenet",
  "description": "Try the torrent instead."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet download didn't start",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Sent to your Usenet app",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download couldn't start",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download couldn't start",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/anime/animeschedule.js",
  "title": "Schedule not loaded",
  "description": "The schedule could not be loaded. Try again in a minute."
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "New extension sources found",
  "description": "${totalNew} new. Add them in Settings → Extensions → Sources."
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "Updated ${toUpdate.length} extension${toUpdate.length > 1 ? 's' : ''}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "Added ${toAdd.length} new extension${toAdd.length > 1 ? 's' : ''}",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongEpisodeFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongEpisodeFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongShowFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/library/wrongShowFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/linkQuestion.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/networking.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/networking.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/providers/helper.js",
  "title": "Your progress was not saved",
  "description": "Shiru could not tell which show and episode this is. You can fix this in the File Manager."
 },
 {
  "kind": "success",
  "file": "common/modules/providers/helper.js",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/providers/helper.js",
  "title": "Your list was not updated",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/rss.js",
  "title": "Search Failed",
  "description": "Failed to load media for home feed!\\n"
 },
 {
  "kind": "warning",
  "file": "common/modules/seasonal/grab/removedReleaseWatch.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Shiru didn't sign in",
  "description": "Start signing in from Profiles in the app, and finish within ten minutes."
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with AniList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Sign-in ${isExpired ? 'expired' : 'expires soon'}",
  "description": "Your AniList sign-in for ${profile.viewer.data.Viewer.name} ${isExpired ? 'has expired' : 'expires soon'}. Open Profiles and sign in again to keep your list up to date."
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Sign-in expired",
  "description": "Your MyAnimeList sign-in for ${profile.viewer.data.Viewer.name} has expired. Open Profiles and sign in again to keep your list up to date."
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Downloads are not ready yet",
  "description": "Shiru is still starting its downloader. If this stays, restart the app."
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Downloads stopped and were started again",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Shiru didn't add that download",
  "description": "The link in the notification is not the download it was shown for."
 },
 {
  "kind": "warning",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Some files were not deleted",
  "description": "Deleted ${formatBytes(freed)}. ${failedCount} file${failedCount === 1 ? '' : 's'} could not be deleted: one may be open in the player or another program."
 },
 {
  "kind": "success",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Deleted ${formatBytes(freed)}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "No missing episodes",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Some files were not deleted",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Deleted",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": "\"${title}\" was downloaded together with another show, so its files stay. To delete them, delete that download in Downloads, at the bottom of the Library."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing to delete",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": "Episode ${episode} was downloaded together with another show, so its file stays. To delete it, delete that download in Downloads, at the bottom of the Library."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing to delete",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Your progress was not saved",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Your progress was not saved",
  "description": "Try again in a moment."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Files checked",
  "description": "${matched} recognised, ${unmatched} could not be matched to a show."
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Files checked",
  "description": "${matched} recognised."
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Your downloads could not be checked",
  "description": "A folder could not be read. Check that it is still there."
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "${showName(asked)} · Episode ${res.picker.episode}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "No aired episode to play yet",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "No aired episode to download yet",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "This one cannot be played",
  "description": "Its sound is in a format Shiru cannot play. Try another one, or turn off \"Play the Best One Without Asking\" in Settings → Extensions."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Screenshot failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Screenshot",
  "description": "Saved screenshot to clipboard."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Screenshot failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "The video stopped loading",
  "description": "Close this message to try again."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "This video stopped playing",
  "description": "Part of the file is damaged. Close this message to try again."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "This video cannot be played",
  "description": "It could not be loaded, or its format is not supported. Try another one, or turn off \"Play the Best One Without Asking\" in Settings → Extensions."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Not a subtitle file",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Subtitles added",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Not a subtitle file",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "title": "${anilistClient.title(media)} · Episode ${picker.episode}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Enter the number at the end of the show’s AniList address",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Search fix removed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Enter the number at the end of the show’s AniList address",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "${learnedGroup.group} set as preferred group — Save to keep it",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "title": "Nothing chosen",
  "description": "The folder for automatic downloads was not changed."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/SettingsPage.svelte",
  "title": "Missing File Access",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/ShiruSourceCard.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Import failed",
  "description": "The clipboard does not hold copied settings."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Not Saved",
  "description": "The log could not be saved there."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Not Saved",
  "description": "No folder was chosen."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Saved",
  "description": "The log was saved."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log cleared",
  "description": "The log is empty again."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log not cleared",
  "description": "The log could not be cleared."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Notifications reset",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "History reset",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Extensions removed",
  "description": "Every extension you added is gone."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Nothing chosen",
  "description": "The download folder was not changed."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "That font could not be used",
  "description": "Try a different font file."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Nothing chosen",
  "description": "The player app was not changed."
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Invite filled in. Check it and press Connect.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Watch Together with Syncplay works only in the desktop app.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Enter the server address, like syncplay.pl:8997",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Enter a room name",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Joined ${room.trim()}",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Disconnected from Syncplay",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Invite fields filled in",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Invite fields filled in",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/components/w2g.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/components/w2g.js",
  "title": null,
  "description": null
 }
]
export const HOVER_TEXTS = [
 {
  "file": "common/components/LinkQuestionText.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "fingerprint.shown"
 },
 {
  "file": "common/components/OtherFiles.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "file.path"
 },
 {
  "file": "common/components/PickerBench.svelte",
  "kind": "title",
  "text": "Previous (Alt+←)",
  "madeBy": null
 },
 {
  "file": "common/components/PickerBench.svelte",
  "kind": "title",
  "text": "Next (Alt+→)",
  "madeBy": null
 },
 {
  "file": "common/components/PickerBench.svelte",
  "kind": "title",
  "text": "Close bench",
  "madeBy": null
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": "Your list entry",
  "madeBy": null
 },
 {
  "file": "common/components/TorrentButton.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "statusTitle"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Dismiss",
  "madeBy": null
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": "Watch",
  "madeBy": null
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": "View Details",
  "madeBy": null
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "current.isFavourite"
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": "Show not recognised",
  "madeBy": null
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/cards/EpisodePreviewCard.svelte",
  "kind": "title",
  "text": "Show not recognised",
  "madeBy": null
 },
 {
  "file": "common/components/cards/EpisodePreviewCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "anilistClient.title"
 },
 {
  "file": "common/components/cards/EpisodePreviewCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/cards/EpisodePreviewCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "ep_title"
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/inputs/ConfirmButton.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/components/navigation/components/NavLink.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "labelShown"
 },
 {
  "file": "common/components/overlays/NestedDropdown.svelte",
  "kind": "title",
  "text": "Back",
  "madeBy": null
 },
 {
  "file": "common/components/skeletons/TorrentCardSk.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "name"
 },
 {
  "file": "common/components/visual/SmartImage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isAniProfile"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isAniProfile"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "title",
  "text": "Also update this profile's list",
  "madeBy": null
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "title",
  "text": "Sign in again",
  "madeBy": null
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "title",
  "text": "Logout",
  "madeBy": null
 },
 {
  "file": "common/modals/ShowVideos.svelte",
  "kind": "title",
  "text": "Videos",
  "madeBy": null
 },
 {
  "file": "common/modals/ShowVideos.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "current.label"
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": "Watch Trailer",
  "madeBy": null
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "staticMedia.title.userPreferred"
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "staticMedia.title.userPreferred"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "anilistClient.title"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "anilistClient.title"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "media.isFavourite"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Copy link (right-click opens the site)",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Copy link (right-click opens the site)",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Relations",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Recommendations",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Reverse Episodes",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/ToggleFooter.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "showMore"
 },
 {
  "file": "common/modals/details/components/ToggleList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/modals/details/components/User.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "user.siteUrl"
 },
 {
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "target.name"
 },
 {
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "extra.title"
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "file?.name"
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": "Confirm",
  "madeBy": null
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": "Change",
  "madeBy": null
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": "Show not recognised from the file name",
  "madeBy": null
 },
 {
  "file": "common/modals/notification/components/NotificationRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isUnread"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": "Episode",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "Stop preferring ${groupPref?.group}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": "Refresh",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airs.date"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "privateCopies.map"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "mirrorFor.title"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "usenetReady"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.dateKnown"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "type"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Listed on SeaDex, a site where fans pick the best version",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "trustTip"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Several episodes in one download",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": "All episodes together: {fastPrettyBytes(result.size)}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "oldCount"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.dateKnown"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "label.title"
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "More Filters",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "More Options",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Toggle Autoplay",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Episode",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Scrape Peer Data",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Refresh Search Results",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Sorting Preference",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Video Quality",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Previous day",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isToday"
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Next day",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Refresh",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll left",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll right",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll left",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll right",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Library ${formatBytes(drive.library)} · other files ${formatBytes(Math.max(0, drive.total - drive.free - drive.library))} · free ${formatBytes(drive.free)}",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "scanErrors.map"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "notShared"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "canPause"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "More",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "row.name"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Play this episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Change episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Stop downloading this episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/EpisodeBar.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "barTip"
 },
 {
  "file": "common/routes/library/components/EpisodeContextMenu.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "WRONG_SHOW_TIP"
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Details",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Fix the search",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Delete downloaded files",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "groupLineTip"
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Reset",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "episodeTitleOf"
 },
 {
  "file": "common/routes/library/components/LibraryEpisodeCard.svelte",
  "kind": "title",
  "text": "On disk",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryEpisodeCard.svelte",
  "kind": "title",
  "text": "Not on disk",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryEpisodeCard.svelte",
  "kind": "title",
  "text": "Delete file",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryShowCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "groupTip"
 },
 {
  "file": "common/routes/library/components/PlacedFiles.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "file.path"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item?.desc"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item?.desc"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Minimize",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Exit",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Last",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Next",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Play/Pause [Space]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Last [B]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Next [N]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Mute [M]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Increase Volume Limit [V]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "More",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Keybinds [`]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Now Playing [O]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Audio Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Audio Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Video Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Video Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Subtitles/CC",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Subtitles [C]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Cast Video [D]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Popout Window [P]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Fullscreen [F]",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "advancedSearch"
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Advanced Search",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "useMyAnimeCycle"
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Dubbed Audio",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Image Search",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Reset Filters",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Remove Filter",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Small Cards",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Large Cards",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "episodeTitle"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "groupTip"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "privateNote"
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred Resolution",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred Download Size",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred Groups",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Last group",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Wait Per Group",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Blocked Groups",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Trusted Downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Dangerous File Protection",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Allow Re-encodes",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Lists to Show",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Download New Episodes Automatically",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Quiet Hours",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Download Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Folder for Automatic Downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Fix the search",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Enable Usenet",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Torrent or Usenet First",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Usenet Provider",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Usenet App",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "ameNZB Key",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/ForkCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "FORK_NOTICE.cardTitle"
 },
 {
  "file": "common/routes/settings/components/LibraryFoldersSetting.svelte",
  "kind": "title",
  "text": "Library Folders",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/LibraryFoldersSetting.svelte",
  "kind": "title",
  "text": "Remove",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/PickerBenchSetting.svelte",
  "kind": "title",
  "text": "Release Picker Bench",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "About This App",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Update Channel",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Exit Action",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Offline Sync",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Pop-up Messages",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Show Details",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Settings Backup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset History",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset Extensions",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset Show Data",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "App and Device Info",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Show Error Details",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Log Output",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Logging Levels",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Developer Tools",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Download Location",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use the default folder",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Persist Files",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Streamed Download",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Resume the Last Download at Start",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Transfer Speed Limit",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Max Connections",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "WORDS.seedingLimit"
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Torrent Port",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "DHT Port",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use DHT",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use PeX",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use µTP",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Custom Trackers",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use DNS Over HTTPS",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "DNS Over HTTPS Address",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Play the Best One Without Asking",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Auto-Select Files",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Live Seeder Counts",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "What a Click Does",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Preferred Audio",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Preferred Streaming Services",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Failed to load – retry",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "extension?.name?.length"
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "extension?.name?.length"
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Settings",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "No longer maintained",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Speed",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Accuracy",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Its results include adult content",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "NPM",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Remove Source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "NPM",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Remove Repository",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "NPM",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Add Source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Theme",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Scale",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Reset",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Card Type",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Card Icons",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Preferred Title Language",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Watch Together",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Donate Button",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Prefer Dubs",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Spoiler Control",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Spoiler Status",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Adult Content",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Hentai Banner",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Show Labels",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Expandable Sidebar",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Expandable Lists",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "System Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "AniList Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "New Episode Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Feed Notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "{type} Announcements",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Hide My Anime",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Feeds",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Custom Sections",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Sections And Order",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Discord Rich Presence",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Graphics Backend",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "CSS Variables",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Use the Miniplayer",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-Hide Miniplayer",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Preferred Subtitle Language",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Default Subtitle Font",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Reset to default font",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Find Missing Subtitle Fonts",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Fast Subtitle Rendering",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Subtitle Resolution Limit",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Autoplay Next Episode",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Pause On Lost Focus",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-Complete Episodes",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-Complete Threshold",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Deband Video",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Seek Duration",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Chapter Source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-Skip Intro/Outro",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Title Position",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Enable External Player",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "External Video Player",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Clear",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "${anilistClient.title($mediaCache[resolvedId])}${(episode || episode === 0) ? ` Episode ${episode}` : ``}",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Episode ${episodeRange || episode}",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Movie",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Batch",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "data.name"
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Options",
  "madeBy": null
 },
 {
  "file": "common/routes/torrentManager/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Options",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/Lobby.svelte",
  "kind": "title",
  "text": "Leave",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/Lobby.svelte",
  "kind": "title",
  "text": "Invite",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/Lobby.svelte",
  "kind": "title",
  "text": "Send",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/SyncplayCombobox.svelte",
  "kind": "title",
  "text": "Show saved options",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/SyncplayCombobox.svelte",
  "kind": "title",
  "text": "Remove from history",
  "madeBy": null
 }
]
