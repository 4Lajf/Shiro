package watch.shiro.plugin;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.text.format.DateFormat;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import watch.shiro.MainActivity;
import watch.shiro.R;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.HandshakeCompletedListener;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Native Android/Android TV UDP LAN discovery, Wake-on-LAN sender, and opt-in Tailscale WoL HTTP relay.
 */
@CapacitorPlugin(name = "RemoteDiscovery")
public class RemoteDiscovery extends Plugin {

  private static final int DISCOVERY_PORT = 41235;
  private static final int DEFAULT_WOL_RELAY_PORT = 8790;
  private static final int MAX_HEADER_LINE_BYTES = 4096;
  private static final int MAX_HEADER_COUNT = 64;
  private static final long MAX_REQUEST_MS = 5000L;
  private static final byte[] DISCOVERY_PAYLOAD = "SHIRO-DISCOVER-V1".getBytes(StandardCharsets.UTF_8);
  private final ConcurrentHashMap<String, AtomicBoolean> activeOfflineDownloads = new ConcurrentHashMap<>();
  private static final int MAX_DISCOVERED_SERVERS = 32;
  private static final int MAX_EXTENSION_FETCH_BYTES = 10 * 1024 * 1024;
  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final ExecutorService dnsFetchPool = new ThreadPoolExecutor(
      2, 6, 30L, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(32)
  );
  private final ExecutorService relayPool = new ThreadPoolExecutor(
      2, 4, 30L, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(8)
  );
  private volatile ServerSocket relayServerSocket = null;
  private volatile Thread relayThread = null;
  private volatile int relayPort = DEFAULT_WOL_RELAY_PORT;
  private volatile String relayToken = "";

  // Native line-by-line SSE stream for `/remote/v1/events` (bypasses CapacitorHttp fetch buffering).
  private static final int MAX_SSE_FRAME_CHARS = 2 * 1024 * 1024;
  private final AtomicLong sseGen = new AtomicLong(0);
  private volatile HttpURLConnection sseConn = null;
  private volatile Thread sseThread = null;
  private volatile String relayDefaultMac = "";
  private volatile ConnectivityManager.NetworkCallback networkCallback = null;
  private volatile String lastNetworkTransportKey = "";

  @Override
  public void load() {
    super.load();
    registerNetworkTransportCallback();
  }

  private void registerNetworkTransportCallback() {
    if (networkCallback != null) return;
    try {
      Context ctx = getContext();
      if (ctx == null) return;
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return;
      ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
        private void scheduleNotify() {
          if (executor.isShutdown()) return;
          try {
            executor.execute(() -> emitNetworkTransportIfChanged());
          } catch (RejectedExecutionException ignored) {}
        }

        @Override
        public void onAvailable(Network network) {
          scheduleNotify();
        }

        @Override
        public void onLost(Network network) {
          scheduleNotify();
        }

        @Override
        public void onCapabilitiesChanged(Network network, NetworkCapabilities networkCapabilities) {
          scheduleNotify();
        }
      };
      cm.registerDefaultNetworkCallback(cb);
      networkCallback = cb;
    } catch (Exception ignored) {}
  }

  private void unregisterNetworkTransportCallback() {
    ConnectivityManager.NetworkCallback cb = networkCallback;
    networkCallback = null;
    if (cb == null) return;
    try {
      Context ctx = getContext();
      if (ctx == null) return;
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm != null) cm.unregisterNetworkCallback(cb);
    } catch (Exception ignored) {}
  }

  private JSObject buildNetworkTransportState() {
    boolean connected = false;
    boolean wifi = false;
    boolean ethernet = false;
    boolean cellular = false;
    boolean vpn = false;
    boolean metered = false;
    String tailscaleIp = detectTailscaleIp();
    boolean tailscaleConnected = !tailscaleIp.isEmpty();
    try {
      Context ctx = getContext();
      ConnectivityManager cm = ctx != null
          ? (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE)
          : null;
      if (cm != null) {
        metered = cm.isActiveNetworkMetered();
        Network active = cm.getActiveNetwork();
        if (active != null) {
          NetworkCapabilities caps = cm.getNetworkCapabilities(active);
          if (caps != null) {
            connected = true;
            wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
            vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
          }
        }
        // Some Android versions omit underlying Wi-Fi/Cellular transports on the VPN NetworkCapabilities;
        // inspect connected non-VPN networks so Wi-Fi+VPN is never mistaken for cellular-only.
        if (vpn && !wifi && !ethernet && !cellular) {
          Network[] all = cm.getAllNetworks();
          if (all != null) {
            for (Network n : all) {
              NetworkCapabilities c = cm.getNetworkCapabilities(n);
              if (c == null || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
              if (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) wifi = true;
              if (c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) ethernet = true;
              if (c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) cellular = true;
            }
          }
        }
      }
    } catch (Exception ignored) {}

    JSObject res = new JSObject();
    res.put("ok", true);
    res.put("known", true);
    res.put("connected", connected);
    res.put("wifi", wifi);
    res.put("ethernet", ethernet);
    res.put("cellular", cellular);
    res.put("vpn", vpn || tailscaleConnected);
    res.put("tailscaleConnected", tailscaleConnected);
    res.put("metered", metered);
    return res;
  }

  private void emitNetworkTransportIfChanged() {
    JSObject state = buildNetworkTransportState();
    String key = state.optBoolean("connected") + "|"
        + state.optBoolean("wifi") + "|"
        + state.optBoolean("ethernet") + "|"
        + state.optBoolean("cellular") + "|"
        + state.optBoolean("vpn") + "|"
        + state.optBoolean("tailscaleConnected") + "|"
        + state.optBoolean("metered");
    if (key.equals(lastNetworkTransportKey)) return;
    lastNetworkTransportKey = key;
    notifyListeners("networkTransportChanged", state);
  }

  // Automatic LAN Library Sync (`SHIRO-LIBSYNC-V1`): zero-config UDP multicast/broadcast + private-LAN HTTP snapshot exchange.
  private static final int LAN_SYNC_PORT = 41236;
  private static final String LAN_SYNC_MULTICAST = "239.255.77.88";
  private static final String LAN_SYNC_MAGIC = "SHIRO-LIBSYNC-V1";
  private static final int LAN_SYNC_MAX_UDP_BYTES = 1200;
  private static final int LAN_SYNC_MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
  private static final long LAN_SYNC_PEER_TTL_MS = 95_000L;
  private static final int LAN_SYNC_SEEN_MAX = 256;

  private static final class LanPeer {
    final String deviceId;
    volatile String deviceName;
    volatile String deviceKind;
    volatile String ip;
    volatile int syncPort;
    volatile long revision;
    volatile long lastSeenAt;
    volatile long lastSyncedRevision;

    LanPeer(String deviceId, String deviceName, String deviceKind, String ip, int syncPort, long revision) {
      this.deviceId = deviceId;
      this.deviceName = deviceName;
      this.deviceKind = deviceKind;
      this.ip = ip;
      this.syncPort = syncPort;
      this.revision = revision;
      this.lastSeenAt = System.currentTimeMillis();
      this.lastSyncedRevision = -1L;
    }
  }

  private volatile boolean lanSyncRunning = false;
  private volatile String lanSyncDeviceId = "dev-android-" + UUID.randomUUID().toString().substring(0, 8);
  private volatile String lanSyncDeviceName = "Shiro Android";
  private volatile String lanSyncDeviceKind = "mobile";
  private volatile String lanSyncSnapshotJson = "{\"localList\":null,\"progress\":[],\"progressResets\":{}}";
  private volatile long lanSyncRevision = 0L;
  private volatile ServerSocket lanSyncHttpSocket = null;
  private volatile int lanSyncHttpPort = 0;
  private volatile MulticastSocket lanSyncUdpSocket = null;
  private volatile WifiManager.MulticastLock lanSyncMulticastLock = null;
  private final ConcurrentHashMap<String, LanPeer> lanSyncPeers = new ConcurrentHashMap<>();
  private final Set<String> lanSyncInFlightPulls = Collections.newSetFromMap(new ConcurrentHashMap<>());
  private final LinkedHashSet<String> lanSyncSeenPackets = new LinkedHashSet<>();
  private final ExecutorService lanSyncPool = new ThreadPoolExecutor(
      2, 6, 30L, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(32)
  );
  private final ScheduledExecutorService lanSyncScheduler = Executors.newSingleThreadScheduledExecutor();
  private volatile ScheduledFuture<?> lanSyncHeartbeat = null;

  static boolean isPublicIpv4Bytes(byte[] b, int offset) {
    int a = b[offset] & 0xFF;
    int c = b[offset + 1] & 0xFF;
    int d = b[offset + 2] & 0xFF;
    if (a == 0 || a == 10 || a == 127 || a >= 224) return false;
    if (a == 100 && c >= 64 && c <= 127) return false; // CGNAT / Tailscale
    if (a == 169 && c == 254) return false; // link-local / cloud metadata
    if (a == 172 && c >= 16 && c <= 31) return false;
    if (a == 192 && c == 168) return false;
    if (a == 192 && c == 0 && (d == 0 || d == 2)) return false;
    if (a == 198 && (c == 18 || c == 19)) return false;
    if (a == 198 && c == 51 && d == 100) return false;
    if (a == 203 && c == 0 && d == 113) return false;
    return true;
  }

  static boolean isPublicAddress(InetAddress addr) {
    if (addr == null) return false;
    if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
        || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
      return false;
    }
    byte[] raw = addr.getAddress();
    if (raw == null) return false;
    if (raw.length == 4) {
      return isPublicIpv4Bytes(raw, 0);
    }
    if (raw.length == 16) {
      int b0 = raw[0] & 0xFF;
      int b1 = raw[1] & 0xFF;
      if ((b0 & 0xFE) == 0xFC) return false; // ULA fc00::/7
      if (b0 == 0xFE && (b1 & 0xC0) == 0x80) return false; // fe80::/10
      if (b0 == 0xFE && (b1 & 0xC0) == 0xC0) return false; // deprecated site-local fec0::/10
      if (b0 == 0xFF) return false; // multicast
      if (b0 == 0x20 && b1 == 0x02) return false; // 6to4 2002::/16
      if (b0 == 0x20 && b1 == 0x01 && raw[2] == 0 && raw[3] == 0) return false; // Teredo 2001::/32
      // Check IPv4-mapped ::ffff:a.b.c.d, IPv4-compatible ::a.b.c.d, and IPv4-translated ::ffff:0:a.b.c.d
      boolean zeroFirst8 = true;
      for (int i = 0; i < 8; i++) {
        if (raw[i] != 0) { zeroFirst8 = false; break; }
      }
      if (zeroFirst8) {
        if (raw[8] == 0 && raw[9] == 0 && (raw[10] & 0xFF) == 0xFF && (raw[11] & 0xFF) == 0xFF) {
          return isPublicIpv4Bytes(raw, 12);
        }
        if (raw[8] == 0 && raw[9] == 0 && raw[10] == 0 && raw[11] == 0) {
          return false; // ::/96 unspecified / IPv4-compatible
        }
        if ((raw[8] & 0xFF) == 0xFF && (raw[9] & 0xFF) == 0xFF && raw[10] == 0 && raw[11] == 0) {
          return isPublicIpv4Bytes(raw, 12);
        }
      }
      // NAT64 well-known prefix 64:ff9b::/96 and local NAT64 64:ff9b:1::/48
      if (b0 == 0x00 && b1 == 0x64 && (raw[2] & 0xFF) == 0xFF && (raw[3] & 0xFF) == 0x9B) {
        if (raw[4] == 0 && raw[5] == 1) return false; // 64:ff9b:1::/48 local NAT64
        boolean zeroMid = true;
        for (int i = 4; i < 12; i++) {
          if (raw[i] != 0) { zeroMid = false; break; }
        }
        if (zeroMid) return isPublicIpv4Bytes(raw, 12);
      }
      return true;
    }
    return false;
  }

  private void runOnExecutor(PluginCall call, Runnable task) {
    try {
      executor.execute(task);
    } catch (RejectedExecutionException rejected) {
      call.resolve(new JSObject().put("ok", false).put("error", "Plugin shutting down"));
    }
  }

  private void runOnDnsFetchPool(PluginCall call, Runnable task) {
    try {
      dnsFetchPool.execute(task);
    } catch (RejectedExecutionException rejected) {
      call.resolve(new JSObject().put("ok", false).put("error", "Too many concurrent extension requests"));
    }
  }

  @PluginMethod
  public void checkPublicHost(PluginCall call) {
    final String host = call.getString("host", "").trim();
    if (host.isEmpty() || host.length() > 253) {
      call.resolve(new JSObject().put("ok", false));
      return;
    }
    runOnDnsFetchPool(call, () -> {
      try {
        InetAddress[] addrs = InetAddress.getAllByName(host);
        if (addrs == null || addrs.length == 0) {
          call.resolve(new JSObject().put("ok", false));
          return;
        }
        for (InetAddress a : addrs) {
          if (!isPublicAddress(a)) {
            call.resolve(new JSObject().put("ok", false));
            return;
          }
        }
        call.resolve(new JSObject().put("ok", true));
      } catch (Exception ignored) {
        call.resolve(new JSObject().put("ok", false));
      }
    });
  }

  @PluginMethod
  public void extensionFetch(PluginCall call) {
    final String rawUrl = call.getString("url", "").trim();
    final String method = call.getString("method", "GET").trim().toUpperCase(Locale.ROOT);
    final JSObject reqHeaders = call.getObject("headers");
    final String body = call.getString("body", "");
    final int timeoutMs = Math.max(1000, Math.min(30_000, call.getInt("timeoutMs", 15_000)));
    final int maxBytes = Math.max(1024, Math.min(MAX_EXTENSION_FETCH_BYTES, call.getInt("maxBytes", MAX_EXTENSION_FETCH_BYTES)));

    if (!method.equals("GET") && !method.equals("POST") && !method.equals("HEAD")
        && !method.equals("PUT") && !method.equals("DELETE") && !method.equals("PATCH")) {
      call.resolve(new JSObject().put("ok", false).put("error", "Unsupported HTTP method"));
      return;
    }

    runOnDnsFetchPool(call, () -> {
      HttpURLConnection conn = null;
      try {
        URL parsed = new URL(rawUrl);
        String proto = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.ROOT) : "";
        if (!"http".equals(proto) && !"https".equals(proto)) {
          call.resolve(new JSObject().put("ok", false).put("error", "Only http and https URLs are permitted."));
          return;
        }
        final String host = parsed.getHost() != null ? parsed.getHost().replaceAll("^\\[|\\]$", "").trim() : "";
        if (host.isEmpty() || host.length() > 253) {
          call.resolve(new JSObject().put("ok", false).put("error", "Invalid host."));
          return;
        }
        InetAddress[] addrs = InetAddress.getAllByName(host);
        if (addrs == null || addrs.length == 0) {
          call.resolve(new JSObject().put("ok", false).put("error", "DNS resolution returned no addresses."));
          return;
        }
        for (InetAddress a : addrs) {
          if (!isPublicAddress(a)) {
            call.resolve(new JSObject().put("ok", false).put("error", "Access denied: hostname resolved to a private or local IP address."));
            return;
          }
        }
        final InetAddress pinned = addrs[0];
        String pinnedLiteral = pinned instanceof Inet6Address ? ("[" + pinned.getHostAddress() + "]") : pinned.getHostAddress();
        int port = parsed.getPort();
        String file = parsed.getFile();
        if (file == null || file.isEmpty()) file = "/";
        URL pinnedUrl = new URL(proto, pinnedLiteral, port, file);
        conn = (HttpURLConnection) pinnedUrl.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setRequestMethod(method);
        conn.setConnectTimeout(Math.min(10_000, timeoutMs));
        conn.setReadTimeout(timeoutMs);
        String hostHeader = port > 0 ? (parsed.getHost() + ":" + port) : parsed.getHost();
        conn.setRequestProperty("Host", hostHeader);
        conn.setRequestProperty("Accept-Encoding", "gzip");
        if (reqHeaders != null) {
          Iterator<String> keys = reqHeaders.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            if (k == null || k.equalsIgnoreCase("host") || k.equalsIgnoreCase("content-length")) continue;
            String v = reqHeaders.optString(k, "");
            if (v.indexOf('\r') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\0') >= 0) continue;
            conn.setRequestProperty(k, v);
          }
        }

        if ("https".equals(proto) && conn instanceof HttpsURLConnection) {
          HttpsURLConnection httpsConn = (HttpsURLConnection) conn;
          final SSLSocketFactory defaultFactory = (SSLSocketFactory) SSLSocketFactory.getDefault();
          final boolean hostIsIp = host.matches("^\\d{1,3}(?:\\.\\d{1,3}){3}$") || host.contains(":");
          httpsConn.setSSLSocketFactory(new SSLSocketFactory() {
            private SSLSocket wrapSni(Socket s) {
              SSLSocket ssl = (SSLSocket) s;
              if (hostIsIp) return ssl;
              return new SniPinnedSSLSocket(ssl, host);
            }
            @Override public String[] getDefaultCipherSuites() { return defaultFactory.getDefaultCipherSuites(); }
            @Override public String[] getSupportedCipherSuites() { return defaultFactory.getSupportedCipherSuites(); }
            @Override public Socket createSocket() throws IOException {
              return wrapSni(defaultFactory.createSocket());
            }
            @Override public Socket createSocket(Socket s, String h, int p, boolean autoClose) throws IOException {
              return wrapSni(defaultFactory.createSocket(s, host, p, autoClose));
            }
            @Override public Socket createSocket(String h, int p) throws IOException {
              return wrapSni(defaultFactory.createSocket(pinned, p));
            }
            @Override public Socket createSocket(String h, int p, InetAddress localHost, int localPort) throws IOException {
              return wrapSni(defaultFactory.createSocket(pinned, p, localHost, localPort));
            }
            @Override public Socket createSocket(InetAddress a, int p) throws IOException {
              return wrapSni(defaultFactory.createSocket(pinned, p));
            }
            @Override public Socket createSocket(InetAddress a, int p, InetAddress localHost, int localPort) throws IOException {
              return wrapSni(defaultFactory.createSocket(pinned, p, localHost, localPort));
            }
          });
          httpsConn.setHostnameVerifier((ignoredHost, session) ->
              HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session));
        }

        if (("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method) || "DELETE".equals(method))
            && body != null && !body.isEmpty()) {
          conn.setDoOutput(true);
          byte[] outBytes = body.getBytes(StandardCharsets.UTF_8);
          try (OutputStream os = conn.getOutputStream()) {
            os.write(outBytes);
          }
        }

        int status = conn.getResponseCode();
        JSObject respHeaders = new JSObject();
        Map<String, List<String>> headerFields = conn.getHeaderFields();
        if (headerFields != null) {
          for (Map.Entry<String, List<String>> e : headerFields.entrySet()) {
            if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) {
              respHeaders.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue().get(0));
            }
          }
        }
        if (status >= 300 && status < 400) {
          call.resolve(new JSObject().put("ok", false).put("status", status).put("headers", respHeaders).put("text", ""));
          return;
        }
        if (conn.getContentLengthLong() > maxBytes) {
          call.resolve(new JSObject().put("ok", false).put("error", "Response body exceeds maximum allowed size."));
          return;
        }

        String text = "";
        String bodyBase64 = "";
        if (!"HEAD".equals(method) && status != 204 && status != 304) {
          InputStream rawStream = (status >= 400) ? conn.getErrorStream() : conn.getInputStream();
          if (rawStream != null) {
            String enc = conn.getContentEncoding();
            InputStream in = (enc != null && enc.toLowerCase(Locale.ROOT).contains("gzip"))
                ? new GZIPInputStream(rawStream)
                : rawStream;
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
              total += n;
              if (total > maxBytes) {
                try { in.close(); } catch (Exception ignored) {}
                call.resolve(new JSObject().put("ok", false).put("error", "Response body exceeds maximum allowed size."));
                return;
              }
              baos.write(buf, 0, n);
            }
            try { in.close(); } catch (Exception ignored) {}
            byte[] rawBytes = baos.toByteArray();
            bodyBase64 = Base64.encodeToString(rawBytes, Base64.NO_WRAP);
            text = new String(rawBytes, StandardCharsets.UTF_8);
          }
        }
        call.resolve(new JSObject()
            .put("ok", status >= 200 && status < 300)
            .put("status", status)
            .put("statusText", conn.getResponseMessage() != null ? conn.getResponseMessage() : "")
            .put("headers", respHeaders)
            .put("bodyBase64", bodyBase64)
            .put("text", text));
      } catch (Exception e) {
        call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "Network request failed"));
      } finally {
        if (conn != null) {
          try { conn.disconnect(); } catch (Exception ignored) {}
        }
      }
    });
  }

  /**
   * Native CORS-free HTTP(S) fetch for user-configured LAN/NAS media servers
   * (Jellyfin, Emby, Plex, WebDAV PROPFIND, HTTP Directory). With `bytes` the body comes as `base64` instead of `text`.
   */
  @PluginMethod
  public void mediaServerFetch(PluginCall call) {
    final String rawUrl = call.getString("url", "").trim();
    final String method = call.getString("method", "GET").trim().toUpperCase(Locale.ROOT);
    final JSObject reqHeaders = call.getObject("headers");
    final String body = call.getString("body", "");
    final int timeoutMs = Math.max(1000, Math.min(30_000, call.getInt("timeoutMs", 12_000)));
    final int maxBytes = 16 * 1024 * 1024;
    final boolean wantBytes = Boolean.TRUE.equals(call.getBoolean("bytes", false));

    if (!method.equals("GET") && !method.equals("POST") && !method.equals("HEAD") && !method.equals("OPTIONS") && !method.equals("PROPFIND")) {
      call.resolve(new JSObject().put("ok", false).put("status", 0).put("error", "Unsupported HTTP method"));
      return;
    }

    runOnDnsFetchPool(call, () -> {
      try {
        URL parsed = new URL(rawUrl);
        String proto = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.ROOT) : "";
        if (!"http".equals(proto) && !"https".equals(proto)) {
          call.resolve(new JSObject().put("ok", false).put("status", 0).put("error", "Only http and https URLs are permitted."));
          return;
        }
        if ("PROPFIND".equals(method)) {
          call.resolve(performRawHttpRequest(parsed, method, reqHeaders, body, timeoutMs, maxBytes));
          return;
        }
        HttpURLConnection conn = null;
        try {
          conn = (HttpURLConnection) parsed.openConnection();
          conn.setInstanceFollowRedirects(true);
          conn.setRequestMethod(method);
          conn.setConnectTimeout(Math.min(10_000, timeoutMs));
          conn.setReadTimeout(timeoutMs);
          conn.setRequestProperty("Accept-Encoding", "gzip");
          if (reqHeaders != null) {
            Iterator<String> keys = reqHeaders.keys();
            while (keys.hasNext()) {
              String k = keys.next();
              if (k == null || k.equalsIgnoreCase("host") || k.equalsIgnoreCase("content-length")) continue;
              String v = reqHeaders.optString(k, "");
              if (k.indexOf('\r') >= 0 || k.indexOf('\n') >= 0 || v.indexOf('\r') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\0') >= 0) continue;
              conn.setRequestProperty(k, v);
            }
          }
          if ("POST".equals(method) && body != null && !body.isEmpty()) {
            conn.setDoOutput(true);
            byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bodyBytes.length);
            try (OutputStream out = conn.getOutputStream()) {
              out.write(bodyBytes);
            }
          }
          int status = conn.getResponseCode();
          JSObject respHeaders = new JSObject();
          Map<String, List<String>> hdrMap = conn.getHeaderFields();
          if (hdrMap != null) {
            for (Map.Entry<String, List<String>> entry : hdrMap.entrySet()) {
              if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
              respHeaders.put(entry.getKey().toLowerCase(Locale.ROOT), entry.getValue().get(0));
            }
          }
          String text = "";
          if (!"HEAD".equals(method)) {
            InputStream rawStream = (status >= 200 && status < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (rawStream != null) {
              String ce = conn.getContentEncoding();
              InputStream in = (ce != null && ce.toLowerCase(Locale.ROOT).contains("gzip")) ? new GZIPInputStream(rawStream) : rawStream;
              ByteArrayOutputStream baos = new ByteArrayOutputStream();
              byte[] buf = new byte[8192];
              int total = 0;
              int n;
              while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) {
                  try { in.close(); } catch (Exception ignored) {}
                  call.resolve(new JSObject().put("ok", false).put("status", status).put("error", "Response body exceeds maximum allowed size."));
                  return;
                }
                baos.write(buf, 0, n);
              }
              try { in.close(); } catch (Exception ignored) {}
              text = wantBytes ? Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP) : new String(baos.toByteArray(), StandardCharsets.UTF_8);
            }
          }
          call.resolve(new JSObject()
              .put("ok", status >= 200 && status < 300)
              .put("status", status)
              .put("statusText", conn.getResponseMessage() != null ? conn.getResponseMessage() : "")
              .put("headers", respHeaders)
              .put(wantBytes ? "base64" : "text", text));
        } finally {
          if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) {}
          }
        }
      } catch (Exception e) {
        call.resolve(new JSObject().put("ok", false).put("status", 0).put("error", e.getMessage() != null ? e.getMessage() : "Network request failed"));
      }
    });
  }

  /**
   * Streams an episode or subtitle directly from a configured remote server / NAS into app-private
   * ShiroOffline/ storage without WebView CORS restrictions or base64 JS memory spikes.
   */
  @PluginMethod
  public void mediaServerDownloadFile(PluginCall call) {
    final String rawUrl = call.getString("url", "").trim();
    final String relativePath = call.getString("relativePath", "").trim().replace('\\', '/');
    final String downloadId = call.getString("downloadId", "").trim();
    final JSObject reqHeaders = call.getObject("headers");
    final long maxBytes = call.getLong("maxBytes", 0L);

    if (rawUrl.isEmpty() || relativePath.isEmpty() || !relativePath.startsWith("ShiroOffline/") || relativePath.contains("..")) {
      call.resolve(new JSObject().put("ok", false).put("error", "Invalid offline download path or URL"));
      return;
    }

    final AtomicBoolean cancelled = new AtomicBoolean(false);
    if (!downloadId.isEmpty()) {
      activeOfflineDownloads.put(downloadId, cancelled);
    }

    new Thread(() -> {
      HttpURLConnection conn = null;
      File outFile = null;
      try {
        URL parsed = new URL(rawUrl);
        String proto = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.ROOT) : "";
        if (!"http".equals(proto) && !"https".equals(proto)) {
          call.resolve(new JSObject().put("ok", false).put("error", "Only http and https URLs are permitted."));
          return;
        }
        File baseDir = getContext().getFilesDir().getCanonicalFile();
        outFile = new File(baseDir, relativePath).getCanonicalFile();
        File allowedRoot = new File(baseDir, "ShiroOffline").getCanonicalFile();
        if (!outFile.getPath().startsWith(allowedRoot.getPath() + File.separator)) {
          call.resolve(new JSObject().put("ok", false).put("error", "Path escapes offline storage root"));
          return;
        }
        File parent = outFile.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();

        conn = (HttpURLConnection) parsed.openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(30_000);
        if (reqHeaders != null) {
          Iterator<String> keys = reqHeaders.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            if (k == null || k.equalsIgnoreCase("host") || k.equalsIgnoreCase("content-length")) continue;
            String v = reqHeaders.optString(k, "");
            if (k.indexOf('\r') >= 0 || k.indexOf('\n') >= 0 || v.indexOf('\r') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\0') >= 0) continue;
            conn.setRequestProperty(k, v);
          }
        }
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
          call.resolve(new JSObject().put("ok", false).put("status", status).put("error", "HTTP " + status));
          return;
        }
        long totalBytes = conn.getContentLengthLong();
        if (maxBytes > 0 && totalBytes > maxBytes) {
          call.resolve(new JSObject().put("ok", false).put("error", "File exceeds offline cache limit"));
          return;
        }
        long received = 0L;
        long lastEmit = 0L;
        byte[] buf = new byte[65536];
        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(outFile, false)) {
          int n;
          while ((n = in.read(buf)) != -1) {
            if (cancelled.get()) {
              try { outFile.delete(); } catch (Exception ignored) {}
              call.resolve(new JSObject().put("ok", false).put("cancelled", true).put("error", "Cancelled"));
              return;
            }
            received += n;
            if (maxBytes > 0 && received > maxBytes) {
              try { outFile.delete(); } catch (Exception ignored) {}
              call.resolve(new JSObject().put("ok", false).put("error", "Download exceeded offline cache limit"));
              return;
            }
            fos.write(buf, 0, n);
            long now = System.currentTimeMillis();
            if (!downloadId.isEmpty() && (now - lastEmit >= 250)) {
              lastEmit = now;
              notifyListeners("mediaServerDownloadProgress", new JSObject()
                  .put("downloadId", downloadId)
                  .put("receivedBytes", received)
                  .put("totalBytes", totalBytes > 0 ? totalBytes : 0));
            }
          }
          fos.flush();
        }
        if (!downloadId.isEmpty()) {
          notifyListeners("mediaServerDownloadProgress", new JSObject()
              .put("downloadId", downloadId)
              .put("receivedBytes", received)
              .put("totalBytes", totalBytes > 0 ? totalBytes : received));
        }
        call.resolve(new JSObject()
            .put("ok", true)
            .put("size", received)
            .put("totalBytes", totalBytes > 0 ? totalBytes : received));
      } catch (Exception e) {
        if (outFile != null && outFile.exists()) {
          try { outFile.delete(); } catch (Exception ignored) {}
        }
        call.resolve(new JSObject()
            .put("ok", false)
            .put("cancelled", cancelled.get())
            .put("error", e.getMessage() != null ? e.getMessage() : "Offline download failed"));
      } finally {
        if (!downloadId.isEmpty()) activeOfflineDownloads.remove(downloadId);
        if (conn != null) {
          try { conn.disconnect(); } catch (Exception ignored) {}
        }
      }
    }, "shiro-offline-dl").start();
  }

  @PluginMethod
  public void cancelMediaServerDownload(PluginCall call) {
    String downloadId = call.getString("downloadId", "").trim();
    if (!downloadId.isEmpty()) {
      AtomicBoolean flag = activeOfflineDownloads.get(downloadId);
      if (flag != null) flag.set(true);
    }
    call.resolve(new JSObject().put("ok", true));
  }

  private static JSObject performRawHttpRequest(URL parsed, String method, JSObject reqHeaders, String body, int timeoutMs, int maxBytes) throws Exception {
    String host = parsed.getHost();
    boolean isHttps = "https".equalsIgnoreCase(parsed.getProtocol());
    int port = parsed.getPort() > 0 ? parsed.getPort() : (isHttps ? 443 : 80);
    String path = parsed.getFile();
    if (path == null || path.isEmpty()) path = "/";
    byte[] bodyBytes = (body != null && !body.isEmpty()) ? body.getBytes(StandardCharsets.UTF_8) : new byte[0];

    Socket sock = null;
    try {
      Socket rawSock = new Socket();
      rawSock.connect(new InetSocketAddress(host, port), Math.min(10_000, timeoutMs));
      rawSock.setSoTimeout(timeoutMs);
      if (isHttps) {
        SSLSocket ssl = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(rawSock, host, port, true);
        ssl.setSoTimeout(timeoutMs);
        ssl.startHandshake();
        sock = ssl;
      } else {
        sock = rawSock;
      }

      StringBuilder req = new StringBuilder();
      req.append(method).append(' ').append(path).append(" HTTP/1.1\r\n");
      String hostHeader = (port == 80 && !isHttps) || (port == 443 && isHttps) ? host : (host + ":" + port);
      req.append("Host: ").append(hostHeader).append("\r\n");
      req.append("Connection: close\r\n");
      req.append("Content-Length: ").append(bodyBytes.length).append("\r\n");
      if (reqHeaders != null) {
        Iterator<String> keys = reqHeaders.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          if (k == null || k.equalsIgnoreCase("host") || k.equalsIgnoreCase("content-length") || k.equalsIgnoreCase("connection")) continue;
          String v = reqHeaders.optString(k, "");
          if (k.indexOf('\r') >= 0 || k.indexOf('\n') >= 0 || v.indexOf('\r') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\0') >= 0) continue;
          req.append(k).append(": ").append(v).append("\r\n");
        }
      }
      req.append("\r\n");
      OutputStream out = sock.getOutputStream();
      out.write(req.toString().getBytes(StandardCharsets.UTF_8));
      if (bodyBytes.length > 0) out.write(bodyBytes);
      out.flush();

      InputStream in = new BufferedInputStream(sock.getInputStream());
      ByteArrayOutputStream raw = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int total = 0;
      int n;
      while ((n = in.read(buf)) != -1) {
        total += n;
        if (total > maxBytes + 65536) {
          return new JSObject().put("ok", false).put("status", 0).put("error", "Response body exceeds maximum allowed size.");
        }
        raw.write(buf, 0, n);
      }
      byte[] all = raw.toByteArray();
      int sep = -1;
      for (int i = 0; i + 3 < all.length; i++) {
        if (all[i] == '\r' && all[i + 1] == '\n' && all[i + 2] == '\r' && all[i + 3] == '\n') {
          sep = i;
          break;
        }
      }
      if (sep < 0) return new JSObject().put("ok", false).put("status", 0).put("error", "Malformed HTTP response");
      String headStr = new String(all, 0, sep, StandardCharsets.ISO_8859_1);
      String[] lines = headStr.split("\r\n");
      int status = 0;
      String statusText = "";
      if (lines.length > 0) {
        String[] parts = lines[0].split(" ", 3);
        if (parts.length >= 2) {
          try { status = Integer.parseInt(parts[1].trim()); } catch (Exception ignored) {}
        }
        if (parts.length >= 3) statusText = parts[2].trim();
      }
      JSObject respHeaders = new JSObject();
      boolean chunked = false;
      boolean gzip = false;
      for (int i = 1; i < lines.length; i++) {
        int col = lines[i].indexOf(':');
        if (col <= 0) continue;
        String hk = lines[i].substring(0, col).trim().toLowerCase(Locale.ROOT);
        String hv = lines[i].substring(col + 1).trim();
        respHeaders.put(hk, hv);
        if ("transfer-encoding".equals(hk) && hv.toLowerCase(Locale.ROOT).contains("chunked")) chunked = true;
        if ("content-encoding".equals(hk) && hv.toLowerCase(Locale.ROOT).contains("gzip")) gzip = true;
      }
      int bodyStart = sep + 4;
      byte[] respBody = new byte[Math.max(0, all.length - bodyStart)];
      if (respBody.length > 0) System.arraycopy(all, bodyStart, respBody, 0, respBody.length);
      if (chunked) respBody = decodeHttpChunked(respBody, maxBytes);
      if (gzip && respBody.length > 0) {
        try (GZIPInputStream gis = new GZIPInputStream(new java.io.ByteArrayInputStream(respBody))) {
          ByteArrayOutputStream ungzip = new ByteArrayOutputStream();
          int gn;
          while ((gn = gis.read(buf)) != -1) {
            if (ungzip.size() + gn > maxBytes) break;
            ungzip.write(buf, 0, gn);
          }
          respBody = ungzip.toByteArray();
        }
      }
      return new JSObject()
          .put("ok", status >= 200 && status < 300)
          .put("status", status)
          .put("statusText", statusText)
          .put("headers", respHeaders)
          .put("text", new String(respBody, StandardCharsets.UTF_8));
    } finally {
      if (sock != null) {
        try { sock.close(); } catch (Exception ignored) {}
      }
    }
  }

  private static byte[] decodeHttpChunked(byte[] src, int maxBytes) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    int pos = 0;
    while (pos < src.length) {
      int eol = -1;
      for (int i = pos; i + 1 < src.length; i++) {
        if (src[i] == '\r' && src[i + 1] == '\n') { eol = i; break; }
      }
      if (eol < 0) break;
      String sizeStr = new String(src, pos, eol - pos, StandardCharsets.ISO_8859_1).trim();
      int semi = sizeStr.indexOf(';');
      if (semi >= 0) sizeStr = sizeStr.substring(0, semi).trim();
      int chunkLen;
      try { chunkLen = Integer.parseInt(sizeStr, 16); } catch (Exception e) { break; }
      if (chunkLen <= 0) break;
      pos = eol + 2;
      int take = Math.min(chunkLen, src.length - pos);
      if (out.size() + take > maxBytes) take = Math.max(0, maxBytes - out.size());
      if (take > 0) out.write(src, pos, take);
      pos += chunkLen + 2;
    }
    return out.toByteArray();
  }

  @PluginMethod
  public void isNetworkMetered(PluginCall call) {
    boolean metered = false;
    try {
      Context ctx = getContext();
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm != null) {
        metered = cm.isActiveNetworkMetered();
      }
    } catch (Exception ignored) {}
    call.resolve(new JSObject().put("ok", true).put("metered", metered));
  }

  @PluginMethod
  public void getNetworkTransport(PluginCall call) {
    runOnExecutor(call, () -> {
      JSObject state = buildNetworkTransportState();
      lastNetworkTransportKey = state.optBoolean("connected") + "|"
          + state.optBoolean("wifi") + "|"
          + state.optBoolean("ethernet") + "|"
          + state.optBoolean("cellular") + "|"
          + state.optBoolean("vpn") + "|"
          + state.optBoolean("tailscaleConnected") + "|"
          + state.optBoolean("metered");
      call.resolve(state);
    });
  }

  @PluginMethod
  public void discover(PluginCall call) {
    final int timeoutMs = Math.max(400, Math.min(4000, call.getInt("timeoutMs", 1400)));
    runOnExecutor(call, () -> {
      Map<String, JSObject> found = new LinkedHashMap<>();
      DatagramSocket socket = null;
      try {
        socket = new DatagramSocket();
        socket.setBroadcast(true);
        socket.setSoTimeout(250);

        Set<InetAddress> targets = new HashSet<>();
        try {
          targets.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {}

        try {
          Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
          while (ifaces != null && ifaces.hasMoreElements()) {
            NetworkInterface iface = ifaces.nextElement();
            if (!iface.isUp() || iface.isLoopback()) continue;
            for (InterfaceAddress addr : iface.getInterfaceAddresses()) {
              InetAddress bcast = addr.getBroadcast();
              if (bcast != null) targets.add(bcast);
            }
          }
        } catch (Exception ignored) {}

        for (InetAddress target : targets) {
          try {
            DatagramPacket pkt = new DatagramPacket(DISCOVERY_PAYLOAD, DISCOVERY_PAYLOAD.length, target, DISCOVERY_PORT);
            socket.send(pkt);
          } catch (Exception ignored) {}
        }

        long deadline = System.currentTimeMillis() + timeoutMs;
        byte[] buf = new byte[4096];
        while (System.currentTimeMillis() < deadline) {
          DatagramPacket rx = new DatagramPacket(buf, buf.length);
          try {
            socket.receive(rx);
            String body = new String(rx.getData(), rx.getOffset(), rx.getLength(), StandardCharsets.UTF_8).trim();
            JSONObject obj = new JSONObject(body);
            if (!obj.optBoolean("ok", false)) continue;
            int port = obj.optInt("port", 8789);
            if (port < 1 || port > 65535) continue;
            if (rx.getAddress() == null || rx.getAddress().isLoopbackAddress()) continue;
            String host = rx.getAddress().getHostAddress();
            if (host == null || host.isEmpty() || host.contains(":")) continue;
            // Always construct the LAN URL from the verified UDP packet source IP rather than trusting a self-reported host.
            String url = "http://" + host + ":" + port;
            if (!found.containsKey(url) && found.size() >= MAX_DISCOVERED_SERVERS) continue;
            JSObject entry = new JSObject();
            String sName = obj.optString("serverName", "Shiro PC").trim();
            if (sName.length() > 80) sName = sName.substring(0, 80);
            String sKind = obj.optString("serverKind", "shiro-pc").trim();
            if (sKind.length() > 40) sKind = sKind.substring(0, 40);
            entry.put("serverName", sName.isEmpty() ? "Shiro PC" : sName);
            entry.put("serverKind", sKind.isEmpty() ? "shiro-pc" : sKind);
            entry.put("port", port);
            entry.put("url", url);
            String tsUrl = obj.optString("tailscaleUrl", "").trim();
            if (tsUrl.length() <= 160 && isValidTailscaleUrl(tsUrl)) entry.put("tailscaleUrl", tsUrl);
            String mac = obj.optString("mac", "").trim();
            if (!mac.isEmpty() && mac.length() <= 32) entry.put("mac", mac);
            found.put(url, entry);
          } catch (SocketTimeoutException ignored) {
            // Keep listening until overall deadline expires.
          } catch (Exception ignored) {}
        }
      } catch (Exception ignored) {
      } finally {
        if (socket != null) {
          try { socket.close(); } catch (Exception ignored) {}
        }
      }

      JSArray list = new JSArray();
      for (JSObject item : found.values()) list.put(item);
      JSObject result = new JSObject();
      result.put("servers", list);
      call.resolve(result);
    });
  }

  private int sendMagicPacketHex(String hex) {
    byte[] macBytes = new byte[6];
    for (int i = 0; i < 6; i++) {
      macBytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    byte[] packet = new byte[102];
    for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
    for (int i = 0; i < 16; i++) System.arraycopy(macBytes, 0, packet, 6 + i * 6, 6);

    int sent = 0;
    DatagramSocket socket = null;
    try {
      socket = new DatagramSocket();
      socket.setBroadcast(true);
      Set<InetAddress> targets = new HashSet<>();
      try { targets.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignored) {}
      try {
        Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
        while (ifaces != null && ifaces.hasMoreElements()) {
          NetworkInterface iface = ifaces.nextElement();
          if (!iface.isUp() || iface.isLoopback()) continue;
          for (InterfaceAddress addr : iface.getInterfaceAddresses()) {
            InetAddress bcast = addr.getBroadcast();
            if (bcast != null) targets.add(bcast);
          }
        }
      } catch (Exception ignored) {}

      for (InetAddress target : targets) {
        try {
          socket.send(new DatagramPacket(packet, packet.length, target, 9));
          sent++;
        } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {
    } finally {
      if (socket != null) {
        try { socket.close(); } catch (Exception ignored) {}
      }
    }
    return sent;
  }

  private String normalizeMacHex(String raw) {
    if (raw == null) return "";
    String hex = raw.replaceAll("[^a-fA-F0-9]", "").toUpperCase(Locale.ROOT);
    if (hex.length() != 12 || "000000000000".equals(hex) || "FFFFFFFFFFFF".equals(hex)) return "";
    return hex;
  }

  private boolean isValidTailscaleUrl(String raw) {
    if (raw == null || raw.isEmpty() || raw.length() > 256) return false;
    try {
      java.net.URI u = java.net.URI.create(raw);
      String scheme = u.getScheme();
      if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) return false;
      String h = u.getHost();
      if (h == null || h.isEmpty()) return false;
      String lower = h.toLowerCase(Locale.ROOT);
      if (lower.endsWith(".ts.net")) return true;
      String[] parts = lower.split("\\.");
      if (parts.length == 4) {
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        int c = Integer.parseInt(parts[2]);
        int d = Integer.parseInt(parts[3]);
        return a == 100 && b >= 64 && b <= 127 && c >= 0 && c <= 255 && d >= 0 && d <= 255;
      }
    } catch (Exception ignored) {}
    return false;
  }

  private InetAddress detectTailscaleInetAddress() {
    try {
      Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
      while (ifaces != null && ifaces.hasMoreElements()) {
        NetworkInterface iface = ifaces.nextElement();
        if (!iface.isUp() || iface.isLoopback()) continue;
        // Require a VPN/tunnel interface name so carrier cellular CGNAT (100.64.0.0/10 on rmnet/ccmni/wwan)
        // is never mistaken for Tailscale or bound by the WoL relay.
        String name = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
        if (!(name.startsWith("tun") || name.startsWith("tailscale") || name.startsWith("utun") || name.startsWith("wg"))) {
          continue;
        }
        Enumeration<InetAddress> addrs = iface.getInetAddresses();
        while (addrs.hasMoreElements()) {
          InetAddress a = addrs.nextElement();
          if (!(a instanceof Inet4Address)) continue;
          byte[] b = a.getAddress();
          int b0 = b[0] & 0xFF;
          int b1 = b[1] & 0xFF;
          if (b0 == 100 && b1 >= 64 && b1 <= 127) {
            return a;
          }
        }
      }
    } catch (Exception ignored) {}
    return null;
  }

  private String detectTailscaleIp() {
    InetAddress addr = detectTailscaleInetAddress();
    return addr != null ? addr.getHostAddress() : "";
  }

  private JSObject buildRelayStatus() {
    boolean running = relayServerSocket != null && !relayServerSocket.isClosed();
    String tsIp = detectTailscaleIp();
    JSObject res = new JSObject();
    res.put("running", running);
    res.put("port", relayPort);
    res.put("tailscaleIp", tsIp);
    res.put("relayUrl", !tsIp.isEmpty() ? ("http://" + tsIp + ":" + relayPort + "/wake") : "");
    return res;
  }

  private void stopRelayInternal() {
    ServerSocket s = relayServerSocket;
    relayServerSocket = null;
    if (s != null) {
      try { s.close(); } catch (Exception ignored) {}
    }
    Thread t = relayThread;
    relayThread = null;
    if (t != null) t.interrupt();
  }

  private static boolean isAllowedCorsOrigin(String origin) {
    if (origin == null || origin.isEmpty()) return false;
    String o = origin.trim();
    if ("null".equals(o) || "file://".equals(o)) return true;
    String lower = o.toLowerCase(Locale.ROOT);
    if ("capacitor://localhost".equals(lower) || "ionic://localhost".equals(lower)) return true;
    return lower.matches("^https?://(localhost|127\\.0\\.0\\.1)(:\\d{1,5})?$");
  }

  private void writeHttpJson(OutputStream out, int code, String statusText, String json) {
    writeHttpJson(out, code, statusText, json, null);
  }

  private void writeHttpJson(OutputStream out, int code, String statusText, String json, String allowedOrigin) {
    try {
      byte[] body = json.getBytes(StandardCharsets.UTF_8);
      StringBuilder headers = new StringBuilder();
      headers.append("HTTP/1.1 ").append(code).append(" ").append(statusText).append("\r\n");
      if (allowedOrigin != null && !allowedOrigin.isEmpty()) {
        headers.append("Access-Control-Allow-Origin: ").append(allowedOrigin).append("\r\n");
        headers.append("Vary: Origin\r\n");
      }
      headers.append("Content-Type: application/json\r\n");
      headers.append("Content-Length: ").append(body.length).append("\r\n");
      headers.append("Connection: close\r\n\r\n");
      out.write(headers.toString().getBytes(StandardCharsets.UTF_8));
      out.write(body);
      out.flush();
    } catch (Exception ignored) {}
  }

  private String readBoundedLine(InputStream in, long deadlineMs) throws Exception {
    ByteArrayOutputStream buf = new ByteArrayOutputStream(128);
    int b;
    while (true) {
      if (System.currentTimeMillis() > deadlineMs) throw new SocketTimeoutException("Request deadline exceeded");
      b = in.read();
      if (b == -1) {
        return buf.size() == 0 ? null : buf.toString(StandardCharsets.UTF_8.name());
      }
      if (b == '\n') break;
      if (b != '\r') {
        if (buf.size() >= MAX_HEADER_LINE_BYTES) throw new IllegalArgumentException("Header line too long");
        buf.write(b);
      }
    }
    return buf.toString(StandardCharsets.UTF_8.name());
  }

  private void handleRelayClient(Socket client) {
    try (Socket s = client) {
      long deadlineMs = System.currentTimeMillis() + MAX_REQUEST_MS;
      s.setSoTimeout(2500);
      BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 2048);
      OutputStream out = s.getOutputStream();
      String reqLine = readBoundedLine(in, deadlineMs);
      if (reqLine == null || reqLine.isEmpty()) return;
      String[] parts = reqLine.split(" ");
      String method = parts.length > 0 ? parts[0] : "";
      String path = parts.length > 1 ? parts[1] : "/";

      String authHeader = "";
      String originHeader = "";
      int contentLength = 0;
      int headerCount = 0;
      String line;
      while ((line = readBoundedLine(in, deadlineMs)) != null && !line.isEmpty()) {
        if (++headerCount > MAX_HEADER_COUNT) {
          writeHttpJson(out, 431, "Request Header Fields Too Large", "{\"ok\":false,\"error\":\"Too many headers\"}");
          return;
        }
        int colon = line.indexOf(':');
        if (colon > 0) {
          String key = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
          String val = line.substring(colon + 1).trim();
          if ("authorization".equals(key)) authHeader = val;
          else if ("origin".equals(key)) originHeader = val;
          else if ("content-length".equals(key)) {
            try { contentLength = Math.max(0, Math.min(8192, Integer.parseInt(val))); } catch (Exception ignored) {}
          }
        }
      }

      String corsOrigin = isAllowedCorsOrigin(originHeader) ? originHeader.trim() : null;

      if ("OPTIONS".equalsIgnoreCase(method)) {
        if (corsOrigin == null) {
          writeHttpJson(out, 403, "Forbidden", "{\"ok\":false,\"error\":\"Origin not allowed\"}");
          return;
        }
        String resp = "HTTP/1.1 204 No Content\r\n"
            + "Access-Control-Allow-Origin: " + corsOrigin + "\r\n"
            + "Access-Control-Allow-Methods: POST, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Authorization, Content-Type\r\n"
            + "Access-Control-Max-Age: 600\r\n"
            + "Vary: Origin\r\n"
            + "Content-Length: 0\r\n"
            + "Connection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.UTF_8));
        out.flush();
        return;
      }

      String suppliedToken = authHeader.toLowerCase(Locale.ROOT).startsWith("bearer ")
          ? authHeader.substring(7).trim()
          : "";
      String expected = relayToken;
      if (expected.isEmpty() || !MessageDigest.isEqual(suppliedToken.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8))) {
        writeHttpJson(out, 401, "Unauthorized", "{\"ok\":false,\"error\":\"Unauthorized\"}", corsOrigin);
        return;
      }

      if (!"POST".equalsIgnoreCase(method) || !("/wake".equals(path) || path.startsWith("/wake?"))) {
        writeHttpJson(out, 404, "Not Found", "{\"ok\":false,\"error\":\"Not found\"}", corsOrigin);
        return;
      }

      // Drain bounded request body if present.
      if (contentLength > 0) {
        byte[] buf = new byte[contentLength];
        int read = 0;
        while (read < contentLength) {
          if (System.currentTimeMillis() > deadlineMs) throw new SocketTimeoutException("Body read deadline exceeded");
          int n = in.read(buf, read, contentLength - read);
          if (n <= 0) break;
          read += n;
        }
      }

      // Only wake the configured paired PC MAC address; ignore arbitrary caller-supplied MACs.
      String hex = normalizeMacHex(relayDefaultMac);
      if (hex.isEmpty()) {
        writeHttpJson(out, 400, "Bad Request", "{\"ok\":false,\"error\":\"No paired PC MAC configured\"}", corsOrigin);
        return;
      }
      int sent = sendMagicPacketHex(hex);
      writeHttpJson(out, 200, "OK", "{\"ok\":" + (sent > 0) + ",\"sent\":" + sent + "}", corsOrigin);
    } catch (Exception ignored) {}
  }

  @PluginMethod
  public void wakeOnLan(PluginCall call) {
    final String hex = normalizeMacHex(call.getString("mac", ""));
    if (hex.isEmpty()) {
      JSObject res = new JSObject();
      res.put("ok", false);
      res.put("error", "Invalid MAC address");
      call.resolve(res);
      return;
    }

    runOnExecutor(call, () -> {
      int sent = sendMagicPacketHex(hex);
      JSObject res = new JSObject();
      res.put("ok", sent > 0);
      res.put("sent", sent);
      call.resolve(res);
    });
  }

  @PluginMethod
  public void startWolRelay(PluginCall call) {
    final int port = Math.max(1024, Math.min(65535, call.getInt("port", DEFAULT_WOL_RELAY_PORT)));
    final String token = call.getString("token", "");
    final String defaultMac = normalizeMacHex(call.getString("mac", ""));
    if (token == null || token.trim().isEmpty()) {
      JSObject res = buildRelayStatus();
      res.put("ok", false);
      res.put("error", "Pair with your PC first so the relay has a shared access token.");
      call.resolve(res);
      return;
    }
    if (defaultMac.isEmpty()) {
      JSObject res = buildRelayStatus();
      res.put("ok", false);
      res.put("error", "Pair with your PC first so the relay knows its MAC address.");
      call.resolve(res);
      return;
    }

    runOnExecutor(call, () -> {
      stopRelayInternal();
      InetAddress tsAddr = detectTailscaleInetAddress();
      if (tsAddr == null) {
        JSObject res = buildRelayStatus();
        res.put("ok", false);
        res.put("error", "Connect Tailscale on this TV before starting the remote WoL relay.");
        call.resolve(res);
        return;
      }
      relayPort = port;
      relayToken = token.trim();
      relayDefaultMac = defaultMac;
      try {
        final ServerSocket ss = new ServerSocket(port, 16, tsAddr);
        relayServerSocket = ss;
        Thread t = new Thread(() -> {
          while (!ss.isClosed()) {
            try {
              Socket client = ss.accept();
              try {
                relayPool.execute(() -> handleRelayClient(client));
              } catch (RejectedExecutionException rejected) {
                try { client.close(); } catch (Exception ignoredClose) {}
              }
            } catch (Exception ignored) {
              if (ss.isClosed()) break;
              try { Thread.sleep(100L); } catch (InterruptedException ie) { break; }
            }
          }
        }, "ShiroWolRelay");
        t.setDaemon(true);
        t.start();
        relayThread = t;
        JSObject res = buildRelayStatus();
        res.put("ok", true);
        call.resolve(res);
      } catch (Exception e) {
        JSObject res = buildRelayStatus();
        res.put("ok", false);
        res.put("error", e.getMessage() != null ? e.getMessage() : "Could not bind relay port");
        call.resolve(res);
      }
    });
  }

  @PluginMethod
  public void stopWolRelay(PluginCall call) {
    runOnExecutor(call, () -> {
      stopRelayInternal();
      JSObject res = buildRelayStatus();
      res.put("ok", true);
      call.resolve(res);
    });
  }

  @PluginMethod
  public void getWolRelayStatus(PluginCall call) {
    runOnExecutor(call, () -> {
      JSObject res = buildRelayStatus();
      res.put("ok", true);
      call.resolve(res);
    });
  }

  private boolean isPackageInstalled(String pkg) {
    try {
      getContext().getPackageManager().getPackageInfo(pkg, 0);
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  @PluginMethod
  public void getDeviceSetupStatus(PluginCall call) {
    runOnExecutor(call, () -> {
      Context ctx = getContext();
      boolean tailscaleInstalled = isPackageInstalled("com.tailscale.ipn");
      String tailscaleIp = detectTailscaleIp();
      boolean batteryUnrestricted = false;
      try {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          batteryUnrestricted = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        }
      } catch (Exception ignored) {}

      JSObject res = new JSObject();
      res.put("ok", true);
      res.put("tailscaleInstalled", tailscaleInstalled);
      res.put("tailscaleConnected", !tailscaleIp.isEmpty());
      res.put("tailscaleIp", tailscaleIp);
      res.put("batteryUnrestricted", batteryUnrestricted);
      boolean is24Hour = false;
      try { is24Hour = DateFormat.is24HourFormat(ctx); } catch (Exception ignored) {}
      res.put("is24Hour", is24Hour);
      call.resolve(res);
    });
  }

  @PluginMethod
  public void openTailscaleSetup(PluginCall call) {
    Context ctx = getContext();
    try {
      if (isPackageInstalled("com.tailscale.ipn")) {
        PackageManager pm = ctx.getPackageManager();
        Intent launch = pm.getLaunchIntentForPackage("com.tailscale.ipn");
        if (launch == null) {
          launch = pm.getLeanbackLaunchIntentForPackage("com.tailscale.ipn");
        }
        if (launch != null) {
          launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          ctx.startActivity(launch);
          call.resolve(new JSObject().put("ok", true).put("action", "opened"));
          return;
        }
      }
      UiModeManager uiModeManager = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
      boolean isTv = uiModeManager != null && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
      Intent playIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.tailscale.ipn"));
      playIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      try {
        ctx.startActivity(playIntent);
      } catch (Exception ignored) {
        if (isTv) {
          call.resolve(new JSObject().put("ok", false).put("error", "Install Tailscale from the Play Store on your TV."));
          return;
        }
        Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.tailscale.ipn"));
        webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(webIntent);
      }
      call.resolve(new JSObject().put("ok", true).put("action", "store"));
    } catch (Exception e) {
      call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "Could not open Tailscale"));
    }
  }

  @PluginMethod
  public void openBatterySettings(PluginCall call) {
    Context ctx = getContext();
    try {
      Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      try {
        ctx.startActivity(intent);
      } catch (Exception ignored) {
        Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
        details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(details);
      }
      call.resolve(new JSObject().put("ok", true));
    } catch (Exception e) {
      call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "Could not open battery settings"));
    }
  }

  @PluginMethod
  public void openPowerSettings(PluginCall call) {
    Context ctx = getContext();
    try {
      Intent intent = new Intent(Settings.ACTION_SETTINGS);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(intent);
      call.resolve(new JSObject().put("ok", true));
    } catch (Exception e) {
      call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "Could not open system settings"));
    }
  }

  @PluginMethod
  public void startVoiceSearch(PluginCall call) {
    try {
      Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
      intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
      intent.putExtra(RecognizerIntent.EXTRA_PROMPT, call.getString("prompt", "Search anime by voice"));
      startActivityForResult(call, intent, "handleVoiceSearchResult");
    } catch (Exception e) {
      call.resolve(new JSObject()
          .put("ok", false)
          .put("unavailable", true)
          .put("error", "Voice search is not available on this device."));
    }
  }

  @ActivityCallback
  private void handleVoiceSearchResult(PluginCall call, ActivityResult result) {
    if (call == null) return;
    if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
      call.resolve(new JSObject().put("ok", false).put("cancelled", true).put("query", ""));
      return;
    }
    java.util.ArrayList<String> matches = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
    String query = (matches != null && !matches.isEmpty() && matches.get(0) != null) ? matches.get(0).trim() : "";
    call.resolve(new JSObject().put("ok", !query.isEmpty()).put("cancelled", query.isEmpty()).put("query", query));
  }

  @PluginMethod
  public void updateResumeShortcut(PluginCall call) {
    Context ctx = getContext();
    try {
      int mediaId = call.getInt("mediaId", 0);
      int episode = call.getInt("episode", 1);
      String rawTitle = call.getString("title", "");
      if (mediaId <= 0) {
        call.resolve(new JSObject().put("ok", false));
        return;
      }
      String title = rawTitle != null ? rawTitle.trim() : "";
      if (title.isEmpty()) title = "Last Anime";
      String shortLabel = episode > 0 ? ("Resume Ep " + episode) : "Resume Watching";
      String longLabel = "Resume " + title + (episode > 0 ? (" Ep " + episode) : "");
      if (longLabel.length() > 40) longLabel = longLabel.substring(0, 39) + "...";

      Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("shiro://anime/" + mediaId + "?episode=" + Math.max(0, episode)));
      intent.setClass(ctx, MainActivity.class);
      intent.setPackage(ctx.getPackageName());

      ShortcutInfoCompat shortcut = new ShortcutInfoCompat.Builder(ctx, "resume_last")
          .setShortLabel(shortLabel)
          .setLongLabel(longLabel)
          .setIcon(IconCompat.createWithResource(ctx, R.mipmap.ic_launcher))
          .setIntent(intent)
          .setRank(0)
          .build();
      ShortcutManagerCompat.pushDynamicShortcut(ctx, shortcut);
      call.resolve(new JSObject().put("ok", true));
    } catch (Exception e) {
      call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "Could not update shortcut"));
    }
  }

  private boolean lanSyncMarkPacketSeen(String packetId) {
    if (packetId == null || packetId.isEmpty()) return false;
    synchronized (lanSyncSeenPackets) {
      if (lanSyncSeenPackets.contains(packetId)) return true;
      lanSyncSeenPackets.add(packetId);
      while (lanSyncSeenPackets.size() > LAN_SYNC_SEEN_MAX) {
        Iterator<String> it = lanSyncSeenPackets.iterator();
        if (it.hasNext()) {
          it.next();
          it.remove();
        } else {
          break;
        }
      }
      return false;
    }
  }

  private JSArray buildLanSyncPeersArray() {
    long now = System.currentTimeMillis();
    JSArray arr = new JSArray();
    for (Iterator<Map.Entry<String, LanPeer>> it = lanSyncPeers.entrySet().iterator(); it.hasNext(); ) {
      LanPeer p = it.next().getValue();
      if (now - p.lastSeenAt > LAN_SYNC_PEER_TTL_MS) {
        it.remove();
        continue;
      }
      JSObject obj = new JSObject();
      obj.put("deviceId", p.deviceId);
      obj.put("deviceName", p.deviceName);
      obj.put("deviceKind", p.deviceKind);
      obj.put("ip", p.ip);
      obj.put("syncPort", p.syncPort);
      obj.put("lastSeenAt", p.lastSeenAt);
      arr.put(obj);
    }
    return arr;
  }

  private void emitLanSyncPeers() {
    try {
      JSObject payload = new JSObject();
      payload.put("peers", buildLanSyncPeersArray());
      notifyListeners("lanSyncPeersChanged", payload);
    } catch (Exception ignored) {}
  }

  private void emitLanSyncRemoteUpdate(String payloadJson, LanPeer peer) {
    if (payloadJson == null || payloadJson.isEmpty()) return;
    try {
      JSObject ev = new JSObject();
      ev.put("payloadJson", payloadJson);
      if (peer != null) {
        JSObject pObj = new JSObject();
        pObj.put("deviceId", peer.deviceId);
        pObj.put("deviceName", peer.deviceName);
        pObj.put("deviceKind", peer.deviceKind);
        pObj.put("ip", peer.ip);
        ev.put("peer", pObj);
      }
      notifyListeners("lanSyncRemoteUpdate", ev);
    } catch (Exception ignored) {}
  }

  private void sendLanSyncUdpBytes(byte[] data, String unicastIp) {
    MulticastSocket sock = lanSyncUdpSocket;
    if (!lanSyncRunning || sock == null || sock.isClosed() || data == null || data.length == 0) return;
    if (unicastIp != null && !unicastIp.isEmpty()) {
      try {
        InetAddress addr = InetAddress.getByName(unicastIp);
        sock.send(new DatagramPacket(data, data.length, addr, LAN_SYNC_PORT));
      } catch (Exception ignored) {}
      return;
    }
    try {
      InetAddress mcast = InetAddress.getByName(LAN_SYNC_MULTICAST);
      sock.send(new DatagramPacket(data, data.length, mcast, LAN_SYNC_PORT));
    } catch (Exception ignored) {}
    Set<InetAddress> targets = new HashSet<>();
    try { targets.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignored) {}
    try {
      Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
      while (ifaces != null && ifaces.hasMoreElements()) {
        NetworkInterface iface = ifaces.nextElement();
        if (!iface.isUp() || iface.isLoopback()) continue;
        for (InterfaceAddress addr : iface.getInterfaceAddresses()) {
          InetAddress bcast = addr.getBroadcast();
          if (bcast != null) targets.add(bcast);
        }
      }
    } catch (Exception ignored) {}
    for (InetAddress target : targets) {
      try {
        sock.send(new DatagramPacket(data, data.length, target, LAN_SYNC_PORT));
      } catch (Exception ignored) {}
    }
  }

  private void sendLanSyncControlPacket(String type, String unicastIp) {
    if (!lanSyncRunning) return;
    try {
      String packetId = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
      lanSyncMarkPacketSeen(packetId);
      JSONObject pkt = new JSONObject();
      pkt.put("magic", LAN_SYNC_MAGIC);
      pkt.put("type", type);
      pkt.put("packetId", packetId);
      pkt.put("deviceId", lanSyncDeviceId);
      pkt.put("deviceName", lanSyncDeviceName);
      pkt.put("deviceKind", lanSyncDeviceKind);
      pkt.put("syncPort", lanSyncHttpPort);
      pkt.put("revision", lanSyncRevision);
      byte[] bytes = pkt.toString().getBytes(StandardCharsets.UTF_8);
      sendLanSyncUdpBytes(bytes, unicastIp);
    } catch (Exception ignored) {}
  }

  private void syncWithLanPeerAsync(final LanPeer peer) {
    if (!lanSyncRunning || peer == null || peer.ip == null || peer.ip.isEmpty() || peer.syncPort <= 0) return;
    if (!lanSyncInFlightPulls.add(peer.deviceId)) return;
    try {
      lanSyncPool.execute(() -> {
        HttpURLConnection conn = null;
        try {
          InetAddress addr = InetAddress.getByName(peer.ip);
          if (isPublicAddress(addr)) return;
          URL url = new URL("http://" + peer.ip + ":" + peer.syncPort + "/lansync/v1/merge");
          conn = (HttpURLConnection) url.openConnection();
          conn.setRequestMethod("POST");
          conn.setConnectTimeout(4000);
          conn.setReadTimeout(6000);
          conn.setDoOutput(true);
          conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
          conn.setRequestProperty("Accept", "application/json");
          JSONObject reqBody = new JSONObject();
          reqBody.put("magic", LAN_SYNC_MAGIC);
          reqBody.put("deviceId", lanSyncDeviceId);
          reqBody.put("deviceName", lanSyncDeviceName);
          reqBody.put("deviceKind", lanSyncDeviceKind);
          reqBody.put("revision", lanSyncRevision);
          reqBody.put("snapshot", new JSONObject(lanSyncSnapshotJson));
          byte[] outBytes = reqBody.toString().getBytes(StandardCharsets.UTF_8);
          try (OutputStream os = conn.getOutputStream()) {
            os.write(outBytes);
          }
          int status = conn.getResponseCode();
          if (status < 200 || status >= 300) return;
          InputStream in = conn.getInputStream();
          ByteArrayOutputStream baos = new ByteArrayOutputStream();
          byte[] buf = new byte[8192];
          int total = 0;
          int n;
          while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > LAN_SYNC_MAX_SNAPSHOT_BYTES) return;
            baos.write(buf, 0, n);
          }
          String respText = new String(baos.toByteArray(), StandardCharsets.UTF_8);
          JSONObject resp = new JSONObject(respText);
          if (!resp.optBoolean("ok", false)) return;
          long peerRev = Math.max(0L, resp.optLong("revision", 0L));
          peer.lastSeenAt = System.currentTimeMillis();
          peer.revision = Math.max(peer.revision, peerRev);
          peer.lastSyncedRevision = Math.max(peer.lastSyncedRevision, peerRev);
          JSONObject snapObj = resp.optJSONObject("snapshot");
          if (snapObj != null) {
            emitLanSyncRemoteUpdate(snapObj.toString(), peer);
          }
        } catch (Exception ignored) {
        } finally {
          if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) {}
          }
          lanSyncInFlightPulls.remove(peer.deviceId);
        }
      });
    } catch (RejectedExecutionException ignored) {
      lanSyncInFlightPulls.remove(peer.deviceId);
    }
  }

  private void handleLanSyncHttpClient(Socket client) {
    try (Socket s = client) {
      s.setSoTimeout(5000);
      InetAddress remote = s.getInetAddress();
      if (remote == null || isPublicAddress(remote)) {
        writeSimpleHttpJson(s.getOutputStream(), 403, "{\"ok\":false,\"error\":\"LAN access only\"}");
        return;
      }
      BufferedInputStream in = new BufferedInputStream(s.getInputStream());
      String reqLine = readAsciiLine(in, MAX_HEADER_LINE_BYTES);
      if (reqLine == null || reqLine.isEmpty()) return;
      String[] parts = reqLine.split(" ");
      if (parts.length < 2) return;
      String method = parts[0].trim().toUpperCase(Locale.ROOT);
      String path = parts[1].trim();
      int qIdx = path.indexOf('?');
      if (qIdx >= 0) path = path.substring(0, qIdx);

      int contentLength = 0;
      int headerCount = 0;
      String line;
      while ((line = readAsciiLine(in, MAX_HEADER_LINE_BYTES)) != null && !line.isEmpty()) {
        if (++headerCount > MAX_HEADER_COUNT) break;
        int colon = line.indexOf(':');
        if (colon > 0) {
          String k = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
          String v = line.substring(colon + 1).trim();
          if ("content-length".equals(k)) {
            try { contentLength = Integer.parseInt(v); } catch (Exception ignored) { contentLength = -1; }
          }
        }
      }

      if ("GET".equals(method) && "/lansync/v1/snapshot".equals(path)) {
        JSONObject resp = new JSONObject();
        resp.put("ok", true);
        resp.put("magic", LAN_SYNC_MAGIC);
        resp.put("deviceId", lanSyncDeviceId);
        resp.put("deviceName", lanSyncDeviceName);
        resp.put("deviceKind", lanSyncDeviceKind);
        resp.put("revision", lanSyncRevision);
        resp.put("snapshot", new JSONObject(lanSyncSnapshotJson));
        writeSimpleHttpJson(s.getOutputStream(), 200, resp.toString());
        return;
      }

      if ("POST".equals(method) && "/lansync/v1/merge".equals(path)) {
        if (contentLength < 0 || contentLength > LAN_SYNC_MAX_SNAPSHOT_BYTES) {
          writeSimpleHttpJson(s.getOutputStream(), 413, "{\"ok\":false,\"error\":\"Payload too large\"}");
          return;
        }
        byte[] bodyBytes = new byte[contentLength];
        int read = 0;
        while (read < contentLength) {
          int n = in.read(bodyBytes, read, contentLength - read);
          if (n == -1) break;
          read += n;
        }
        String bodyStr = new String(bodyBytes, 0, read, StandardCharsets.UTF_8);
        JSONObject bodyObj = new JSONObject(bodyStr);
        String senderId = bodyObj.optString("deviceId", "").trim();
        if (!senderId.equals(lanSyncDeviceId)) {
          JSONObject incomingSnap = bodyObj.optJSONObject("snapshot");
          if (incomingSnap != null) {
            LanPeer peer = lanSyncPeers.get(senderId);
            if (peer == null && !senderId.isEmpty()) {
              peer = new LanPeer(
                  senderId,
                  bodyObj.optString("deviceName", "Shiro Device"),
                  bodyObj.optString("deviceKind", "desktop"),
                  remote.getHostAddress(),
                  0,
                  bodyObj.optLong("revision", 0L)
              );
            }
            emitLanSyncRemoteUpdate(incomingSnap.toString(), peer);
          }
        }
        JSONObject resp = new JSONObject();
        resp.put("ok", true);
        resp.put("magic", LAN_SYNC_MAGIC);
        resp.put("deviceId", lanSyncDeviceId);
        resp.put("deviceName", lanSyncDeviceName);
        resp.put("deviceKind", lanSyncDeviceKind);
        resp.put("revision", lanSyncRevision);
        resp.put("snapshot", new JSONObject(lanSyncSnapshotJson));
        writeSimpleHttpJson(s.getOutputStream(), 200, resp.toString());
        return;
      }

      writeSimpleHttpJson(s.getOutputStream(), 404, "{\"ok\":false,\"error\":\"not found\"}");
    } catch (Exception ignored) {}
  }

  private void writeSimpleHttpJson(OutputStream os, int statusCode, String json) throws IOException {
    byte[] body = json.getBytes(StandardCharsets.UTF_8);
    String reason = statusCode == 200 ? "OK" : (statusCode == 403 ? "Forbidden" : (statusCode == 413 ? "Payload Too Large" : "Not Found"));
    String header = "HTTP/1.1 " + statusCode + " " + reason + "\r\n"
        + "Content-Type: application/json; charset=utf-8\r\n"
        + "Content-Length: " + body.length + "\r\n"
        + "Cache-Control: no-store\r\n"
        + "Connection: close\r\n\r\n";
    os.write(header.getBytes(StandardCharsets.US_ASCII));
    os.write(body);
    os.flush();
  }

  private String readAsciiLine(InputStream in, int maxBytes) throws IOException {
    ByteArrayOutputStream baos = new ByteArrayOutputStream();
    int b;
    while ((b = in.read()) != -1) {
      if (b == '\n') break;
      if (b != '\r') {
        if (baos.size() < maxBytes) baos.write(b);
      }
    }
    if (b == -1 && baos.size() == 0) return null;
    return new String(baos.toByteArray(), StandardCharsets.US_ASCII);
  }

  private void stopLanSyncInternal() {
    lanSyncRunning = false;
    ScheduledFuture<?> hb = lanSyncHeartbeat;
    lanSyncHeartbeat = null;
    if (hb != null) {
      try { hb.cancel(true); } catch (Exception ignored) {}
    }
    MulticastSocket udp = lanSyncUdpSocket;
    lanSyncUdpSocket = null;
    if (udp != null) {
      try { udp.close(); } catch (Exception ignored) {}
    }
    ServerSocket srv = lanSyncHttpSocket;
    lanSyncHttpSocket = null;
    lanSyncHttpPort = 0;
    if (srv != null) {
      try { srv.close(); } catch (Exception ignored) {}
    }
    WifiManager.MulticastLock lock = lanSyncMulticastLock;
    lanSyncMulticastLock = null;
    if (lock != null) {
      try {
        if (lock.isHeld()) lock.release();
      } catch (Exception ignored) {}
    }
    if (!lanSyncPeers.isEmpty()) {
      lanSyncPeers.clear();
      emitLanSyncPeers();
    }
  }

  @PluginMethod
  public void startLanSync(PluginCall call) {
    final String devId = call.getString("deviceId", "").trim();
    final String devName = call.getString("deviceName", "").trim();
    final String devKind = call.getString("deviceKind", "mobile").trim().toLowerCase(Locale.ROOT);
    if (!devId.isEmpty()) lanSyncDeviceId = devId.length() > 80 ? devId.substring(0, 80) : devId;
    if (!devName.isEmpty()) lanSyncDeviceName = devName.length() > 80 ? devName.substring(0, 80) : devName;
    if ("tv".equals(devKind) || "mobile".equals(devKind) || "desktop".equals(devKind)) {
      lanSyncDeviceKind = devKind;
    }

    runOnExecutor(call, () -> {
      if (lanSyncRunning) {
        JSObject res = new JSObject();
        res.put("running", true);
        res.put("syncPort", lanSyncHttpPort);
        res.put("peers", buildLanSyncPeersArray());
        call.resolve(res);
        return;
      }
      try {
        // Acquire MulticastLock so Android Wi-Fi chip delivers UDP multicast/broadcast packets reliably while active.
        try {
          WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
          if (wm != null) {
            WifiManager.MulticastLock lock = wm.createMulticastLock("shiro-lan-sync");
            lock.setReferenceCounted(false);
            lock.acquire();
            lanSyncMulticastLock = lock;
          }
        } catch (Exception ignored) {}

        ServerSocket srv = new ServerSocket(0);
        srv.setReuseAddress(true);
        lanSyncHttpSocket = srv;
        lanSyncHttpPort = srv.getLocalPort();

        MulticastSocket udp = new MulticastSocket(null);
        udp.setReuseAddress(true);
        udp.bind(new InetSocketAddress(LAN_SYNC_PORT));
        udp.setBroadcast(true);
        try { udp.setTimeToLive(1); } catch (Exception ignored) {}
        try { udp.joinGroup(InetAddress.getByName(LAN_SYNC_MULTICAST)); } catch (Exception ignored) {}
        lanSyncUdpSocket = udp;
        lanSyncRunning = true;

        Thread httpThread = new Thread(() -> {
          while (lanSyncRunning && lanSyncHttpSocket != null && !lanSyncHttpSocket.isClosed()) {
            try {
              final Socket client = lanSyncHttpSocket.accept();
              lanSyncPool.execute(() -> handleLanSyncHttpClient(client));
            } catch (Exception ignored) {
              if (!lanSyncRunning) break;
            }
          }
        }, "shiro-lansync-http");
        httpThread.setDaemon(true);
        httpThread.start();

        Thread udpThread = new Thread(() -> {
          byte[] buf = new byte[8192];
          while (lanSyncRunning && lanSyncUdpSocket != null && !lanSyncUdpSocket.isClosed()) {
            try {
              DatagramPacket rx = new DatagramPacket(buf, buf.length);
              lanSyncUdpSocket.receive(rx);
              InetAddress srcAddr = rx.getAddress();
              if (srcAddr == null || isPublicAddress(srcAddr)) continue;
              String ip = srcAddr.getHostAddress();
              if (ip == null || ip.isEmpty()) continue;
              String body = new String(rx.getData(), rx.getOffset(), rx.getLength(), StandardCharsets.UTF_8).trim();
              if (body.isEmpty() || body.length() > 8192) continue;
              JSONObject obj = new JSONObject(body);
              if (!LAN_SYNC_MAGIC.equals(obj.optString("magic", ""))) continue;
              String peerId = obj.optString("deviceId", "").trim();
              if (peerId.isEmpty() || peerId.equals(lanSyncDeviceId)) continue;
              String packetId = obj.optString("packetId", "").trim();
              if (!packetId.isEmpty() && lanSyncMarkPacketSeen(packetId)) continue;

              String type = obj.optString("type", "");
              String pName = obj.optString("deviceName", "Shiro Device").trim();
              if (pName.length() > 80) pName = pName.substring(0, 80);
              String pKind = obj.optString("deviceKind", "desktop").trim().toLowerCase(Locale.ROOT);
              if (!"tv".equals(pKind) && !"mobile".equals(pKind) && !"desktop".equals(pKind)) pKind = "desktop";
              int pPort = obj.optInt("syncPort", 0);
              long pRev = Math.max(0L, obj.optLong("revision", 0L));

              LanPeer prev = lanSyncPeers.get(peerId);
              boolean isNew = (prev == null);
              LanPeer peer;
              if (isNew) {
                peer = new LanPeer(peerId, pName, pKind, ip, pPort, pRev);
                lanSyncPeers.put(peerId, peer);
              } else {
                peer = prev;
                boolean changed = !pName.equals(peer.deviceName) || !ip.equals(peer.ip);
                peer.deviceName = pName;
                peer.deviceKind = pKind;
                peer.ip = ip;
                if (pPort > 0) peer.syncPort = pPort;
                peer.revision = Math.max(peer.revision, pRev);
                peer.lastSeenAt = System.currentTimeMillis();
                if (changed) emitLanSyncPeers();
              }
              if (isNew) emitLanSyncPeers();

              if ("hello".equals(type)) {
                sendLanSyncControlPacket("announce", ip);
                if (peer.syncPort > 0 && (isNew || pRev > peer.lastSyncedRevision)) {
                  syncWithLanPeerAsync(peer);
                }
              } else if ("announce".equals(type) || "changed".equals(type)) {
                if (peer.syncPort > 0 && (isNew || "changed".equals(type) || pRev > peer.lastSyncedRevision)) {
                  syncWithLanPeerAsync(peer);
                }
              } else if ("delta".equals(type)) {
                JSONObject deltaObj = obj.optJSONObject("delta");
                if (deltaObj != null) {
                  peer.lastSyncedRevision = Math.max(peer.lastSyncedRevision, pRev);
                  emitLanSyncRemoteUpdate(deltaObj.toString(), peer);
                }
              }
            } catch (Exception ignored) {
              if (!lanSyncRunning) break;
            }
          }
        }, "shiro-lansync-udp");
        udpThread.setDaemon(true);
        udpThread.start();

        sendLanSyncControlPacket("hello", null);
        lanSyncHeartbeat = lanSyncScheduler.scheduleAtFixedRate(() -> {
          if (!lanSyncRunning) return;
          buildLanSyncPeersArray();
          sendLanSyncControlPacket("announce", null);
        }, 30L, 30L, TimeUnit.SECONDS);

        JSObject res = new JSObject();
        res.put("running", true);
        res.put("syncPort", lanSyncHttpPort);
        res.put("peers", buildLanSyncPeersArray());
        call.resolve(res);
      } catch (Exception e) {
        stopLanSyncInternal();
        JSObject res = new JSObject();
        res.put("running", false);
        res.put("error", e.getMessage() != null ? e.getMessage() : "Could not start LAN sync");
        res.put("peers", new JSArray());
        call.resolve(res);
      }
    });
  }

  @PluginMethod
  public void stopLanSync(PluginCall call) {
    runOnExecutor(call, () -> {
      stopLanSyncInternal();
      call.resolve(new JSObject().put("running", false).put("peers", new JSArray()));
    });
  }

  @PluginMethod
  public void updateLanSyncSnapshot(PluginCall call) {
    String raw = call.getString("snapshotJson", "");
    long rev = call.getLong("revision", System.currentTimeMillis());
    if (raw != null && !raw.isEmpty() && raw.length() <= LAN_SYNC_MAX_SNAPSHOT_BYTES) {
      lanSyncSnapshotJson = raw;
      if (rev > lanSyncRevision) lanSyncRevision = rev;
    }
    call.resolve(new JSObject().put("ok", true));
  }

  @PluginMethod
  public void broadcastLanSyncDelta(PluginCall call) {
    final String deltaJson = call.getString("deltaJson", "");
    final String snapshotJson = call.getString("snapshotJson", "");
    final long rev = Math.max(System.currentTimeMillis(), lanSyncRevision + 1L);
    if (snapshotJson != null && !snapshotJson.isEmpty() && snapshotJson.length() <= LAN_SYNC_MAX_SNAPSHOT_BYTES) {
      lanSyncSnapshotJson = snapshotJson;
    }
    lanSyncRevision = rev;
    runOnExecutor(call, () -> {
      if (!lanSyncRunning || deltaJson == null || deltaJson.isEmpty()) {
        call.resolve(new JSObject().put("ok", false));
        return;
      }
      try {
        String packetId = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        lanSyncMarkPacketSeen(packetId);
        JSONObject pkt = new JSONObject();
        pkt.put("magic", LAN_SYNC_MAGIC);
        pkt.put("type", "delta");
        pkt.put("packetId", packetId);
        pkt.put("deviceId", lanSyncDeviceId);
        pkt.put("deviceName", lanSyncDeviceName);
        pkt.put("deviceKind", lanSyncDeviceKind);
        pkt.put("syncPort", lanSyncHttpPort);
        pkt.put("revision", rev);
        pkt.put("delta", new JSONObject(deltaJson));
        byte[] bytes = pkt.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= LAN_SYNC_MAX_UDP_BYTES) {
          sendLanSyncUdpBytes(bytes, null);
          for (LanPeer peer : lanSyncPeers.values()) {
            if (peer != null && peer.ip != null && !peer.ip.isEmpty()) {
              sendLanSyncUdpBytes(bytes, peer.ip);
            }
          }
        } else {
          sendLanSyncControlPacket("changed", null);
          for (LanPeer peer : lanSyncPeers.values()) {
            if (peer.syncPort > 0) syncWithLanPeerAsync(peer);
          }
        }
        call.resolve(new JSObject().put("ok", true));
      } catch (Exception e) {
        call.resolve(new JSObject().put("ok", false));
      }
    });
  }

  @PluginMethod
  public void triggerLanSyncDiscovery(PluginCall call) {
    runOnExecutor(call, () -> {
      if (!lanSyncRunning) {
        call.resolve(new JSObject().put("ok", false));
        return;
      }
      sendLanSyncControlPacket("hello", null);
      for (LanPeer peer : lanSyncPeers.values()) {
        if (peer.syncPort > 0) syncWithLanPeerAsync(peer);
      }
      call.resolve(new JSObject().put("ok", true));
    });
  }

  @PluginMethod
  public void getLanSyncStatus(PluginCall call) {
    JSObject res = new JSObject();
    res.put("running", lanSyncRunning);
    res.put("syncPort", lanSyncHttpPort);
    res.put("peers", buildLanSyncPeersArray());
    call.resolve(res);
  }

  private void stopRemoteEventsInternal() {
    sseGen.incrementAndGet();
    HttpURLConnection conn = sseConn;
    sseConn = null;
    if (conn != null) {
      try { conn.disconnect(); } catch (Exception ignored) {}
    }
    Thread t = sseThread;
    sseThread = null;
    if (t != null && t != Thread.currentThread()) {
      try { t.interrupt(); } catch (Exception ignored) {}
    }
  }

  private void emitSseState(String sessionId, String state, int status, String error) {
    JSObject ev = new JSObject();
    ev.put("sessionId", sessionId);
    ev.put("state", state);
    if (status > 0) ev.put("status", status);
    if (error != null && !error.isEmpty()) ev.put("error", error);
    notifyListeners("remoteSseState", ev);
  }

  @PluginMethod
  public void startRemoteEvents(PluginCall call) {
    final String rawUrl = call.getString("url", "").trim();
    final String token = call.getString("token", "").trim();
    final String sessionId = call.getString("sessionId", "").trim();
    if (rawUrl.isEmpty() || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
      call.resolve(new JSObject().put("ok", false).put("error", "Invalid SSE URL"));
      return;
    }
    stopRemoteEventsInternal();
    final long myGen = sseGen.incrementAndGet();
    Thread t = new Thread(() -> {
      HttpURLConnection conn = null;
      try {
        URL parsed = new URL(rawUrl);
        conn = (HttpURLConnection) parsed.openConnection();
        conn.setRequestMethod("GET");
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(65000);
        conn.setUseCaches(false);
        conn.setRequestProperty("Accept", "text/event-stream");
        conn.setRequestProperty("Cache-Control", "no-cache");
        conn.setRequestProperty("Accept-Encoding", "identity");
        if (!token.isEmpty()) {
          conn.setRequestProperty("Authorization", "Bearer " + token);
        }
        sseConn = conn;
        int code = conn.getResponseCode();
        if (sseGen.get() != myGen) return;
        if (code == 401 || code == 403) {
          emitSseState(sessionId, "auth_error", code, "HTTP " + code);
          return;
        }
        if (code < 200 || code >= 300) {
          emitSseState(sessionId, "closed", code, "HTTP " + code);
          return;
        }
        emitSseState(sessionId, "open", code, "");
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8), 4096)) {
          String eventName = "message";
          StringBuilder dataBuf = new StringBuilder();
          boolean hasData = false;
          String line;
          while (sseGen.get() == myGen && (line = reader.readLine()) != null) {
            if (line.isEmpty()) {
              if (hasData) {
                JSObject ev = new JSObject();
                ev.put("sessionId", sessionId);
                ev.put("event", eventName);
                ev.put("data", dataBuf.toString());
                notifyListeners("remoteSseEvent", ev);
              }
              eventName = "message";
              dataBuf.setLength(0);
              hasData = false;
              continue;
            }
            if (line.startsWith(":")) continue;
            if (line.startsWith("event:")) {
              eventName = line.substring(6).trim();
            } else if (line.startsWith("data:")) {
              String piece = line.substring(5);
              if (piece.startsWith(" ")) piece = piece.substring(1);
              if (hasData) dataBuf.append('\n');
              if (dataBuf.length() + piece.length() > MAX_SSE_FRAME_CHARS) {
                throw new IOException("SSE frame buffer exceeded limit");
              }
              dataBuf.append(piece);
              hasData = true;
            }
          }
        }
        if (sseGen.get() == myGen) {
          emitSseState(sessionId, "closed", 0, "eof");
        }
      } catch (Exception e) {
        if (sseGen.get() == myGen) {
          emitSseState(sessionId, "closed", 0, e.getMessage() != null ? e.getMessage() : "disconnected");
        }
      } finally {
        if (conn != null) {
          try { conn.disconnect(); } catch (Exception ignored) {}
        }
        if (sseConn == conn) sseConn = null;
      }
    }, "ShiroRemoteSse");
    t.setDaemon(true);
    sseThread = t;
    t.start();
    call.resolve(new JSObject().put("ok", true));
  }

  @PluginMethod
  public void stopRemoteEvents(PluginCall call) {
    stopRemoteEventsInternal();
    call.resolve(new JSObject().put("ok", true));
  }

  @Override
  protected void handleOnDestroy() {
    unregisterNetworkTransportCallback();
    stopRemoteEventsInternal();
    stopLanSyncInternal();
    stopRelayInternal();
    lanSyncScheduler.shutdownNow();
    lanSyncPool.shutdownNow();
    relayPool.shutdownNow();
    dnsFetchPool.shutdownNow();
    executor.shutdownNow();
    super.handleOnDestroy();
  }

  /**
   * Delegating SSLSocket that preserves the real DNS hostname for TLS SNI when connecting
   * through an IP-pinned URL (`https://<resolved-ip>/...`). Android's internal OkHttp
   * `HttpsURLConnection` otherwise overwrites or strips SNI on the underlying Conscrypt socket
   * because the URL host is an IP literal, causing Cloudflare / vhost servers (Nyaa, AnimeTosho,
   * SeaDex, Mikan) to fail TLS handshakes or return the wrong default vhost certificate.
   */
  static final class SniPinnedSSLSocket extends SSLSocket {
    private final SSLSocket delegate;
    private final String sniHost;

    SniPinnedSSLSocket(SSLSocket delegate, String sniHost) {
      this.delegate = delegate;
      this.sniHost = sniHost;
      applySni(delegate.getSSLParameters());
    }

    private void applySni(SSLParameters base) {
      if (sniHost == null || sniHost.isEmpty()) return;
      try {
        SSLParameters params = base != null ? base : delegate.getSSLParameters();
        if (params != null) {
          params.setServerNames(Collections.singletonList(new SNIHostName(sniHost)));
          delegate.setSSLParameters(params);
        }
      } catch (Throwable ignored) {}
      try {
        delegate.getClass().getMethod("setHostname", String.class).invoke(delegate, sniHost);
      } catch (Throwable ignored) {}
    }

    @Override public void setSSLParameters(SSLParameters params) { applySni(params); }
    @Override public SSLParameters getSSLParameters() { return delegate.getSSLParameters(); }
    @Override public void startHandshake() throws IOException { applySni(delegate.getSSLParameters()); delegate.startHandshake(); }
    @Override public SSLSession getSession() { applySni(delegate.getSSLParameters()); return delegate.getSession(); }
    @Override public SSLSession getHandshakeSession() { return delegate.getHandshakeSession(); }
    @Override public InputStream getInputStream() throws IOException { applySni(delegate.getSSLParameters()); return delegate.getInputStream(); }
    @Override public OutputStream getOutputStream() throws IOException { applySni(delegate.getSSLParameters()); return delegate.getOutputStream(); }
    @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
    @Override public String[] getEnabledCipherSuites() { return delegate.getEnabledCipherSuites(); }
    @Override public void setEnabledCipherSuites(String[] suites) { delegate.setEnabledCipherSuites(suites); }
    @Override public String[] getSupportedProtocols() { return delegate.getSupportedProtocols(); }
    @Override public String[] getEnabledProtocols() { return delegate.getEnabledProtocols(); }
    @Override public void setEnabledProtocols(String[] protocols) { delegate.setEnabledProtocols(protocols); }
    @Override public void addHandshakeCompletedListener(HandshakeCompletedListener listener) { delegate.addHandshakeCompletedListener(listener); }
    @Override public void removeHandshakeCompletedListener(HandshakeCompletedListener listener) { delegate.removeHandshakeCompletedListener(listener); }
    @Override public void setUseClientMode(boolean mode) { delegate.setUseClientMode(mode); }
    @Override public boolean getUseClientMode() { return delegate.getUseClientMode(); }
    @Override public void setNeedClientAuth(boolean need) { delegate.setNeedClientAuth(need); }
    @Override public boolean getNeedClientAuth() { return delegate.getNeedClientAuth(); }
    @Override public void setWantClientAuth(boolean want) { delegate.setWantClientAuth(want); }
    @Override public boolean getWantClientAuth() { return delegate.getWantClientAuth(); }
    @Override public void setEnableSessionCreation(boolean flag) { delegate.setEnableSessionCreation(flag); }
    @Override public boolean getEnableSessionCreation() { return delegate.getEnableSessionCreation(); }
    @Override public void connect(SocketAddress endpoint) throws IOException { delegate.connect(endpoint); }
    @Override public void connect(SocketAddress endpoint, int timeout) throws IOException { delegate.connect(endpoint, timeout); }
    @Override public void bind(SocketAddress bindpoint) throws IOException { delegate.bind(bindpoint); }
    @Override public InetAddress getInetAddress() { return delegate.getInetAddress(); }
    @Override public InetAddress getLocalAddress() { return delegate.getLocalAddress(); }
    @Override public int getPort() { return delegate.getPort(); }
    @Override public int getLocalPort() { return delegate.getLocalPort(); }
    @Override public SocketAddress getRemoteSocketAddress() { return delegate.getRemoteSocketAddress(); }
    @Override public SocketAddress getLocalSocketAddress() { return delegate.getLocalSocketAddress(); }
    @Override public SocketChannel getChannel() { return delegate.getChannel(); }
    @Override public void setTcpNoDelay(boolean on) throws SocketException { delegate.setTcpNoDelay(on); }
    @Override public boolean getTcpNoDelay() throws SocketException { return delegate.getTcpNoDelay(); }
    @Override public void setSoLinger(boolean on, int linger) throws SocketException { delegate.setSoLinger(on, linger); }
    @Override public int getSoLinger() throws SocketException { return delegate.getSoLinger(); }
    @Override public void sendUrgentData(int data) throws IOException { delegate.sendUrgentData(data); }
    @Override public void setOOBInline(boolean on) throws SocketException { delegate.setOOBInline(on); }
    @Override public boolean getOOBInline() throws SocketException { return delegate.getOOBInline(); }
    @Override public synchronized void setSoTimeout(int timeout) throws SocketException { delegate.setSoTimeout(timeout); }
    @Override public synchronized int getSoTimeout() throws SocketException { return delegate.getSoTimeout(); }
    @Override public synchronized void setSendBufferSize(int size) throws SocketException { delegate.setSendBufferSize(size); }
    @Override public synchronized int getSendBufferSize() throws SocketException { return delegate.getSendBufferSize(); }
    @Override public synchronized void setReceiveBufferSize(int size) throws SocketException { delegate.setReceiveBufferSize(size); }
    @Override public synchronized int getReceiveBufferSize() throws SocketException { return delegate.getReceiveBufferSize(); }
    @Override public void setKeepAlive(boolean on) throws SocketException { delegate.setKeepAlive(on); }
    @Override public boolean getKeepAlive() throws SocketException { return delegate.getKeepAlive(); }
    @Override public void setTrafficClass(int tc) throws SocketException { delegate.setTrafficClass(tc); }
    @Override public int getTrafficClass() throws SocketException { return delegate.getTrafficClass(); }
    @Override public void setReuseAddress(boolean on) throws SocketException { delegate.setReuseAddress(on); }
    @Override public boolean getReuseAddress() throws SocketException { return delegate.getReuseAddress(); }
    @Override public synchronized void close() throws IOException { delegate.close(); }
    @Override public void shutdownInput() throws IOException { delegate.shutdownInput(); }
    @Override public void shutdownOutput() throws IOException { delegate.shutdownOutput(); }
    @Override public boolean isConnected() { return delegate.isConnected(); }
    @Override public boolean isBound() { return delegate.isBound(); }
    @Override public boolean isClosed() { return delegate.isClosed(); }
    @Override public boolean isInputShutdown() { return delegate.isInputShutdown(); }
    @Override public boolean isOutputShutdown() { return delegate.isOutputShutdown(); }
    @Override public void setPerformancePreferences(int connectionTime, int latency, int bandwidth) { delegate.setPerformancePreferences(connectionTime, latency, bandwidth); }
    @Override public String toString() { return delegate.toString(); }
  }
}
