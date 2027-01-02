package watch.shiro.plugin;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.zip.GZIPOutputStream;

import javax.net.ssl.SNIHostName;
import javax.net.ssl.SNIServerName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests for RemoteDiscovery's SSRF / public-address filter used by native extension fetches.
 */
public class RemoteDiscoverySecurityTest {

  @Test
  public void rejectsPrivateAndReservedIpv4() throws Exception {
    String[] blocked = new String[] {
        "0.0.0.0",
        "10.0.0.1",
        "100.64.0.1",      // Tailscale / CGNAT
        "100.127.255.254", // Tailscale / CGNAT upper bound
        "127.0.0.1",
        "169.254.169.254", // Cloud metadata / link-local
        "172.16.0.1",
        "172.31.255.254",
        "192.168.1.50",
        "192.0.2.1",       // TEST-NET-1
        "198.18.0.1",      // Benchmarking
        "198.51.100.1",    // TEST-NET-2
        "203.0.113.1",     // TEST-NET-3
        "224.0.0.1",       // Multicast
        "255.255.255.255"
    };
    for (String ip : blocked) {
      assertFalse("Expected blocked IPv4: " + ip, RemoteDiscovery.isPublicAddress(InetAddress.getByName(ip)));
    }
  }

  @Test
  public void allowsPublicIpv4() throws Exception {
    String[] allowed = new String[] {
        "1.1.1.1",
        "8.8.8.8",
        "93.184.216.34",
        "100.63.255.255",
        "100.128.0.1",
        "172.15.255.255",
        "172.32.0.1"
    };
    for (String ip : allowed) {
      assertTrue("Expected allowed IPv4: " + ip, RemoteDiscovery.isPublicAddress(InetAddress.getByName(ip)));
    }
  }

  @Test
  public void rejectsPrivateAndMappedIpv6() throws Exception {
    String[] blocked = new String[] {
        "::1",
        "::",
        "fc00::1",
        "fd12:3456:789a::1",
        "fe80::1",
        "ff02::1",
        "2002:c0a8:0101::1",
        "2001:0000:4136:e378::1",
        "::ffff:127.0.0.1",
        "::ffff:192.168.1.10",
        "::ffff:100.100.100.100",
        "::ffff:169.254.169.254"
    };
    for (String ip : blocked) {
      assertFalse("Expected blocked IPv6: " + ip, RemoteDiscovery.isPublicAddress(InetAddress.getByName(ip)));
    }
    // Exercise the 16-byte IPv6 branch directly (InetAddress.getByName normalizes ::ffff:a.b.c.d to 4-byte IPv4).
    byte[][] mappedBlocked16 = new byte[][] {
        // ::ffff:127.0.0.1
        new byte[] {0,0,0,0, 0,0,0,0, 0,0,(byte)0xff,(byte)0xff, 127,0,0,1},
        // ::ffff:192.168.1.10
        new byte[] {0,0,0,0, 0,0,0,0, 0,0,(byte)0xff,(byte)0xff, (byte)192,(byte)168,1,10},
        // ::ffff:100.100.100.100 (Tailscale / CGNAT)
        new byte[] {0,0,0,0, 0,0,0,0, 0,0,(byte)0xff,(byte)0xff, 100,100,100,100},
        // ::ffff:0:169.254.169.254 (IPv4-translated cloud metadata)
        new byte[] {0,0,0,0, 0,0,0,0, (byte)0xff,(byte)0xff,0,0, (byte)169,(byte)254,(byte)169,(byte)254},
        // ::10.0.0.1 (IPv4-compatible private)
        new byte[] {0,0,0,0, 0,0,0,0, 0,0,0,0, 10,0,0,1}
    };
    for (byte[] raw : mappedBlocked16) {
      Inet6Address v6 = Inet6Address.getByAddress(null, raw, null);
      assertFalse("Expected blocked 16-byte mapped IPv6", RemoteDiscovery.isPublicAddress(v6));
    }
    // Public 16-byte IPv4-mapped address (::ffff:8.8.8.8) is allowed.
    byte[] mappedPublic = new byte[] {0,0,0,0, 0,0,0,0, 0,0,(byte)0xff,(byte)0xff, 8,8,8,8};
    assertTrue("Expected allowed 16-byte mapped public IPv6", RemoteDiscovery.isPublicAddress(Inet6Address.getByAddress(null, mappedPublic, null)));
  }

  @Test
  public void allowsPublicIpv6AndNullRejected() throws Exception {
    assertFalse(RemoteDiscovery.isPublicAddress(null));
    // A VPN app that answers every name itself: accepted for a public name, refused for a typed address or a home-network name.
    InetAddress standIn = InetAddress.getByName("198.18.0.7");
    assertTrue(RemoteDiscovery.isPublicDestination(standIn, "example.com"));
    assertTrue(RemoteDiscovery.isPublicDestination(standIn, "sub.example.com."));
    for (String typed : new String[] { "198.18.0.7", "3323068423", "0xC6.18.0.7", "localhost", "router", "nas.local", "pc.fritz.box", "", null }) assertFalse("" + typed, RemoteDiscovery.isPublicDestination(standIn, typed));
    assertFalse(RemoteDiscovery.isPublicDestination(InetAddress.getByName("192.168.1.2"), "example.com"));
    assertFalse(RemoteDiscovery.isPublicDestination(null, "example.com"));
    assertTrue(RemoteDiscovery.isPublicAddress(InetAddress.getByName("2606:4700:4700::1111")));
    assertTrue(RemoteDiscovery.isPublicAddress(InetAddress.getByName("2001:4860:4860::8888")));
  }

  private static RemoteDiscovery.ClassifiedMediaHost classify(boolean syntacticLoopback, String... ips) throws Exception {
    InetAddress[] addrs = new InetAddress[ips.length];
    for (int i = 0; i < ips.length; i++) addrs[i] = InetAddress.getByName(ips[i]);
    return RemoteDiscovery.classifyMediaAddresses(addrs, syntacticLoopback);
  }

  @Test
  public void mediaHostUsesOnlyAnAddressThatPassed() throws Exception {
    RemoteDiscovery.ClassifiedMediaHost pcName = classify(false, "fe80::1", "169.254.10.20", "192.168.1.20");
    assertEquals("private", pcName.scope);
    assertEquals(InetAddress.getByName("192.168.1.20"), pcName.addr);

    RemoteDiscovery.ClassifiedMediaHost mixed = classify(false, "2606:4700:4700::1111", "192.168.1.20");
    assertEquals("private", mixed.scope);
    assertEquals(InetAddress.getByName("192.168.1.20"), mixed.addr);

    RemoteDiscovery.ClassifiedMediaHost publicHost = classify(false, "169.254.169.254", "8.8.8.8");
    assertEquals("public", publicHost.scope);
    assertEquals(InetAddress.getByName("8.8.8.8"), publicHost.addr);

    assertEquals("loopback", classify(true, "127.0.0.1").scope);
    assertEquals("only addresses of the kind that was allowed are tried", 1, mixed.addrs.size());
  }

  @Test
  public void mediaHostIsReachedAtTheAddressThatAnswers() throws Exception {
    InetAddress home = InetAddress.getByName("127.0.0.1");
    try (java.net.ServerSocket server = new java.net.ServerSocket(0, 1, home)) {
      java.util.List<InetAddress> both = java.util.Arrays.asList(InetAddress.getByName("127.0.0.2"), home);
      assertEquals(home, RemoteDiscovery.firstReachable(both, server.getLocalPort()));
    }
    java.util.List<InetAddress> dead = java.util.Arrays.asList(home, InetAddress.getByName("127.0.0.2"));
    assertEquals(home, RemoteDiscovery.firstReachable(dead, 1));
  }

  @Test
  public void signInStaysWithItsServerWhenItMovesToHttps() throws Exception {
    java.net.URL plain = new java.net.URL("http://media.example.com/");
    assertTrue(RemoteDiscovery.isSameServer(plain, new java.net.URL("https://media.example.com/web")));
    assertTrue(RemoteDiscovery.isSameServer(plain, new java.net.URL("http://media.example.com:80/web")));
    assertFalse(RemoteDiscovery.isSameServer(plain, new java.net.URL("http://media.example.com:8096/")));
    assertFalse(RemoteDiscovery.isSameServer(plain, new java.net.URL("https://other.example.com/")));
    assertFalse(RemoteDiscovery.isSameServer(new java.net.URL("https://media.example.com/"), plain));
  }

  @Test
  public void mediaHostRefusesLinkLocalMetadataAndRebindingToLoopback() throws Exception {
    for (RemoteDiscovery.ClassifiedMediaHost refused : new RemoteDiscovery.ClassifiedMediaHost[] {
        classify(false, "fe80::1", "169.254.169.254"),
        classify(false, "127.0.0.1"),
        classify(false, "8.8.8.8", "127.0.0.1"),
        classify(false, "192.168.1.20", "::1")
    }) {
      assertEquals("blocked", refused.scope);
      assertNull(refused.addr);
    }
  }

  private static byte[] bytes(String text) {
    return text.getBytes(StandardCharsets.UTF_8);
  }

  private static void assertCutOff(byte[] received, long declaredLength, boolean chunked, boolean gzip) {
    assertThrows(IOException.class, () -> RemoteDiscovery.readWholeHttpBody(received, declaredLength, chunked, gzip, 1024));
  }

  @Test
  public void folderListCutOffOnTheWayIsNotTakenForTheWholeOne() throws Exception {
    assertCutOff(bytes("<list><file/>"), 20, false, false);
    assertCutOff(new byte[0], 20, false, false);
    assertCutOff(bytes("5\r\nhello\r\n"), -1, true, false); // no last chunk
    assertCutOff(bytes("5\r\nhel"), -1, true, false);
    assertCutOff(bytes("5"), -1, true, false);
    assertCutOff(new byte[0], -1, true, false);

    ByteArrayOutputStream packed = new ByteArrayOutputStream();
    try (GZIPOutputStream gzip = new GZIPOutputStream(packed)) { gzip.write(bytes("hello world")); }
    byte[] whole = packed.toByteArray();
    assertCutOff(Arrays.copyOf(whole, whole.length - 10), -1, false, true);
    assertArrayEquals(bytes("hello world"), RemoteDiscovery.readWholeHttpBody(whole, whole.length, false, true, 1024));
    assertThrows(IOException.class, () -> RemoteDiscovery.readWholeHttpBody(whole, whole.length, false, true, 5)); // too large, not shortened
  }

  @Test
  public void wholeAnswersAreTakenAsTheyEnd() throws Exception {
    assertArrayEquals(bytes("hello"), RemoteDiscovery.readWholeHttpBody(bytes("hello"), 5, false, false, 1024));
    assertArrayEquals(bytes("hello"), RemoteDiscovery.readWholeHttpBody(bytes("hello"), -1, false, false, 1024)); // ends with the connection
    assertArrayEquals(new byte[0], RemoteDiscovery.readWholeHttpBody(new byte[0], 0, false, false, 1024));
    assertArrayEquals(bytes("hello world"), RemoteDiscovery.readWholeHttpBody(
        bytes("5;name=x\r\nhello\r\n6\r\n world\r\n0\r\n\r\n"), -1, true, false, 1024));
  }

  @Test
  public void sniPinnedSocketPreservesHostnameAcrossParameterUpdates() throws Exception {
    SSLSocket raw = (SSLSocket) SSLSocketFactory.getDefault().createSocket();
    try (RemoteDiscovery.SniPinnedSSLSocket pinned = new RemoteDiscovery.SniPinnedSSLSocket(raw, "nyaa.si")) {
      SSLParameters wiped = new SSLParameters();
      wiped.setServerNames(Collections.emptyList());
      pinned.setSSLParameters(wiped);
      List<SNIServerName> names = pinned.getSSLParameters().getServerNames();
      assertNotNull(names);
      assertEquals(1, names.size());
      assertEquals(new SNIHostName("nyaa.si"), names.get(0));
    }
  }
}
