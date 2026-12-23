package watch.shiru.plugin;

import org.junit.Test;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.Collections;
import java.util.List;

import javax.net.ssl.SNIHostName;
import javax.net.ssl.SNIServerName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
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
    assertTrue(RemoteDiscovery.isPublicAddress(InetAddress.getByName("2606:4700:4700::1111")));
    assertTrue(RemoteDiscovery.isPublicAddress(InetAddress.getByName("2001:4860:4860::8888")));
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
