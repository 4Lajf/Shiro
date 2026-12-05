package watch.shiru.plugin

import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Log
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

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

        executor.execute {
            var synced = 0
            try {
                val resolver = context.contentResolver
                val existingByInternalId = mutableMapOf<String, Long>()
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
                            if (!provId.isNullOrEmpty()) existingByInternalId[provId] = rowId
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
                    }
                    if (durationMs > 0L) {
                        builder.setDurationMillis(durationMs.toInt())
                        builder.setLastPlaybackPositionMillis(minOf(currentTimeMs, durationMs).toInt())
                    }

                    val program = builder.build()
                    val existingRowId = existingByInternalId[internalId]
                    if (existingRowId != null) {
                        resolver.update(
                            TvContractCompat.buildWatchNextProgramUri(existingRowId),
                            program.toContentValues(),
                            null,
                            null
                        )
                    } else {
                        resolver.insert(
                            TvContractCompat.WatchNextPrograms.CONTENT_URI,
                            program.toContentValues()
                        )
                    }
                    synced++
                }

                // Prune stale Watch Next tiles that are no longer in Shiru's Continue Watching list.
                for ((provId, rowId) in existingByInternalId) {
                    if (provId.startsWith("shiru:") && !seenInternalIds.contains(provId)) {
                        try {
                            resolver.delete(TvContractCompat.buildWatchNextProgramUri(rowId), null, null)
                        } catch (_: Exception) {}
                    }
                }

                call.resolve(JSObject().put("ok", true).put("synced", synced))
            } catch (e: Exception) {
                Log.w(TAG, "Watch Next sync skipped: ${e.message}")
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Watch Next unavailable"))
            }
        }
    }

    override fun handleOnDestroy() {
        executor.shutdownNow()
        super.handleOnDestroy()
    }
}
