package watch.shiru.plugin;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognizerIntent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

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
  private static final byte[] DISCOVERY_PAYLOAD = "SHIRU-DISCOVER-V1".getBytes(StandardCharsets.UTF_8);
  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final ExecutorService relayPool = new ThreadPoolExecutor(
      2, 4, 30L, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(8)
  );
  private volatile ServerSocket relayServerSocket = null;
  private volatile Thread relayThread = null;
  private volatile int relayPort = DEFAULT_WOL_RELAY_PORT;
  private volatile String relayToken = "";
  private volatile String relayDefaultMac = "";

  private static boolean isPublicIpv4Bytes(byte[] b, int offset) {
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

  private static boolean isPublicAddress(InetAddress addr) {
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
      if (b0 == 0xFF) return false; // multicast
      // Check IPv4-mapped ::ffff:a.b.c.d or 6to4 / NAT64 prefixes
      boolean v4Mapped = true;
      for (int i = 0; i < 10; i++) {
        if (raw[i] != 0) { v4Mapped = false; break; }
      }
      if (v4Mapped && (raw[10] & 0xFF) == 0xFF && (raw[11] & 0xFF) == 0xFF) {
        return isPublicIpv4Bytes(raw, 12);
      }
      // NAT64 well-known prefix 64:ff9b::/96
      if (b0 == 0x00 && b1 == 0x64 && (raw[2] & 0xFF) == 0xFF && (raw[3] & 0xFF) == 0x9B) {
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

  @PluginMethod
  public void checkPublicHost(PluginCall call) {
    final String host = call.getString("host", "").trim();
    if (host.isEmpty() || host.length() > 253) {
      call.resolve(new JSObject().put("ok", false));
      return;
    }
    runOnExecutor(call, () -> {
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
            JSObject entry = new JSObject();
            entry.put("serverName", obj.optString("serverName", "Shiru PC"));
            entry.put("serverKind", obj.optString("serverKind", "shiru-pc"));
            entry.put("port", port);
            entry.put("url", url);
            String tsUrl = obj.optString("tailscaleUrl", "").trim();
            if (isValidTailscaleUrl(tsUrl)) entry.put("tailscaleUrl", tsUrl);
            String mac = obj.optString("mac", "").trim();
            if (!mac.isEmpty()) entry.put("mac", mac);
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
        }, "ShiruWolRelay");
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
      call.resolve(res);
    });
  }

  @PluginMethod
  public void openTailscaleSetup(PluginCall call) {
    Context ctx = getContext();
    try {
      if (isPackageInstalled("com.tailscale.ipn")) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
        if (launch != null) {
          launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          ctx.startActivity(launch);
          call.resolve(new JSObject().put("ok", true).put("action", "opened"));
          return;
        }
      }
      Intent playIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.tailscale.ipn"));
      playIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      try {
        ctx.startActivity(playIntent);
      } catch (Exception ignored) {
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

  @Override
  protected void handleOnDestroy() {
    stopRelayInternal();
    relayPool.shutdownNow();
    executor.shutdownNow();
    super.handleOnDestroy();
  }
}
