package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/turn/v4"
)

func TestComputeTurnCredentialMatchesWatchWorker(t *testing.T) {
	// Cross-check byte-for-byte against watch-worker/watch.selftest.mjs
	// secret="super-secret-key", username="1700003600:peer_42"
	got := ComputeTurnCredential("super-secret-key", "1700003600:peer_42")
	const want = "Smlebe3ygdiNqQxdGg5mISJEmJQ="
	if got != want {
		t.Fatalf("HMAC-SHA1 mismatch vs watch-worker: got %q want %q", got, want)
	}
	if got == ComputeTurnCredential("wrong-secret", "1700003600:peer_42") {
		t.Fatal("different secrets must not match")
	}
}

func TestValidateTurnUsername(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	if _, ok := ValidateTurnUsername("1700003600:peer_42", now); !ok {
		t.Fatal("future username should validate")
	}
	if _, ok := ValidateTurnUsername("1699999900:peer_42", now); ok {
		t.Fatal("expired username should fail")
	}
	if _, ok := ValidateTurnUsername("notanumber:peer", now); ok {
		t.Fatal("non-numeric expiry should fail")
	}
	if _, ok := ValidateTurnUsername("1700003600", now); ok {
		t.Fatal("missing peer suffix should fail")
	}
}

func TestIsBlockedPeerIP(t *testing.T) {
	blocked := []string{
		"127.0.0.1",
		"10.0.0.5",
		"172.16.10.1",
		"192.168.1.1",
		"100.64.0.1",
		"169.254.169.254",
		"224.0.0.1",
		"::1",
		"fe80::1",
		"fc00::1",
		"::ffff:127.0.0.1",
		"::ffff:192.168.0.10",
	}
	for _, raw := range blocked {
		ip := net.ParseIP(raw)
		if !IsBlockedPeerIP(ip) {
			t.Fatalf("expected %s to be blocked", raw)
		}
	}

	allowed := []string{
		"1.1.1.1",
		"8.8.8.8",
		"185.21.216.1",
		"2606:4700:4700::1111",
	}
	for _, raw := range allowed {
		ip := net.ParseIP(raw)
		if IsBlockedPeerIP(ip) {
			t.Fatalf("expected public IP %s to be allowed", raw)
		}
	}
}

func TestLiveTurnAllocationAndRelayUDP(t *testing.T) {
	const secret = "feral-test-secret"
	const realm = "watch.anithing.moe"

	running, err := StartTurnServer(ServerOptions{
		ListenIP:          "127.0.0.1",
		PublicIP:          "127.0.0.1",
		Port:              0,
		MinPort:           49200,
		MaxPort:           49300,
		Realm:             realm,
		Secret:            secret,
		MaxMbps:           50,
		MaxAllocs:         8,
		AllowPrivatePeers: true, // Loopback test only
	})
	if err != nil {
		t.Fatalf("StartTurnServer failed: %v", err)
	}
	defer running.Close()

	// Start a loopback UDP echo peer to simulate the other WebRTC endpoint.
	echoConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("echo listen failed: %v", err)
	}
	defer echoConn.Close()
	go func() {
		buf := make([]byte, 2048)
		for {
			n, addr, readErr := echoConn.ReadFrom(buf)
			if readErr != nil {
				return
			}
			_, _ = echoConn.WriteTo(buf[:n], addr)
		}
	}()

	// 1. Valid stateless HMAC-SHA1 credential allocates and relays real UDP bytes.
	username := fmt.Sprintf("%d:guest-1", time.Now().Unix()+3600)
	cred := ComputeTurnCredential(secret, username)
	clientConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("client udp listen failed: %v", err)
	}
	defer clientConn.Close()

	client, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: running.UDPAddr.String(),
		TURNServerAddr: running.UDPAddr.String(),
		Conn:           clientConn,
		Username:       username,
		Password:       cred,
		Realm:          realm,
	})
	if err != nil {
		t.Fatalf("turn.NewClient failed: %v", err)
	}
	defer client.Close()
	if err := client.Listen(); err != nil {
		t.Fatalf("client.Listen failed: %v", err)
	}

	relayConn, err := client.Allocate()
	if err != nil {
		t.Fatalf("client.Allocate failed: %v", err)
	}
	defer relayConn.Close()

	if running.ActiveAlloc.Load() != 1 {
		t.Fatalf("expected 1 active allocation, got %d", running.ActiveAlloc.Load())
	}

	payload := []byte("shiru-direct-video-chunk-0123456789")
	if _, err := relayConn.WriteTo(payload, echoConn.LocalAddr()); err != nil {
		t.Fatalf("relayConn.WriteTo failed: %v", err)
	}
	_ = relayConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	buf := make([]byte, 1024)
	n, _, err := relayConn.ReadFrom(buf)
	if err != nil {
		t.Fatalf("relayConn.ReadFrom failed: %v", err)
	}
	if string(buf[:n]) != string(payload) {
		t.Fatalf("relayed payload mismatch: got %q want %q", string(buf[:n]), string(payload))
	}

	// 2. Expired credential must be rejected.
	expiredUser := fmt.Sprintf("%d:old-peer", time.Now().Unix()-300)
	expiredCred := ComputeTurnCredential(secret, expiredUser)
	badConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("badConn listen failed: %v", err)
	}
	defer badConn.Close()
	badClient, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: running.UDPAddr.String(),
		TURNServerAddr: running.UDPAddr.String(),
		Conn:           badConn,
		Username:       expiredUser,
		Password:       expiredCred,
		Realm:          realm,
	})
	if err != nil {
		t.Fatalf("bad turn.NewClient failed: %v", err)
	}
	defer badClient.Close()
	if err := badClient.Listen(); err != nil {
		t.Fatalf("badClient.Listen failed: %v", err)
	}
	if _, err := badClient.Allocate(); err == nil {
		t.Fatal("expected expired TURN credential to be rejected")
	}
}

func TestLiveTurnBlocksPrivatePeerByDefault(t *testing.T) {
	const secret = "prod-guard-secret"
	const realm = "watch.anithing.moe"

	running, err := StartTurnServer(ServerOptions{
		ListenIP:          "127.0.0.1",
		PublicIP:          "127.0.0.1",
		Port:              0,
		MinPort:           49301,
		MaxPort:           49350,
		Realm:             realm,
		Secret:            secret,
		MaxMbps:           40,
		MaxAllocs:         4,
		AllowPrivatePeers: false, // Production guard ON
	})
	if err != nil {
		t.Fatalf("StartTurnServer failed: %v", err)
	}
	defer running.Close()

	username := fmt.Sprintf("%d:guest-2", time.Now().Unix()+3600)
	cred := ComputeTurnCredential(secret, username)
	clientConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("client listen failed: %v", err)
	}
	defer clientConn.Close()

	client, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: running.UDPAddr.String(),
		TURNServerAddr: running.UDPAddr.String(),
		Conn:           clientConn,
		Username:       username,
		Password:       cred,
		Realm:          realm,
	})
	if err != nil {
		t.Fatalf("turn.NewClient failed: %v", err)
	}
	defer client.Close()
	if err := client.Listen(); err != nil {
		t.Fatalf("client.Listen failed: %v", err)
	}
	relayConn, err := client.Allocate()
	if err != nil {
		t.Fatalf("client.Allocate failed: %v", err)
	}
	defer relayConn.Close()

	// Attempting to create permission / send to 127.0.0.1 must be rejected by PermissionHandler.
	if _, err := relayConn.WriteTo([]byte("ssrf-probe"), &net.UDPAddr{IP: net.ParseIP("127.0.0.1"), Port: 9999}); err == nil {
		t.Fatal("expected relay to loopback 127.0.0.1 to be rejected by PermissionHandler")
	}
}

func TestRateLimitedPacketConnCloseDecrementsCounter(t *testing.T) {
	c, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen failed: %v", err)
	}
	counter := &atomic.Int64{}
	counter.Store(1)
	wrapped := NewRateLimitedPacketConn(c, 10, counter)
	_ = wrapped.Close()
	_ = wrapped.Close()
	if counter.Load() != 0 {
		t.Fatalf("expected counter=0 after double close, got %d", counter.Load())
	}
}

func TestIsLikelyValidTURNDatagram(t *testing.T) {
	// Valid 20-byte STUN Binding Request with magic cookie 0x2112A442
	validStun := make([]byte, 20)
	binary.BigEndian.PutUint16(validStun[0:2], 0x0001)
	binary.BigEndian.PutUint16(validStun[2:4], 0)
	copy(validStun[4:8], stunMagicCookie[:])
	if !IsLikelyValidTURNDatagram(validStun) {
		t.Fatal("expected valid 20-byte STUN packet to pass")
	}

	// Valid ChannelData packet (channel 0x4001, len 5, padded to 8 -> total 12 bytes)
	validChan := make([]byte, 12)
	binary.BigEndian.PutUint16(validChan[0:2], 0x4001)
	binary.BigEndian.PutUint16(validChan[2:4], 5)
	if !IsLikelyValidTURNDatagram(validChan) {
		t.Fatal("expected valid ChannelData packet to pass")
	}

	// BitTorrent DHT bencoded packet ("d1:ad2:id20:...") — starts with 'd' (0x64, top bits 01!)
	btDHT := []byte("d1:ad2:id20:abcdefghij0123456789e1:q4:ping1:t2:aa1:y1:qe")
	if IsLikelyValidTURNDatagram(btDHT) {
		t.Fatal("expected BitTorrent DHT UDP packet to be dropped")
	}

	// Random scanner/uTP/HTTP garbage
	for _, junk := range [][]byte{
		[]byte("hi"),
		[]byte("\x13BitTorrent protocol\x00\x00\x00\x00\x00\x10\x00\x05"),
		[]byte("GET / HTTP/1.1\r\n\r\n"),
		{0x00, 0x01, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
		{0x80, 0x00, 0x00, 0x04, 0x01, 0x02, 0x03, 0x04},
	} {
		if IsLikelyValidTURNDatagram(junk) {
			t.Fatalf("expected non-TURN junk %x to be dropped", junk)
		}
	}
}

func TestGuardedTCPRejectsScannersAndAllowsValidTurn(t *testing.T) {
	const secret = "tcp-guard-secret"
	const realm = "watch.anithing.moe"

	running, err := StartTurnServer(ServerOptions{
		ListenIP:          "127.0.0.1",
		PublicIP:          "127.0.0.1",
		Port:              0,
		MinPort:           49351,
		MaxPort:           49400,
		Realm:             realm,
		Secret:            secret,
		MaxMbps:           40,
		MaxAllocs:         8,
		AllowPrivatePeers: true,
		TCPGuard: TCPGuardConfig{
			MaxConns:       4,
			MaxPerIP:       4,
			PerIPPerMin:    600,
			PerIPBurst:     20,
			InitialTimeout: 500 * time.Millisecond,
			IdleTimeout:    2 * time.Second,
		},
	})
	if err != nil {
		t.Fatalf("StartTurnServer failed: %v", err)
	}
	defer running.Close()

	// 1. Send non-STUN probes (BitTorrent handshake, HTTP, bogus ChannelData bomb) -> all closed immediately.
	probes := [][]byte{
		[]byte("\x13BitTorrent protocol\x00\x00\x00\x00\x00\x10\x00\x0512345678901234567890"),
		[]byte("GET / HTTP/1.1\r\nHost: test\r\n\r\n"),
		{0x40, 0x00, 0xff, 0xff, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06},
		{0x00, 0x01, 0x00, 0x00, 0x11, 0x22, 0x33, 0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
	}
	for i, probe := range probes {
		c, err := net.DialTimeout("tcp4", running.TCPAddr.String(), 2*time.Second)
		if err != nil {
			t.Fatalf("probe %d dial failed: %v", i, err)
		}
		_, _ = c.Write(probe)
		_ = c.SetReadDeadline(time.Now().Add(1 * time.Second))
		buf := make([]byte, 32)
		if _, rerr := c.Read(buf); rerr == nil {
			_ = c.Close()
			t.Fatalf("probe %d unexpectedly received data instead of EOF/close", i)
		}
		_ = c.Close()
	}

	// 2. Silent idle scanner must be dropped by InitialTimeout (~250ms).
	silentStart := time.Now()
	silentConn, err := net.DialTimeout("tcp4", running.TCPAddr.String(), 2*time.Second)
	if err != nil {
		t.Fatalf("silent dial failed: %v", err)
	}
	_ = silentConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, rerr := silentConn.Read(make([]byte, 16)); rerr == nil {
		_ = silentConn.Close()
		t.Fatal("silent scanner unexpectedly received bytes")
	}
	_ = silentConn.Close()
	if elapsed := time.Since(silentStart); elapsed > 1500*time.Millisecond {
		t.Fatalf("silent TCP scanner took too long to close: %v", elapsed)
	}

	// Wait briefly for server-side goroutines to release slots.
	deadline := time.Now().Add(2 * time.Second)
	for running.TCPGuard.ActiveConns.Load() != 0 && time.Now().Before(deadline) {
		time.Sleep(15 * time.Millisecond)
	}
	if got := running.TCPGuard.ActiveConns.Load(); got != 0 {
		t.Fatalf("expected ActiveConns=0 after probes, got %d", got)
	}
	if running.TCPGuard.RejectedConns.Load() < int64(len(probes)) {
		t.Fatalf("expected >=%d rejected probes, got %d", len(probes), running.TCPGuard.RejectedConns.Load())
	}

	// 3. Legitimate TCP TURN allocation still succeeds cleanly through GuardedTCPListener.
	username := fmt.Sprintf("%d:tcp-ok", time.Now().Unix()+3600)
	cred := ComputeTurnCredential(secret, username)
	tcpConn, err := net.DialTimeout("tcp4", running.TCPAddr.String(), 3*time.Second)
	if err != nil {
		t.Fatalf("valid tcp dial failed: %v", err)
	}
	defer tcpConn.Close()
	client, err := turn.NewClient(&turn.ClientConfig{
		TURNServerAddr: running.TCPAddr.String(),
		Conn:           turn.NewSTUNConn(tcpConn),
		Username:       username,
		Password:       cred,
		Realm:          realm,
	})
	if err != nil {
		t.Fatalf("valid tcp NewClient failed: %v", err)
	}
	defer client.Close()
	if err := client.Listen(); err != nil {
		t.Fatalf("valid tcp Listen failed: %v", err)
	}
	relay, err := client.Allocate()
	if err != nil {
		t.Fatalf("valid tcp Allocate failed: %v", err)
	}
	_ = relay.Close()
}

func TestGuardedUDPDropsBitTorrentNoise(t *testing.T) {
	running, err := StartTurnServer(ServerOptions{
		ListenIP:   "127.0.0.1",
		PublicIP:   "127.0.0.1",
		Port:       0,
		MinPort:    49401,
		MaxPort:    49420,
		Realm:      "watch.anithing.moe",
		Secret:     "udp-noise-secret",
		DisableTCP: true,
	})
	if err != nil {
		t.Fatalf("StartTurnServer failed: %v", err)
	}
	defer running.Close()
	if running.TCPAddr != nil {
		t.Fatal("expected TCPAddr to be nil when DisableTCP=true")
	}

	sender, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("sender listen failed: %v", err)
	}
	defer sender.Close()
	for i := 0; i < 5; i++ {
		_, _ = sender.WriteTo([]byte("d1:ad2:id20:abcdefghij0123456789e1:q4:ping1:t2:aa1:y1:qe"), running.UDPAddr)
	}
	deadline := time.Now().Add(2 * time.Second)
	for running.UDPGuard.DroppedPackets.Load() < 5 && time.Now().Before(deadline) {
		time.Sleep(15 * time.Millisecond)
	}
	if got := running.UDPGuard.DroppedPackets.Load(); got < 5 {
		t.Fatalf("expected >=5 dropped BitTorrent UDP packets, got %d", got)
	}
}

func TestRateLimitedPacketConnReadFromPacesWithoutSpinning(t *testing.T) {
	rx, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("rx listen failed: %v", err)
	}
	defer rx.Close()
	tx, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("tx listen failed: %v", err)
	}
	defer tx.Close()

	// 0.2 Mbps = 25 KB/s -> 512 bytes takes ~20.5ms to refill. Force tokens to 0 so ReadFrom hits the pacing branch.
	rl := NewRateLimitedPacketConn(rx, 0.2, nil)
	rl.mu.Lock()
	rl.tokens = 0
	rl.lastAt = time.Now()
	rl.mu.Unlock()

	pkt := make([]byte, 512)
	for i := 0; i < 6; i++ {
		_, _ = tx.WriteTo(pkt, rx.LocalAddr())
	}

	_ = rl.SetReadDeadline(time.Now().Add(2 * time.Second))
	start := time.Now()
	buf := make([]byte, 1024)
	n, _, err := rl.ReadFrom(buf)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("ReadFrom failed: %v", err)
	}
	if n != len(pkt) {
		t.Fatalf("expected %d bytes, got %d", len(pkt), n)
	}
	if elapsed < 10*time.Millisecond {
		t.Fatalf("expected non-spinning pace sleep (>=10ms), elapsed=%v", elapsed)
	}
}

func TestAuthKeyCacheBoundedAndRespectsExpiry(t *testing.T) {
	cache := NewAuthKeyCache(2)
	now := int64(1_700_000_000)
	cache.Put("u1", []byte("k1"), now+100, now)
	cache.Put("u2", []byte("k2"), now+100, now)
	cache.Put("u3", []byte("k3"), now+100, now)
	if len(cache.entries) > 2 {
		t.Fatalf("expected cache bounded to 2, got %d", len(cache.entries))
	}
	cache.Put("expired", []byte("kold"), now-60, now)
	if _, ok := cache.Get("expired", now); ok {
		t.Fatal("expected expired auth key to miss cache")
	}
}

// Optional live smoke test (skipped unless TURN_LIVE_CREDS_FILE + TURN_LIVE_ADDR are set).
func TestLiveRemoteTurnFromEnv(t *testing.T) {
	credsPath := os.Getenv("TURN_LIVE_CREDS_FILE")
	addr := os.Getenv("TURN_LIVE_ADDR")
	if credsPath == "" || addr == "" {
		t.Skip("set TURN_LIVE_CREDS_FILE and TURN_LIVE_ADDR to run live TURN smoke test")
	}
	raw, err := os.ReadFile(credsPath)
	if err != nil {
		t.Fatalf("read creds: %v", err)
	}
	var creds struct {
		Username   string `json:"username"`
		Credential string `json:"credential"`
	}
	if err := json.Unmarshal(raw, &creds); err != nil {
		t.Fatalf("parse creds: %v", err)
	}

	// 1. Live UDP TURN allocation
	udpConn, err := net.ListenPacket("udp4", "0.0.0.0:0")
	if err != nil {
		t.Fatalf("udp listen: %v", err)
	}
	defer udpConn.Close()
	udpClient, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: addr,
		TURNServerAddr: addr,
		Conn:           udpConn,
		Username:       creds.Username,
		Password:       creds.Credential,
		Realm:          "watch.anithing.moe",
	})
	if err != nil {
		t.Fatalf("udp NewClient: %v", err)
	}
	defer udpClient.Close()
	if err := udpClient.Listen(); err != nil {
		t.Fatalf("udp Listen: %v", err)
	}
	udpRelay, err := udpClient.Allocate()
	if err != nil {
		t.Fatalf("live UDP Allocate failed: %v", err)
	}
	t.Logf("LIVE UDP TURN ALLOCATION OK -> relay=%s", udpRelay.LocalAddr().String())
	// Verify production SSRF guard blocks 127.0.0.1 on the live Feral server.
	if _, err := udpRelay.WriteTo([]byte("probe"), &net.UDPAddr{IP: net.ParseIP("127.0.0.1"), Port: 9999}); err == nil {
		t.Fatal("live TURN server unexpectedly allowed relay to 127.0.0.1")
	}
	_ = udpRelay.Close()

	// 2. Live TCP TURN allocation
	tcpConn, err := net.DialTimeout("tcp4", addr, 5*time.Second)
	if err != nil {
		t.Fatalf("tcp dial: %v", err)
	}
	defer tcpConn.Close()
	tcpClient, err := turn.NewClient(&turn.ClientConfig{
		TURNServerAddr: addr,
		Conn:           turn.NewSTUNConn(tcpConn),
		Username:       creds.Username,
		Password:       creds.Credential,
		Realm:          "watch.anithing.moe",
	})
	if err != nil {
		t.Fatalf("tcp NewClient: %v", err)
	}
	defer tcpClient.Close()
	if err := tcpClient.Listen(); err != nil {
		t.Fatalf("tcp Listen: %v", err)
	}
	tcpRelay, err := tcpClient.Allocate()
	if err != nil {
		t.Fatalf("live TCP Allocate failed: %v", err)
	}
	t.Logf("LIVE TCP TURN ALLOCATION OK -> relay=%s", tcpRelay.LocalAddr().String())
	_ = tcpRelay.Close()
}
