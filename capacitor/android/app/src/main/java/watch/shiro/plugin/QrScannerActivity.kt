package watch.shiro.plugin

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.drawable.GradientDrawable
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight, zero-Play-Services Android QR scanner activity using Camera2 + ZXing core.
 * Returns decoded text via Intent extra `EXTRA_CONTENT`.
 */
class QrScannerActivity : Activity(), SurfaceHolder.Callback {

    companion object {
        const val EXTRA_CONTENT = "qr_content"
    }

    private lateinit var surfaceView: SurfaceView
    @Volatile private var surfaceReady = false
    @Volatile private var resumed = false
    @Volatile private var openingCamera = false
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var bgThread: HandlerThread? = null
    private var bgHandler: Handler? = null
    private val decoded = AtomicBoolean(false)
    private val qrReader = QRCodeReader()
    private val decodeHints = mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        DecodeHintType.TRY_HARDER to true
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        surfaceView = SurfaceView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        surfaceView.holder.addCallback(this)
        root.addView(surfaceView)

        val density = resources.displayMetrics.density
        val boxPx = (240 * density).toInt()
        val reticle = View(this).apply {
            background = GradientDrawable().apply {
                setColor(Color.TRANSPARENT)
                setStroke((3 * density).toInt(), Color.parseColor("#4F8CFF"))
                cornerRadius = 16 * density
            }
            layoutParams = FrameLayout.LayoutParams(boxPx, boxPx, android.view.Gravity.CENTER)
        }
        root.addView(reticle)

        val label = TextView(this).apply {
            text = "Point at the QR code in Shiro PC Settings"
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = android.view.Gravity.CENTER
            setPadding((16 * density).toInt(), (48 * density).toInt(), (16 * density).toInt(), 0)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                android.view.Gravity.TOP
            )
        }
        root.addView(label)

        val cancelBtn = Button(this).apply {
            text = "Cancel"
            setTextColor(Color.WHITE)
            val isAmoled = MpvPlayer.loadSavedPreset(this@QrScannerActivity) == "default-amoled"
            setBackgroundColor(Color.parseColor(if (isAmoled) "#AA000000" else "#AA17191C"))
            setOnClickListener {
                setResult(RESULT_CANCELED)
                finish()
            }
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                android.view.Gravity.BOTTOM or android.view.Gravity.CENTER_HORIZONTAL
            ).apply {
                bottomMargin = (40 * density).toInt()
            }
        }
        root.addView(cancelBtn)

        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        startBackgroundThread()
        if (surfaceReady && cameraDevice == null && ::surfaceView.isInitialized && surfaceView.holder.surface?.isValid == true) {
            openCamera()
        }
    }

    override fun onPause() {
        resumed = false
        closeCamera()
        stopBackgroundThread()
        super.onPause()
    }

    private fun startBackgroundThread() {
        if (bgThread != null) return
        bgThread = HandlerThread("ShiroQrCamera").also { it.start() }
        bgHandler = Handler(bgThread!!.looper)
    }

    private fun stopBackgroundThread() {
        bgThread?.quitSafely()
        try {
            bgThread?.join(500)
        } catch (_: InterruptedException) {}
        bgThread = null
        bgHandler = null
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        surfaceReady = true
        openCamera()
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        surfaceReady = false
        closeCamera()
    }

    @SuppressLint("MissingPermission")
    private fun openCamera() {
        if (openingCamera || cameraDevice != null || !resumed || !surfaceReady) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            setResult(RESULT_CANCELED)
            finish()
            return
        }
        openingCamera = true
        try {
            val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
            var cameraId: String? = null
            for (id in manager.cameraIdList) {
                val chars = manager.getCameraCharacteristics(id)
                val facing = chars.get(CameraCharacteristics.LENS_FACING)
                if (facing == CameraCharacteristics.LENS_FACING_BACK) {
                    cameraId = id
                    break
                }
            }
            if (cameraId == null && manager.cameraIdList.isNotEmpty()) {
                cameraId = manager.cameraIdList[0]
            }
            if (cameraId == null) {
                openingCamera = false
                setResult(RESULT_CANCELED)
                finish()
                return
            }

            val chars = manager.getCameraCharacteristics(cameraId)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val sizes = map?.getOutputSizes(ImageFormat.YUV_420_888) ?: arrayOf(Size(640, 480))
            val chosen = sizes.minByOrNull { kotlin.math.abs(it.width - 960) + kotlin.math.abs(it.height - 720) }
                ?: Size(640, 480)

            try { imageReader?.close() } catch (_: Exception) {}
            imageReader = ImageReader.newInstance(chosen.width, chosen.height, ImageFormat.YUV_420_888, 2).apply {
                setOnImageAvailableListener({ reader ->
                    try {
                        val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                        try {
                            if (decoded.get()) return@setOnImageAvailableListener
                            val yPlane = img.planes[0]
                            val buf = yPlane.buffer
                            val rowStride = yPlane.rowStride
                            val w = img.width
                            val h = img.height
                            val data = ByteArray(w * h)
                            if (rowStride == w) {
                                buf.get(data, 0, data.size)
                            } else {
                                val row = ByteArray(rowStride)
                                for (r in 0 until h) {
                                    val len = minOf(rowStride, buf.remaining())
                                    buf.get(row, 0, len)
                                    System.arraycopy(row, 0, data, r * w, minOf(w, len))
                                }
                            }
                            val source = PlanarYUVLuminanceSource(data, w, h, 0, 0, w, h, false)
                            val bitmap = BinaryBitmap(HybridBinarizer(source))
                            try {
                                val result = qrReader.decode(bitmap, decodeHints)
                                val text = result?.text?.trim() ?: ""
                                if (text.isNotEmpty() && decoded.compareAndSet(false, true)) {
                                    runOnUiThread {
                                        setResult(RESULT_OK, Intent().putExtra(EXTRA_CONTENT, text))
                                        finish()
                                    }
                                }
                            } catch (_: Exception) {
                                // No QR in this frame; continue scanning.
                            } finally {
                                qrReader.reset()
                            }
                        } finally {
                            try { img.close() } catch (_: Exception) {}
                        }
                    } catch (_: Throwable) {
                        // Guard background camera thread against IllegalStateException / race during close.
                    }
                }, bgHandler)
            }

            manager.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    runOnUiThread {
                        openingCamera = false
                        if (!resumed || !surfaceReady) {
                            try { camera.close() } catch (_: Exception) {}
                            return@runOnUiThread
                        }
                        cameraDevice = camera
                        startPreview(camera)
                    }
                }

                override fun onDisconnected(camera: CameraDevice) {
                    openingCamera = false
                    try { camera.close() } catch (_: Exception) {}
                    runOnUiThread {
                        if (cameraDevice === camera) cameraDevice = null
                    }
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    openingCamera = false
                    try { camera.close() } catch (_: Exception) {}
                    runOnUiThread {
                        if (cameraDevice === camera) cameraDevice = null
                        setResult(RESULT_CANCELED)
                        finish()
                    }
                }
            }, bgHandler)
        } catch (_: Exception) {
            openingCamera = false
            setResult(RESULT_CANCELED)
            finish()
        }
    }

    private fun startPreview(camera: CameraDevice) {
        try {
            if (!resumed || !surfaceReady) return
            val previewSurface = surfaceView.holder.surface
            if (previewSurface == null || !previewSurface.isValid) return
            val readerSurface = imageReader?.surface ?: return
            val builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(previewSurface)
                addTarget(readerSurface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            }
            @Suppress("DEPRECATION")
            camera.createCaptureSession(listOf(previewSurface, readerSurface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (!resumed || !surfaceReady || cameraDevice == null) {
                        try { session.close() } catch (_: Exception) {}
                        return
                    }
                    captureSession = session
                    try {
                        session.setRepeatingRequest(builder.build(), null, bgHandler)
                    } catch (_: Exception) {}
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    runOnUiThread {
                        setResult(RESULT_CANCELED)
                        finish()
                    }
                }
            }, bgHandler)
        } catch (_: Exception) {
            runOnUiThread {
                setResult(RESULT_CANCELED)
                finish()
            }
        }
    }

    private fun closeCamera() {
        openingCamera = false
        try { captureSession?.close() } catch (_: Exception) {}
        captureSession = null
        try { cameraDevice?.close() } catch (_: Exception) {}
        cameraDevice = null
        val readerToClose = imageReader
        imageReader = null
        if (readerToClose != null) {
            val h = bgHandler
            if (h != null && bgThread?.isAlive == true) {
                h.post {
                    try { readerToClose.close() } catch (_: Exception) {}
                }
            } else {
                try { readerToClose.close() } catch (_: Exception) {}
            }
        }
    }
}
