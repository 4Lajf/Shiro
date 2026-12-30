package watch.shiro.plugin;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * Native Android storage for extension integrity pins and user approvals.
 * Stored in app-private SharedPreferences so untrusted extension Web Workers
 * running in the WebView cannot read or tamper with stored SHA-256 pins.
 */
@CapacitorPlugin(name = "ExtensionApprovals")
public class ExtensionApprovals extends Plugin {

  private static final String PREFS_NAME = "shiro_extension_approvals";
  private static final String KEY_MOVED = "__moved__";
  private static final int MAX_ENTRIES = 2000;
  private static final int MAX_TEXT = 4096;
  private static final Set<String> APPROVAL_NAMES = new HashSet<>(Arrays.asList(
      "extensionPins",
      "extensionUpdateApprovals",
      "extensionLoadsAccepted",
      "extensionPinsState"
  ));

  private SharedPreferences prefs() {
    return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
  }

  private static JSObject cleanRecord(JSONObject raw) {
    if (raw == null) return null;
    JSObject clean = new JSObject();
    int kept = 0;
    Iterator<String> it = raw.keys();
    while (it.hasNext()) {
      String key = it.next();
      if (key == null || key.isEmpty() || key.length() > MAX_TEXT || "__proto__".equals(key)) continue;
      Object val = raw.opt(key);
      if (!(val instanceof String)) continue;
      String text = (String) val;
      if (text.length() > MAX_TEXT) continue;
      if (++kept > MAX_ENTRIES) break;
      clean.put(key, text);
    }
    return clean;
  }

  private JSObject readRecord(SharedPreferences sp, String name) {
    String raw = sp.getString(name, null);
    if (raw == null || raw.isEmpty()) return new JSObject();
    try {
      JSObject cleaned = cleanRecord(new JSONObject(raw));
      return cleaned != null ? cleaned : new JSObject();
    } catch (Exception ignored) {
      return new JSObject();
    }
  }

  @PluginMethod
  public void load(PluginCall call) {
    synchronized (ExtensionApprovals.class) {
      SharedPreferences sp = prefs();
      JSObject out = new JSObject();
      out.put("moved", sp.getBoolean(KEY_MOVED, false));
      for (String name : APPROVAL_NAMES) {
        out.put(name, readRecord(sp, name));
      }
      call.resolve(out);
    }
  }

  @PluginMethod
  public void save(PluginCall call) {
    String name = call.getString("name", "");
    JSObject value = call.getObject("value");
    if (name == null || !APPROVAL_NAMES.contains(name) || value == null) {
      call.resolve(new JSObject().put("ok", false));
      return;
    }
    JSObject clean = cleanRecord(value);
    if (clean == null) {
      call.resolve(new JSObject().put("ok", false));
      return;
    }
    synchronized (ExtensionApprovals.class) {
      boolean ok = prefs().edit().putString(name, clean.toString()).commit();
      call.resolve(new JSObject().put("ok", ok));
    }
  }

  @PluginMethod
  public void moveIn(PluginCall call) {
    JSObject records = call.getObject("records");
    synchronized (ExtensionApprovals.class) {
      SharedPreferences sp = prefs();
      if (sp.getBoolean(KEY_MOVED, false)) {
        call.resolve(new JSObject().put("ok", false));
        return;
      }
      SharedPreferences.Editor editor = sp.edit();
      if (records != null) {
        for (String name : APPROVAL_NAMES) {
          JSObject existing = readRecord(sp, name);
          if (existing.length() == 0) {
            JSONObject incoming = records.optJSONObject(name);
            JSObject clean = cleanRecord(incoming);
            if (clean != null && clean.length() > 0) {
              editor.putString(name, clean.toString());
            }
          }
        }
      }
      editor.putBoolean(KEY_MOVED, true);
      boolean ok = editor.commit();
      call.resolve(new JSObject().put("ok", ok));
    }
  }
}
