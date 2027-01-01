package watch.shiro.plugin

/**
 * Tells a video that should run but stands still. Android can drop the sound of an app that had none to give for a few
 * seconds (Bluetooth on a slow TV); libmpv's OpenSL ES output is then never asked for more, and the picture, which
 * follows the sound, stands still with it. Pausing and skipping do not end that, only opening the sound output again does.
 * AudioTrack and AAudio stop the same way on such a TV (Xiaomi, Android 11), so another output does not prevent it.
 * `cpp/sound_restart.c` does; this is for what it does not cover.
 *
 * Counted in checks, not in time: after the whole app was held up, the first check proves nothing yet.
 */
class StuckSound {
    private var lastPosition = Double.NaN
    private var stillChecks = 0
    private var checksBeforeRestart = FIRST_CHECKS

    fun reset() {
        lastPosition = Double.NaN
        stillChecks = 0
        checksBeforeRestart = FIRST_CHECKS
    }

    /** Called every `CHECK_MS` while the video should run. True: open the sound output again. */
    fun isStuck(position: Double): Boolean {
        if (position != lastPosition) {
            reset()
            lastPosition = position
            return false
        }
        stillChecks += 1
        if (stillChecks < checksBeforeRestart) return false
        stillChecks = 0
        checksBeforeRestart = minOf(checksBeforeRestart * 2, MOST_CHECKS)
        return true
    }

    companion object {
        const val CHECK_MS = 500L
        private const val FIRST_CHECKS = 4
        private const val MOST_CHECKS = 48

        /** Standing still for want of data, or during a skip, is not the sound's doing. */
        @JvmStatic
        fun isSoundToBlame(isWaitingForData: Boolean, isSeeking: Boolean, secondsReady: Double, isAllRead: Boolean): Boolean =
            !isWaitingForData && !isSeeking && (isAllRead || secondsReady >= 1.0)
    }
}
