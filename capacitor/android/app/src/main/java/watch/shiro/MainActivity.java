package watch.shiro;

import android.app.ActivityManager;
import android.app.SearchManager;
import android.app.UiModeManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewParent;
import android.view.WindowManager;
import android.webkit.WebSettings;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.content.res.Configuration;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import watch.shiro.plugin.ExtensionApprovals;
import watch.shiro.plugin.FileManager;
import watch.shiro.plugin.MediaSession;
import watch.shiro.plugin.MpvPlayer;
import watch.shiro.plugin.QrScanner;
import watch.shiro.plugin.RemoteDiscovery;
import watch.shiro.plugin.TvChannels;

public class MainActivity extends BridgeActivity {

  private static Intent normalizeVoiceSearchIntent(Intent intent) {
    if (intent != null && Intent.ACTION_SEARCH.equals(intent.getAction())) {
      String query = intent.getStringExtra(SearchManager.QUERY);
      if (query != null && !query.trim().isEmpty()) {
        Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("shiro://voice-search?q=" + Uri.encode(query.trim())));
        viewIntent.setPackage(intent.getPackage());
        return viewIntent;
      }
    }
    return intent;
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    setIntent(normalizeVoiceSearchIntent(getIntent()));
    registerPlugin(ExtensionApprovals.class);
    registerPlugin(FileManager.class);
    registerPlugin(MediaSession.class);
    registerPlugin(MpvPlayer.class);
    registerPlugin(QrScanner.class);
    registerPlugin(RemoteDiscovery.class);
    registerPlugin(TvChannels.class);

    super.onCreate(savedInstanceState);

    // Apply persisted Dark/AMOLED native background before first WebView paint to prevent a grey flash on OLED.
    String savedPreset = MpvPlayer.loadSavedPreset(this);
    int initialBg = MpvPlayer.resolveOpaqueBg(savedPreset, null);
    MpvPlayer.setOpaqueWebViewBg(initialBg);
    MpvPlayer.setMiniContainerBg(MpvPlayer.resolveMiniBg(savedPreset));
    getWindow().getDecorView().setBackgroundColor(initialBg);
    getBridge().getWebView().setBackgroundColor(initialBg);

    // WebViews default 8px minimum font size breaks percentage-based root font sizes,
    // corrupting rem-based layout calculations.
    WebSettings settings = getBridge().getWebView().getSettings();
    settings.setMinimumFontSize(0);
    settings.setMinimumLogicalFontSize(0);
    settings.setTextZoom(100);

    setupWebViewInsets();
    setupStatusBarOverlay();

    getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (request != null && isBlockedTvExternalUrl(request.getUrl())) {
          return true;
        }
        return super.shouldOverrideUrlLoading(view, request);
      }

      @SuppressWarnings("deprecation")
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, String url) {
        if (url != null && isBlockedTvExternalUrl(Uri.parse(url))) {
          return true;
        }
        return super.shouldOverrideUrlLoading(view, url);
      }

      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        if (isBlockedCapacitorRequest(request, false)) {
          return forbiddenResponse();
        }
        return super.shouldInterceptRequest(view, request);
      }
    });

    ServiceWorkerController swController = ServiceWorkerController.getInstance();
    swController.setServiceWorkerClient(new ServiceWorkerClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
        if (isBlockedCapacitorRequest(request, true)) {
          return forbiddenResponse();
        }
        if (request != null && request.getUrl() != null && request.getUrl().toString().contains("index.html")) {
          try {
            request.getRequestHeaders().put("Accept", "text/html");
          } catch (UnsupportedOperationException ignored) {}
        }
        if (bridge == null || bridge.getLocalServer() == null) return null;
        return bridge.getLocalServer().shouldInterceptRequest(request);
      }
    });
  }

  private static boolean isBlockedCapacitorRequest(WebResourceRequest request, boolean fromWorker) {
    if (request == null || request.getUrl() == null) return false;
    String path = request.getUrl().getPath();
    if (path == null) return false;
    // Shiro never uses Capacitor's unrestricted local-file/content HTTP proxy; block it for all contexts
    // so sandboxed extension Web Workers cannot read app-private SharedPreferences or WebView storage.
    if (path.startsWith(Bridge.CAPACITOR_FILE_START) || path.startsWith(Bridge.CAPACITOR_CONTENT_START)) {
      return true;
    }
    // Block CapacitorHttp's local fetch interceptor from Web Workers / ServiceWorkers and any request
    // lacking a valid app-page Referer so untrusted extension code cannot bypass CORS or SSRF checks.
    if (path.startsWith(Bridge.CAPACITOR_HTTP_INTERCEPTOR_START) || path.startsWith("/_capacitor_https_interceptor_")) {
      if (fromWorker) return true;
      String referer = null;
      Map<String, String> headers = request.getRequestHeaders();
      if (headers != null) {
        for (Map.Entry<String, String> entry : headers.entrySet()) {
          if ("referer".equalsIgnoreCase(entry.getKey())) {
            referer = entry.getValue();
            break;
          }
        }
      }
      if (referer == null || referer.trim().isEmpty()) {
        return true;
      }
      String lower = referer.trim().toLowerCase();
      if (lower.startsWith("blob:") || lower.endsWith(".js") || lower.contains(".js?")) {
        return true;
      }
      try {
        Uri refUri = Uri.parse(referer.trim());
        String scheme = refUri.getScheme() != null ? refUri.getScheme().toLowerCase() : "";
        String refHost = refUri.getHost() != null ? refUri.getHost().toLowerCase() : "";
        if ((!"https".equals(scheme) && !"http".equals(scheme)) || !"localhost".equals(refHost)) {
          return true;
        }
      } catch (Exception ignored) {
        return true;
      }
    }
    return false;
  }

  private static WebResourceResponse forbiddenResponse() {
    return new WebResourceResponse(
      "text/plain",
      "utf-8",
      403,
      "Forbidden",
      null,
      new ByteArrayInputStream("Forbidden".getBytes(StandardCharsets.UTF_8))
    );
  }

  private static String mediaActionForKeyCode(int keyCode) {
    switch (keyCode) {
      case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "toggle";
      case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
      case KeyEvent.KEYCODE_MEDIA_PAUSE: return "pause";
      case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "forward";
      case KeyEvent.KEYCODE_MEDIA_REWIND: return "rewind";
      case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
      case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "last";
      case KeyEvent.KEYCODE_MEDIA_STOP: return "stop";
      default: return null;
    }
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(normalizeVoiceSearchIntent(intent));
  }

  private boolean isTvDeviceCached = false;
  private boolean tvDeviceChecked = false;
  private boolean dpadCenterLongPressHandled = false;
  private boolean dpadUpSeen = false;
  private int dpadGen = 0;
  private boolean replayingDpadKey = false;
  private KeyEvent pendingDpadDown = null;
  private final android.util.SparseArray<KeyEvent> activeDpadArrows = new android.util.SparseArray<>();
  private boolean lastKeyboardVisible = false;
  private final android.os.Handler dpadHandler = new android.os.Handler(android.os.Looper.getMainLooper());
  private final Runnable dpadLongPressRunnable = () -> {
    if (pendingDpadDown != null) {
      dpadCenterLongPressHandled = true;
      KeyEvent saved = pendingDpadDown;
      int gen = dpadGen;
      pendingDpadDown = null;
      triggerWebContextMenu(saved, gen);
    }
  };

  private boolean isTvDevice() {
    if (!tvDeviceChecked) {
      UiModeManager uiModeManager = (UiModeManager) getSystemService(UI_MODE_SERVICE);
      isTvDeviceCached = uiModeManager != null && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
      tvDeviceChecked = true;
    }
    return isTvDeviceCached;
  }

  private boolean isBlockedTvExternalUrl(Uri uri) {
    if (!isTvDevice() || uri == null) return false;
    String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
    if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
    String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
    return !"localhost".equals(host) && !"127.0.0.1".equals(host);
  }

  private void triggerWebContextMenu(KeyEvent fallbackDown, int gen) {
    Bridge b = getBridge();
    if (b == null || b.getWebView() == null) return;
    b.getWebView().post(() ->
      b.getWebView().evaluateJavascript(
        "(typeof window.__shiroOpenContextMenu === 'function' ? window.__shiroOpenContextMenu() : false)",
        value -> {
          // If the focused element has no context menu (e.g. Watch Now or a text input),
          // replay only if this press is still the latest generation (prevents double-fire
          // and pairs a matching ACTION_UP if the user already released the button).
          if (!"true".equals(value) && fallbackDown != null && gen == dpadGen) {
            dpadCenterLongPressHandled = false;
            replayKeyEvent(fallbackDown);
            if (dpadUpSeen) {
              replayKeyEvent(KeyEvent.changeAction(fallbackDown, KeyEvent.ACTION_UP));
            }
          }
        }
      )
    );
  }

  private static final java.util.regex.Pattern REMOTE_DEVICE_NAME_RE =
      java.util.regex.Pattern.compile("(?i)\\b(remote|rc|ir\\b|consumer\\s*control|tv\\s*keypad|hdmi[\\s_-]*cec|virtual[\\s_-]*search)\\b");

  private static boolean isDpadArrowKey(int code) {
    return code == KeyEvent.KEYCODE_DPAD_UP
        || code == KeyEvent.KEYCODE_DPAD_DOWN
        || code == KeyEvent.KEYCODE_DPAD_LEFT
        || code == KeyEvent.KEYCODE_DPAD_RIGHT;
  }

  private static boolean isDpadNavKey(int code) {
    return isDpadArrowKey(code) || code == KeyEvent.KEYCODE_DPAD_CENTER;
  }

  /**
   * Whether a D-pad KeyEvent should be remapped to KeyCharacterMap.VIRTUAL_KEYBOARD (-1) with
   * SOURCE_KEYBOARD | SOURCE_DPAD so Chromium WebView's GamepadList cannot swallow directional
   * input from Bluetooth TV remotes that advertise SOURCE_JOYSTICK (e.g. Xiaomi RC Consumer Control).
   */
  static boolean shouldSanitizeDpadKeyEvent(
      boolean isTv,
      int keyCode,
      int deviceId,
      int eventSource,
      int deviceSources,
      String deviceName
  ) {
    if (deviceId < 0 || !isDpadNavKey(keyCode)) return false;
    int combinedSources = eventSource | deviceSources;
    boolean looksLikeRemote = deviceName != null && REMOTE_DEVICE_NAME_RE.matcher(deviceName).find();
    boolean hasGamepad = (combinedSources & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD;
    boolean hasJoystick = (combinedSources & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    if (looksLikeRemote) return true;
    if (hasJoystick && !hasGamepad) return true;
    return isTv && !hasGamepad;
  }

  private KeyEvent sanitizeDpadKeyEvent(KeyEvent event) {
    if (event == null || event.getDeviceId() < 0 || !isDpadNavKey(event.getKeyCode())) {
      return event;
    }
    InputDevice dev = event.getDevice();
    int deviceSources = dev != null ? dev.getSources() : 0;
    String deviceName = dev != null ? dev.getName() : null;
    if (!shouldSanitizeDpadKeyEvent(
        isTvDevice(),
        event.getKeyCode(),
        event.getDeviceId(),
        event.getSource(),
        deviceSources,
        deviceName
    )) {
      return event;
    }
    return new KeyEvent(
        event.getDownTime(),
        event.getEventTime(),
        event.getAction(),
        event.getKeyCode(),
        event.getRepeatCount(),
        event.getMetaState(),
        KeyCharacterMap.VIRTUAL_KEYBOARD,
        event.getScanCode(),
        event.getFlags(),
        InputDevice.SOURCE_KEYBOARD | InputDevice.SOURCE_DPAD
    );
  }

  private void releaseStuckDpadArrows() {
    if (activeDpadArrows.size() == 0) return;
    int count = activeDpadArrows.size();
    KeyEvent[] held = new KeyEvent[count];
    for (int i = 0; i < count; i++) {
      held[i] = activeDpadArrows.valueAt(i);
    }
    activeDpadArrows.clear();
    long now = android.os.SystemClock.uptimeMillis();
    for (KeyEvent down : held) {
      if (down == null) continue;
      KeyEvent cancelUp = new KeyEvent(
          down.getDownTime(),
          now,
          KeyEvent.ACTION_UP,
          down.getKeyCode(),
          0,
          down.getMetaState(),
          down.getDeviceId(),
          down.getScanCode(),
          down.getFlags() | KeyEvent.FLAG_CANCELED,
          down.getSource()
      );
      replayKeyEvent(cancelUp);
    }
  }

  private void replayKeyEvent(KeyEvent ev) {
    if (ev == null) return;
    replayingDpadKey = true;
    try {
      super.dispatchKeyEvent(ev);
    } finally {
      replayingDpadKey = false;
    }
  }

  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    if (event != null && !replayingDpadKey) {
      event = sanitizeDpadKeyEvent(event);
      int code = event.getKeyCode();
      if (isDpadArrowKey(code)) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
          activeDpadArrows.put(code, new KeyEvent(event));
          // Ensure the WebView owns Android view focus on TV before forwarding D-pad arrows so native
          // ViewGroup focus search cannot swallow directional input while Back/Enter still work.
          if (isTvDevice() && getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            if (!wv.hasFocus()) {
              wv.requestFocus();
            }
          }
        } else if (event.getAction() == KeyEvent.ACTION_UP) {
          activeDpadArrows.remove(code);
        }
      }
      // Cancel any pending OK hold immediately if another key (arrow, Back, etc.) is pressed.
      if (pendingDpadDown != null && event.getAction() == KeyEvent.ACTION_DOWN && code != KeyEvent.KEYCODE_DPAD_CENTER && code != KeyEvent.KEYCODE_ENTER) {
        dpadHandler.removeCallbacks(dpadLongPressRunnable);
        dpadGen++;
        dpadUpSeen = false;
        pendingDpadDown = null;
        dpadCenterLongPressHandled = false;
      }
      // Native Android TV remote context menu: Hold OK (DPAD_CENTER / ENTER) or press Menu button.
      // Only active on Android TV when the fullscreen player is NOT on screen (so player OK/Play/Pause
      // and Menu Quick Actions always pass through cleanly, while Hold-OK still works on Home/Search/Schedule
      // after watching an episode and inside modals opened on top of the player).
      if (isTvDevice() && !MediaSession.isPlayerOnScreen()) {
        if (code == KeyEvent.KEYCODE_MENU) {
          if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (event.getRepeatCount() == 0) {
              triggerWebContextMenu(null, dpadGen);
            }
            return true;
          }
          if (event.getAction() == KeyEvent.ACTION_UP) {
            return true;
          }
        }
        if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
          if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (event.getRepeatCount() == 0) {
              dpadHandler.removeCallbacks(dpadLongPressRunnable);
              dpadGen++;
              dpadUpSeen = false;
              dpadCenterLongPressHandled = false;
              pendingDpadDown = new KeyEvent(event);
              int longPressMs = Math.min(350, android.view.ViewConfiguration.getLongPressTimeout());
              dpadHandler.postDelayed(dpadLongPressRunnable, longPressMs);
              return true;
            }
            // If Android's native long-press repeat arrives before our timer fires, trigger immediately.
            if (pendingDpadDown != null && (event.isLongPress() || event.getRepeatCount() >= 1)) {
              dpadHandler.removeCallbacks(dpadLongPressRunnable);
              dpadLongPressRunnable.run();
              return true;
            }
            // Swallow repeats while timer is pending or after long-press already fired.
            if (pendingDpadDown != null || dpadCenterLongPressHandled) {
              return true;
            }
          } else if (event.getAction() == KeyEvent.ACTION_UP) {
            dpadHandler.removeCallbacks(dpadLongPressRunnable);
            dpadUpSeen = true;
            if (dpadCenterLongPressHandled) {
              dpadCenterLongPressHandled = false;
              pendingDpadDown = null;
              return true;
            }
            if (pendingDpadDown != null) {
              KeyEvent downToReplay = pendingDpadDown;
              pendingDpadDown = null;
              replayKeyEvent(downToReplay);
              replayKeyEvent(event);
              return true;
            }
          }
        }
      }
      String mediaAction = mediaActionForKeyCode(code);
      if (mediaAction != null && MediaSession.isActiveSession()) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
          boolean allowRepeat = "forward".equals(mediaAction) || "rewind".equals(mediaAction);
          if (event.getRepeatCount() == 0 || allowRepeat) {
            MediaSession.dispatchHardwareMediaAction(mediaAction);
          }
          return true;
        }
        if (event.getAction() == KeyEvent.ACTION_UP) {
          // Consume matching key-up so WebView/MediaSession cannot double-trigger Play/Pause on release.
          return true;
        }
      }
    }
    return super.dispatchKeyEvent(event);
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (!hasFocus) {
      releaseStuckDpadArrows();
    }
  }

  @Override
  public void onPause() {
    releaseStuckDpadArrows();
    dpadHandler.removeCallbacks(dpadLongPressRunnable);
    dpadGen++;
    dpadUpSeen = false;
    pendingDpadDown = null;
    dpadCenterLongPressHandled = false;
    MpvPlayer.onActivityPause();
    super.onPause();
  }

  /**
   * Every screen the app opens from here comes through this, also one a plugin opens (a file picker, the browser, the QR camera, sharing,
   * an install). With this flag Android does not take it for the viewer leaving the app, and does not call onUserLeaveHint.
   */
  @SuppressWarnings("deprecation")
  @Override
  public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
    if (intent != null) intent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
    super.startActivityForResult(intent, requestCode, options);
  }

  @Override
  protected void onUserLeaveHint() {
    super.onUserLeaveHint();
    // Only before Android 12 the player has to be told (MpvPlayer.handleUserLeaveHint).
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && !isOwnScreenOnTop(topActivityOfTask())) {
      MpvPlayer.onActivityUserLeaveHint();
    }
  }

  /**
   * Whether another screen lies over this one in the app's own task: then the app opened it. Android opens its permission question by itself,
   * without startActivityForResult. When the viewer leaves, this screen stays the top one.
   */
  static boolean isOwnScreenOnTop(String topActivity) {
    return topActivity != null && !topActivity.equals(MainActivity.class.getName());
  }

  @SuppressWarnings("deprecation")
  private String topActivityOfTask() {
    try {
      ActivityManager manager = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
      for (ActivityManager.AppTask task : manager.getAppTasks()) {
        ActivityManager.RecentTaskInfo info = task.getTaskInfo();
        if (info != null && info.id == getTaskId() && info.topActivity != null) return info.topActivity.getClassName();
      }
    } catch (RuntimeException ignored) {}
    return null;
  }

  @Override
  public void onStop() {
    MpvPlayer.onActivityStop();
    super.onStop();
  }

  @Override
  public void onResume() {
    super.onResume();
    MpvPlayer.onActivityResume();
  }

  @Override
  public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
    MpvPlayer.onActivityPiPChanged(isInPictureInPictureMode);
    MediaSession.dispatchPiPChanged(isInPictureInPictureMode);
  }

  /**
   * Computes the bottom IME padding to apply to the WebView's parent container without
   * double-counting bottom padding already applied by an ancestor (e.g. DecorView).
   */
  static int computeWebViewParentBottomPadding(boolean keyboardVisible, int imeBottom, int ancestorBottomPadding) {
    if (!keyboardVisible || imeBottom <= 0) {
      return 0;
    }
    return Math.max(0, imeBottom - Math.max(0, ancestorBottomPadding));
  }

  private static int sumAncestorBottomPadding(View view) {
    int total = 0;
    ViewParent parent = view != null ? view.getParent() : null;
    while (parent instanceof View) {
      total += Math.max(0, ((View) parent).getPaddingBottom());
      parent = parent.getParent();
    }
    return total;
  }

  /**
   * Fixes Capacitor v8 padding the WebView below the notch on WebView < 140.
   *
   * Injects system insets (navigation bar, gesture bar, display cutout)
   * as CSS variables so the UI can respond to them appropriately.
   */
  private void setupWebViewInsets() {
    // A TV (Android's own TV mode): the page is sized and ringed for a remote (css.css :root.tv).
    UiModeManager uiModeManager = (UiModeManager) getSystemService(UI_MODE_SERVICE);
    final boolean isTv = uiModeManager != null && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    ViewCompat.setOnApplyWindowInsetsListener((View) getBridge().getWebView().getParent(), (view, insets) -> {
      Insets imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
      boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
      if (keyboardVisible && !lastKeyboardVisible) {
        releaseStuckDpadArrows();
      }
      lastKeyboardVisible = keyboardVisible;
      int ancestorBottomPadding = sumAncestorBottomPadding(view);
      int bottomPadding = computeWebViewParentBottomPadding(keyboardVisible, imeInsets.bottom, ancestorBottomPadding);
      view.setPadding(0, 0, 0, bottomPadding);

      Insets systemInsets = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
      Insets statusBarInsets = insets.getInsets(WindowInsetsCompat.Type.statusBars());
      Insets navBarInsets = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
      Insets cutoutInsets = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
      float density = getResources().getDisplayMetrics().density;
      boolean isGestureNav = navBarInsets.bottom > 0 && navBarInsets.bottom < (int) (40 * density);
      int bottom = !keyboardVisible ? (int) Math.ceil(systemInsets.bottom / density) : 0;
      int gestureBottom = isGestureNav && !keyboardVisible ? bottom : 0;
      int navBarRight = (int) Math.ceil(navBarInsets.right / density);
      int cutoutLeft = (int) Math.ceil(cutoutInsets.left / density);
      int cutoutTop = (int) Math.ceil(cutoutInsets.top / density);
      int cutoutRight = (int) Math.ceil(cutoutInsets.right / density);
      int safeTop = (int) Math.ceil(Math.max(statusBarInsets.top, cutoutInsets.top) / density);
      int safeLeft = (int) Math.ceil(Math.max(systemInsets.left, cutoutInsets.left) / density);
      int safeRight = (int) Math.ceil(Math.max(systemInsets.right, cutoutInsets.right) / density);
      final boolean is24Hour = android.text.format.DateFormat.is24HourFormat(this);
      getBridge().getWebView().evaluateJavascript(
          "if (document.documentElement) {" +
              "  document.documentElement.dataset.timeFormat = '" + (is24Hour ? "24" : "12") + "';" +
              "  document.documentElement.style.setProperty('--notch-inset-left', '" + cutoutLeft + "px');" +
              "  document.documentElement.style.setProperty('--notch-inset-top', '" + cutoutTop + "px');" +
              "  document.documentElement.style.setProperty('--notch-inset-right', '" + cutoutRight + "px');" +
              "  document.documentElement.style.setProperty('--safe-inset-top', '" + safeTop + "px');" +
              "  document.documentElement.style.setProperty('--safe-inset-bottom', '" + bottom + "px');" +
              "  document.documentElement.style.setProperty('--safe-inset-left', '" + safeLeft + "px');" +
              "  document.documentElement.style.setProperty('--safe-inset-right', '" + safeRight + "px');" +
              "  document.documentElement.style.setProperty('--safe-area-inset-top', '" + safeTop + "px');" +
              "  document.documentElement.style.setProperty('--safe-area-inset-bottom', '" + bottom + "px');" +
              "  document.documentElement.style.setProperty('--safe-area-inset-left', '" + safeLeft + "px');" +
              "  document.documentElement.style.setProperty('--safe-area-inset-right', '" + safeRight + "px');" +
              "  document.documentElement.style.setProperty('--navigation-inset-right', '" + navBarRight + "px');" +
              "  document.documentElement.style.setProperty('--navigation-inset-bottom', '" + bottom + "px');" +
              "  document.documentElement.style.setProperty('--gesture-inset-bottom', '" + gestureBottom + "px');" +
              "  document.documentElement.classList.toggle('ime-open', " + keyboardVisible + ");" +
              (isTv
                ? "  document.documentElement.classList.add('tv'); document.documentElement.classList.remove('phone');"
                : "  if (!document.documentElement.classList.contains('tv')) document.documentElement.classList.add('phone');") +
          "}", null
      );

      return bottomPadding > 0 ? insets.inset(0, 0, 0, bottomPadding) : insets;
    });
  }

  /**
   * Configures edge-to-edge display and status bar behavior.
   * Phones keep a transparent visible status bar while browsing (hidden only in fullscreen player);
   * Android TV preserves its existing fullscreen sticky immersive behavior untouched.
   */
  private void setupStatusBarOverlay() {
    UiModeManager uiModeManager = (UiModeManager) getSystemService(UI_MODE_SERVICE);
    final boolean isTv = uiModeManager != null && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
      getWindow().setAttributes(lp);
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
      getWindow().setAttributes(lp);
    }

    if (isTv) {
      ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, insets) -> {
        getWindow().getDecorView().setSystemUiVisibility(
            view.getSystemUiVisibility()
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);

        return insets;
      });
      return;
    }

    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    getWindow().setNavigationBarColor(Color.TRANSPARENT);
    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
    if (controller != null) {
      controller.setAppearanceLightStatusBars(false);
      controller.setAppearanceLightNavigationBars(false);
      controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      controller.show(WindowInsetsCompat.Type.statusBars());
    }
  }
}