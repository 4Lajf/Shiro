package watch.shiro.plugin;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "FileManager")
public class FileManager extends Plugin {

  @PluginMethod
  public void requestAllFilesAccess(PluginCall call) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      if (!Environment.isExternalStorageManager()) {
        try {
          Activity activity = getActivity();
          if (activity == null) {
            call.reject("Activity unavailable");
            return;
          }
          Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
          intent.setData(Uri.parse("package:" + activity.getPackageName()));
          try {
            activity.startActivity(intent);
          } catch (android.content.ActivityNotFoundException fallbackNeeded) {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
          }
        } catch (Exception error) {
          call.reject("Unable to open All Files Access settings", error);
          return;
        }
      }
    }
    call.resolve();
  }

  @PluginMethod
  public void hasAllFilesAccess(PluginCall call) {
    JSObject result = new JSObject();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      result.put("granted", Environment.isExternalStorageManager());
    } else {
      result.put("granted", true);
    }
    call.resolve(result);
  }

  /** Tried for real: what Android allows in a folder differs by version, maker and memory card, and no permission tells it. */
  static boolean canWriteTo(File folder) {
    File probe = new File(folder, ".shiro-" + UUID.randomUUID());
    try (FileOutputStream out = new FileOutputStream(probe)) {
      out.write(1);
    } catch (IOException | SecurityException refused) {
      return false;
    } finally {
      probe.delete();
    }
    return true;
  }

  @PluginMethod
  public void canWriteFolder(PluginCall call) {
    String path = call.getString("path", "");
    JSObject result = new JSObject();
    result.put("writable", path != null && path.startsWith("/") && canWriteTo(new File(path)));
    call.resolve(result);
  }

  @PluginMethod
  public void pickFolder(PluginCall call) {
    try {
      startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "handleFolderPickerResult");
    } catch (Exception error) {
      call.reject("Unable to open folder picker", error);
    }
  }

  @ActivityCallback
  private void handleFolderPickerResult(PluginCall call, ActivityResult result) {
    if (call == null) return;
    if (result != null && result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
      Uri uri = result.getData().getData();
      DocumentFile documentFile = uri != null ? DocumentFile.fromTreeUri(getContext(), uri) : null;
      if (documentFile != null && documentFile.isDirectory()) {
        JSObject obj = new JSObject();
        obj.put("path", uri.toString());
        call.resolve(obj);
      } else {
        call.reject("Selected path is not a valid directory");
      }
    } else {
      call.reject("Folder selection was cancelled or an error occurred");
    }
  }

  /**
   * Computes exact byte size and SHA-512 hex digest of the APK downloaded by ApkUpdater
   * inside app-private filesDir/update/ so the JS updater gate can verify its Ed25519 .sig note
   * before invoking ApkUpdater.install().
   */
  @PluginMethod
  public void hashDownloadedUpdate(PluginCall call) {
    new Thread(() -> {
      try {
        File updateDir = new File(getContext().getFilesDir(), "update");
        File target = findLatestApk(updateDir);
        if (target == null || !target.isFile()) {
          call.resolve(new JSObject().put("ok", false).put("error", "No downloaded update APK found"));
          return;
        }
        MessageDigest md = MessageDigest.getInstance("SHA-512");
        long size = 0L;
        byte[] buf = new byte[65536];
        try (FileInputStream fis = new FileInputStream(target)) {
          int n;
          while ((n = fis.read(buf)) != -1) {
            size += n;
            md.update(buf, 0, n);
          }
        }
        byte[] digest = md.digest();
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
          hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        call.resolve(new JSObject()
            .put("ok", true)
            .put("name", target.getName())
            .put("size", size)
            .put("sha512", hex.toString()));
      } catch (Exception e) {
        call.resolve(new JSObject()
            .put("ok", false)
            .put("error", e.getMessage() != null ? e.getMessage() : "Failed to hash downloaded update"));
      }
    }, "shiro-update-hash").start();
  }

  private static File findLatestApk(File dir) {
    if (dir == null || !dir.isDirectory()) return null;
    File[] children = dir.listFiles();
    if (children == null) return null;
    File best = null;
    for (File f : children) {
      if (f == null) continue;
      File candidate = f.isDirectory() ? findLatestApk(f) : (f.getName().toLowerCase(Locale.ROOT).endsWith(".apk") ? f : null);
      if (candidate != null && (best == null || candidate.lastModified() >= best.lastModified())) {
        best = candidate;
      }
    }
    return best;
  }
}
