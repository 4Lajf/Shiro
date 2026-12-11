package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/pion/turn/v4"
)

// ServerOptions configures one shiru-turn instance.
type ServerOptions struct {
	ListenIP          string
	PublicIP          string
	Port              int
	MinPort           uint16
	MaxPort           uint16
	Realm             string
	Secret            string
	MaxMbps           float64
	MaxAllocs         int64
	AllowPrivatePeers bool // Test-only; always false in production.
	Now               func() time.Time
}

// RunningServer wraps a live TURN server and its underlying sockets.
type RunningServer struct {
	Server      *turn.Server
	UDPAddr     *net.UDPAddr
	TCPAddr     *net.TCPAddr
	ActiveAlloc *atomic.Int64
}

func (r *RunningServer) Close() error {
	if r == nil || r.Server == nil {
		return nil
	}
	return r.Server.Close()
}

type guardedRelayGenerator struct {
	inner       turn.RelayAddressGenerator
	maxMbps     float64
	maxAllocs   int64
	activeAlloc *atomic.Int64
}

func (g *guardedRelayGenerator) Validate() error {
	return g.inner.Validate()
}

func (g *guardedRelayGenerator) AllocatePacketConn(network string, requestedPort int) (net.PacketConn, net.Addr, error) {
	if g.maxAllocs > 0 {
		next := g.activeAlloc.Add(1)
		if next > g.maxAllocs {
			g.activeAlloc.Add(-1)
			return nil, nil, fmt.Errorf("allocation limit reached (%d)", g.maxAllocs)
		}
	} else {
		g.activeAlloc.Add(1)
	}
	conn, addr, err := g.inner.AllocatePacketConn(network, requestedPort)
	if err != nil {
		g.activeAlloc.Add(-1)
		return nil, nil, err
	}
	return NewRateLimitedPacketConn(conn, g.maxMbps, g.activeAlloc), addr, nil
}

func (g *guardedRelayGenerator) AllocateConn(network string, requestedPort int) (net.Conn, net.Addr, error) {
	return g.inner.AllocateConn(network, requestedPort)
}

// StartTurnServer binds UDP + TCP listeners and starts a stateless HMAC-SHA1 TURN server.
func StartTurnServer(opts ServerOptions) (*RunningServer, error) {
	if strings.TrimSpace(opts.Secret) == "" {
		return nil, errors.New("TURN_SECRET is required")
	}
	pubIP := net.ParseIP(strings.TrimSpace(opts.PublicIP))
	if pubIP == nil {
		return nil, fmt.Errorf("invalid public IP: %q", opts.PublicIP)
	}
	listenIP := strings.TrimSpace(opts.ListenIP)
	if listenIP == "" {
		listenIP = "0.0.0.0"
	}
	realm := strings.TrimSpace(opts.Realm)
	if realm == "" {
		realm = "watch.anithing.moe"
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	activeAlloc := &atomic.Int64{}
	baseRelay := &turn.RelayAddressGeneratorPortRange{
		RelayAddress: pubIP,
		Address:      listenIP,
		MinPort:      opts.MinPort,
		MaxPort:      opts.MaxPort,
	}
	relayGen := &guardedRelayGenerator{
		inner:       baseRelay,
		maxMbps:     opts.MaxMbps,
		maxAllocs:   opts.MaxAllocs,
		activeAlloc: activeAlloc,
	}

	permHandler := func(clientAddr net.Addr, peerIP net.IP) bool {
		if opts.AllowPrivatePeers {
			return peerIP != nil
		}
		return !IsBlockedPeerIP(peerIP)
	}

	authHandler := func(username, reqRealm string, srcAddr net.Addr) ([]byte, bool) {
		if _, ok := ValidateTurnUsername(username, nowFn()); !ok {
			return nil, false
		}
		cred := ComputeTurnCredential(opts.Secret, username)
		return turn.GenerateAuthKey(username, reqRealm, cred), true
	}

	var udpConn net.PacketConn
	var tcpListener net.Listener
	attempts := 1
	if opts.Port == 0 {
		attempts = 8
	}
	var bindErr error
	for i := 0; i < attempts; i++ {
		tcpAddr := fmt.Sprintf("%s:%d", listenIP, opts.Port)
		tl, err := net.Listen("tcp4", tcpAddr)
		if err != nil {
			bindErr = fmt.Errorf("listen tcp4 %s: %w", tcpAddr, err)
			continue
		}
		actualPort := tl.Addr().(*net.TCPAddr).Port
		udpAddr := fmt.Sprintf("%s:%d", listenIP, actualPort)
		uc, err := net.ListenPacket("udp4", udpAddr)
		if err != nil {
			_ = tl.Close()
			bindErr = fmt.Errorf("listen udp4 %s: %w", udpAddr, err)
			continue
		}
		tcpListener = tl
		udpConn = uc
		bindErr = nil
		break
	}
	if bindErr != nil {
		return nil, bindErr
	}

	srv, err := turn.NewServer(turn.ServerConfig{
		Realm:       realm,
		AuthHandler: authHandler,
		PacketConnConfigs: []turn.PacketConnConfig{
			{
				PacketConn:            udpConn,
				RelayAddressGenerator: relayGen,
				PermissionHandler:     permHandler,
			},
		},
		ListenerConfigs: []turn.ListenerConfig{
			{
				Listener:              tcpListener,
				RelayAddressGenerator: relayGen,
				PermissionHandler:     permHandler,
			},
		},
	})
	if err != nil {
		_ = udpConn.Close()
		_ = tcpListener.Close()
		return nil, fmt.Errorf("start TURN server: %w", err)
	}

	return &RunningServer{
		Server:      srv,
		UDPAddr:     udpConn.LocalAddr().(*net.UDPAddr),
		TCPAddr:     tcpListener.Addr().(*net.TCPAddr),
		ActiveAlloc: activeAlloc,
	}, nil
}

func detectPublicIPv4() string {
	// 1. Try local hostname lookup (works cleanly on Feral Hosting slots).
	if host, err := os.Hostname(); err == nil && host != "" {
		if ips, err := net.LookupIP(host); err == nil {
			for _, ip := range ips {
				if v4 := ip.To4(); v4 != nil && !IsBlockedPeerIP(v4) {
					return v4.String()
				}
			}
		}
	}
	// 2. Fallback to lightweight HTTPS IP echo.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.ipify.org", nil)
	if err != nil {
		return ""
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64))
	if err != nil {
		return ""
	}
	ip := net.ParseIP(strings.TrimSpace(string(body)))
	if ip == nil {
		return ""
	}
	if v4 := ip.To4(); v4 != nil && !IsBlockedPeerIP(v4) {
		return v4.String()
	}
	return ""
}

func envStr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envFloat(key string, def float64) float64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.ParseFloat(v, 64); err == nil {
			return n
		}
	}
	return def
}

func main() {
	listenIP := flag.String("listen-ip", envStr("TURN_LISTEN_IP", "0.0.0.0"), "Local IPv4 address to bind")
	publicIP := flag.String("public-ip", envStr("TURN_PUBLIC_IP", ""), "Public IPv4 advertised in relay allocations (auto-detected if empty)")
	port := flag.Int("port", envInt("TURN_PORT", 34780), "Unprivileged UDP+TCP listening port")
	minPort := flag.Int("min-port", envInt("TURN_MIN_PORT", 49152), "Minimum UDP relay port")
	maxPort := flag.Int("max-port", envInt("TURN_MAX_PORT", 50152), "Maximum UDP relay port")
	realm := flag.String("realm", envStr("TURN_REALM", "watch.anithing.moe"), "TURN authentication realm")
	secret := flag.String("secret", envStr("TURN_SECRET", ""), "Shared HMAC-SHA1 secret matching watch-worker TURN_SECRET")
	maxMbps := flag.Float64("max-mbps", envFloat("TURN_MAX_MBPS", 40), "Per-allocation bandwidth cap in Mbps (0 = unlimited)")
	maxAllocs := flag.Int64("max-allocs", int64(envInt("TURN_MAX_ALLOCS", 64)), "Maximum concurrent TURN allocations")
	flag.Parse()

	if strings.TrimSpace(*secret) == "" {
		log.Fatal("TURN_SECRET (or -secret) must be set")
	}
	if *minPort < 1024 || *maxPort > 65535 || *minPort >= *maxPort {
		log.Fatalf("invalid relay port range %d-%d", *minPort, *maxPort)
	}

	resolvedPub := strings.TrimSpace(*publicIP)
	if resolvedPub == "" {
		resolvedPub = detectPublicIPv4()
	}
	if resolvedPub == "" {
		log.Fatal("could not auto-detect public IPv4; set TURN_PUBLIC_IP (or -public-ip)")
	}

	running, err := StartTurnServer(ServerOptions{
		ListenIP:  *listenIP,
		PublicIP:  resolvedPub,
		Port:      *port,
		MinPort:   uint16(*minPort),
		MaxPort:   uint16(*maxPort),
		Realm:     *realm,
		Secret:    *secret,
		MaxMbps:   *maxMbps,
		MaxAllocs: *maxAllocs,
	})
	if err != nil {
		log.Fatalf("failed to start shiru-turn: %v", err)
	}
	defer running.Close()

	log.Printf(
		"shiru-turn listening on udp+tcp %s (public=%s, relay=%d-%d, realm=%s, max=%.1fMbps, maxAllocs=%d)",
		running.UDPAddr.String(),
		resolvedPub,
		*minPort,
		*maxPort,
		*realm,
		*maxMbps,
		*maxAllocs,
	)

	sigs := make(chan os.Signal, 1)
	signal.Notify(sigs, syscall.SIGINT, syscall.SIGTERM)
	<-sigs
	log.Println("shiru-turn shutting down")
}
