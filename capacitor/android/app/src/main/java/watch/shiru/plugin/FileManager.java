package watch.shiru.plugin;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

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

  @PluginMethod
  public void pickFolder(PluginCall call) {
    try {
      startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "handleFolderPickerResult");
    } catch (Exception error) {
      call.reject("Unable to open folder picker", error);
    }
  }

  @PluginMethod
  public void pickFiles(PluginCall call) {
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
    intent.addCategory(Intent.CATEGORY_OPENABLE);
    intent.setType("*/*");
    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
    try {
      startActivityForResult(call, intent, "handleFilePickerResult");
    } catch (Exception error) {
      call.reject("Unable to open file picker", error);
    }
  }

  @ActivityCallback
  private void handleFilePickerResult(PluginCall call, ActivityResult result) {
    if (call == null) return;
    JSArray files = new JSArray();
    if (result != null && result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
      Intent data = result.getData();
      List<Uri> uris = new ArrayList<>();
      ClipData clipData = data.getClipData();
      if (clipData != null) {
        for (int i = 0; i < clipData.getItemCount(); i++) {
          uris.add(clipData.getItemAt(i).getUri());
        }
      } else if (data.getData() != null) {
        uris.add(data.getData());
      }
      for (Uri uri : uris) {
        if (uri == null) continue;
        DocumentFile documentFile = DocumentFile.fromSingleUri(getContext(), uri);
        String name = documentFile != null ? documentFile.getName() : null;
        JSObject file = new JSObject();
        file.put("path", uri.toString());
        file.put("name", name != null ? name : uri.getLastPathSegment());
        files.put(file);
      }
    }
    JSObject response = new JSObject();
    response.put("files", files);
    call.resolve(response);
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
}
