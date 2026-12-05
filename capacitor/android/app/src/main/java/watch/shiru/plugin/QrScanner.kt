package watch.shiru.plugin

import android.Manifest
import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Native Capacitor plugin for scanning Shiru PC pairing QR codes (`shiru://pair?...`) in-app.
 */
@CapacitorPlugin(
    name = "QrScanner",
    permissions = [
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera")
    ]
)
class QrScanner : Plugin() {

    @PluginMethod
    fun scan(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionCallback")
            return
        }
        launchScanner(call)
    }

    @PermissionCallback
    private fun cameraPermissionCallback(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchScanner(call)
        } else {
            val res = JSObject()
            res.put("cancelled", true)
            res.put("error", "Camera permission denied")
            call.resolve(res)
        }
    }

    private fun launchScanner(call: PluginCall) {
        val intent = Intent(context, QrScannerActivity::class.java)
        startActivityForResult(call, intent, "onScanResult")
    }

    @ActivityCallback
    private fun onScanResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val res = JSObject()
        if (result.resultCode == Activity.RESULT_OK) {
            val content = result.data?.getStringExtra(QrScannerActivity.EXTRA_CONTENT) ?: ""
            res.put("cancelled", content.isEmpty())
            res.put("content", content)
        } else {
            res.put("cancelled", true)
            res.put("content", "")
        }
        call.resolve(res)
    }
}
