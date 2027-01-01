package watch.shiro.plugin

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.PictureInPictureParams
import android.app.UiModeManager
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.SurfaceTexture
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.provider.MediaStore
import android.system.Os
import android.util.Base64
import android.util.Log
import android.util.Rational
import android.view.Gravity
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import `is`.xyz.mpv.MPV
import `is`.xyz.mpv.MPVNode
import `is`.xyz.mpv.Utils
import watch.shiro.R
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

@CapacitorPlugin(
    name = "MpvPlayer",
    permissions = [
        Permission(strings = [Manifest.permission.WRITE_EXTERNAL_STORAGE], alias = "pictures")
    ]
)
class MpvPlayer : Plugin(), MPV.EventObserver {

    /** Whether the viewer left the app with no small window of it: nothing is on the screen then to stop a video with. */
    class Leaving {
        @Volatile
        var isLeft: Boolean = false
            private set
        private var isStopped: Boolean = false

        fun onStart() {
            isStopped = false
            isLeft = false
        }

        fun onStop(isInSmallWindow: Boolean) {
            isStopped = true
            if (!isInSmallWindow) isLeft = true
        }

        /** Some time after the small window ended (`isSmallWindowClosed`). */
        fun onSmallWindowOver(isInSmallWindow: Boolean, isScreenOn: Boolean) {
            if (isSmallWindowClosed(isInSmallWindow, isStopped, isScreenOn)) isLeft = true
        }
    }

    data class TvBenchmarkVerdict(
        val recommendTvFriendly: Boolean,
        val tier: String,
        val reason: String
    )

    companion object {
        private const val TAG = "ShiroMpv"
        private const val THEME_PREFS_NAME = "shiro_theme"
        private const val THEME_PREFS_KEY = "preset_theme"
        const val DEFAULT_DARK_BG = 0xFF17191C.toInt()
        const val AMOLED_BG = 0xFF000000.toInt()
        const val DEFAULT_MINI_BG = 0xFF0E1015.toInt()
        private val HEX_COLOR_RX = Regex("^#([0-9a-fA-F]{6})$")

        @JvmStatic
        @Volatile
        var opaqueWebViewBg: Int = DEFAULT_DARK_BG

        @JvmStatic
        @Volatile
        var miniContainerBg: Int = DEFAULT_MINI_BG

        @JvmStatic
        fun resolveOpaqueBg(preset: String?, customHex: String? = null): Int {
            val trimmedHex = customHex?.trim() ?: ""
            val m = HEX_COLOR_RX.matchEntire(trimmedHex)
            if (m != null) {
                val rgb = m.groupValues[1].toInt(16)
                return (0xFF shl 24) or rgb
            }
            return if (preset?.trim() == "default-amoled") AMOLED_BG else DEFAULT_DARK_BG
        }

        @JvmStatic
        fun resolveMiniBg(preset: String?): Int {
            return if (preset?.trim() == "default-amoled") AMOLED_BG else DEFAULT_MINI_BG
        }

        @JvmStatic
        fun loadSavedPreset(context: Context): String {
            return try {
                val prefs = context.getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE)
                if (prefs.getString(THEME_PREFS_KEY, "default-dark") == "default-amoled") "default-amoled" else "default-dark"
            } catch (_: Exception) {
                "default-dark"
            }
        }

        @JvmStatic
        fun savePreset(context: Context, preset: String) {
            try {
                val safe = if (preset == "default-amoled") "default-amoled" else "default-dark"
                context.getSharedPreferences(THEME_PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(THEME_PREFS_KEY, safe)
                    .apply()
            } catch (_: Exception) {}
        }
        private const val MAX_SHADER_BYTES = 4 * 1024 * 1024
        private const val MAX_SUBTITLE_CONTENT_BYTES = 15 * 1024 * 1024
        private val HEADER_NAME_RX = Regex("^[!#$%&'*+\\-.^_`|~0-9A-Za-z]+$")
        private val EXPLICIT_51_LAYOUT_RX = Regex("^(?:5\\.1(?:\\(|$|\\s)|fl-fr-fc-lfe-(?:bl-br|sl-sr)$)", RegexOption.IGNORE_CASE)
        private val EXPLICIT_NON_51_LAYOUT_RX = Regex("^(?:mono|stereo|1\\.0|2\\.0|2\\.1|3\\.0|3\\.1|4\\.0|4\\.1|5\\.0|6\\.0|6\\.1|7\\.0|7\\.1|quad|hexagonal|octagonal)(?:\\(|$|\\s)", RegexOption.IGNORE_CASE)

        @JvmStatic
        fun clampMiniPosition(
            x: Int,
            y: Int,
            width: Int,
            height: Int,
            parentWidth: Int,
            parentHeight: Int,
            insetLeft: Int,
            insetTop: Int,
            insetRight: Int,
            insetBottom: Int
        ): Pair<Int, Int> {
            val minX = insetLeft.coerceAtLeast(0)
            val maxX = (parentWidth - width - insetRight.coerceAtLeast(0)).coerceAtLeast(minX)
            val minY = insetTop.coerceAtLeast(0)
            val maxY = (parentHeight - height - insetBottom.coerceAtLeast(0)).coerceAtLeast(minY)
            return Pair(x.coerceIn(minX, maxX), y.coerceIn(minY, maxY))
        }

        /**
         * 32-bit TV chips (seen on Mali-G52, Android 11): the first film frame drawn through an
         * intermediate texture page-faults the GPU, and because the WebView shares that GPU context the
         * whole app freezes until it is restarted. Drawing straight to the screen avoids it. The price is
         * plain scaling, no picture filters and no HDR tone mapping there.
         */
        @JvmStatic
        fun drawsStraightToScreen(isTelevision: Boolean, is64Bit: Boolean): Boolean = isTelevision && !is64Bit

        /** The mpv options that follow from it. Set after all others, so that none of those takes them back. */
        @JvmStatic
        fun pictureOptions(isStraight: Boolean): Map<String, String> = if (!isStraight) mapOf("tone-mapping" to "bt.2390") else mapOf(
            "gpu-dumb-mode" to "yes",
            // Direct drawing cannot take 10-bit frames, and mpv's own fallback (RGB on the CPU) runs at
            // about 2 fps for 1080p. Dropping to 8-bit YUV with the quick converter runs close to full speed.
            "vf" to "format=yuv420p",
            "sws-fast" to "yes",
            "sws-scaler" to "fast-bilinear",
            // ARM32 TVs decode in software here: fast lavc path + skipping deblocking only on
            // non-reference B-frames gives substantial CPU headroom on 10-bit/HEVC/karaoke scenes,
            // while framedrop=vo prevents audio hitches and A/V drift on single-frame spikes.
            "vd-lavc-fast" to "yes",
            "vd-lavc-skiploopfilter" to "nonref",
            "framedrop" to "vo"
        )

        private val SYSTEM_CJK_FONT_CANDIDATES = listOf(
            "/system/fonts/NotoSansCJK-Regular.ttc",
            "/system/fonts/NotoSerifCJK-Regular.ttc",
            "/system/fonts/DroidSansFallback.ttf"
        )

        @JvmStatic
        fun buildFontconfigXml(
            fontsDirPath: String,
            cjkDirPath: String?,
            lowMem: Boolean,
            cacheDirPath: String
        ): String {
            val sb = StringBuilder()
            sb.append("<?xml version=\"1.0\"?>\n")
            sb.append("<!DOCTYPE fontconfig SYSTEM \"fonts.dtd\">\n")
            sb.append("<fontconfig>\n")
            sb.append("  <dir>").append(fontsDirPath).append("</dir>\n")
            if (lowMem) {
                if (!cjkDirPath.isNullOrBlank()) {
                    sb.append("  <dir>").append(cjkDirPath).append("</dir>\n")
                }
            } else {
                sb.append("  <dir>/system/fonts</dir>\n")
            }
            sb.append("  <cachedir>").append(cacheDirPath).append("</cachedir>\n")
            // Ensure Japanese/CJK ASS karaoke styles referencing uninstalled desktop fonts
            // fall back cleanly to system CJK fonts instead of rendering missing-glyph boxes.
            sb.append("  <match target=\"pattern\">\n")
            sb.append("    <edit name=\"family\" mode=\"append\" binding=\"weak\">\n")
            sb.append("      <string>Noto Sans CJK JP</string>\n")
            sb.append("      <string>Noto Serif CJK JP</string>\n")
            sb.append("      <string>Droid Sans Fallback</string>\n")
            sb.append("    </edit>\n")
            sb.append("  </match>\n")
            sb.append("</fontconfig>\n")
            return sb.toString()
        }

        /** Whether a saved setting of the picture is used there: those that need an intermediate texture are not. */
        @JvmStatic
        fun takesPictureSetting(name: String, isStraight: Boolean): Boolean = !isStraight || name !in PICTURE_FILTERS

        const val TV_BENCHMARK_VERSION = 1
        const val TV_BENCHMARK_MIN_SW_FPS = 32.0
        @Volatile
        private var benchmarkBlackhole: Int = 0

        @JvmStatic
        fun isSoftwareCodecName(name: String?): Boolean {
            val lower = name?.trim()?.lowercase(Locale.ROOT).orEmpty()
            if (lower.isEmpty()) return true
            return lower.startsWith("omx.google.") ||
                lower.startsWith("c2.android.") ||
                lower.startsWith("omx.ffmpeg.") ||
                lower.startsWith("omx.sec.avc.sw") ||
                lower.startsWith("omx.sec.hevc.sw") ||
                lower.contains(".sw.") ||
                lower.contains("software")
        }

        @JvmStatic
        fun evaluateTvBenchmark(
            isTelevision: Boolean,
            is64Bit: Boolean,
            drawsStraight: Boolean,
            hwHevc10Bit: Boolean,
            estimatedFps: Double
        ): TvBenchmarkVerdict {
            val safeFps = if (estimatedFps.isFinite() && estimatedFps >= 0.0) estimatedFps else 0.0
            val effectiveHwHevc10Bit = hwHevc10Bit && !drawsStraight
            if (!isTelevision) {
                return TvBenchmarkVerdict(false, "fast", "Direct playback enabled")
            }
            if (effectiveHwHevc10Bit && safeFps >= 18.0) {
                return TvBenchmarkVerdict(false, "fast", "Hardware 10-bit HD video decoding supported")
            }
            if (drawsStraight && safeFps < TV_BENCHMARK_MIN_SW_FPS) {
                return TvBenchmarkVerdict(true, "tv-friendly", "TV software decoding is too slow for 10-bit HD video")
            }
            if (!effectiveHwHevc10Bit && safeFps < TV_BENCHMARK_MIN_SW_FPS) {
                return TvBenchmarkVerdict(true, "tv-friendly", "TV lacks fast 10-bit HD video decoding")
            }
            return TvBenchmarkVerdict(false, "fast", "TV CPU decoded 10-bit HD smoothly")
        }

        /**
         * Calibrated multi-threaded 10-bit HD frame-processing benchmark matching libmpv's software
         * decode + 10-bit-to-8-bit conversion cost on Android TV CPUs (strictly bounded by maxDurationMs).
         */
        @JvmStatic
        fun runSoftware10BitFrameBenchmark(
            threads: Int = Runtime.getRuntime().availableProcessors().coerceIn(1, 4),
            maxDurationMs: Long = 650L
        ): Pair<Double, Long> {
            val workerCount = threads.coerceIn(1, 4)
            val width = 1920
            val height = 1080
            val totalPixels = width * height
            // Tile buffer (64x64 10-bit luma block) reused per thread so memory stays tiny (~8 KiB/thread).
            val tilePixels = 64 * 64
            val tilesPerFrame = totalPixels / tilePixels // 506 tiles ~= 1080p frame

            fun runOneFrame(pool: java.util.concurrent.ExecutorService?, frameSeed: Int): Int {
                if (workerCount <= 1 || pool == null) {
                    return processTileSlice(0, tilesPerFrame, frameSeed)
                }
                val chunk = (tilesPerFrame + workerCount - 1) / workerCount
                val latch = CountDownLatch(workerCount)
                val sums = IntArray(workerCount)
                for (w in 0 until workerCount) {
                    val start = w * chunk
                    val end = minOf(tilesPerFrame, start + chunk)
                    pool.execute {
                        try {
                            if (start < end) sums[w] = processTileSlice(start, end, frameSeed)
                        } finally {
                            latch.countDown()
                        }
                    }
                }
                try { latch.await(2, TimeUnit.SECONDS) } catch (_: InterruptedException) {}
                var total = 0
                for (s in sums) total = total xor s
                return total
            }

            val pool = if (workerCount > 1) Executors.newFixedThreadPool(workerCount) else null
            try {
                // Warmup pass so ART/JIT stabilizes before timing.
                var acc = runOneFrame(pool, 1)
                val startNs = System.nanoTime()
                val budgetNs = maxDurationMs.coerceIn(150L, 1500L) * 1_000_000L
                var frames = 0
                while (frames < 16) {
                    acc = acc xor runOneFrame(pool, frames + 2)
                    frames += 1
                    val elapsedNs = System.nanoTime() - startNs
                    if (frames >= 4 && elapsedNs >= budgetNs) break
                }
                benchmarkBlackhole = acc
                val totalNs = (System.nanoTime() - startNs).coerceAtLeast(1_000_000L)
                val elapsedMs = (totalNs / 1_000_000L).coerceAtLeast(1L)
                val fps = (frames.toDouble() * 1_000_000_000.0) / totalNs.toDouble()
                return Pair(fps, elapsedMs)
            } finally {
                pool?.shutdownNow()
            }
        }

        private fun processTileSlice(startTile: Int, endTile: Int, seed: Int): Int {
            val stride = 64
            val size = stride * stride
            val src = ShortArray(size)
            val dst = ByteArray(size)
            var check = seed
            for (tile in startTile until endTile) {
                var v = (tile * 131 + seed * 17) and 0x3FF
                for (i in 0 until size) {
                    v = (v + 7) and 0x3FF
                    src[i] = v.toShort()
                }
                // 4-tap horizontal + vertical HEVC-like interpolation + 10-bit -> 8-bit dither/clamp pass.
                for (y in 1 until stride - 1) {
                    val row = y * stride
                    val prevRow = row - stride
                    val nextRow = row + stride
                    for (x in 1 until stride - 1) {
                        val idx = row + x
                        val c = src[idx].toInt() and 0x3FF
                        val l = src[idx - 1].toInt() and 0x3FF
                        val r = src[idx + 1].toInt() and 0x3FF
                        val u = src[prevRow + x].toInt() and 0x3FF
                        val d = src[nextRow + x].toInt() and 0x3FF
                        val filt = (c * 4 + l * 2 + r * 2 + u + d + 5) / 10
                        val y8 = ((filt + 2) shr 2).coerceIn(0, 255)
                        dst[idx] = y8.toByte()
                    }
                }
                check = check xor (dst[(tile and 63) * stride + 32].toInt() and 0xFF)
            }
            return check
        }

        @JvmStatic
        fun is51ChannelSpec(channels: String?, channelCount: Int): Boolean {
            val layout = channels?.trim()?.lowercase(Locale.ROOT).orEmpty()
            if (layout.isNotEmpty()) {
                if (EXPLICIT_51_LAYOUT_RX.containsMatchIn(layout)) return true
                if (EXPLICIT_NON_51_LAYOUT_RX.containsMatchIn(layout)) return false
            }
            return channelCount == 6
        }

        private fun isActiveAudioTrack51(trackListNode: MPVNode?, audioParamsNode: MPVNode?): Boolean {
            if (trackListNode is MPVNode.ArrayNode) {
                for (item in trackListNode.value) {
                    if (item !is MPVNode.MapNode) continue
                    val type = (item.value["type"] as? MPVNode.StringNode)?.value
                    val selected = (item.value["selected"] as? MPVNode.BooleanNode)?.value == true
                    if (type == "audio" && selected) {
                        val rawLayout = (item.value["demux-channels"] as? MPVNode.StringNode)?.value?.trim().orEmpty()
                        val rawCount = (item.value["demux-channel-count"] as? MPVNode.IntNode)?.value?.toInt() ?: 0
                        if (rawLayout.isNotEmpty() || rawCount > 0) {
                            return is51ChannelSpec(rawLayout, rawCount)
                        }
                        break
                    }
                }
            }
            if (audioParamsNode is MPVNode.MapNode) {
                val layout = (audioParamsNode.value["channels"] as? MPVNode.StringNode)?.value
                val count = (audioParamsNode.value["channel-count"] as? MPVNode.IntNode)?.value?.toInt() ?: 0
                return is51ChannelSpec(layout, count)
            }
            return false
        }
        private val ALLOWED_SUB_EXTS = setOf(".ass", ".ssa", ".srt", ".vtt", ".sub", ".sup", ".idx")
        private val CONTROL_CHARS_RX = Regex("[\\u0000-\\u001f\\u007f]+")

        /** The name of a subtitle as the viewer reads it in the track menu: as it was given, without its ending. */
        @JvmStatic
        fun subtitleTitle(name: String?, fallback: String): String {
            val given = name.orEmpty().replace(CONTROL_CHARS_RX, " ").trim()
            val dot = given.lastIndexOf('.')
            val isSubtitleEnding = dot > 0 && given.substring(dot).lowercase(Locale.ROOT) in ALLOWED_SUB_EXTS
            return (if (isSubtitleEnding) given.substring(0, dot) else given).trim().take(250).ifEmpty { fallback }
        }

        private const val THUMB_LANDING_MS = 1_200L
        private const val THUMB_LANDING_SHARED_MS = 240L

        /**
         * Waits for a seekbar picture's jump to land. False: it has not, and a picture taken now would show another moment.
         * Once the next picture is asked for, this one gives way after [sharedMs].
         */
        @JvmStatic
        fun awaitLanding(
            isLanded: () -> Boolean,
            isNextWaiting: () -> Boolean,
            maxMs: Long = THUMB_LANDING_MS,
            sharedMs: Long = THUMB_LANDING_SHARED_MS
        ): Boolean {
            val startNs = System.nanoTime()
            while (true) {
                if (isLanded()) return true
                val waitedMs = (System.nanoTime() - startNs) / 1_000_000L
                if (waitedMs >= maxMs || (waitedMs >= sharedMs && isNextWaiting())) return false
                Thread.sleep(20)
            }
        }

        /** Whether a video is really going on. With nothing open the player is "not paused" too, and no video may keep the screen on or take the sound then. */
        @JvmStatic
        fun isVideoPlaying(isLoaded: Boolean, isPaused: Boolean, isAtEnd: Boolean): Boolean = isLoaded && !isPaused && !isAtEnd

        /**
         * Whether the small window was closed, and not opened to full size or hidden by turning the screen off. Android tells of the
         * window's end before or after the activity's stop, depending on the version and the maker, so this is asked once both had their time.
         */
        @JvmStatic
        fun isSmallWindowClosed(isInSmallWindow: Boolean, isStopped: Boolean, isScreenOn: Boolean): Boolean = !isInSmallWindow && isStopped && isScreenOn

        /** Up to Android 10 a picture is only saved with the storage permission (on 10 because the manifest asks for the older storage rules). */
        @JvmStatic
        fun needsPicturePermission(sdk: Int): Boolean = sdk <= Build.VERSION_CODES.Q

        private const val SMALL_WINDOW_SETTLE_MS = 300L
        /** Asked by the page before it starts a video by itself. */
        private const val LEFT_PROPERTY = "shiro-left"

        private val ALLOWED_COMMANDS = setOf("seek", "sub-add", "audio-add", "frame-step", "frame-back-step")
        private val ALLOWED_SET_PROPERTIES = setOf(
            "pause", "speed", "volume", "mute", "aid", "vid", "sid",
            "secondary-sid", "secondary-sub-visibility", "secondary-sub-pos", "secondary-sub-delay",
            "sub-delay", "audio-delay", "sub-font", "sub-font-provider",
            "sub-ass-style-overrides", "sub-scale", "sub-pos", "sub-back-color",
            "sub-border-style", "sub-ass-force-margins",
            "sub-ass-override", "video-aspect-override", "panscan",
            "ab-loop-a", "ab-loop-b", "deband"
        )
        /** Settings that need intermediate textures or a hardware decoder; ignored where film is drawn straight to the screen. */
        private val PICTURE_FILTERS = setOf("shiro-shader-preset", "shiro-tone-mapping", "deband", "shiro-hwdec-mode")
        private val ALLOWED_GET_PROPERTIES = ALLOWED_SET_PROPERTIES + setOf(
            "track-list", "chapter-list", "duration", "time-pos", "eof-reached",
            "video-params", "demuxer-cache-duration", "estimated-vf-fps", "container-fps",
            "frame-drop-count", "decoder-frame-drop-count", "hwdec-current", "video-codec", "video-bitrate"
        )
        private const val BUILTIN_FAST_GLSL = """//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiro Light Sharpen v2
vec4 hook() {
  float c = HOOKED_texOff(0).x;
  float n = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float blur = 0.25 * (n + s + e + w);
  float edge = c - blur;
  float strength = 0.45 * smoothstep(0.012, 0.06, abs(edge));
  return vec4(clamp(c + edge * strength, 0.0, 1.0), 0.0, 0.0, 1.0);
}
"""
        private const val BUILTIN_HQ_GLSL = """//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiro Light Sharpen Plus v2
vec4 hook() {
  float c  = HOOKED_texOff(0).x;
  float n  = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s  = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e  = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w  = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float ne = HOOKED_texOff(vec2( 1.0, -1.0)).x;
  float nw = HOOKED_texOff(vec2(-1.0, -1.0)).x;
  float se = HOOKED_texOff(vec2( 1.0,  1.0)).x;
  float sw = HOOKED_texOff(vec2(-1.0,  1.0)).x;
  float avg = (n + s + e + w) * 0.15 + (ne + nw + se + sw) * 0.10;
  float diff = c - avg;
  float sharp = clamp(c + diff * 0.55 * smoothstep(0.01, 0.055, abs(diff)), 0.0, 1.0);
  return vec4(sharp, 0.0, 0.0, 1.0);
}
"""
        private var instance: WeakReference<MpvPlayer> = WeakReference(null)

        @JvmStatic
        fun onActivityPause() {
            instance.get()?.handleActivityPause()
        }

        @JvmStatic
        fun onActivityUserLeaveHint() {
            instance.get()?.handleUserLeaveHint()
        }

        @JvmStatic
        fun onActivityStop() {
            instance.get()?.handleActivityStop()
        }

        @JvmStatic
        fun onActivityResume() {
            instance.get()?.handleActivityResume()
        }

        @JvmStatic
        fun onActivityPiPChanged(inPiP: Boolean) {
            instance.get()?.handlePiPChanged(inPiP)
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val thumbExecutor = Executors.newSingleThreadExecutor()
    /** Looks at what is about to be opened (MediaHead.java): a slow server must not hold up the player's own queue. */
    private val headExecutor = Executors.newCachedThreadPool()
    private val loadRequests = AtomicLong()
    private val shaderExecutor = Executors.newSingleThreadExecutor()
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val mpvCmdThread = HandlerThread("ShiroMpvCmd").apply {
        isDaemon = true
        start()
    }
    private val mpvCmdHandler by lazy { Handler(mpvCmdThread.looper) }
    private val mpvExecutor = java.util.concurrent.Executor { r -> mpvCmdHandler.post(r) }
    private val thumbLock = Any()
    private val mpvLock = Any()

    @Volatile
    private var destroyed: Boolean = false
    @Volatile
    private var assetsCopied: Boolean = false
    @Volatile
    private var webViewTransparent: Boolean = false

    @Volatile
    private var mpv: MPV? = null
    private var thumbMpv: MPV? = null
    private var thumbLoadedTarget: String = ""
    private var thumbLoadingTarget: String = ""
    private var thumbLoadingSinceMs: Long = 0L
    /** Counts the requests: only the last one still waiting for its turn is answered with a picture. */
    private val thumbRequests = AtomicLong(0)
    /** Counts the jumps that landed: right after a jump is asked for the player does not say "seeking" yet. */
    private val thumbLandings = AtomicLong(0)
    private val thumbObserver = object : MPV.EventObserver {
        override fun eventProperty(property: String) {}
        override fun eventProperty(property: String, value: Long) {}
        override fun eventProperty(property: String, value: Boolean) {}
        override fun eventProperty(property: String, value: String) {}
        override fun eventProperty(property: String, value: Double) {}
        override fun eventProperty(property: String, value: MPVNode) {}
        override fun event(eventId: Int, data: MPVNode) {
            if (eventId == MPV.mpvEvent.MPV_EVENT_PLAYBACK_RESTART) thumbLandings.incrementAndGet()
        }
    }

    private var surfaceView: SurfaceView? = null
    private var miniContainer: MiniPipContainer? = null
    private var miniTextureView: TextureView? = null
    private var miniOverlay: FrameLayout? = null
    private var miniPlayPauseBtn: MiniIconButton? = null
    private var miniOverlayVisible: Boolean = false
    private var miniHasUserPos: Boolean = false
    private var miniDragging: Boolean = false
    private var lastMiniCornerRadius: Float = -1f
    private val hideMiniOverlayRunnable = Runnable { setMiniOverlayVisible(false) }
    private var fullSurface: Surface? = null
    private var miniSurface: Surface? = null
    private var attachedSurface: Surface? = null
    private var currentMode: String = "full" // "full" | "mini" | "pip"
    private var viewportVisible: Boolean = false

    private fun dp(value: Float): Int = (value * context.resources.displayMetrics.density).toInt()

    private fun miniSafeInsets(parent: ViewGroup): IntArray {
        val margin = dp(10f)
        var left = margin
        var top = margin
        var right = margin
        var bottom = margin
        try {
            val wi = parent.rootWindowInsets
            if (wi != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val bars = wi.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    left = (bars.left + dp(8f)).coerceAtLeast(margin)
                    top = (bars.top + dp(8f)).coerceAtLeast(margin)
                    right = (bars.right + dp(8f)).coerceAtLeast(margin)
                    bottom = (bars.bottom + dp(8f)).coerceAtLeast(margin)
                } else {
                    @Suppress("DEPRECATION")
                    left = (wi.systemWindowInsetLeft + dp(8f)).coerceAtLeast(margin)
                    @Suppress("DEPRECATION")
                    top = (wi.systemWindowInsetTop + dp(8f)).coerceAtLeast(margin)
                    @Suppress("DEPRECATION")
                    right = (wi.systemWindowInsetRight + dp(8f)).coerceAtLeast(margin)
                    @Suppress("DEPRECATION")
                    bottom = (wi.systemWindowInsetBottom + dp(8f)).coerceAtLeast(margin)
                }
            }
        } catch (_: Exception) {}
        return intArrayOf(left, top, right, bottom)
    }

    private fun emitMiniplayerAction(action: String) {
        val ev = JSObject()
        ev.put("type", "miniplayer-action")
        ev.put("action", action)
        notifyListeners("mpvEvent", ev)
    }

    private fun setMiniOverlayVisible(visible: Boolean, autoHideMs: Long = 3500L) {
        mainHandler.removeCallbacks(hideMiniOverlayRunnable)
        val overlay = miniOverlay ?: return
        miniOverlayVisible = visible
        overlay.animate().cancel()
        if (visible) {
            miniPlayPauseBtn?.setPausedState(cachedPaused)
            if (overlay.visibility != View.VISIBLE) {
                overlay.alpha = 0f
                overlay.visibility = View.VISIBLE
            }
            overlay.animate().alpha(1f).setDuration(140L).start()
            if (autoHideMs > 0L) {
                mainHandler.postDelayed(hideMiniOverlayRunnable, autoHideMs)
            }
        } else {
            if (overlay.visibility == View.VISIBLE) {
                overlay.animate().alpha(0f).setDuration(120L).withEndAction {
                    if (!miniOverlayVisible) overlay.visibility = View.GONE
                }.start()
            }
        }
    }

    private fun toggleMiniOverlay() {
        setMiniOverlayVisible(!miniOverlayVisible)
    }

    private inner class MiniIconButton(ctx: Context, private val kind: String, circle: Boolean = false) : View(ctx) {
        private var pausedIcon: Boolean = true
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = dp(2.2f).toFloat().coerceAtLeast(2f)
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.FILL
        }
        private val playPath = Path()

        init {
            isClickable = true
            isFocusable = false
            background = GradientDrawable().apply {
                setColor(if (circle) 0x88000000.toInt() else 0x73000000.toInt())
                cornerRadius = if (circle) dp(99f).toFloat() else dp(6f).toFloat()
            }
        }

        fun setPausedState(isPaused: Boolean) {
            if (pausedIcon != isPaused) {
                pausedIcon = isPaused
                contentDescription = if (isPaused) "Play" else "Pause"
                invalidate()
            }
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0f || h <= 0f) return
            val cx = w * 0.5f
            val cy = h * 0.5f
            when (kind) {
                "close" -> {
                    val r = w * 0.21f
                    canvas.drawLine(cx - r, cy - r, cx + r, cy + r, strokePaint)
                    canvas.drawLine(cx + r, cy - r, cx - r, cy + r, strokePaint)
                }
                "expand" -> {
                    val r = w * 0.23f
                    val arm = w * 0.14f
                    // Top-right corner arrow
                    canvas.drawLine(cx + r - arm, cy - r, cx + r, cy - r, strokePaint)
                    canvas.drawLine(cx + r, cy - r, cx + r, cy - r + arm, strokePaint)
                    canvas.drawLine(cx + r, cy - r, cx + r * 0.18f, cy - r * 0.18f, strokePaint)
                    // Bottom-left corner arrow
                    canvas.drawLine(cx - r + arm, cy + r, cx - r, cy + r, strokePaint)
                    canvas.drawLine(cx - r, cy + r, cx - r, cy + r - arm, strokePaint)
                    canvas.drawLine(cx - r, cy + r, cx - r * 0.18f, cy + r * 0.18f, strokePaint)
                }
                "play-pause" -> {
                    if (pausedIcon) {
                        val halfH = h * 0.22f
                        val leftX = cx - w * 0.14f
                        val rightX = cx + w * 0.22f
                        playPath.reset()
                        playPath.moveTo(leftX, cy - halfH)
                        playPath.lineTo(rightX, cy)
                        playPath.lineTo(leftX, cy + halfH)
                        playPath.close()
                        canvas.drawPath(playPath, fillPaint)
                    } else {
                        val barW = w * 0.11f
                        val barH = h * 0.36f
                        val gap = w * 0.08f
                        val r = dp(1.5f).toFloat()
                        canvas.drawRoundRect(cx - gap - barW, cy - barH * 0.5f, cx - gap, cy + barH * 0.5f, r, r, fillPaint)
                        canvas.drawRoundRect(cx + gap, cy - barH * 0.5f, cx + gap + barW, cy + barH * 0.5f, r, r, fillPaint)
                    }
                }
            }
        }
    }

    private inner class MiniPipContainer(ctx: Context) : FrameLayout(ctx) {
        private val touchSlop = ViewConfiguration.get(ctx).scaledTouchSlop
        private var downRawX = 0f
        private var downRawY = 0f
        private var startLeft = 0
        private var startTop = 0
        private var dragging = false

        init {
            isClickable = true
            isFocusable = false
        }

        override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    parent?.requestDisallowInterceptTouchEvent(true)
                    downRawX = ev.rawX
                    downRawY = ev.rawY
                    val lp = layoutParams as? ViewGroup.MarginLayoutParams
                    startLeft = lp?.leftMargin ?: 0
                    startTop = lp?.topMargin ?: 0
                    dragging = false
                    miniDragging = false
                    return false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = ev.rawX - downRawX
                    val dy = ev.rawY - downRawY
                    if (kotlin.math.abs(dx) > touchSlop || kotlin.math.abs(dy) > touchSlop) {
                        dragging = true
                        miniDragging = true
                        miniHasUserPos = true
                        return true
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    dragging = false
                    miniDragging = false
                }
            }
            return false
        }

        override fun onTouchEvent(ev: MotionEvent): Boolean {
            val parentGroup = parent as? ViewGroup ?: return true
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    parent?.requestDisallowInterceptTouchEvent(true)
                    downRawX = ev.rawX
                    downRawY = ev.rawY
                    val lp = layoutParams as? ViewGroup.MarginLayoutParams
                    startLeft = lp?.leftMargin ?: 0
                    startTop = lp?.topMargin ?: 0
                    dragging = false
                    miniDragging = false
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = ev.rawX - downRawX
                    val dy = ev.rawY - downRawY
                    if (!dragging && (kotlin.math.abs(dx) > touchSlop || kotlin.math.abs(dy) > touchSlop)) {
                        dragging = true
                        miniDragging = true
                        miniHasUserPos = true
                    }
                    if (dragging) {
                        val lp = layoutParams as? ViewGroup.MarginLayoutParams ?: return true
                        val insets = miniSafeInsets(parentGroup)
                        val (cx, cy) = clampMiniPosition(
                            (startLeft + dx).toInt(),
                            (startTop + dy).toInt(),
                            lp.width.coerceAtLeast(width),
                            lp.height.coerceAtLeast(height),
                            parentGroup.width,
                            parentGroup.height,
                            insets[0], insets[1], insets[2], insets[3]
                        )
                        lp.leftMargin = cx
                        lp.topMargin = cy
                        layoutParams = lp
                    }
                    return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    parent?.requestDisallowInterceptTouchEvent(false)
                    if (dragging) {
                        dragging = false
                        miniDragging = false
                        val lp = layoutParams as? ViewGroup.MarginLayoutParams ?: return true
                        val insets = miniSafeInsets(parentGroup)
                        val w = lp.width.coerceAtLeast(width)
                        val h = lp.height.coerceAtLeast(height)
                        val minX = insets[0]
                        val maxX = (parentGroup.width - w - insets[2]).coerceAtLeast(minX)
                        val snapX = if (lp.leftMargin + w / 2 < parentGroup.width / 2) minX else maxX
                        val (_, snapY) = clampMiniPosition(
                            snapX, lp.topMargin, w, h,
                            parentGroup.width, parentGroup.height,
                            insets[0], insets[1], insets[2], insets[3]
                        )
                        val fromDx = (lp.leftMargin - snapX).toFloat()
                        val fromDy = (lp.topMargin - snapY).toFloat()
                        lp.leftMargin = snapX
                        lp.topMargin = snapY
                        layoutParams = lp
                        translationX = fromDx
                        translationY = fromDy
                        animate().translationX(0f).translationY(0f).setDuration(180L).start()
                    } else if (ev.actionMasked == MotionEvent.ACTION_UP) {
                        toggleMiniOverlay()
                    }
                    return true
                }
            }
            return true
        }
    }

    private var audioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null
    private var hasAudioFocus: Boolean = false
    private var duckedFromVolume: Double? = null
    private var noisyRegistered: Boolean = false

    @Volatile
    private var lastLoadedRawTarget: String = ""
    @Volatile
    private var lastLoadedCanonicalTarget: String = ""
    @Volatile
    private var cachedPaused: Boolean = true
    @Volatile
    private var cachedTimePos: Double = 0.0
    @Volatile
    private var cachedDuration: Double = 0.0
    @Volatile
    private var cachedEof: Boolean = false
    @Volatile
    private var cachedMute: Boolean = false
    private var lastTimeEmitMs: Long = 0L
    private var currentVolume: Double = 100.0
    @Volatile
    private var isPlaying: Boolean = false
    /** Whether a file is open and read: between its "file loaded" and its end. */
    @Volatile
    private var isFileLoaded: Boolean = false
    private val leaving = Leaving()
    private val stuckSound = StuckSound()
    private val stuckSoundCheck = object : Runnable {
        override fun run() {
            if (destroyed || !isPlaying) return
            if (stuckSound.isStuck(cachedTimePos)) reopenSoundIfStuck()
            mainHandler.postDelayed(this, StuckSound.CHECK_MS)
        }
    }
    private var hasAskedForPictures: Boolean = false
    private var autoPiPEnabled: Boolean = false
    private var matchFrameRateEnabled: Boolean = true
    private var surfaceFrameRateApplied: Boolean = false
    @Volatile
    private var detectedVideoFps: Double = 0.0
    private var audioEqPreset: String = "flat"
    private var audioNormMode: String = "off"
    private var audioDialogueBoost: Boolean = false
    @Volatile
    private var activeAudioIs51: Boolean = false
    private val tempSubFiles = mutableListOf<File>()

    private fun runMpvAsync(block: (MPV) -> Unit) {
        val player = mpv ?: return
        try {
            mpvExecutor.execute {
                synchronized(mpvLock) {
                    if (destroyed) return@synchronized
                    try { block(player) } catch (_: Exception) {}
                }
            }
        } catch (_: Exception) {}
    }

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY == intent?.action) {
                runMpvAsync { it.setPropertyBoolean("pause", true) }
            }
        }
    }

    private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                hasAudioFocus = false
                val prev = duckedFromVolume
                duckedFromVolume = null
                runMpvAsync { p ->
                    prev?.let { p.setPropertyDouble("volume", it) }
                    p.setPropertyBoolean("pause", true)
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                if (duckedFromVolume == null) {
                    runMpvAsync { p ->
                        val v = p.getPropertyDouble("volume") ?: currentVolume
                        duckedFromVolume = v
                        p.setPropertyDouble("volume", v * 0.25)
                    }
                }
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                hasAudioFocus = true
                val prev = duckedFromVolume
                duckedFromVolume = null
                prev?.let { v -> runMpvAsync { it.setPropertyDouble("volume", v) } }
            }
        }
    }

    private val fullSurfaceCallback = object : SurfaceHolder.Callback {
        override fun surfaceCreated(holder: SurfaceHolder) {
            fullSurface = holder.surface
            if (viewportVisible && currentMode != "mini") {
                attachTargetSurface(fullSurface, surfaceView?.width ?: 0, surfaceView?.height ?: 0)
            }
        }

        override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            fullSurface = holder.surface
            if (attachedSurface === fullSurface && width > 0 && height > 0) {
                runMpvAsync { it.setPropertyString("android-surface-size", "${width}x${height}") }
            }
        }

        override fun surfaceDestroyed(holder: SurfaceHolder) {
            if (attachedSurface === fullSurface) detachActiveSurfaceAsync(stopPlayback = false) {}
            fullSurface = null
        }
    }

    private val miniTextureListener = object : TextureView.SurfaceTextureListener {
        override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
            val prev = miniSurface
            miniSurface = Surface(st)
            if (prev != null) {
                if (attachedSurface === prev) {
                    detachActiveSurfaceAsync(stopPlayback = false) { releaseSurfaceSafely(prev) }
                } else {
                    releaseSurfaceSafely(prev)
                }
            }
            if (viewportVisible && currentMode == "mini") {
                attachTargetSurface(miniSurface, width, height)
            }
        }

        override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {
            if (attachedSurface === miniSurface && width > 0 && height > 0) {
                runMpvAsync { it.setPropertyString("android-surface-size", "${width}x${height}") }
            }
        }

        override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
            val prev = miniSurface
            miniSurface = null
            if (prev != null) {
                if (attachedSurface === prev) {
                    detachActiveSurfaceAsync(stopPlayback = false) { releaseSurfaceSafely(prev) }
                } else {
                    releaseSurfaceSafely(prev)
                }
            }
            return true
        }

        override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
    }

    private fun releaseSurfaceSafely(surface: Surface) {
        // Give libmpv's GL thread a brief moment to finish EGL teardown before releasing the Surface
        // peer, avoiding FenceMonitor mutex races on Android 16.
        mainHandler.postDelayed({
            try {
                if (attachedSurface !== surface) surface.release()
            } catch (_: Exception) {}
        }, 80L)
    }

    private fun isTelevisionDevice(): Boolean {
        val uiMode = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        if (uiMode?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) return true
        val pm = context.packageManager
        return pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            pm.hasSystemFeature(PackageManager.FEATURE_TELEVISION)
    }

    private fun isLowMemoryOr32BitTv(): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        if (am != null) {
            if (am.isLowRamDevice) return true
            val mi = ActivityManager.MemoryInfo()
            am.getMemoryInfo(mi)
            if (mi.totalMem in 1L..2_600_000_000L) return true
        }
        return !Process.is64Bit()
    }

    private fun drawsStraightToScreen(): Boolean = drawsStraightToScreen(isTelevisionDevice(), Process.is64Bit())

    private fun defaultHwdecMode(): String {
        // On 32-bit Android TVs (e.g. MediaTek/MStar OMX Android 11):
        // - mediacodec-copy opens OMX decoders with surface=0x0 and crashes CodecLooper with SIGSEGV.
        // - zero-copy mediacodec with vo=gpu deadlocks MediaCodec_loop on pause/seek buffer drain.
        // Multi-threaded software decode avoids both OMX bugs while keeping pause/resume/seek instant.
        if (drawsStraightToScreen()) return "no"
        return if (isTelevisionDevice() || !Process.is64Bit()) "mediacodec" else "mediacodec-copy"
    }

    private fun prepareCjkFallbackFontDir(cjkDir: File): Boolean {
        var linked = false
        try {
            cjkDir.mkdirs()
            for (srcPath in SYSTEM_CJK_FONT_CANDIDATES) {
                val src = File(srcPath)
                if (!src.exists() || !src.canRead()) continue
                val dst = File(cjkDir, src.name)
                if (!dst.exists()) {
                    try {
                        Os.symlink(src.absolutePath, dst.absolutePath)
                    } catch (_: Exception) {
                        continue
                    }
                }
                if (dst.exists()) linked = true
            }
        } catch (e: Exception) {
            Log.w(TAG, "CJK fallback font symlink setup skipped", e)
        }
        return linked
    }

    private fun ensureFontconfigReady(configDir: File, cacheDir: File, fontsDir: File, lowMem: Boolean): Boolean {
        try {
            val fcCacheDir = File(cacheDir, "fontconfig").apply { mkdirs() }
            val cjkDir = File(context.filesDir, "cjk-fonts")
            val hasCjk = if (lowMem) prepareCjkFallbackFontDir(cjkDir) else true
            val fcConf = File(configDir, "fonts.conf")
            val xml = buildFontconfigXml(
                fontsDirPath = fontsDir.absolutePath,
                cjkDirPath = if (hasCjk) cjkDir.absolutePath else null,
                lowMem = lowMem,
                cacheDirPath = fcCacheDir.absolutePath
            )
            val existing = if (fcConf.exists()) {
                try { fcConf.readText(Charsets.UTF_8) } catch (_: Exception) { "" }
            } else ""
            if (existing != xml) fcConf.writeText(xml, Charsets.UTF_8)
            Os.setenv("FONTCONFIG_FILE", fcConf.absolutePath, true)
            Os.setenv("FONTCONFIG_PATH", configDir.absolutePath, true)
            Os.setenv("XDG_CACHE_HOME", cacheDir.absolutePath, true)
            return true
        } catch (e: Exception) {
            Log.w(TAG, "Fontconfig setup skipped", e)
            return false
        }
    }

    override fun load() {
        instance = WeakReference(this)
        // Has to come before libmpv: it stands between libmpv and OpenSL ES (cpp/sound_restart.c).
        try { System.loadLibrary("shirosound") } catch (e: Throwable) { Log.w(TAG, "Sound restart library is missing", e) }
        audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        mainHandler.post { bindViews() }
    }

    private fun bindViews() {
        val act = activity ?: return
        val webView = bridge?.webView ?: return
        val parent = webView.parent as? ViewGroup ?: return

        val existingSv = parent.findViewById<SurfaceView>(R.id.mpv_surface_view)
        val sv = existingSv ?: SurfaceView(act).apply {
            id = R.id.mpv_surface_view
            visibility = View.GONE
            isClickable = false
            isFocusable = false
            isFocusableInTouchMode = false
            layoutParams = ViewGroup.MarginLayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            parent.addView(this, 0)
        }
        surfaceView = sv
        sv.holder.removeCallback(fullSurfaceCallback)
        sv.holder.addCallback(fullSurfaceCallback)

        val existingTv = parent.findViewById<TextureView>(R.id.mpv_mini_texture_view)
        val tv = existingTv ?: TextureView(act).apply {
            id = R.id.mpv_mini_texture_view
            isClickable = false
            isFocusable = false
        }
        val existingContainer = tv.parent as? MiniPipContainer
        val mc = existingContainer ?: MiniPipContainer(act).apply {
            visibility = View.GONE
            setBackgroundColor(miniContainerBg)
            elevation = dp(10f).toFloat()
            layoutParams = ViewGroup.MarginLayoutParams(0, 0)
            (tv.parent as? ViewGroup)?.removeView(tv)
            tv.visibility = View.VISIBLE
            tv.isClickable = false
            tv.isFocusable = false
            addView(
                tv,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            val overlay = FrameLayout(act).apply {
                setBackgroundColor(0x66000000.toInt())
                visibility = View.GONE
                alpha = 0f
            }
            val btnSize = dp(38f)
            val btnMargin = dp(6f)
            val expandBtn = MiniIconButton(act, "expand").apply {
                contentDescription = "Expand player"
                setOnClickListener {
                    setMiniOverlayVisible(false)
                    emitMiniplayerAction("expand")
                }
            }
            overlay.addView(
                expandBtn,
                FrameLayout.LayoutParams(btnSize, btnSize, Gravity.TOP or Gravity.START).apply {
                    leftMargin = btnMargin
                    topMargin = btnMargin
                }
            )
            val closeBtn = MiniIconButton(act, "close").apply {
                contentDescription = "Close miniplayer"
                setOnClickListener {
                    setMiniOverlayVisible(false)
                    miniHasUserPos = false
                    miniContainer?.visibility = View.GONE
                    emitMiniplayerAction("close")
                }
            }
            overlay.addView(
                closeBtn,
                FrameLayout.LayoutParams(btnSize, btnSize, Gravity.TOP or Gravity.END).apply {
                    rightMargin = btnMargin
                    topMargin = btnMargin
                }
            )
            val playBtnSize = dp(44f)
            val playPauseBtn = MiniIconButton(act, "play-pause", circle = true).apply {
                setPausedState(cachedPaused)
                setOnClickListener {
                    val nextPaused = !cachedPaused
                    cachedPaused = nextPaused
                    setPausedState(nextPaused)
                    runMpvAsync { p -> p.setPropertyBoolean("pause", nextPaused) }
                    setMiniOverlayVisible(true, 3500L)
                }
            }
            overlay.addView(
                playPauseBtn,
                FrameLayout.LayoutParams(playBtnSize, playBtnSize, Gravity.CENTER)
            )
            addView(
                overlay,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            miniOverlay = overlay
            miniPlayPauseBtn = playPauseBtn
            parent.addView(this)
        }
        miniContainer = mc
        miniTextureView = tv
        tv.surfaceTextureListener = miniTextureListener
    }

    private fun ensureMpv(): MPV {
        mpv?.let { return it }
        val configDir = File(context.filesDir, "mpv").apply { mkdirs() }
        val cacheDir = File(context.cacheDir, "mpv").apply { mkdirs() }
        val fontsDir = File(context.filesDir, "fonts").apply { mkdirs() }
        val lowMem = isLowMemoryOr32BitTv()
        ensureBundledSubtitleFonts(fontsDir)
        val fcReady = ensureFontconfigReady(configDir, cacheDir, fontsDir, lowMem)
        if (!assetsCopied) {
            assetsCopied = true
            val subfont = File(context.filesDir, "subfont.ttf")
            if (!subfont.exists()) {
                try { Utils.copyAssets(context) } catch (_: Exception) {}
            } else {
                try {
                    ioExecutor.execute {
                        try { Utils.copyAssets(context) } catch (_: Exception) {}
                    }
                } catch (_: Exception) {}
            }
        }
        val player = MPV(context, configDir.absolutePath, cacheDir.absolutePath)

        player.setOptionString("vo", "null")
        player.setOptionString("force-window", "no")
        player.setOptionString("gpu-context", "android")
        player.setOptionString("opengl-es", "yes")
        player.setOptionString("hwdec", defaultHwdecMode())
        player.setOptionString("hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1")
        // On Android TV (notably MediaTek ARM32 Android 11), mpv's ao/audiotrack enters a 100% CPU
        // spin-loop on pause->resume and wedges libmpv's core lock; OpenSL ES pauses/resumes cleanly.
        player.setOptionString("ao", if (isTelevisionDevice()) "opensles,audiotrack" else "audiotrack,opensles")
        if (isTelevisionDevice()) {
            player.setOptionString("audio-buffer", "0.15")
            player.setOptionString("audio-wait-open", "0")
        }
        player.setOptionString("audio-channels", "auto-safe")
        player.setOptionString("volume-max", "300")
        player.setOptionString("keep-open", "yes")
        player.setOptionString("idle", "yes")
        player.setOptionString("pause", "yes") // the first value told of is then not a start: nothing is open yet
        player.setOptionString("embeddedfonts", "yes")
        player.setOptionString("sub-fonts-dir", fontsDir.absolutePath)
        if (!fcReady) {
            player.setOptionString("sub-font-provider", "none")
        }
        player.setOptionString("sub-auto", "no")
        player.setOptionString("access-references", "no") // MediaHead.java
        player.setOptionString("sub-ass-override", "no")
        player.setOptionString("sub-font", "Roboto Medium")
        player.setOptionString("hdr-compute-peak", "no")
        player.setOptionString("deband", "no")
        player.setOptionString("cache", "yes")
        player.setOptionString("demuxer-max-bytes", if (lowMem) "24MiB" else "48MiB")
        // Has to hold the video back to its last keyframe (10 s at 8 Mbps): a stream converted by the PC cannot be read
        // again, and the picture stays black after the screen was left when that keyframe is gone.
        player.setOptionString("demuxer-max-back-bytes", "16MiB")
        player.setOptionString("demuxer-readahead-secs", if (lowMem) "15" else "20")
        if (lowMem) {
            player.setOptionString("vd-lavc-threads", if (isTelevisionDevice() && !Process.is64Bit()) "4" else "2")
        }
        player.setOptionString(
            "stream-lavf-o",
            "reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1,reconnect_delay_max=15"
        )
        for ((name, value) in pictureOptions(drawsStraightToScreen())) player.setOptionString(name, value)

        player.addObserver(this)
        player.observeProperty("time-pos", MPV.mpvFormat.MPV_FORMAT_DOUBLE)
        player.observeProperty("duration", MPV.mpvFormat.MPV_FORMAT_DOUBLE)
        player.observeProperty("pause", MPV.mpvFormat.MPV_FORMAT_FLAG)
        player.observeProperty("mute", MPV.mpvFormat.MPV_FORMAT_FLAG)
        player.observeProperty("eof-reached", MPV.mpvFormat.MPV_FORMAT_FLAG)
        player.observeProperty("paused-for-cache", MPV.mpvFormat.MPV_FORMAT_FLAG)
        player.observeProperty("speed", MPV.mpvFormat.MPV_FORMAT_DOUBLE)
        player.observeProperty("track-list", MPV.mpvFormat.MPV_FORMAT_NODE)
        player.observeProperty("chapter-list", MPV.mpvFormat.MPV_FORMAT_NODE)
        player.observeProperty("video-params", MPV.mpvFormat.MPV_FORMAT_NODE)
        player.observeProperty("audio-params", MPV.mpvFormat.MPV_FORMAT_NODE)
        player.observeProperty("container-fps", MPV.mpvFormat.MPV_FORMAT_DOUBLE)

        mpv = player
        return player
    }

    private fun attachTargetSurface(surface: Surface?, width: Int, height: Int) {
        if (surface == null || !surface.isValid) return
        val prevSurface = attachedSurface
        if (prevSurface === surface) {
            if (width > 0 && height > 0) {
                runMpvAsync { it.setPropertyString("android-surface-size", "${width}x${height}") }
            }
            return
        }
        if (prevSurface != null) {
            resetSurfaceFrameRateUi(prevSurface)
        }
        attachedSurface = surface
        try {
            mpvExecutor.execute {
                synchronized(mpvLock) {
                    if (destroyed || attachedSurface !== surface || !surface.isValid) return@synchronized
                    val player = mpv ?: return@synchronized
                    try {
                        if (prevSurface != null && prevSurface !== surface) {
                            try {
                                player.setPropertyString("vo", "null")
                                player.setOptionString("force-window", "no")
                                player.detachSurface()
                            } catch (_: Exception) {}
                        }
                        player.attachSurface(surface)
                        if (width > 0 && height > 0) {
                            player.setPropertyString("android-surface-size", "${width}x${height}")
                        }
                        player.setOptionString("force-window", "yes")
                        player.setPropertyString("vo", "gpu")
                        mainHandler.post {
                            if (!destroyed && attachedSurface === surface) applySurfaceFrameRate(surface)
                        }
                    } catch (e: Exception) {
                        Log.e(TAG, "Failed to attach surface async", e)
                    }
                }
            }
        } catch (_: Exception) {}
    }

    private fun hasMatchingRefreshMode(fps: Float): Boolean {
        if (fps <= 0f) return false
        val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            activity?.display ?: context.display
        } else {
            @Suppress("DEPRECATION")
            activity?.windowManager?.defaultDisplay
        } ?: return false
        fun isMultiple(displayHz: Float): Boolean {
            if (displayHz <= 0f) return false
            val nearest = kotlin.math.round(displayHz / fps)
            return nearest >= 1f && kotlin.math.abs(displayHz - fps * nearest) <= 0.15f
        }
        if (isMultiple(display.refreshRate)) return false
        val modes = try { display.supportedModes } catch (_: Exception) { null } ?: return false
        return modes.any { isMultiple(it.refreshRate) }
    }

    private fun applySurfaceFrameRate(surface: Surface?) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val target = surface ?: return
        if (!target.isValid) return
        try {
            val shouldMatch = matchFrameRateEnabled && target === fullSurface && detectedVideoFps in 15.0..120.0
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val fps = if (shouldMatch) detectedVideoFps.toFloat() else 0f
                val compat = if (shouldMatch) Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE else Surface.FRAME_RATE_COMPATIBILITY_DEFAULT
                if (!shouldMatch && !surfaceFrameRateApplied) return
                target.setFrameRate(fps, compat, Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS)
                surfaceFrameRateApplied = shouldMatch
            } else {
                // Android 11 (SDK 30) lacks CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS:
                // - On TVs / external HDMI boxes, skip setFrameRate to avoid 1–2s black HDMI mode-switch flashes.
                // - On phones/tablets, only apply when a matching integer-multiple display mode exists.
                if (isTelevisionDevice()) return
                val fps = if (shouldMatch) detectedVideoFps.toFloat() else 0f
                if (shouldMatch) {
                    if (!hasMatchingRefreshMode(fps)) return
                    target.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE)
                    surfaceFrameRateApplied = true
                } else if (surfaceFrameRateApplied) {
                    target.setFrameRate(0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                    surfaceFrameRateApplied = false
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Surface.setFrameRate failed", e)
        }
    }

    private fun resetSurfaceFrameRateUi(prevSurface: Surface?) {
        if (prevSurface != null && surfaceFrameRateApplied && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && prevSurface.isValid) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    prevSurface.setFrameRate(0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT, Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS)
                } else if (!isTelevisionDevice()) {
                    prevSurface.setFrameRate(0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                }
            } catch (_: Exception) {}
        }
        surfaceFrameRateApplied = false
    }

    private fun detachActiveSurface() {
        val player = mpv ?: return
        val prevSurface = attachedSurface ?: return
        try {
            resetSurfaceFrameRateUi(prevSurface)
            synchronized(mpvLock) {
                player.setPropertyString("vo", "null")
                player.setOptionString("force-window", "no")
                player.detachSurface()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to detach surface", e)
        } finally {
            attachedSurface = null
            surfaceFrameRateApplied = false
        }
    }

    private fun detachActiveSurfaceAsync(stopPlayback: Boolean = false, onDone: () -> Unit) {
        val player = mpv
        val prevSurface = attachedSurface
        resetSurfaceFrameRateUi(prevSurface)
        attachedSurface = null
        if (player == null) {
            onDone()
            return
        }
        try {
            mpvExecutor.execute {
                synchronized(mpvLock) {
                    if (!destroyed) {
                        if (stopPlayback) {
                            try { player.command("stop") } catch (_: Exception) {}
                        }
                        if (prevSurface != null) {
                            try {
                                player.setPropertyString("vo", "null")
                                player.setOptionString("force-window", "no")
                                player.detachSurface()
                            } catch (e: Exception) {
                                Log.w(TAG, "Failed to detach surface async", e)
                            }
                        }
                    }
                }
                mainHandler.post { onDone() }
            }
        } catch (_: Exception) {
            mainHandler.post { onDone() }
        }
    }

    private fun setWebViewTransparent(transparent: Boolean) {
        webViewTransparent = transparent
        val webView = bridge?.webView ?: return
        webView.setBackgroundColor(if (transparent) Color.TRANSPARENT else opaqueWebViewBg)
    }

    @PluginMethod
    fun setThemeBackground(call: PluginCall) {
        val preset = if (call.getString("preset") == "default-amoled") "default-amoled" else "default-dark"
        val customHex = call.getString("backgroundColor")
        savePreset(context, preset)
        val nextOpaque = resolveOpaqueBg(preset, customHex)
        val nextMini = resolveMiniBg(preset)
        opaqueWebViewBg = nextOpaque
        miniContainerBg = nextMini
        mainHandler.post {
            if (destroyed) return@post
            try { activity?.window?.decorView?.setBackgroundColor(nextOpaque) } catch (_: Exception) {}
            try { miniContainer?.setBackgroundColor(nextMini) } catch (_: Exception) {}
            if (!webViewTransparent) {
                try { bridge?.webView?.setBackgroundColor(nextOpaque) } catch (_: Exception) {}
            }
        }
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    private fun updateScreenWakeLock(playing: Boolean) {
        mainHandler.post {
            if (destroyed) return@post
            val win = activity?.window ?: return@post
            if (playing) win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else win.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    /** After any change of what makes a video count as playing. Runs on the player's event thread. */
    private fun refreshPlaying() {
        isPlaying = isVideoPlaying(isFileLoaded, cachedPaused, cachedEof)
        updateScreenWakeLock(isPlaying)
        updateAutoPiP(isPlaying)
        mainHandler.post {
            if (destroyed) return@post
            stuckSound.reset()
            mainHandler.removeCallbacks(stuckSoundCheck)
            if (isPlaying) mainHandler.postDelayed(stuckSoundCheck, StuckSound.CHECK_MS)
            if (isPlaying) requestAudioFocus()
            else if (!isFileLoaded) abandonAudioFocus()
        }
    }

    private fun reopenSoundIfStuck() = runMpvAsync { player ->
        val isSoundToBlame = StuckSound.isSoundToBlame(
            isWaitingForData = player.getPropertyBoolean("paused-for-cache") == true,
            isSeeking = player.getPropertyBoolean("seeking") == true,
            secondsReady = player.getPropertyDouble("demuxer-cache-duration") ?: 0.0,
            isAllRead = player.getPropertyBoolean("demuxer-cache-idle") == true
        )
        if (isSoundToBlame && !player.getPropertyString("current-ao").isNullOrEmpty()) {
            Log.w(TAG, "Playback stands still: opening the sound output again")
            player.command("ao-reload")
        }
    }

    private fun requestAudioFocus() {
        val am = audioManager ?: return
        if (hasAudioFocus) return
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                        .build()
                )
                .setOnAudioFocusChangeListener(audioFocusListener)
                .build()
            focusRequest = req
            am.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            am.requestAudioFocus(audioFocusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        hasAudioFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (!noisyRegistered) {
            try {
                context.registerReceiver(becomingNoisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
                noisyRegistered = true
            } catch (_: Exception) {}
        }
    }

    private fun abandonAudioFocus() {
        duckedFromVolume?.let { prev ->
            runMpvAsync { it.setPropertyDouble("volume", prev) }
            duckedFromVolume = null
        }
        val am = audioManager ?: return
        // Also while a call has it: it would come back here afterwards, with nothing open any more.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { am.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            am.abandonAudioFocus(audioFocusListener)
        }
        hasAudioFocus = false
        if (noisyRegistered) {
            try { context.unregisterReceiver(becomingNoisyReceiver) } catch (_: Exception) {}
            noisyRegistered = false
        }
    }

    private fun cleanupTempSubs() {
        val snapshot: List<File>
        synchronized(tempSubFiles) {
            if (tempSubFiles.isEmpty()) return
            snapshot = tempSubFiles.toList()
            tempSubFiles.clear()
        }
        for (f in snapshot) {
            try { f.delete() } catch (_: Exception) {}
        }
    }

    @PluginMethod
    fun init(call: PluginCall) {
        mainHandler.post {
            if (destroyed) {
                call.resolve(JSObject().put("ok", false).put("error", "Player destroyed"))
                return@post
            }
            try {
                if (surfaceView == null) bindViews()
            } catch (e: Throwable) {
                Log.e(TAG, "Failed to bind player views", e)
            }
            try {
                mpvExecutor.execute {
                    try {
                        synchronized(mpvLock) {
                            if (destroyed) {
                                call.resolve(JSObject().put("ok", false).put("error", "Player destroyed"))
                                return@synchronized
                            }
                            ensureMpv()
                        }
                        val res = JSObject()
                        res.put("ok", true)
                        res.put("backend", "android-libmpv")
                        res.put("hdrSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !drawsStraightToScreen())
                        call.resolve(res)
                    } catch (e: Throwable) {
                        Log.e(TAG, "Failed to initialize libmpv", e)
                        val res = JSObject()
                        res.put("ok", false)
                        res.put("error", e.message ?: "Failed to initialize libmpv")
                        call.resolve(res)
                    }
                }
            } catch (e: Throwable) {
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Executor rejected"))
            }
        }
    }

    @PluginMethod
    fun setViewport(call: PluginCall) {
        val x = call.getInt("x", 0) ?: 0
        val y = call.getInt("y", 0) ?: 0
        val width = call.getInt("width", 0) ?: 0
        val height = call.getInt("height", 0) ?: 0
        val visible = call.getBoolean("visible", false) ?: false
        val mode = call.getString("mode", "full") ?: "full"
        val cornerRadius = call.getInt("cornerRadius", 0) ?: 0

        mainHandler.post {
            if (destroyed) {
                call.resolve()
                return@post
            }
            if (surfaceView == null) bindViews()
            viewportVisible = visible
            currentMode = mode
            updateAutoPiP(isPlaying && visible && mode != "mini")
            val sv = surfaceView
            val tv = miniTextureView
            val mc = miniContainer

            if (!visible) {
                setWebViewTransparent(false)
                setMiniOverlayVisible(false)
                miniHasUserPos = false
                detachActiveSurfaceAsync(stopPlayback = false) {
                    if (!viewportVisible) {
                        sv?.visibility = View.GONE
                        mc?.visibility = View.GONE
                    }
                    call.resolve()
                }
                return@post
            }

            if (mode == "mini" && tv != null && mc != null) {
                setWebViewTransparent(false)
                sv?.visibility = View.GONE
                val targetW = width.coerceAtLeast(1)
                val targetH = height.coerceAtLeast(1)
                val lp = (mc.layoutParams as? ViewGroup.MarginLayoutParams)
                    ?: ViewGroup.MarginLayoutParams(targetW, targetH)
                val parentGroup = mc.parent as? ViewGroup
                if (!miniDragging) {
                    val desiredX = if (miniHasUserPos) lp.leftMargin else x
                    val desiredY = if (miniHasUserPos) lp.topMargin else y
                    val nextX: Int
                    val nextY: Int
                    if (parentGroup != null && parentGroup.width > 0 && parentGroup.height > 0) {
                        val insets = miniSafeInsets(parentGroup)
                        val (cx, cy) = clampMiniPosition(
                            desiredX, desiredY, targetW, targetH,
                            parentGroup.width, parentGroup.height,
                            insets[0], insets[1], insets[2], insets[3]
                        )
                        nextX = cx
                        nextY = cy
                    } else {
                        nextX = desiredX.coerceAtLeast(0)
                        nextY = desiredY.coerceAtLeast(0)
                    }
                    if (lp.width != targetW || lp.height != targetH || lp.leftMargin != nextX || lp.topMargin != nextY) {
                        lp.width = targetW
                        lp.height = targetH
                        lp.leftMargin = nextX
                        lp.topMargin = nextY
                        mc.layoutParams = lp
                    }
                }
                val radiusPx = if (cornerRadius > 0) cornerRadius.toFloat() else dp(10f).toFloat()
                if (lastMiniCornerRadius != radiusPx) {
                    lastMiniCornerRadius = radiusPx
                    mc.clipToOutline = true
                    mc.outlineProvider = object : ViewOutlineProvider() {
                        override fun getOutline(view: View, outline: Outline) {
                            outline.setRoundRect(0, 0, view.width, view.height, radiusPx)
                        }
                    }
                }
                miniPlayPauseBtn?.setPausedState(cachedPaused)
                if (tv.visibility != View.VISIBLE) tv.visibility = View.VISIBLE
                if (mc.visibility != View.VISIBLE) mc.visibility = View.VISIBLE
                if (!miniDragging && parentGroup != null && parentGroup.getChildAt(parentGroup.childCount - 1) !== mc) {
                    mc.bringToFront()
                }
                if (miniSurface?.isValid == true) {
                    attachTargetSurface(miniSurface, lp.width.coerceAtLeast(targetW), lp.height.coerceAtLeast(targetH))
                }
            } else if (sv != null) {
                setMiniOverlayVisible(false)
                miniHasUserPos = false
                mc?.visibility = View.GONE
                val lp = (sv.layoutParams as? ViewGroup.MarginLayoutParams)
                    ?: ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                if (mode == "pip" || (width <= 0 || height <= 0)) {
                    lp.width = ViewGroup.LayoutParams.MATCH_PARENT
                    lp.height = ViewGroup.LayoutParams.MATCH_PARENT
                    lp.leftMargin = 0
                    lp.topMargin = 0
                } else {
                    lp.width = width
                    lp.height = height
                    lp.leftMargin = x.coerceAtLeast(0)
                    lp.topMargin = y.coerceAtLeast(0)
                }
                sv.layoutParams = lp
                sv.visibility = View.VISIBLE
                setWebViewTransparent(true)
                if (fullSurface?.isValid == true) {
                    attachTargetSurface(fullSurface, sv.width, sv.height)
                }
            }
            call.resolve()
        }
    }

    private fun normalizeAllowedMediaTarget(target: String): String? {
        val trimmed = target.trim()
        if (trimmed.isEmpty() || trimmed.length > 4096) return null
        if (trimmed.any { it == '\r' || it == '\n' || it == '\u0000' }) return null
        val lower = trimmed.lowercase()
        if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("content://")) {
            return trimmed
        }
        val rawPath = if (lower.startsWith("file://")) {
            val parsed = try { Uri.parse(trimmed) } catch (_: Exception) { return null }
            if (!parsed.authority.isNullOrEmpty()) return null
            val beforeQuery = trimmed.substring("file://".length).substringBefore('?').substringBefore('#')
            try { Uri.decode(beforeQuery) } catch (_: Exception) { return null }
        } else {
            trimmed
        }
        if (rawPath.any { it == '\r' || it == '\n' || it == '\u0000' }) return null
        val path = rawPath.replace(Regex("/+"), "/")
        if (!path.startsWith("/")) return null
        val segments = path.split('/')
        if (segments.any { it == ".." }) return null
        val canonical = try { File(path).canonicalPath } catch (_: Exception) { return null }
        val dataDir = try { context.applicationInfo.dataDir } catch (_: Exception) { null }
        if (!dataDir.isNullOrEmpty()) {
            val blockedRoots = listOf(
                File(dataDir, "shared_prefs").canonicalPath,
                File(dataDir, "databases").canonicalPath,
                File(dataDir, "app_webview").canonicalPath,
                File(dataDir, "no_backup").canonicalPath
            )
            if (blockedRoots.any { canonical == it || canonical.startsWith("$it/") }) return null
        }
        return canonical
    }

    private fun headersFrom(headers: JSObject?): Map<String, String> {
        val result = LinkedHashMap<String, String>()
        if (headers == null) return result
        val keys = headers.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val name = key.trim()
            val value = headers.optString(key, "").trim()
            if (name.isNotEmpty() && value.isNotEmpty() && HEADER_NAME_RX.matches(name)
                && !value.any { it == '\r' || it == '\n' || it == '\u0000' }) {
                result[name] = value
            }
        }
        return result
    }

    private fun inspectMedia(target: String, headers: Map<String, String>, timeoutMs: Int = MediaHead.STREAM_TIMEOUT_MS): MediaHead.Verdict {
        val lower = target.lowercase(Locale.ROOT)
        if (lower.startsWith("http://") || lower.startsWith("https://")) return MediaHead.inspectStream(target, headers, timeoutMs)
        if (lower.startsWith("content://")) {
            val opened = try { context.contentResolver.openInputStream(Uri.parse(target)) } catch (_: Exception) { null }
            return MediaHead.inspectOpened(target, opened)
        }
        return MediaHead.inspectFile(target)
    }

    /** Gives a player the headers, and lets it follow what a file names only where that is known to be needed. */
    private fun prepareFor(player: MPV, media: MediaHead.Verdict) {
        player.setPropertyString("access-references", if (media.followsReferences) "yes" else "no")
        player.command("change-list", "http-header-fields", "clr", "")
        for ((name, value) in media.headers) player.command("change-list", "http-header-fields", "append", "$name: $value")
    }

    @PluginMethod
    fun load(call: PluginCall) {
        val url = call.getString("url", "")?.trim() ?: ""
        val localPath = call.getString("localPath", "")?.trim() ?: ""
        val rawTarget = if (url.isNotEmpty()) url else localPath
        val target = normalizeAllowedMediaTarget(rawTarget)
        val startTime = call.getDouble("startTime", 0.0) ?: 0.0
        val headers = call.getObject("headers")

        if (rawTarget.isEmpty() || target == null) {
            val res = JSObject()
            res.put("ok", false)
            res.put("code", "unsupported")
            res.put("error", if (rawTarget.isEmpty()) "Empty media source" else "Unsupported media source")
            call.resolve(res)
            return
        }

        val request = loadRequests.incrementAndGet()
        runMpvAsync { it.command("stop") } // what was open does not go on while the next one is looked at
        try {
            headExecutor.execute {
                val media = inspectMedia(target, headersFrom(headers))
                if (media.isRefused) {
                    call.resolve(JSObject().put("ok", false).put("code", "unsupported").put("error", MediaHead.NOT_A_VIDEO))
                } else {
                    loadInspected(call, media, rawTarget, startTime, request)
                }
            }
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject().put("ok", false).put("code", "destroyed").put("error", "Player destroyed"))
        }
    }

    private fun loadInspected(call: PluginCall, media: MediaHead.Verdict, rawTarget: String, startTime: Double, request: Long) {
        val target = media.target
        mainHandler.post {
            if (destroyed) {
                call.resolve(JSObject().put("ok", false).put("code", "destroyed").put("error", "Player destroyed"))
                return@post
            }
            if (request != loadRequests.get()) {
                call.resolve(JSObject().put("ok", false).put("code", "cancelled").put("error", "Load superseded"))
                return@post
            }
            cleanupTempSubs()
            try {
                mpvExecutor.execute {
                    try {
                        synchronized(mpvLock) {
                            if (destroyed) {
                                call.resolve(JSObject().put("ok", false).put("code", "destroyed").put("error", "Player destroyed"))
                                return@synchronized
                            }
                            val player = ensureMpv()
                            prepareFor(player, media)
                            player.setPropertyBoolean("pause", true)
                            cachedPaused = true
                            player.setPropertyString("start", if (startTime > 0.0) startTime.toString() else "none")
                            lastLoadedRawTarget = rawTarget
                            lastLoadedCanonicalTarget = target
                            player.command("loadfile", target, "replace")
                        }
                        val res = JSObject()
                        res.put("ok", true)
                        call.resolve(res)
                    } catch (e: Throwable) {
                        Log.e(TAG, "Could not load video in libmpv", e)
                        val res = JSObject()
                        res.put("ok", false)
                        res.put("code", "unknown")
                        res.put("error", e.message ?: "Could not load video")
                        call.resolve(res)
                    }
                }
            } catch (e: Throwable) {
                call.resolve(JSObject().put("ok", false).put("code", "unknown").put("error", e.message ?: "Executor rejected"))
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        thumbRequests.incrementAndGet()
        loadRequests.incrementAndGet()
        try {
            thumbExecutor.execute {
                synchronized(thumbLock) {
                    if (!destroyed) {
                        try { thumbMpv?.command("stop") } catch (_: Exception) {}
                    }
                    thumbLoadedTarget = ""
                    thumbLoadingTarget = ""
                    thumbLoadingSinceMs = 0L
                }
            }
        } catch (_: Exception) {}
        mainHandler.post {
            cleanupTempSubs()
            isPlaying = false
            activeAudioIs51 = false
            viewportVisible = false
            updateScreenWakeLock(false)
            updateAutoPiP(false)
            abandonAudioFocus()
            setWebViewTransparent(false)
            setMiniOverlayVisible(false)
            miniHasUserPos = false
            detachActiveSurfaceAsync(stopPlayback = true) {
                if (!viewportVisible) {
                    surfaceView?.visibility = View.GONE
                    miniTextureView?.visibility = View.GONE
                    miniContainer?.visibility = View.GONE
                }
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun command(call: PluginCall) {
        val arr = call.getArray("args")
        if (arr == null || arr.length() == 0) {
            call.resolve()
            return
        }
        val args = Array(arr.length()) { i -> arr.optString(i, "") }
        if (!ALLOWED_COMMANDS.contains(args[0])) {
            call.resolve()
            return
        }
        if (args[0] == "sub-add" || args[0] == "audio-add") {
            if (args.size < 2) {
                call.resolve()
                return
            }
            val normalizedTarget = normalizeAllowedMediaTarget(args[1])
            if (normalizedTarget == null) {
                call.resolve()
                return
            }
            args[1] = normalizedTarget
        }
        val isAdding = args[0] == "sub-add" || args[0] == "audio-add"
        try {
            mpvExecutor.execute {
                val isFile = isAdding && !args[1].contains("://")
                if (isFile && MediaHead.inspectFile(args[1]).isRefused) {
                    call.resolve()
                    return@execute
                }
                synchronized(mpvLock) {
                    if (!destroyed) {
                        if (isAdding) try { mpv?.setPropertyString("access-references", "no") } catch (_: Exception) {}
                        try { mpv?.command(*args) } catch (_: Exception) {}
                    }
                }
                call.resolve()
            }
        } catch (_: Exception) {
            call.resolve()
        }
    }

    @PluginMethod
    fun setProperty(call: PluginCall) {
        val name = call.getString("name", "") ?: ""
        if (name.isEmpty()) {
            call.resolve()
            return
        }
        val data = call.data
        val raw = data.opt("value")
        if (name == "shiro-match-frame-rate") {
            mainHandler.post {
                matchFrameRateEnabled = (raw as? Boolean) ?: true
                applySurfaceFrameRate(attachedSurface)
                call.resolve()
            }
            return
        }
        if (name == "shiro-auto-pip") {
            mainHandler.post {
                autoPiPEnabled = (raw as? Boolean) ?: false
                updateAutoPiP(isPlaying)
                call.resolve()
            }
            return
        }
        if (name == "shiro-screen-brightness") {
            mainHandler.post {
                val level = (raw as? Number)?.toFloat() ?: -1f
                val act = activity
                if (act != null) {
                    val lp = act.window.attributes
                    lp.screenBrightness = if (level < 0f) -1f else level.coerceIn(0.02f, 1.0f)
                    act.window.attributes = lp
                }
                call.resolve()
            }
            return
        }
        try {
            mpvExecutor.execute {
                try {
                    synchronized(mpvLock) {
                        val player = if (destroyed) null else mpv
                        if (player != null) {
                            if (!takesPictureSetting(name, drawsStraightToScreen())) return@synchronized
                            if (name == "shiro-shader-preset") {
                                applyAndroidShaderPreset(player, raw)
                                return@synchronized
                            }
                            if (name == "shiro-hwdec-mode") {
                                val mode = raw?.toString()?.trim()?.lowercase() ?: "auto"
                                val resolved = when (mode) {
                                    "software", "no" -> "no"
                                    "mediacodec" -> "mediacodec"
                                    "mediacodec-copy" -> if (isTelevisionDevice() || !Process.is64Bit()) "mediacodec" else "mediacodec-copy"
                                    else -> defaultHwdecMode()
                                }
                                player.setPropertyString("hwdec", resolved)
                                return@synchronized
                            }
                            if (name == "shiro-video-eq") {
                                val eq = raw as? org.json.JSONObject
                                if (eq != null) {
                                    if (eq.has("brightness")) player.setPropertyInt("brightness", eq.optInt("brightness", 0).coerceIn(-100, 100))
                                    if (eq.has("contrast")) player.setPropertyInt("contrast", eq.optInt("contrast", 0).coerceIn(-100, 100))
                                    if (eq.has("saturation")) player.setPropertyInt("saturation", eq.optInt("saturation", 0).coerceIn(-100, 100))
                                    if (eq.has("gamma")) player.setPropertyInt("gamma", eq.optInt("gamma", 0).coerceIn(-100, 100))
                                }
                                return@synchronized
                            }
                            if (name == "shiro-tone-mapping") {
                                val tm = raw?.toString() ?: "auto"
                                val clean = if (tm in listOf("auto", "bt.2446a", "spline", "reinhard", "clip")) tm else "auto"
                                player.setPropertyString("tone-mapping", clean)
                                return@synchronized
                            }
                            if (name == "shiro-audio-channels") {
                                val ch = raw?.toString() ?: "auto"
                                val clean = if (ch == "stereo" || ch == "mono") ch else "auto-safe"
                                player.setPropertyString("audio-channels", clean)
                                return@synchronized
                            }
                            if (name == "shiro-audio-eq") {
                                audioEqPreset = raw?.toString() ?: "flat"
                                rebuildAudioFilterChain(player)
                                return@synchronized
                            }
                            if (name == "shiro-secondary-sub-style") {
                                val obj = raw as? org.json.JSONObject
                                if (obj != null) {
                                    if (obj.has("pos")) {
                                        player.setPropertyInt("secondary-sub-pos", obj.optInt("pos", 5).coerceIn(0, 100))
                                    }
                                    if (obj.has("assOverride")) {
                                        val ov = obj.optString("assOverride", "no")
                                        val clean = if (ov in listOf("no", "scale", "force")) ov else "no"
                                        player.setPropertyString("secondary-sub-ass-override", clean)
                                    }
                                }
                                return@synchronized
                            }
                            if (name == "shiro-audio-norm") {
                                val obj = raw as? org.json.JSONObject
                                audioNormMode = obj?.optString("mode", "off") ?: raw?.toString() ?: "off"
                                audioDialogueBoost = obj?.optBoolean("dialogueBoost", false) ?: false
                                refreshActiveAudio51(player)
                                rebuildAudioFilterChain(player)
                                return@synchronized
                            }
                            if (!ALLOWED_SET_PROPERTIES.contains(name)) {
                                return@synchronized
                            }
                            when (raw) {
                                is Boolean -> {
                                    if (name == "pause" && !raw) mainHandler.post { if (isFileLoaded) requestAudioFocus() }
                                    player.setPropertyBoolean(name, raw)
                                }
                                is Int -> {
                                    if (name == "volume") currentVolume = raw.toDouble()
                                    player.setPropertyInt(name, raw)
                                }
                                is Long -> {
                                    if (name == "volume") currentVolume = raw.toDouble()
                                    player.setPropertyLong(name, raw)
                                }
                                is Double -> {
                                    if (name == "volume") currentVolume = raw
                                    player.setPropertyDouble(name, raw)
                                }
                                else -> {
                                    player.setPropertyString(name, raw?.toString() ?: "")
                                }
                            }
                        }
                    }
                } catch (e: Throwable) {
                    Log.w(TAG, "setProperty($name) failed", e)
                } finally {
                    call.resolve()
                }
            }
        } catch (_: Exception) {
            call.resolve()
        }
    }

    @PluginMethod
    fun getProperty(call: PluginCall) {
        val name = call.getString("name", "") ?: ""
        val format = call.getString("format", "node") ?: "node"
        if (name == LEFT_PROPERTY) {
            call.resolve(JSObject().put("value", leaving.isLeft))
            return
        }
        // Fast-path cached observed properties so polling pause/time-pos/duration/eof/mute
        // never contends with libmpv's core lock during MediaCodec/audio state transitions.
        if (format != "string" && mpv != null && !destroyed) {
            when (name) {
                "pause" -> { call.resolve(JSObject().put("value", cachedPaused)); return }
                "time-pos" -> { call.resolve(JSObject().put("value", cachedTimePos)); return }
                "duration" -> { call.resolve(JSObject().put("value", cachedDuration)); return }
                "eof-reached" -> { call.resolve(JSObject().put("value", cachedEof)); return }
                "mute" -> { call.resolve(JSObject().put("value", cachedMute)); return }
            }
        }
        try {
            mpvExecutor.execute {
                val res = JSObject()
                try {
                    synchronized(mpvLock) {
                        val player = if (destroyed) null else mpv
                        if (player != null && name.isNotEmpty() && ALLOWED_GET_PROPERTIES.contains(name)) {
                            if (format == "string") {
                                res.put("value", player.getPropertyString(name))
                            } else {
                                res.put("value", mpvNodeToJsonValue(player.getPropertyNode(name)))
                            }
                        }
                    }
                } catch (e: Throwable) {
                    Log.w(TAG, "getProperty($name) failed", e)
                } finally {
                    call.resolve(res)
                }
            }
        } catch (_: Exception) {
            call.resolve(JSObject())
        }
    }

    @PluginMethod
    fun addSubtitleContent(call: PluginCall) {
        val content = call.getString("content", "") ?: ""
        val name = call.getString("name", "Subtitle.ass") ?: "Subtitle.ass"
        val select = call.getBoolean("select", true) ?: true
        if (content.isEmpty() || content.length > MAX_SUBTITLE_CONTENT_BYTES) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        try {
            ioExecutor.execute {
                try {
                    var safeName = File(name).name.replace(Regex("[^\\w.\\-()\\[\\] ]+"), "_").ifEmpty { "Subtitle.ass" }
                    val lower = safeName.lowercase()
                    if (ALLOWED_SUB_EXTS.none { lower.endsWith(it) }) safeName = "$safeName.ass"
                    val subDir = File(context.cacheDir, "shiro-subs").apply { mkdirs() }
                    // The player only needs those of the film that is on. Nobody else clears the older ones away.
                    subDir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86_400_000L) it.delete() }
                    val file = File(subDir, "${UUID.randomUUID()}-$safeName")
                    file.writeText(content, Charsets.UTF_8)
                    val title = subtitleTitle(name, safeName.substringBeforeLast('.'))
                    mpvExecutor.execute {
                        var added = false
                        var errMsg: String? = null
                        synchronized(mpvLock) {
                            val player = if (destroyed) null else mpv
                            if (player != null) {
                                try {
                                    synchronized(tempSubFiles) { tempSubFiles.add(file) }
                                    player.command("sub-add", file.absolutePath, if (select) "select" else "auto", title)
                                    added = true
                                } catch (e: Exception) {
                                    errMsg = e.message
                                }
                            }
                        }
                        if (!added) {
                            try { file.delete() } catch (_: Exception) {}
                            val out = JSObject().put("ok", false)
                            if (errMsg != null) out.put("error", errMsg)
                            call.resolve(out)
                        } else {
                            call.resolve(JSObject().put("ok", true))
                        }
                    }
                } catch (e: Exception) {
                    call.resolve(JSObject().put("ok", false).put("error", e.message))
                }
            }
        } catch (e: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", e.message))
        }
    }

    @PluginMethod
    fun getStats(call: PluginCall) {
        try {
            mpvExecutor.execute {
                val res = JSObject()
                synchronized(mpvLock) {
                    val player = if (destroyed) null else mpv
                    if (player != null) {
                        val vp = player.getPropertyNode("video-params")
                        val primaries = vp?.get("primaries")?.asString() ?: ""
                        val gamma = vp?.get("gamma")?.asString() ?: ""
                        val fpsVal = player.getPropertyDouble("estimated-vf-fps") ?: player.getPropertyDouble("container-fps") ?: 0.0
                        val estFrames = player.getPropertyInt("estimated-frame-number") ?: 0
                        val voDelayed = player.getPropertyInt("vo-delayed-frame-count") ?: 0
                        res.put("fps", fpsVal)
                        res.put("presented", if (estFrames > 0) estFrames else 0)
                        res.put("dropped", (player.getPropertyInt("frame-drop-count") ?: 0) + (player.getPropertyInt("decoder-frame-drop-count") ?: 0))
                        res.put("processingMs", if (fpsVal > 0.0) ((1000.0 / fpsVal) * (1.0 + voDelayed * 0.1)) else 0.0)
                        res.put("videoWidth", vp?.get("dw")?.asInt() ?: vp?.get("w")?.asInt() ?: 0)
                        res.put("videoHeight", vp?.get("dh")?.asInt() ?: vp?.get("h")?.asInt() ?: 0)
                        res.put("bufferSec", player.getPropertyDouble("demuxer-cache-duration") ?: 0.0)
                        res.put("speed", player.getPropertyDouble("speed") ?: 1.0)
                        res.put("hwdec", player.getPropertyString("hwdec-current") ?: "no")
                        res.put("videoCodec", player.getPropertyString("video-codec") ?: "")
                        res.put("audioCodec", player.getPropertyString("audio-codec-name") ?: "")
                        res.put("pixelFormat", vp?.get("pixelformat")?.asString() ?: "")
                        res.put("hdr", primaries == "bt.2020" || gamma == "pq" || gamma == "hlg")
                    }
                }
                call.resolve(res)
            }
        } catch (_: Exception) {
            call.resolve(JSObject())
        }
    }

    @PluginMethod
    fun screenshot(call: PluginCall) {
        val includeSubs = call.getBoolean("includeSubs", true) ?: true
        val player = mpv
        if (player == null || destroyed) {
            call.resolve(JSObject())
            return
        }
        // On Android API 24+, capture the active SurfaceView directly via PixelCopy FIRST.
        // Calling libmpv's `screenshot-to-file` on zero-copy MediaCodec/Mali GPU surfaces (e.g. Android TV)
        // can permanently wedge libmpv's core mutex waiting for GPU readback, causing subsequent
        // setProperty calls on the main thread to trigger a fatal ANR.
        ioExecutor.execute {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                val sv = surfaceView
                if (sv != null && sv.holder.surface?.isValid == true && sv.width > 0 && sv.height > 0) {
                    val hiddenSubs = mutableListOf<String>()
                    if (!includeSubs) {
                        val hideLatch = CountDownLatch(1)
                        try {
                            mpvExecutor.execute {
                                synchronized(mpvLock) {
                                    val p = if (destroyed) null else mpv
                                    if (p != null) {
                                        for (name in arrayOf("sub-visibility", "secondary-sub-visibility")) {
                                            if (p.getPropertyBoolean(name) ?: true) {
                                                p.setPropertyBoolean(name, false)
                                                hiddenSubs.add(name)
                                            }
                                        }
                                    }
                                }
                                hideLatch.countDown()
                            }
                            if (hideLatch.await(800, TimeUnit.MILLISECONDS)) Thread.sleep(120)
                        } catch (_: Exception) {}
                    }
                    val srcW = sv.width
                    val srcH = sv.height
                    val longSide = maxOf(srcW, srcH).toDouble()
                    val shortSide = minOf(srcW, srcH).toDouble()
                    val scale = minOf(1.0, 1920.0 / longSide, 1080.0 / shortSide)
                    val w = (srcW * scale).toInt().coerceAtLeast(1)
                    val h = (srcH * scale).toInt().coerceAtLeast(1)
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    val copyLatch = CountDownLatch(1)
                    var copyResult = PixelCopy.ERROR_UNKNOWN
                    val cbThread = android.os.HandlerThread("ShiroPixelCopy")
                    try {
                        cbThread.start()
                        val cbHandler = Handler(cbThread.looper)
                        PixelCopy.request(sv, bmp, { res ->
                            copyResult = res
                            copyLatch.countDown()
                        }, cbHandler)
                        if (copyLatch.await(3000, TimeUnit.MILLISECONDS) && copyResult == PixelCopy.SUCCESS) {
                            val baos = ByteArrayOutputStream()
                            bmp.compress(Bitmap.CompressFormat.PNG, 95, baos)
                            val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                            bmp.recycle()
                            call.resolve(JSObject().put("base64", b64))
                            return@execute
                        }
                    } catch (_: Exception) {
                    } finally {
                        if (!includeSubs) {
                            // Behind the hide in the same queue, also when that came late: what it hid is known by then.
                            runMpvAsync { p ->
                                hiddenSubs.forEach { p.setPropertyBoolean(it, true) }
                            }
                        }
                        if (!bmp.isRecycled) bmp.recycle()
                        try { cbThread.quitSafely() } catch (_: Exception) {}
                    }
                }
            }
            // Fallback for API < 24 or when SurfaceView isn't active (only safe for software decode).
            val tmpFile = File(context.cacheDir, "shot-${UUID.randomUUID()}.png")
            try {
                val cmdLatch = CountDownLatch(1)
                val worker = Thread({
                    try {
                        synchronized(mpvLock) {
                            val p = if (destroyed) null else mpv
                            p?.command("screenshot-to-file", tmpFile.absolutePath, if (includeSubs) "subtitles" else "video")
                        }
                    } catch (_: Exception) {
                    } finally {
                        cmdLatch.countDown()
                    }
                }, "ShiroMpvShot")
                worker.isDaemon = true
                worker.start()
                val finished = try { cmdLatch.await(4500, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { false }
                if (finished && tmpFile.exists() && tmpFile.length() > 0) {
                    val b64 = Base64.encodeToString(tmpFile.readBytes(), Base64.NO_WRAP)
                    call.resolve(JSObject().put("base64", b64))
                    return@execute
                }
                call.resolve(JSObject())
            } catch (_: Exception) {
                call.resolve(JSObject())
            } finally {
                try { tmpFile.delete() } catch (_: Exception) {}
            }
        }
    }

    /**
     * Saves PNG screenshot bytes to the device's Pictures/Shiro gallery on Android Phone
     * via MediaStore (API 29+) or external Pictures directory (API < 29).
     */
    @PluginMethod
    fun saveScreenshot(call: PluginCall) {
        if (isTelevisionDevice()) {
            call.resolve(JSObject().put("ok", false).put("error", "Pair with a Shiro PC to save TV screenshots."))
            return
        }
        val b64 = call.getString("base64", "") ?: ""
        val rawName = call.getString("filename", "Shiro-screenshot.png") ?: "Shiro-screenshot.png"
        val safeName = File(rawName).name.replace(Regex("[^\\w.\\-()\\[\\] ]+"), "_").ifEmpty { "Shiro-screenshot.png" }
        val finalName = if (safeName.lowercase().endsWith(".png")) safeName else "$safeName.png"
        if (b64.isEmpty()) {
            call.resolve(JSObject().put("ok", false).put("error", "Empty screenshot data"))
            return
        }
        // Asked once while the app runs: after a refusal the next screenshot is not held up by the question again.
        if (needsPicturePermission(Build.VERSION.SDK_INT) && !hasAskedForPictures && getPermissionState("pictures") != PermissionState.GRANTED) {
            hasAskedForPictures = true
            requestPermissionForAlias("pictures", call, "picturePermissionCallback")
            return
        }
        ioExecutor.execute {
            try {
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, finalName)
                        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Shiro")
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }
                    val resolver = context.contentResolver
                    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                        ?: throw Exception("Could not create MediaStore entry")
                    try {
                        resolver.openOutputStream(uri)?.use { os ->
                            os.write(bytes)
                            os.flush()
                        } ?: throw Exception("Could not open screenshot output stream")
                        val doneValues = ContentValues().apply {
                            put(MediaStore.Images.Media.IS_PENDING, 0)
                        }
                        resolver.update(uri, doneValues, null, null)
                        call.resolve(JSObject()
                            .put("ok", true)
                            .put("filename", finalName)
                            .put("path", "Pictures/Shiro/$finalName"))
                    } catch (e: Exception) {
                        try { resolver.delete(uri, null, null) } catch (_: Exception) {}
                        throw e
                    }
                } else {
                    @Suppress("DEPRECATION")
                    val picDir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Shiro")
                    if (!picDir.exists()) picDir.mkdirs()
                    // Allocate a unique filename atomically so repeated screenshots at the same timestamp never overwrite prior files (R9).
                    val dotIdx = finalName.lastIndexOf('.')
                    val stem = if (dotIdx > 0) finalName.substring(0, dotIdx) else finalName
                    val ext = if (dotIdx > 0) finalName.substring(dotIdx) else ".png"
                    var chosenName = finalName
                    var outFile = File(picDir, chosenName)
                    var created = outFile.createNewFile()
                    if (!created) {
                        for (n in 2..999) {
                            chosenName = "${stem}_${n}${ext}"
                            outFile = File(picDir, chosenName)
                            if (outFile.createNewFile()) {
                                created = true
                                break
                            }
                        }
                    }
                    if (!created) {
                        chosenName = "${stem}_${System.currentTimeMillis()}${ext}"
                        outFile = File(picDir, chosenName)
                        created = outFile.createNewFile()
                    }
                    if (!created) throw IOException("Could not allocate a unique screenshot filename")
                    outFile.writeBytes(bytes)
                    call.resolve(JSObject()
                        .put("ok", true)
                        .put("filename", chosenName)
                        .put("path", outFile.absolutePath))
                }
            } catch (e: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Could not save screenshot"))
            }
        }
    }

    /** Whatever the answer, the picture is tried: a refusal then ends as any other failed save. */
    @PermissionCallback
    private fun picturePermissionCallback(call: PluginCall) {
        saveScreenshot(call)
    }

    @PluginMethod
    fun getThumbnail(call: PluginCall) {
        val url = call.getString("url", "")?.trim() ?: ""
        val localPath = call.getString("localPath", "")?.trim() ?: ""
        val rawTarget = if (url.isNotEmpty()) url else localPath
        val target = normalizeAllowedMediaTarget(rawTarget)
        val timeSec = (call.getDouble("timeSec", 0.0) ?: 0.0).coerceAtLeast(0.0)
        val width = (call.getInt("width", 200) ?: 200).coerceIn(64, 480)
        val headers = call.getObject("headers")

        if (rawTarget.isEmpty() || target == null || isLowMemoryOr32BitTv()) {
            call.resolve(JSObject())
            return
        }

        val request = thumbRequests.incrementAndGet()
        try {
        thumbExecutor.execute {
            synchronized(thumbLock) {
            if (destroyed || request != thumbRequests.get()) {
                call.resolve(JSObject())
                return@synchronized
            }
            try {
                val thumb = thumbMpv ?: run {
                    val cfg = File(context.filesDir, "mpv-thumb").apply { mkdirs() }
                    val cache = File(context.cacheDir, "mpv-thumb").apply { mkdirs() }
                    MPV(context, cfg.absolutePath, cache.absolutePath).also { t ->
                        t.setOptionString("vo", "null")
                        t.setOptionString("ao", "null")
                        t.setOptionString("access-references", "no")
                        t.setOptionString("hwdec", "no")
                        t.setOptionString("aid", "no")
                        t.setOptionString("sid", "no")
                        t.setOptionString("hr-seek", "no")
                        t.setOptionString("vd-lavc-skiploopfilter", "all")
                        t.setOptionString("screenshot-format", "jpg")
                        t.setOptionString("screenshot-jpeg-quality", "72")
                        t.setOptionString("vf", "scale=$width:-2")
                        t.addObserver(thumbObserver)
                        thumbMpv = t
                    }
                }
                if (thumbLoadedTarget != target) {
                    val now = android.os.SystemClock.elapsedRealtime()
                    val failed = thumb.getPropertyBoolean("idle-active") == true || (now - thumbLoadingSinceMs) > 15_000L
                    if (thumbLoadingTarget != target || failed) {
                        val media = inspectMedia(target, headersFrom(headers), 1_500) // closing the app waits for this
                        if (media.isRefused) {
                            call.resolve(JSObject())
                            return@synchronized
                        }
                        thumbLoadedTarget = ""
                        thumbLoadingTarget = target
                        thumbLoadingSinceMs = now
                        prepareFor(thumb, media)
                        thumb.setPropertyBoolean("pause", true)
                        thumb.command("loadfile", media.target, "replace")
                    }
                    var loaded = false
                    for (attempt in 0 until 20) {
                        val dur = thumb.getPropertyDouble("duration") ?: 0.0
                        if (dur > 0.0) {
                            loaded = true
                            break
                        }
                        Thread.sleep(50)
                    }
                    if (!loaded) {
                        call.resolve(JSObject())
                        return@synchronized
                    }
                    thumbLoadedTarget = target
                    thumbLoadingTarget = ""
                }
                val landingsBefore = thumbLandings.get()
                thumb.command("seek", timeSec.toString(), "absolute+keyframes")
                val isThere = awaitLanding(
                    isLanded = { thumbLandings.get() != landingsBefore && thumb.getPropertyBoolean("seeking") != true },
                    isNextWaiting = { destroyed || request != thumbRequests.get() }
                )
                if (!isThere) { // the page keeps what it gets, so no picture rather than that of another moment
                    call.resolve(JSObject())
                    return@synchronized
                }
                val tmpFile = File(context.cacheDir, "thumb-${UUID.randomUUID()}.jpg")
                try {
                    thumb.command("screenshot-to-file", tmpFile.absolutePath, "video")
                    if (tmpFile.exists() && tmpFile.length() > 0) {
                        val b64 = Base64.encodeToString(tmpFile.readBytes(), Base64.NO_WRAP)
                        call.resolve(JSObject().put("base64", b64))
                    } else {
                        call.resolve(JSObject())
                    }
                } finally {
                    try { tmpFile.delete() } catch (_: Exception) {}
                }
            } catch (_: Exception) {
                call.resolve(JSObject())
            }
            }
        }
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject())
        }
    }

    @PluginMethod
    fun enterPiP(call: PluginCall) {
        val w = (call.getInt("width", 16) ?: 16).coerceAtLeast(1)
        val h = (call.getInt("height", 9) ?: 9).coerceAtLeast(1)
        val act = activity
        if (act == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve(JSObject().put("entered", false))
            return
        }
        mainHandler.post {
            if (destroyed) {
                call.resolve(JSObject().put("ok", false).put("code", "destroyed").put("error", "Player destroyed"))
                return@post
            }
            try {
                // Clamp aspect ratio within Android's allowed PiP range [0.418410, 2.390000].
                val ratio = w.toDouble() / h.toDouble()
                val rational = when {
                    ratio < 0.42 -> Rational(42, 100)
                    ratio > 2.38 -> Rational(238, 100)
                    else -> Rational(w, h)
                }
                val builder = PictureInPictureParams.Builder()
                    .setAspectRatio(rational)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    builder.setAutoEnterEnabled(autoPiPEnabled && isPlaying && !isTelevisionDevice())
                    builder.setSeamlessResizeEnabled(true)
                }
                val params = builder.build()
                val entered = act.enterPictureInPictureMode(params)
                call.resolve(JSObject().put("entered", entered))
            } catch (e: Exception) {
                Log.w(TAG, "enterPictureInPictureMode failed", e)
                call.resolve(JSObject().put("entered", false))
            }
        }
    }

    private fun updateAutoPiP(active: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val act = activity ?: return
        mainHandler.post {
            if (destroyed) return@post
            try {
                val shouldAutoEnter = autoPiPEnabled && active && viewportVisible && !isTelevisionDevice()
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .setAutoEnterEnabled(shouldAutoEnter)
                    .setSeamlessResizeEnabled(true)
                    .build()
                act.setPictureInPictureParams(params)
            } catch (_: Exception) {}
        }
    }

    /** Before Android 12 no window makes itself small when the viewer leaves the app: it has to be asked for at that moment. */
    private fun handleUserLeaveHint() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return
        if (destroyed || !autoPiPEnabled || !isPlaying || !viewportVisible || isTelevisionDevice()) return
        try {
            activity?.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build())
        } catch (e: Exception) {
            Log.w(TAG, "enterPictureInPictureMode failed", e)
        }
    }

    private fun handleActivityPause() {
        val act = activity
        val pip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && (act?.isInPictureInPictureMode == true)
        if (!pip && !cachedPaused) {
            runMpvAsync { it.setPropertyBoolean("pause", true) }
        }
    }

    override fun handleOnStart() {
        super.handleOnStart()
        leaving.onStart()
    }

    private fun handleActivityStop() {
        val act = activity
        leaving.onStop(Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && act?.isInPictureInPictureMode == true)
        pauseIfLeft()
    }

    private fun handleActivityResume() {
        // Playback intentionally remains paused until the user explicitly resumes.
    }

    private fun handlePiPChanged(inPiP: Boolean) {
        if (inPiP) {
            currentMode = "pip"
        } else {
            mainHandler.postDelayed({ pauseIfSmallWindowClosed() }, SMALL_WINDOW_SETTLE_MS)
        }
        if (inPiP && viewportVisible) {
            mainHandler.post {
                val sv = surfaceView ?: return@post
                setMiniOverlayVisible(false)
                miniHasUserPos = false
                miniContainer?.visibility = View.GONE
                val lp = (sv.layoutParams as? ViewGroup.MarginLayoutParams)
                    ?: ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                lp.width = ViewGroup.LayoutParams.MATCH_PARENT
                lp.height = ViewGroup.LayoutParams.MATCH_PARENT
                lp.leftMargin = 0
                lp.topMargin = 0
                sv.layoutParams = lp
                sv.visibility = View.VISIBLE
                setWebViewTransparent(true)
                if (fullSurface?.isValid == true) {
                    attachTargetSurface(fullSurface, sv.width, sv.height)
                }
            }
        }
    }

    /** Closed with its X, the small window leaves nothing on the screen to stop the video with. */
    private fun pauseIfSmallWindowClosed() {
        if (destroyed) return
        val isInSmallWindow = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity?.isInPictureInPictureMode == true
        val isScreenOn = (context.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isInteractive ?: true
        leaving.onSmallWindowOver(isInSmallWindow, isScreenOn)
        pauseIfLeft()
    }

    /** Also when it counts as paused: a start the page asked for a moment ago may not have been told of yet. */
    private fun pauseIfLeft() {
        if (leaving.isLeft) runMpvAsync { it.setPropertyBoolean("pause", true) }
    }

    // --- MPV.EventObserver callbacks (invoked on mpv event thread) ---

    override fun eventProperty(property: String) {}

    override fun eventProperty(property: String, value: Long) {
        emitProperty(property, value)
    }

    override fun eventProperty(property: String, value: Boolean) {
        if (property == "pause") {
            cachedPaused = value
            refreshPlaying()
            mainHandler.post {
                if (!destroyed) miniPlayPauseBtn?.setPausedState(value)
            }
        } else if (property == "mute") {
            cachedMute = value
        } else if (property == "eof-reached") {
            cachedEof = value
            refreshPlaying()
        }
        emitProperty(property, value)
    }

    override fun eventProperty(property: String, value: String) {
        emitProperty(property, value)
    }

    override fun eventProperty(property: String, value: Double) {
        if (property == "time-pos") {
            cachedTimePos = value
            val now = System.currentTimeMillis()
            if (now - lastTimeEmitMs < 200L) return
            lastTimeEmitMs = now
        } else if (property == "duration") {
            cachedDuration = value
        }
        if (property == "container-fps" && value in 15.0..120.0) {
            detectedVideoFps = value
            mainHandler.post { applySurfaceFrameRate(attachedSurface) }
        }
        emitProperty(property, value)
    }

    override fun eventProperty(property: String, value: MPVNode) {
        if (property == "track-list") {
            runMpvAsync { p ->
                if (refreshActiveAudio51(p, trackListNode = value) && audioDialogueBoost) {
                    rebuildAudioFilterChain(p)
                }
            }
        } else if (property == "audio-params") {
            runMpvAsync { p ->
                if (refreshActiveAudio51(p, audioParamsNode = value) && audioDialogueBoost) {
                    rebuildAudioFilterChain(p)
                }
            }
            return
        }
        emitProperty(property, mpvNodeToJsonValue(value))
    }

    override fun event(eventId: Int, data: MPVNode) {
        val ev = JSObject()
        when (eventId) {
            MPV.mpvEvent.MPV_EVENT_START_FILE -> {
                isFileLoaded = false
                cachedEof = false
                refreshPlaying()
                ev.put("type", "start-file")
            }
            MPV.mpvEvent.MPV_EVENT_FILE_LOADED -> {
                isFileLoaded = true
                refreshPlaying()
                val player = mpv
                val vp = player?.getPropertyNode("video-params")
                val fps = player?.getPropertyDouble("container-fps") ?: player?.getPropertyDouble("estimated-vf-fps") ?: 0.0
                if (fps in 15.0..120.0) {
                    detectedVideoFps = fps
                    mainHandler.post { applySurfaceFrameRate(attachedSurface) }
                }
                ev.put("type", "file-loaded")
                val loadedPath = player?.getPropertyString("path") ?: ""
                if (loadedPath.isNotEmpty()) {
                    val reported = if (loadedPath == lastLoadedCanonicalTarget && lastLoadedRawTarget.isNotEmpty()) lastLoadedRawTarget else loadedPath
                    ev.put("path", reported)
                }
                ev.put("duration", player?.getPropertyDouble("duration") ?: 0.0)
                ev.put("videoWidth", vp?.get("dw")?.asInt() ?: vp?.get("w")?.asInt() ?: 0)
                ev.put("videoHeight", vp?.get("dh")?.asInt() ?: vp?.get("h")?.asInt() ?: 0)
                val trackListNode = player?.getPropertyNode("track-list")
                ev.put("trackList", mpvNodeToJsonValue(trackListNode) ?: JSArray())
                ev.put("chapterList", mpvNodeToJsonValue(player?.getPropertyNode("chapter-list")) ?: JSArray())
                runMpvAsync { p ->
                    if (refreshActiveAudio51(p, trackListNode = trackListNode) && audioDialogueBoost) {
                        rebuildAudioFilterChain(p)
                    }
                }
            }
            MPV.mpvEvent.MPV_EVENT_PLAYBACK_RESTART -> {
                ev.put("type", "playback-restart")
                mpv?.getPropertyDouble("time-pos")?.let { ev.put("timePos", it) }
            }
            MPV.mpvEvent.MPV_EVENT_END_FILE -> {
                isFileLoaded = false
                refreshPlaying()
                if (activeAudioIs51) {
                    activeAudioIs51 = false
                    runMpvAsync { p ->
                        if (audioDialogueBoost) rebuildAudioFilterChain(p)
                    }
                }
                ev.put("type", "end-file")
                val reasonCode = data["reason"]?.asInt()?.toInt() ?: -1
                val reasonStr = when (reasonCode) {
                    0 -> "eof"
                    2 -> "stop"
                    3 -> "quit"
                    4 -> "error"
                    5 -> "redirect"
                    else -> data["reason"]?.asString() ?: "other"
                }
                ev.put("reason", reasonStr)
                val errCode = data["error"]?.asInt()?.toInt() ?: 0
                if (errCode < 0) {
                    ev.put("error", mpv?.errorString(errCode) ?: "Playback error ($errCode)")
                }
            }
            else -> return
        }
        notifyListeners("mpvEvent", ev)
    }

    private fun emitProperty(name: String, value: Any?) {
        val ev = JSObject()
        ev.put("type", "property-change")
        ev.put("name", name)
        ev.put("value", value)
        notifyListeners("mpvEvent", ev)
    }

    private fun mpvNodeToJsonValue(node: MPVNode?): Any? {
        return when (node) {
            null, is MPVNode.None -> null
            is MPVNode.StringNode -> node.value
            is MPVNode.BooleanNode -> node.value
            is MPVNode.IntNode -> node.value
            is MPVNode.DoubleNode -> node.value
            is MPVNode.ByteArrayNode -> Base64.encodeToString(node.value, Base64.NO_WRAP)
            is MPVNode.ArrayNode -> JSArray().apply {
                for (item in node.value) put(mpvNodeToJsonValue(item))
            }
            is MPVNode.MapNode -> JSObject().apply {
                for ((k, v) in node.value) put(k, mpvNodeToJsonValue(v))
            }
        }
    }

    private fun shaderRootDir(): File = File(context.filesDir, "shaders").apply { mkdirs() }
    private fun shaderBuiltinDir(): File = File(shaderRootDir(), "builtin").apply { mkdirs() }
    private fun shaderAnime4kDir(): File = File(shaderRootDir(), "anime4k").apply { mkdirs() }
    private fun shaderCustomDir(): File = File(shaderRootDir(), "custom").apply { mkdirs() }

    @Volatile
    private var bundledAnime4kSynced = false

    private fun ensureBundledAnime4K() {
        val a4kDir = shaderAnime4kDir()
        if (bundledAnime4kSynced &&
            File(a4kDir, "Anime4K_Clamp_Highlights.glsl").exists() &&
            File(a4kDir, "Anime4K_Restore_CNN_M.glsl").exists() &&
            File(a4kDir, "Anime4K_Upscale_CNN_x2_M.glsl").exists()
        ) return
        try {
            val assetList = context.assets.list("shaders/anime4k") ?: return
            if (assetList.isEmpty()) return
            for (name in assetList) {
                val safe = sanitizeShaderName(name)
                if (safe.isEmpty()) continue
                val dest = File(a4kDir, safe)
                if (!dest.exists()) {
                    context.assets.open("shaders/anime4k/$name").use { input ->
                        dest.outputStream().use { output -> input.copyTo(output) }
                    }
                }
            }
            bundledAnime4kSynced = true
        } catch (_: Exception) {}
    }

    private fun sanitizeShaderName(raw: String?): String {
        val base = File(raw ?: "").name.replace(Regex("[^\\w.\\-() ]+"), "_").trim()
        if (base.isEmpty() || base == "." || base == "..") return ""
        val lower = base.lowercase()
        if (!lower.endsWith(".glsl") && !lower.endsWith(".hook")) return ""
        return base.take(120)
    }

    private fun ensureBuiltinShaderFile(name: String): File? {
        val src = when (name) {
            "shiro-anime-fast.glsl" -> BUILTIN_FAST_GLSL
            "shiro-anime-hq.glsl" -> BUILTIN_HQ_GLSL
            else -> return null
        }
        return try {
            val file = File(shaderBuiltinDir(), name)
            val existing = if (file.exists()) {
                try { file.readText(Charsets.UTF_8) } catch (_: Exception) { "" }
            } else ""
            if (existing != src) file.writeText(src, Charsets.UTF_8)
            file
        } catch (_: Exception) {
            null
        }
    }

    private fun parseGlslDesc(content: String): String {
        val m = Regex("^\\s*//!DESC\\s+(.+?)\\s*$", RegexOption.MULTILINE).find(content)
        return m?.groupValues?.getOrNull(1)?.trim()?.take(120) ?: ""
    }

    private fun isValidGlsl(content: String): Boolean {
        val trimmed = content.trim()
        if (trimmed.length < 16 || trimmed.length > MAX_SHADER_BYTES || trimmed.indexOf('\u0000') >= 0) return false
        return trimmed.contains("//!HOOK") || Regex("\\bvec4\\s+hook\\s*\\(").containsMatchIn(trimmed)
    }

    private fun buildShaderInventory(): JSObject {
        if (!drawsStraightToScreen()) ensureBundledAnime4K()
        val a4kDir = shaderAnime4kDir()
        val customDir = shaderCustomDir()
        val a4kList = (a4kDir.listFiles() ?: emptyArray())
            .filter { it.isFile && (it.name.endsWith(".glsl", true) || it.name.endsWith(".hook", true)) }
            .map { it.name }
            .sorted()
        val a4kInstalled = a4kList.contains("Anime4K_Clamp_Highlights.glsl") &&
            a4kList.contains("Anime4K_Restore_CNN_M.glsl") &&
            a4kList.contains("Anime4K_Upscale_CNN_x2_M.glsl")

        val customArr = JSArray()
        (customDir.listFiles() ?: emptyArray())
            .filter { it.isFile && (it.name.endsWith(".glsl", true) || it.name.endsWith(".hook", true)) }
            .sortedBy { it.name }
            .forEach { f ->
                val head = try { f.readText(Charsets.UTF_8).take(2048) } catch (_: Exception) { "" }
                customArr.put(
                    JSObject()
                        .put("name", f.name)
                        .put("size", f.length())
                        .put("desc", parseGlslDesc(head))
                )
            }

        val a4kArr = JSArray()
        for (n in a4kList) a4kArr.put(n)

        return JSObject()
            .put("ok", true)
            .put("supported", !drawsStraightToScreen())
            .put("autoPip", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) // small windows came with Android 8
            .put("shaderDir", shaderRootDir().absolutePath)
            .put("anime4kInstalled", a4kInstalled)
            .put("anime4kCount", a4kList.size)
            .put("anime4kVersion", "4.0.1")
            .put("anime4kFiles", a4kArr)
            .put("customShaders", customArr)
    }

    private fun applyAndroidShaderPreset(player: MPV, raw: Any?) {
        val obj = raw as? org.json.JSONObject
        val preset = obj?.optString("preset", "off") ?: raw?.toString() ?: "off"
        val sharpen = obj?.optDouble("sharpen", if (preset == "sharpen") 0.35 else 0.0) ?: (if (preset == "sharpen") 0.35 else 0.0)

        val resolvedPaths = mutableListOf<String>()
        if (obj != null) {
            val builtinArr = obj.optJSONArray("builtinFiles")
            if (builtinArr != null) {
                for (i in 0 until builtinArr.length()) {
                    val f = ensureBuiltinShaderFile(builtinArr.optString(i, ""))
                    if (f != null && f.exists()) resolvedPaths.add(f.absolutePath)
                }
            }
            val a4kArr = obj.optJSONArray("anime4kFiles")
            if (a4kArr != null && a4kArr.length() > 0) {
                if (isLowMemoryOr32BitTv()) {
                    // Multi-pass Anime4K CNN shaders exhaust GPU memory on 32-bit TV chips; fall back safely to Light Sharpen.
                    ensureBuiltinShaderFile("shiro-anime-fast.glsl")?.let { resolvedPaths.add(it.absolutePath) }
                } else {
                    ensureBundledAnime4K()
                    val a4kDir = shaderAnime4kDir()
                    val found = mutableListOf<String>()
                    for (i in 0 until a4kArr.length()) {
                        val safe = sanitizeShaderName(a4kArr.optString(i, ""))
                        if (safe.isNotEmpty()) {
                            val f = File(a4kDir, safe)
                            if (f.exists()) found.add(f.absolutePath)
                        }
                    }
                    if (found.size == a4kArr.length()) {
                        resolvedPaths.addAll(found)
                    } else {
                        ensureBuiltinShaderFile("shiro-anime-fast.glsl")?.let { resolvedPaths.add(it.absolutePath) }
                    }
                }
            }
            val customArr = obj.optJSONArray("customShaders")
            if (preset == "custom" && customArr != null) {
                val customDir = shaderCustomDir()
                val a4kDir = shaderAnime4kDir()
                for (i in 0 until customArr.length()) {
                    val safe = sanitizeShaderName(customArr.optString(i, ""))
                    if (safe.isEmpty()) continue
                    val cf = File(customDir, safe)
                    if (cf.exists()) resolvedPaths.add(cf.absolutePath)
                    else {
                        val af = File(a4kDir, safe)
                        if (af.exists()) resolvedPaths.add(af.absolutePath)
                    }
                }
            }
        } else if (preset == "light-sharpen" || preset == "anime4k-fast" || preset == "sharpen") {
            ensureBuiltinShaderFile("shiro-anime-fast.glsl")?.let { resolvedPaths.add(it.absolutePath) }
        } else if (preset == "anime4k-hq") {
            ensureBuiltinShaderFile("shiro-anime-hq.glsl")?.let { resolvedPaths.add(it.absolutePath) }
        }

        player.setPropertyDouble("sharpen", sharpen)
        if (resolvedPaths.isNotEmpty()) {
            player.command("change-list", "glsl-shaders", "set", resolvedPaths.joinToString(":"))
        } else {
            player.command("change-list", "glsl-shaders", "clr", "")
        }
    }

    private fun runOnShaderExecutor(call: PluginCall, task: () -> Unit) {
        try {
            shaderExecutor.execute(task)
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject().put("ok", false).put("error", "Player shutting down"))
        }
    }

    @PluginMethod
    fun listShaders(call: PluginCall) {
        runOnShaderExecutor(call) {
            call.resolve(buildShaderInventory())
        }
    }

    @PluginMethod
    fun importShaderContent(call: PluginCall) {
        val safe = sanitizeShaderName(call.getString("name", ""))
        val content = call.getString("content", "") ?: ""
        runOnShaderExecutor(call) {
            if (safe.isEmpty() || !isValidGlsl(content)) {
                call.resolve(
                    buildShaderInventory()
                        .put("ok", false)
                        .put("error", "File is not a valid mpv .glsl shader")
                )
                return@runOnShaderExecutor
            }
            try {
                File(shaderCustomDir(), safe).writeText(content, Charsets.UTF_8)
                call.resolve(buildShaderInventory().put("importedName", safe))
            } catch (e: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "Failed to save shader"))
            }
        }
    }

    private fun subtitleFontsDir(): File = File(context.filesDir, "fonts").apply { mkdirs() }

    @Volatile
    private var bundledFontsSynced = false

    @Volatile
    private var cachedBundledFontNames: Set<String>? = null

    private fun bundledSubtitleFontNames(): Set<String> {
        cachedBundledFontNames?.let { return it }
        val names = try {
            (context.assets.list("public/subtitle-fonts") ?: emptyArray())
                .map { sanitizeFontName(it).lowercase() }
                .filter { it.isNotEmpty() }
                .toSet()
        } catch (_: Exception) {
            emptySet()
        }
        cachedBundledFontNames = names
        return names
    }

    private fun ensureBundledSubtitleFonts(fontsDir: File = subtitleFontsDir()) {
        if (bundledFontsSynced && File(fontsDir, "Roboto-Medium.ttf").exists()) return
        try {
            val assetList = context.assets.list("public/subtitle-fonts") ?: return
            if (assetList.isEmpty()) return
            for (name in assetList) {
                val safe = sanitizeFontName(name)
                if (safe.isEmpty()) continue
                val dest = File(fontsDir, safe)
                if (!dest.exists() || dest.length() == 0L) {
                    context.assets.open("public/subtitle-fonts/$name").use { input ->
                        dest.outputStream().use { output -> input.copyTo(output) }
                    }
                }
            }
            bundledFontsSynced = true
        } catch (e: Exception) {
            Log.w(TAG, "Bundled subtitle fonts sync failed", e)
        }
    }

    private fun sanitizeFontName(raw: String?): String {
        val base = File(raw ?: "").name.replace(Regex("[^\\w.\\-() ]+"), "_").trim()
        if (base.isEmpty() || base == "." || base == "..") return ""
        val lower = base.lowercase()
        if (!lower.endsWith(".ttf") && !lower.endsWith(".otf") && !lower.endsWith(".ttc")) return ""
        return base.take(120)
    }

    private fun buildFontInventory(): JSObject {
        val arr = JSArray()
        val bundled = bundledSubtitleFontNames()
        (subtitleFontsDir().listFiles() ?: emptyArray())
            .filter {
                it.isFile &&
                    (it.name.endsWith(".ttf", true) || it.name.endsWith(".otf", true) || it.name.endsWith(".ttc", true)) &&
                    it.name.lowercase() !in bundled
            }
            .sortedBy { it.name }
            .forEach { f ->
                arr.put(
                    JSObject()
                        .put("name", f.name)
                        .put("family", SubtitleFontName.familyOf(f))
                        .put("size", f.length())
                )
            }
        return JSObject().put("ok", true).put("fonts", arr)
    }

    @PluginMethod
    fun getSubtitleText(call: PluginCall) {
        try {
            mpvExecutor.execute {
                var primary = ""
                var secondary = ""
                try {
                    synchronized(mpvLock) {
                        val player = if (destroyed) null else mpv
                        if (player != null) {
                            primary = try { player.getPropertyString("sub-text")?.trim() ?: "" } catch (_: Exception) { "" }
                            secondary = try { player.getPropertyString("secondary-sub-text")?.trim() ?: "" } catch (_: Exception) { "" }
                        }
                    }
                } catch (_: Throwable) {
                    // ignore native read failure during teardown
                } finally {
                    call.resolve(JSObject().put("primary", primary).put("secondary", secondary))
                }
            }
        } catch (_: Exception) {
            call.resolve(JSObject().put("primary", "").put("secondary", ""))
        }
    }

    @PluginMethod
    fun listSubtitleFonts(call: PluginCall) {
        runOnShaderExecutor(call) {
            call.resolve(buildFontInventory())
        }
    }

    @PluginMethod
    fun importSubtitleFont(call: PluginCall) {
        val safe = sanitizeFontName(call.getString("name", ""))
        val base64 = call.getString("base64", "") ?: ""
        runOnShaderExecutor(call) {
            if (safe.isEmpty() || base64.isEmpty()) {
                call.resolve(buildFontInventory().put("ok", false).put("error", "Select a .ttf, .otf, or .ttc font file"))
                return@runOnShaderExecutor
            }
            try {
                val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                if (bytes.isEmpty() || bytes.size > 24 * 1024 * 1024) {
                    call.resolve(buildFontInventory().put("ok", false).put("error", "Font file is empty or larger than 24 MB"))
                    return@runOnShaderExecutor
                }
                if (safe.lowercase() in bundledSubtitleFontNames()) {
                    call.resolve(buildFontInventory().put("ok", false).put("error", "This font is already built into Shiro"))
                    return@runOnShaderExecutor
                }
                val file = File(subtitleFontsDir(), safe)
                file.writeBytes(bytes)
                call.resolve(buildFontInventory().put("importedName", safe).put("family", SubtitleFontName.familyOf(file)))
            } catch (e: Exception) {
                call.resolve(buildFontInventory().put("ok", false).put("error", e.message ?: "Could not import font"))
            }
        }
    }

    @PluginMethod
    fun deleteSubtitleFont(call: PluginCall) {
        val safe = sanitizeFontName(call.getString("name", ""))
        runOnShaderExecutor(call) {
            if (safe.isNotEmpty() && safe.lowercase() !in bundledSubtitleFontNames()) {
                try { File(subtitleFontsDir(), safe).delete() } catch (_: Exception) {}
            }
            call.resolve(buildFontInventory())
        }
    }

    @PluginMethod
    fun deleteCustomShader(call: PluginCall) {
        val safe = sanitizeShaderName(call.getString("name", ""))
        runOnShaderExecutor(call) {
            if (safe.isNotEmpty()) {
                try { File(shaderCustomDir(), safe).delete() } catch (_: Exception) {}
            }
            call.resolve(buildShaderInventory())
        }
    }

    private fun probeHardwareHevc10Bit1080p(): Boolean {
        return try {
            val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            val main10Profiles = setOf(
                MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10,
                MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10,
                MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10Plus
            )
            for (info in list.codecInfos) {
                if (info.isEncoder) continue
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && info.isSoftwareOnly) continue
                if (isSoftwareCodecName(info.name)) continue
                val supportsHevc = info.supportedTypes.any { it.equals(MediaFormat.MIMETYPE_VIDEO_HEVC, ignoreCase = true) }
                if (!supportsHevc) continue
                val caps = try { info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_HEVC) } catch (_: Exception) { null } ?: continue
                val hasMain10 = caps.profileLevels?.any { it.profile in main10Profiles } == true
                if (!hasMain10) continue
                val videoCaps = caps.videoCapabilities
                if (videoCaps == null || videoCaps.areSizeAndRateSupported(1920, 1080, 24.0)) {
                    return true
                }
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    @PluginMethod
    fun runTvBenchmark(call: PluginCall) {
        if (destroyed) {
            call.resolve(JSObject().put("ok", false).put("error", "destroyed"))
            return
        }
        try {
            ioExecutor.execute {
                if (destroyed) {
                    call.resolve(JSObject().put("ok", false).put("error", "destroyed"))
                    return@execute
                }
                try {
                    val isTv = isTelevisionDevice()
                    val is64 = Process.is64Bit()
                    val straight = drawsStraightToScreen(isTv, is64)
                    val cores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)
                    val hwHevc10Bit = probeHardwareHevc10Bit1080p()
                    val (rawFps, elapsedMs) = runSoftware10BitFrameBenchmark(threads = cores.coerceIn(1, 4))
                    val estimatedFps = Math.round(rawFps * 10.0) / 10.0
                    val verdict = evaluateTvBenchmark(isTv, is64, straight, hwHevc10Bit, estimatedFps)
                    val effectiveHwHevc10Bit = hwHevc10Bit && !straight
                    val fingerprint = "${Build.MODEL ?: "tv"}|${Build.VERSION.SDK_INT}|${if (is64) "64" else "32"}|v$TV_BENCHMARK_VERSION"
                    Log.i(TAG, "TV benchmark: fps=$estimatedFps elapsed=${elapsedMs}ms cores=$cores is64=$is64 straight=$straight hwHevc10=$hwHevc10Bit recommendTvFriendly=${verdict.recommendTvFriendly} tier=${verdict.tier}")
                    call.resolve(
                        JSObject()
                            .put("ok", true)
                            .put("version", TV_BENCHMARK_VERSION)
                            .put("isTv", isTv)
                            .put("is64Bit", is64)
                            .put("drawsStraightToScreen", straight)
                            .put("hwHevc10Bit", hwHevc10Bit)
                            .put("effectiveHwHevc10Bit", effectiveHwHevc10Bit)
                            .put("cpuCores", cores)
                            .put("estimatedFps", estimatedFps)
                            .put("elapsedMs", elapsedMs)
                            .put("recommendTvFriendly", verdict.recommendTvFriendly)
                            .put("tier", verdict.tier)
                            .put("reason", verdict.reason)
                            .put("fingerprint", fingerprint)
                    )
                } catch (e: Exception) {
                    Log.w(TAG, "TV benchmark failed: ${e.message}")
                    call.resolve(JSObject().put("ok", false).put("error", e.message ?: "benchmark failed"))
                }
            }
        } catch (_: RejectedExecutionException) {
            call.resolve(JSObject().put("ok", false).put("error", "executor busy"))
        }
    }

    private fun refreshActiveAudio51(
        player: MPV,
        trackListNode: MPVNode? = null,
        audioParamsNode: MPVNode? = null
    ): Boolean {
        val tracks = trackListNode ?: try { player.getPropertyNode("track-list") } catch (_: Exception) { null }
        val params = audioParamsNode ?: try { player.getPropertyNode("audio-params") } catch (_: Exception) { null }
        val next = isActiveAudioTrack51(tracks, params)
        val changed = next != activeAudioIs51
        activeAudioIs51 = next
        return changed
    }

    private fun rebuildAudioFilterChain(player: MPV) {
        for (label in listOf("@shiro_eq", "@shiro_dialogue", "@shiro_norm", "@shiro_limiter")) {
            try { player.command("af", "remove", label) } catch (_: Exception) {}
        }
        var hasBoost = false
        when (audioEqPreset) {
            "vocal" -> {
                player.command("af", "add", "@shiro_eq:lavfi=[equalizer=f=250:width_type=o:width=1.5:g=-2,equalizer=f=1800:width_type=o:width=1.5:g=3.5,equalizer=f=3500:width_type=o:width=1.5:g=3]")
                hasBoost = true
            }
            "bass" -> {
                player.command("af", "add", "@shiro_eq:lavfi=[equalizer=f=80:width_type=o:width=1.4:g=5,equalizer=f=180:width_type=o:width=1.2:g=3]")
                hasBoost = true
            }
            "cinema" -> {
                player.command("af", "add", "@shiro_eq:lavfi=[equalizer=f=70:width_type=o:width=1.4:g=4,equalizer=f=1000:width_type=o:width=1.2:g=-1.5,equalizer=f=6000:width_type=o:width=1.5:g=3]")
                hasBoost = true
            }
            "soft" -> {
                player.command("af", "add", "@shiro_eq:lavfi=[equalizer=f=80:width_type=o:width=1.4:g=-3,equalizer=f=6000:width_type=o:width=1.5:g=-3.5]")
            }
        }
        if (audioDialogueBoost && activeAudioIs51) {
            player.command("af", "add", "@shiro_dialogue:lavfi=[equalizer=f=1500:width_type=o:width=2:g=3,equalizer=f=3000:width_type=o:width=1.5:g=2.5]")
            hasBoost = true
        }
        when (audioNormMode) {
            "balanced" -> player.command("af", "add", "@shiro_norm:lavfi=[dynaudnorm=f=250:g=31:p=0.80:m=3:s=5]")
            "night" -> player.command("af", "add", "@shiro_norm:lavfi=[acompressor=threshold=0.1:ratio=4:attack=10:release=250:makeup=2,dynaudnorm=f=150:g=15:p=0.60:m=5:s=12]")
        }
        if (hasBoost) {
            try { player.command("af", "add", "@shiro_limiter:lavfi=[alimiter=limit=0.95:attack=5:release=50]") } catch (_: Exception) {}
        }
    }

    override fun handleOnDestroy() {
        destroyed = true
        mainHandler.removeCallbacksAndMessages(null)
        abandonAudioFocus()
        updateScreenWakeLock(false)
        thumbExecutor.shutdownNow()
        headExecutor.shutdownNow()
        shaderExecutor.shutdownNow()
        ioExecutor.shutdownNow()
        mpvCmdThread.quitSafely()
        try { thumbExecutor.awaitTermination(1500, java.util.concurrent.TimeUnit.MILLISECONDS) } catch (_: InterruptedException) {}
        try { mpvCmdThread.join(1500) } catch (_: InterruptedException) {}
        cleanupTempSubs()
        synchronized(thumbLock) {
            try { thumbMpv?.removeObserver(thumbObserver) } catch (_: Exception) {}
            try { thumbMpv?.close() } catch (_: Exception) {}
            thumbMpv = null
        }
        detachActiveSurface()
        synchronized(mpvLock) {
            mpv?.removeObserver(this)
            try { mpv?.close() } catch (_: Exception) {}
            mpv = null
        }
        surfaceView?.holder?.removeCallback(fullSurfaceCallback)
        miniTextureView?.surfaceTextureListener = null
        miniSurface?.release()
        miniSurface = null
        if (instance.get() === this) instance.clear()
        super.handleOnDestroy()
    }
}
