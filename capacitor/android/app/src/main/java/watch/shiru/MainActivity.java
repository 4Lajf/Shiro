package watch.shiru;

import android.app.SearchManager;
import android.app.UiModeManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.WebSettings;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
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

import watch.shiru.plugin.ExtensionApprovals;
import watch.shiru.plugin.FileManager;
import watch.shiru.plugin.MediaSession;
import watch.shiru.plugin.MpvPlayer;
import watch.shiru.plugin.QrScanner;
import watch.shiru.plugin.RemoteDiscovery;
import watch.shiru.plugin.TvChannels;

public class MainActivity extends BridgeActivity {

  private static Intent normalizeVoiceSearchIntent(Intent intent) {
    if (intent != null && Intent.ACTION_SEARCH.equals(intent.getAction())) {
      String query = intent.getStringExtra(SearchManager.QUERY);
      if (query != null && !query.trim().isEmpty()) {
        Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("shiru://voice-search?q=" + Uri.encode(query.trim())));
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
    // Shiru never uses Capacitor's unrestricted local-file/content HTTP proxy; block it for all contexts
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

  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    if (event != null) {
      String mediaAction = mediaActionForKeyCode(event.getKeyCode());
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
  public void onPause() {
    MpvPlayer.onActivityPause();
    super.onPause();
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
      view.setPadding(0, 0, 0, keyboardVisible ? imeInsets.bottom : 0);

      Insets systemInsets = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
      Insets navBarInsets = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
      Insets cutoutInsets = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
      float density = getResources().getDisplayMetrics().density;
      boolean isGestureNav = navBarInsets.bottom > 0 && navBarInsets.bottom < (int) (40 * density);
      int bottom = !keyboardVisible ? (int) (systemInsets.bottom / density) : 0;
      int gestureBottom = isGestureNav && !keyboardVisible ? bottom : 0;
      int navBarRight = (int) (navBarInsets.right / density);
      int cutoutRight = (int) (cutoutInsets.right / density);
      getBridge().getWebView().evaluateJavascript(
          "if (document.documentElement) {" +
              "  document.documentElement.style.setProperty('--notch-inset-right', '" + cutoutRight + "px');" +
              "  document.documentElement.style.setProperty('--navigation-inset-right', '" + navBarRight + "px');" +
              "  document.documentElement.style.setProperty('--navigation-inset-bottom', '" + bottom + "px');" +
              "  document.documentElement.style.setProperty('--gesture-inset-bottom', '" + gestureBottom + "px');" +
              (isTv ? "  document.documentElement.classList.add('tv');" : "") +
          "}", null
      );

      return insets;
    });
  }

  /**
   * Fixes older Android behavior where the status bar prevents true overlay,
   * ensuring the WebView can render behind the status bar correctly.
   */
  private void setupStatusBarOverlay() {
    ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, insets) -> {
      getWindow().getDecorView().setSystemUiVisibility(
          view.getSystemUiVisibility()
              | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
              | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
              | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);

      return insets;
    });
  }
}