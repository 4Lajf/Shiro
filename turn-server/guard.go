package main

import (
	"crypto/hmac"
	"crypto/sha1" //nolint:gosec // RFC 5389 / coturn use-auth-secret requires HMAC-SHA1
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// STUN magic cookie per RFC 5389 Section 6 (0x2112A442).
var stunMagicCookie = [4]byte{0x21, 0x12, 0xA4, 0x42}

// privatePeerPrefixes blocks loopback, RFC1918 private, link-local, CGNAT,
// multicast, unspecified, and reserved IP ranges so TURN clients can never
// probe localhost or internal networks via relayed allocations.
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

// AuthKeyCache caches derived RFC 5389 long-term auth keys for valid ephemeral
// usernames so repeated Refresh / CreatePermission / ChannelBind requests skip
// redundant HMAC-SHA1 + MD5 derivations while staying strictly bounded in memory.
type AuthKeyCache struct {
	mu      sync.RWMutex
	entries map[string]cachedAuthKey
	maxSize int
}

type cachedAuthKey struct {
	key    []byte
	expiry int64
}

func NewAuthKeyCache(maxSize int) *AuthKeyCache {
	if maxSize <= 0 {
		maxSize = 256
	}
	return &AuthKeyCache{
		entries: make(map[string]cachedAuthKey, 32),
		maxSize: maxSize,
	}
}

func (c *AuthKeyCache) Get(cacheKey string, nowUnix int64) ([]byte, bool) {
	c.mu.RLock()
	entry, ok := c.entries[cacheKey]
	c.mu.RUnlock()
	if !ok || nowUnix-30 > entry.expiry {
		return nil, false
	}
	return entry.key, true
}

func (c *AuthKeyCache) Put(cacheKey string, key []byte, expiry int64, nowUnix int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= c.maxSize {
		for k, v := range c.entries {
			if nowUnix-30 > v.expiry {
				delete(c.entries, k)
			}
		}
		if len(c.entries) >= c.maxSize {
			// Still full: evict an arbitrary entry to guarantee O(1) memory bound.
			for k := range c.entries {
				delete(c.entries, k)
				break
			}
		}
	}
	c.entries[cacheKey] = cachedAuthKey{key: key, expiry: expiry}
}

// IsLikelyValidTURNDatagram performs a zero-allocation RFC 5389 / RFC 5766
// header sanity check so non-TURN UDP noise (BitTorrent DHT/uTP, port scans)
// is dropped immediately without entering pion/turn's request parser.
func IsLikelyValidTURNDatagram(b []byte) bool {
	n := len(b)
	if n < 4 {
		return false
	}
	switch b[0] & 0xC0 {
	case 0x00:
		// STUN message: 20-byte header, RFC 5389 magic cookie at [4:8], 4-byte aligned body length.
		if n < 20 {
			return false
		}
		if b[4] != stunMagicCookie[0] || b[5] != stunMagicCookie[1] || b[6] != stunMagicCookie[2] || b[7] != stunMagicCookie[3] {
			return false
		}
		msgLen := int(binary.BigEndian.Uint16(b[2:4]))
		return msgLen%4 == 0 && 20+msgLen == n
	case 0x40:
		// TURN ChannelData: 0x4000..0x7FFF channel number + 16-bit payload length (+ optional 0..3 pad bytes).
		payloadLen := int(binary.BigEndian.Uint16(b[2:4]))
		return n >= 4+payloadLen && n <= 4+payloadLen+3
	default:
		return false
	}
}

// GuardedUDPPacketConn wraps the main TURN UDP listener socket and silently
// discards non-TURN datagrams (e.g. BitTorrent DHT/uTP on recycled seedbox
// ports) with zero heap allocations.
type GuardedUDPPacketConn struct {
	net.PacketConn
	DroppedPackets atomic.Int64
}

func NewGuardedUDPPacketConn(inner net.PacketConn) *GuardedUDPPacketConn {
	return &GuardedUDPPacketConn{PacketConn: inner}
}

func (g *GuardedUDPPacketConn) ReadFrom(p []byte) (int, net.Addr, error) {
	for {
		n, addr, err := g.PacketConn.ReadFrom(p)
		if err != nil {
			return n, addr, err
		}
		if IsLikelyValidTURNDatagram(p[:n]) {
			return n, addr, nil
		}
		g.DroppedPackets.Add(1)
	}
}

// TCPGuardConfig tunes connection, rate, and deadline limits on the TURN TCP
// listener so malformed scanners / BitTorrent peers can never trigger
// pion/turn's STUNConn buffering/recursion CPU spin.
type TCPGuardConfig struct {
	MaxConns       int
	MaxPerIP       int
	PerIPPerMin    float64
	PerIPBurst     float64
	InitialTimeout time.Duration
	IdleTimeout    time.Duration
}

func (cfg TCPGuardConfig) withDefaults() TCPGuardConfig {
	if cfg.MaxConns <= 0 {
		cfg.MaxConns = 64
	}
	if cfg.MaxPerIP <= 0 {
		cfg.MaxPerIP = 8
	}
	if cfg.PerIPPerMin <= 0 {
		cfg.PerIPPerMin = 12
	}
	if cfg.PerIPBurst <= 0 {
		cfg.PerIPBurst = 6
	}
	if cfg.InitialTimeout <= 0 {
		cfg.InitialTimeout = 5 * time.Second
	}
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = 5 * time.Minute
	}
	return cfg
}

type ipBucket struct {
	active int
	tokens float64
	lastAt time.Time
}

// GuardedTCPListener enforces global/per-IP connection limits, per-IP accept
// rate limiting, and wraps every accepted TCP connection with a zero-alloc
// STUN first-frame gate and rolling idle read deadlines.
type GuardedTCPListener struct {
	net.Listener
	cfg TCPGuardConfig

	ActiveConns   atomic.Int64
	RejectedConns atomic.Int64

	mu      sync.Mutex
	buckets map[string]*ipBucket
	lastGC  time.Time
}

func NewGuardedTCPListener(inner net.Listener, cfg TCPGuardConfig) *GuardedTCPListener {
	return &GuardedTCPListener{
		Listener: inner,
		cfg:      cfg.withDefaults(),
		buckets:  make(map[string]*ipBucket, 32),
		lastGC:   time.Now(),
	}
}

func remoteIPKey(addr net.Addr) string {
	if addr == nil {
		return ""
	}
	if tcp, ok := addr.(*net.TCPAddr); ok && tcp.IP != nil {
		return tcp.IP.String()
	}
	host, _, err := net.SplitHostPort(addr.String())
	if err == nil && host != "" {
		return host
	}
	return addr.String()
}

func (l *GuardedTCPListener) tryAdmit(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastGC) > 60*time.Second || len(l.buckets) > 512 {
		for k, b := range l.buckets {
			if b.active <= 0 && now.Sub(b.lastAt) > 2*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.lastGC = now
	}

	if int(l.ActiveConns.Load()) >= l.cfg.MaxConns {
		return false
	}

	b := l.buckets[ip]
	if b == nil {
		if len(l.buckets) >= 1024 {
			// Hard cap under distributed flood: prune one idle bucket or reject.
			pruned := false
			for k, existing := range l.buckets {
				if existing.active <= 0 {
					delete(l.buckets, k)
					pruned = true
					break
				}
			}
			if !pruned {
				return false
			}
		}
		b = &ipBucket{tokens: l.cfg.PerIPBurst, lastAt: now}
		l.buckets[ip] = b
	} else {
		elapsedMin := now.Sub(b.lastAt).Minutes()
		if elapsedMin > 0 {
			b.tokens += elapsedMin * l.cfg.PerIPPerMin
			if b.tokens > l.cfg.PerIPBurst {
				b.tokens = l.cfg.PerIPBurst
			}
			b.lastAt = now
		}
	}

	if b.active >= l.cfg.MaxPerIP || b.tokens < 1.0 {
		return false
	}
	b.tokens -= 1.0
	b.active++
	l.ActiveConns.Add(1)
	return true
}

func (l *GuardedTCPListener) release(ip string) {
	l.ActiveConns.Add(-1)
	l.mu.Lock()
	if b := l.buckets[ip]; b != nil {
		if b.active > 0 {
			b.active--
		}
		b.lastAt = time.Now()
	}
	l.mu.Unlock()
}

func (l *GuardedTCPListener) Accept() (net.Conn, error) {
	for {
		conn, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		ip := remoteIPKey(conn.RemoteAddr())
		if !l.tryAdmit(ip, time.Now()) {
			l.RejectedConns.Add(1)
			_ = conn.Close()
			continue
		}
		if tc, ok := conn.(*net.TCPConn); ok {
			_ = tc.SetNoDelay(true)
			_ = tc.SetKeepAlive(true)
			_ = tc.SetKeepAlivePeriod(60 * time.Second)
		}
		return &guardedTCPConn{
			Conn:           conn,
			parent:         l,
			ip:             ip,
			initialTimeout: l.cfg.InitialTimeout,
			idleTimeout:    l.cfg.IdleTimeout,
		}, nil
	}
}

// guardedTCPConn validates that every new TURN TCP connection opens with a
// genuine RFC 5389 STUN header (magic cookie 0x2112A442, <= 1400-byte body)
// within initialTimeout and enforces rolling idle read deadlines thereafter.
// Non-STUN probes (BitTorrent handshakes, HTTP/TLS scanners, malformed frames)
// are closed immediately before pion/turn's STUNConn ever buffers them.
type guardedTCPConn struct {
	net.Conn
	parent         *GuardedTCPListener
	ip             string
	initialTimeout time.Duration
	idleTimeout    time.Duration

	closed         atomic.Bool
	validated      bool
	lastDeadlineAt time.Time
}

func (c *guardedTCPConn) closeNow() {
	_ = c.Close()
}

func (c *guardedTCPConn) Close() error {
	if c.closed.CompareAndSwap(false, true) && c.parent != nil {
		c.parent.release(c.ip)
	}
	return c.Conn.Close()
}

func (c *guardedTCPConn) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if !c.validated {
		// Wait for at least the 8-byte STUN header prefix within initialTimeout,
		// reading straight into p so normal STUN packets require a single Read and zero copies.
		deadline := time.Now().Add(c.initialTimeout)
		_ = c.Conn.SetReadDeadline(deadline)
		total := 0
		need := 8
		if len(p) < need {
			need = len(p)
		}
		for total < need {
			n, err := c.Conn.Read(p[total:])
			if n > 0 {
				total += n
				// Reject immediately on byte 1 if top two bits aren't 00 (STUN).
				if (p[0] & 0xC0) != 0 {
					c.parent.RejectedConns.Add(1)
					c.closeNow()
					return 0, io.EOF
				}
			}
			if err != nil {
				c.closeNow()
				return 0, err
			}
			if n == 0 {
				c.closeNow()
				return 0, io.EOF
			}
		}
		// Validate RFC 5389 STUN magic cookie and sane body length (<= 1400, 4-byte aligned).
		if total < 8 {
			c.parent.RejectedConns.Add(1)
			c.closeNow()
			return 0, io.EOF
		}
		msgLen := int(binary.BigEndian.Uint16(p[2:4]))
		if p[4] != stunMagicCookie[0] || p[5] != stunMagicCookie[1] || p[6] != stunMagicCookie[2] || p[7] != stunMagicCookie[3] ||
			msgLen%4 != 0 || msgLen > 1400 {
			c.parent.RejectedConns.Add(1)
			c.closeNow()
			return 0, io.EOF
		}
		c.validated = true
		now := time.Now()
		c.lastDeadlineAt = now
		_ = c.Conn.SetReadDeadline(now.Add(c.idleTimeout))
		return total, nil
	}

	now := time.Now()
	if now.Sub(c.lastDeadlineAt) >= 5*time.Second {
		c.lastDeadlineAt = now
		_ = c.Conn.SetReadDeadline(now.Add(c.idleTimeout))
	}

	n, err := c.Conn.Read(p)
	if err == nil && n == 0 {
		// Prevent pion/turn STUNConn from recursing infinitely on zero-byte reads.
		c.closeNow()
		return 0, io.EOF
	}
	return n, err
}

// ErrRateLimited is returned when a relay write exceeds the configured cap.
var ErrRateLimited = errors.New("allocation bandwidth limit exceeded")

// RateLimitedPacketConn wraps a relayed UDP PacketConn with a non-spinning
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

// take attempts to consume n bytes from the bucket. If insufficient tokens are
// available, it returns (false, waitDuration) so callers can pace without spinning.
func (c *RateLimitedPacketConn) take(n int) (bool, time.Duration) {
	if c.bytesPerSec <= 0 || n <= 0 {
		return true, 0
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
		waitSec := (need - c.tokens) / c.bytesPerSec
		wait := time.Duration(waitSec * float64(time.Second))
		if wait < 2*time.Millisecond {
			wait = 2 * time.Millisecond
		} else if wait > 25*time.Millisecond {
			wait = 25 * time.Millisecond
		}
		return false, wait
	}
	c.tokens -= need
	return true, 0
}

func (c *RateLimitedPacketConn) WriteTo(p []byte, addr net.Addr) (int, error) {
	if ok, _ := c.take(len(p)); !ok {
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
		ok, wait := c.take(n)
		if ok {
			return n, addr, nil
		}
		// Pace instead of busy-looping on queued packets when over the cap.
		if c.closed.Load() {
			return 0, nil, net.ErrClosed
		}
		time.Sleep(wait)
	}
}

func (c *RateLimitedPacketConn) Close() error {
	if c.closed.CompareAndSwap(false, true) && c.activeCount != nil {
		c.activeCount.Add(-1)
	}
	return c.PacketConn.Close()
}
