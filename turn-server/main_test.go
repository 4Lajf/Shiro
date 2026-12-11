package main

import (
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
