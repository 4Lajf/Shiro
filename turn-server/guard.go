package main

import (
	"crypto/hmac"
	"crypto/sha1" //nolint:gosec // RFC 5389 / coturn use-auth-secret requires HMAC-SHA1
	"encoding/base64"
	"errors"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// privatePeerPrefixes blocks loopback, RFC1918 private, link-local, CGNAT,
// multicast, unspecified, and reserved IP ranges so TURN clients can never
// probe localhost or Feral's internal network via relayed allocations.
var privatePeerPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),   // RFC 6598 CGNAT
	netip.MustParsePrefix("127.0.0.0/8"),     // Loopback
	netip.MustParsePrefix("169.254.0.0/16"),  // Link-local
	netip.MustParsePrefix("172.16.0.0/12"),   // Private
	netip.MustParsePrefix("192.0.0.0/24"),    // IETF Protocol Assignments
	netip.MustParsePrefix("192.0.2.0/24"),    // TEST-NET-1
	netip.MustParsePrefix("192.168.0.0/16"),  // Private
	netip.MustParsePrefix("198.18.0.0/15"),   // Benchmarking
	netip.MustParsePrefix("198.51.100.0/24"), // TEST-NET-2
	netip.MustParsePrefix("203.0.113.0/24"),  // TEST-NET-3
	netip.MustParsePrefix("224.0.0.0/4"),     // Multicast
	netip.MustParsePrefix("240.0.0.0/4"),     // Reserved / Broadcast
	netip.MustParsePrefix("::/128"),          // Unspecified
	netip.MustParsePrefix("::1/128"),         // Loopback
	netip.MustParsePrefix("fc00::/7"),        // Unique local
	netip.MustParsePrefix("fe80::/10"),       // Link-local
	netip.MustParsePrefix("ff00::/8"),        // Multicast
	netip.MustParsePrefix("2001:db8::/32"),   // Documentation
}

// IsBlockedPeerIP returns true if ip is invalid or belongs to a non-public /
// private / loopback / CGNAT / multicast range.
func IsBlockedPeerIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	addr = addr.Unmap()
	if !addr.IsValid() || addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() || addr.IsMulticast() || addr.IsUnspecified() {
		return true
	}
	for _, p := range privatePeerPrefixes {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// ComputeTurnCredential derives the stateless HMAC-SHA1 credential matching
// watch-worker's buildIceServers() (`base64(HMAC-SHA1(secret, username))`).
func ComputeTurnCredential(secret, username string) string {
	mac := hmac.New(sha1.New, []byte(secret))
	_, _ = mac.Write([]byte(username))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// ValidateTurnUsername checks `<unix-expiry>:<peerId>` format and ensures the
// credential has not expired (with a small 30s clock-skew tolerance).
func ValidateTurnUsername(username string, now time.Time) (int64, bool) {
	sep := strings.IndexByte(username, ':')
	if sep <= 0 || sep >= len(username)-1 {
		return 0, false
	}
	expiry, err := strconv.ParseInt(username[:sep], 10, 64)
	if err != nil || expiry <= 0 {
		return 0, false
	}
	if now.Unix()-30 > expiry {
		return expiry, false
	}
	return expiry, true
}

// ErrRateLimited is returned when a relay write exceeds the configured cap.
var ErrRateLimited = errors.New("allocation bandwidth limit exceeded")

// RateLimitedPacketConn wraps a relayed UDP PacketConn with a lightweight
// token-bucket bandwidth cap (bytes/sec) and decrements an active allocation
// counter on Close.
type RateLimitedPacketConn struct {
	net.PacketConn
	bytesPerSec float64
	burstBytes  float64
	activeCount *atomic.Int64
	closed      atomic.Bool

	mu     sync.Mutex
	tokens float64
	lastAt time.Time
}

// NewRateLimitedPacketConn wraps inner with a maxMbps cap (0 disables capping).
func NewRateLimitedPacketConn(inner net.PacketConn, maxMbps float64, activeCount *atomic.Int64) *RateLimitedPacketConn {
	bps := 0.0
	burst := 0.0
	if maxMbps > 0 {
		bps = (maxMbps * 1_000_000.0) / 8.0
		// Allow 250ms burst so WebRTC SCTP/ICE pacing stays smooth.
		burst = bps * 0.25
		if burst < 65536 {
			burst = 65536
		}
	}
	return &RateLimitedPacketConn{
		PacketConn:  inner,
		bytesPerSec: bps,
		burstBytes:  burst,
		activeCount: activeCount,
		tokens:      burst,
		lastAt:      time.Now(),
	}
}

func (c *RateLimitedPacketConn) allow(n int) bool {
	if c.bytesPerSec <= 0 || n <= 0 {
		return true
	}
	now := time.Now()
	c.mu.Lock()
	defer c.mu.Unlock()
	elapsed := now.Sub(c.lastAt).Seconds()
	if elapsed > 0 {
		c.tokens += elapsed * c.bytesPerSec
		if c.tokens > c.burstBytes {
			c.tokens = c.burstBytes
		}
		c.lastAt = now
	}
	need := float64(n)
	if c.tokens < need {
		return false
	}
	c.tokens -= need
	return true
}

func (c *RateLimitedPacketConn) WriteTo(p []byte, addr net.Addr) (int, error) {
	if !c.allow(len(p)) {
		// Drop excess UDP relay packets rather than stalling the TURN read loop.
		return len(p), nil
	}
	return c.PacketConn.WriteTo(p, addr)
}

func (c *RateLimitedPacketConn) ReadFrom(p []byte) (int, net.Addr, error) {
	for {
		n, addr, err := c.PacketConn.ReadFrom(p)
		if err != nil {
			return n, addr, err
		}
		if c.allow(n) {
			return n, addr, nil
		}
	}
}

func (c *RateLimitedPacketConn) Close() error {
	if c.closed.CompareAndSwap(false, true) && c.activeCount != nil {
		c.activeCount.Add(-1)
	}
	return c.PacketConn.Close()
}
