package watch.shiru.plugin;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android/Android TV UDP LAN discovery plugin for Shiru PC Remote Host.
 * Sends `SHIRU-DISCOVER-V1` to UDP port 41235 on local broadcast addresses and collects JSON replies.
 */
@CapacitorPlugin(name = "RemoteDiscovery")
public class RemoteDiscovery extends Plugin {

  private static final int DISCOVERY_PORT = 41235;
  private static final byte[] DISCOVERY_PAYLOAD = "SHIRU-DISCOVER-V1".getBytes(StandardCharsets.UTF_8);
  private final ExecutorService executor = Executors.newSingleThreadExecutor();

  @PluginMethod
  public void discover(PluginCall call) {
    final int timeoutMs = Math.max(400, Math.min(4000, call.getInt("timeoutMs", 1400)));
    executor.execute(() -> {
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
            String url = obj.optString("url", "").trim();
            if (url.isEmpty() && rx.getAddress() != null && !rx.getAddress().isLoopbackAddress()) {
              String host = rx.getAddress().getHostAddress();
              if (host != null && !host.isEmpty() && !host.contains(":")) {
                url = "http://" + host + ":" + port;
              }
            }
            if (url.isEmpty()) continue;
            JSObject entry = new JSObject();
            entry.put("serverName", obj.optString("serverName", "Shiru PC"));
            entry.put("serverKind", obj.optString("serverKind", "shiru-pc"));
            entry.put("port", port);
            entry.put("url", url);
            String tsUrl = obj.optString("tailscaleUrl", "").trim();
            if (!tsUrl.isEmpty()) entry.put("tailscaleUrl", tsUrl);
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

  @PluginMethod
  public void wakeOnLan(PluginCall call) {
    final String rawMac = call.getString("mac", "");
    final String hex = rawMac == null ? "" : rawMac.replaceAll("[^a-fA-F0-9]", "").toUpperCase();
    if (hex.length() != 12 || "000000000000".equals(hex) || "FFFFFFFFFFFF".equals(hex)) {
      JSObject res = new JSObject();
      res.put("ok", false);
      res.put("error", "Invalid MAC address");
      call.resolve(res);
      return;
    }

    executor.execute(() -> {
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

      JSObject res = new JSObject();
      res.put("ok", sent > 0);
      res.put("sent", sent);
      call.resolve(res);
    });
  }

  @Override
  protected void handleOnDestroy() {
    executor.shutdownNow();
    super.handleOnDestroy();
  }
}
