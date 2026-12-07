package watch.shiru.plugin

import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.util.Log
import androidx.tvprovider.media.tv.Channel
import androidx.tvprovider.media.tv.ChannelLogoUtils
import androidx.tvprovider.media.tv.PreviewProgram
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * Publishes Shiru's Continue Watching episodes to the Android TV / Google TV home screen
 * "Watch Next" row (`TvContractCompat.WatchNextPrograms`) with `shiru://anime/<id>?episode=<ep>` deep links.
 * Safely no-ops on non-TV devices.
 */
@CapacitorPlugin(name = "TvChannels")
class TvChannels : Plugin() {

    companion object {
        private const val TAG = "ShiruTvChannels"
    }

    private val executor = Executors.newSingleThreadExecutor()

    private fun isLeanbackDevice(): Boolean {
        return try {
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("RestrictedApi")
    @PluginMethod
    fun syncWatchNext(call: PluginCall) {
        val items = call.getArray("programs")
        if (!isLeanbackDevice() || items == null) {
            call.resolve(JSObject().put("ok", false).put("supported", isLeanbackDevice()))
            return
        }

        try {
            executor.execute {
                var synced = 0
                try {
                val resolver = context.contentResolver
                val existingByInternalId = mutableMapOf<String, MutableList<Long>>()
                val projection = arrayOf(
                    TvContractCompat.WatchNextPrograms._ID,
                    TvContractCompat.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID
                )
                resolver.query(
                    TvContractCompat.WatchNextPrograms.CONTENT_URI,
                    projection,
                    null,
                    null,
                    null
                )?.use { cursor ->
                    val idIdx = cursor.getColumnIndex(TvContractCompat.WatchNextPrograms._ID)
                    val provIdx = cursor.getColumnIndex(TvContractCompat.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID)
                    while (cursor.moveToNext()) {
                        if (idIdx >= 0 && provIdx >= 0) {
                            val rowId = cursor.getLong(idIdx)
                            val provId = cursor.getString(provIdx)
                            if (!provId.isNullOrEmpty()) {
                                existingByInternalId.getOrPut(provId) { mutableListOf() }.add(rowId)
                            }
                        }
                    }
                }

                val seenInternalIds = mutableSetOf<String>()
                val limit = minOf(items.length(), 10)
                for (i in 0 until limit) {
                    val obj = items.optJSONObject(i) ?: continue
                    val mediaId = obj.optInt("mediaId", 0)
                    if (mediaId <= 0) continue
                    val episode = obj.optInt("episode", 1)
                    val title = obj.optString("title", "").trim()
                    if (title.isEmpty()) continue
                    val posterUrl = obj.optString("posterUrl", "").trim()
                    val currentTimeMs = obj.optLong("currentTimeMs", 0L).coerceAtLeast(0L)
                    val durationMs = obj.optLong("durationMs", 0L).coerceAtLeast(0L)
                    val internalId = "shiru:$mediaId:$episode"
                    seenInternalIds.add(internalId)

                    val builder = WatchNextProgram.Builder()
                        .setType(TvContractCompat.WatchNextPrograms.TYPE_TV_EPISODE)
                        .setWatchNextType(TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
                        .setLastEngagementTimeUtcMillis(obj.optLong("updatedAt", System.currentTimeMillis()))
                        .setTitle(title)
                        .setEpisodeNumber(episode)
                        .setInternalProviderId(internalId)
                        .setIntentUri(Uri.parse("shiru://anime/$mediaId?episode=$episode"))

                    if (posterUrl.startsWith("http://") || posterUrl.startsWith("https://")) {
                        builder.setPosterArtUri(Uri.parse(posterUrl))
                        builder.setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_2_3)
                    }
                    if (durationMs > 0L) {
                        builder.setDurationMillis(durationMs.toInt())
                        builder.setLastPlaybackPositionMillis(minOf(currentTimeMs, durationMs).toInt())
                    }

                    val program = builder.build()
                    val existingRowIds = existingByInternalId[internalId]
                    val primaryRowId = existingRowIds?.firstOrNull()
                    if (primaryRowId != null) {
                        resolver.update(
                            TvContractCompat.buildWatchNextProgramUri(primaryRowId),
                            program.toContentValues(),
                            null,
                            null
                        )
                        // Prune any duplicate rows with the same internalProviderId
                        for (dupIdx in 1 until existingRowIds.size) {
                            try {
                                resolver.delete(TvContractCompat.buildWatchNextProgramUri(existingRowIds[dupIdx]), null, null)
                            } catch (_: Exception) {}
                        }
                    } else {
                        resolver.insert(
                            TvContractCompat.WatchNextPrograms.CONTENT_URI,
                            program.toContentValues()
                        )
                    }
                    synced++
                }

                // Prune stale Watch Next tiles that are no longer in Shiru's Continue Watching list.
                for ((provId, rowIds) in existingByInternalId) {
                    if (provId.startsWith("shiru:") && !seenInternalIds.contains(provId)) {
                        for (rowId in rowIds) {
                            try {
                                resolver.delete(TvContractCompat.buildWatchNextProgramUri(rowId), null, null)
                            } catch (_: Exception) {}
                        }
                    }
                }

                call.resolve(JSObject().put("ok", true).put("synced", synced))
            } catch (e: Exception) {
                Log.w(TAG, "Watch Next sync skipped: ${e.message}")
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Watch Next unavailable"))
            }
        }
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject().put("ok", false).put("error", "Plugin shutting down"))
        }
    }

    /**
     * Publishes a dedicated Shiru Home Screen Preview Channel row ("Shiru: Library & Airing")
     * on Android TV / Google TV launchers alongside the system Watch Next row.
     */
    @SuppressLint("RestrictedApi")
    @PluginMethod
    fun syncPreviewChannel(call: PluginCall) {
        val items = call.getArray("programs")
        val channelTitle = call.getString("channelTitle", "Shiru: Library & Airing") ?: "Shiru: Library & Airing"
        if (!isLeanbackDevice() || items == null) {
            call.resolve(JSObject().put("ok", false).put("supported", isLeanbackDevice()))
            return
        }

        try {
            executor.execute {
                try {
                    val resolver = context.contentResolver
                val internalChannelId = "shiru:library-channel"
                var channelId = -1L

                resolver.query(
                    TvContractCompat.Channels.CONTENT_URI,
                    arrayOf(TvContractCompat.Channels._ID, TvContractCompat.Channels.COLUMN_INTERNAL_PROVIDER_ID),
                    null,
                    null,
                    null
                )?.use { cursor ->
                    val idIdx = cursor.getColumnIndex(TvContractCompat.Channels._ID)
                    val provIdx = cursor.getColumnIndex(TvContractCompat.Channels.COLUMN_INTERNAL_PROVIDER_ID)
                    while (cursor.moveToNext()) {
                        if (idIdx >= 0 && provIdx >= 0 && cursor.getString(provIdx) == internalChannelId) {
                            channelId = cursor.getLong(idIdx)
                            break
                        }
                    }
                }

                if (channelId < 0L) {
                    val channel = Channel.Builder()
                        .setType(TvContractCompat.Channels.TYPE_PREVIEW)
                        .setDisplayName(channelTitle)
                        .setInternalProviderId(internalChannelId)
                        .setAppLinkIntentUri(Uri.parse("shiru://home"))
                        .build()
                    val insertedUri = resolver.insert(TvContractCompat.Channels.CONTENT_URI, channel.toContentValues())
                    if (insertedUri != null) {
                        channelId = ContentUris.parseId(insertedUri)
                        try {
                            val drawable = context.packageManager.getApplicationIcon(context.packageName)
                            val w = if (drawable.intrinsicWidth > 0) drawable.intrinsicWidth else 160
                            val h = if (drawable.intrinsicHeight > 0) drawable.intrinsicHeight else 160
                            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                            val canvas = Canvas(bmp)
                            drawable.setBounds(0, 0, canvas.width, canvas.height)
                            drawable.draw(canvas)
                            ChannelLogoUtils.storeChannelLogo(context, channelId, bmp)
                        } catch (_: Exception) {}
                        TvContractCompat.requestChannelBrowsable(context, channelId)
                    }
                }

                if (channelId < 0L) {
                    call.resolve(JSObject().put("ok", false).put("error", "Could not create preview channel"))
                    return@execute
                }

                // Clear old programs in this channel and publish the latest up to 15 cards.
                resolver.delete(TvContractCompat.buildPreviewProgramsUriForChannel(channelId), null, null)

                var synced = 0
                val limit = minOf(items.length(), 15)
                for (i in 0 until limit) {
                    val obj = items.optJSONObject(i) ?: continue
                    val mediaId = obj.optInt("mediaId", 0)
                    if (mediaId <= 0) continue
                    val episode = obj.optInt("episode", 1)
                    val title = obj.optString("title", "").trim()
                    if (title.isEmpty()) continue
                    val posterUrl = obj.optString("posterUrl", "").trim()

                    val builder = PreviewProgram.Builder()
                        .setChannelId(channelId)
                        .setType(TvContractCompat.PreviewPrograms.TYPE_TV_EPISODE)
                        .setTitle(title)
                        .setEpisodeNumber(episode)
                        .setInternalProviderId("shiru-ch:$mediaId:$episode")
                        .setIntentUri(Uri.parse("shiru://anime/$mediaId?episode=$episode"))
                        .setWeight(limit - i)

                    if (posterUrl.startsWith("http://") || posterUrl.startsWith("https://")) {
                        builder.setPosterArtUri(Uri.parse(posterUrl))
                        builder.setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_2_3)
                    }
                    resolver.insert(TvContractCompat.PreviewPrograms.CONTENT_URI, builder.build().toContentValues())
                    synced++
                }

                call.resolve(JSObject().put("ok", true).put("channelId", channelId).put("synced", synced))
            } catch (e: Exception) {
                Log.w(TAG, "Preview channel sync skipped: ${e.message}")
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Preview channel unavailable"))
            }
        }
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject().put("ok", false).put("error", "Plugin shutting down"))
        }
    }

    override fun handleOnDestroy() {
        executor.shutdownNow()
        super.handleOnDestroy()
    }
}
