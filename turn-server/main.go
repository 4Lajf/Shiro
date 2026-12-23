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
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/pion/logging"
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
	DisableTCP        bool
	TCPGuard          TCPGuardConfig
	AllowPrivatePeers bool // Test-only; always false in production.
	Now               func() time.Time
}

// RunningServer wraps a live TURN server and its underlying sockets.
type RunningServer struct {
	Server      *turn.Server
	UDPAddr     *net.UDPAddr
	TCPAddr     *net.TCPAddr
	ActiveAlloc *atomic.Int64
	UDPGuard    *GuardedUDPPacketConn
	TCPGuard    *GuardedTCPListener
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

// StartTurnServer binds UDP (+ guarded TCP unless DisableTCP) listeners and
// starts a stateless HMAC-SHA1 TURN server.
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

	authCache := NewAuthKeyCache(256)
	authHandler := func(username, reqRealm string, srcAddr net.Addr) ([]byte, bool) {
		now := nowFn()
		nowUnix := now.Unix()
		cacheKey := username + "\x00" + reqRealm
		if cached, ok := authCache.Get(cacheKey, nowUnix); ok {
			return cached, true
		}
		expiry, ok := ValidateTurnUsername(username, now)
		if !ok {
			return nil, false
		}
		cred := ComputeTurnCredential(opts.Secret, username)
		key := turn.GenerateAuthKey(username, reqRealm, cred)
		authCache.Put(cacheKey, key, expiry, nowUnix)
		return key, true
	}

	var udpConn net.PacketConn
	var tcpListener net.Listener
	if opts.DisableTCP {
		udpAddr := fmt.Sprintf("%s:%d", listenIP, opts.Port)
		uc, err := net.ListenPacket("udp4", udpAddr)
		if err != nil {
			return nil, fmt.Errorf("listen udp4 %s: %w", udpAddr, err)
		}
		udpConn = uc
	} else {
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
	}

	guardedUDP := NewGuardedUDPPacketConn(udpConn)
	var guardedTCP *GuardedTCPListener
	var listenerConfigs []turn.ListenerConfig
	var tcpAddr *net.TCPAddr
	if tcpListener != nil {
		guardedTCP = NewGuardedTCPListener(tcpListener, opts.TCPGuard)
		tcpAddr = tcpListener.Addr().(*net.TCPAddr)
		listenerConfigs = []turn.ListenerConfig{
			{
				Listener:              guardedTCP,
				RelayAddressGenerator: relayGen,
				PermissionHandler:     permHandler,
			},
		}
	}

	loggerFactory := logging.NewDefaultLoggerFactory()
	loggerFactory.DefaultLogLevel = logging.LogLevelError

	srv, err := turn.NewServer(turn.ServerConfig{
		Realm:         realm,
		AuthHandler:   authHandler,
		LoggerFactory: loggerFactory,
		PacketConnConfigs: []turn.PacketConnConfig{
			{
				PacketConn:            guardedUDP,
				RelayAddressGenerator: relayGen,
				PermissionHandler:     permHandler,
			},
		},
		ListenerConfigs: listenerConfigs,
	})
	if err != nil {
		_ = udpConn.Close()
		if tcpListener != nil {
			_ = tcpListener.Close()
		}
		return nil, fmt.Errorf("start TURN server: %w", err)
	}

	return &RunningServer{
		Server:      srv,
		UDPAddr:     udpConn.LocalAddr().(*net.UDPAddr),
		TCPAddr:     tcpAddr,
		ActiveAlloc: activeAlloc,
		UDPGuard:    guardedUDP,
		TCPGuard:    guardedTCP,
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

func envBool(key string, def bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return def
	}
}

func main() {
	listenIP := flag.String("listen-ip", envStr("TURN_LISTEN_IP", "0.0.0.0"), "Local IPv4 address to bind")
	publicIP := flag.String("public-ip", envStr("TURN_PUBLIC_IP", ""), "Public IPv4 advertised in relay allocations (auto-detected if empty)")
	port := flag.Int("port", envInt("TURN_PORT", 34780), "UDP(+TCP) listening port")
	minPort := flag.Int("min-port", envInt("TURN_MIN_PORT", 49152), "Minimum UDP relay port")
	maxPort := flag.Int("max-port", envInt("TURN_MAX_PORT", 50152), "Maximum UDP relay port")
	realm := flag.String("realm", envStr("TURN_REALM", "watch.anithing.moe"), "TURN authentication realm")
	secret := flag.String("secret", envStr("TURN_SECRET", ""), "Shared HMAC-SHA1 secret matching watch-worker TURN_SECRET")
	maxMbps := flag.Float64("max-mbps", envFloat("TURN_MAX_MBPS", 40), "Per-allocation bandwidth cap in Mbps (0 = unlimited)")
	maxAllocs := flag.Int64("max-allocs", int64(envInt("TURN_MAX_ALLOCS", 64)), "Maximum concurrent TURN allocations")
	maxProcs := flag.Int("max-procs", envInt("TURN_MAX_PROCS", 1), "GOMAXPROCS cap (default 1 core for lean shared/VPS hosting)")
	memLimitMB := flag.Int("mem-limit-mb", envInt("TURN_MEM_LIMIT_MB", 128), "Soft Go heap limit in MiB (0 = default)")
	enableTCP := flag.Bool("enable-tcp", envBool("TURN_ENABLE_TCP", true), "Listen on guarded TCP in addition to UDP")
	maxTCPConns := flag.Int("max-tcp-conns", envInt("TURN_MAX_TCP_CONNS", 64), "Maximum concurrent TCP TURN connections")
	maxTCPPerIP := flag.Int("max-tcp-per-ip", envInt("TURN_MAX_TCP_PER_IP", 8), "Maximum concurrent TCP TURN connections per IP")
	tcpRatePerMin := flag.Float64("tcp-rate-per-min", envFloat("TURN_TCP_RATE_PER_MIN", 12), "Max new TCP TURN connections per IP per minute")
	tcpInitialSec := flag.Int("tcp-initial-sec", envInt("TURN_TCP_INITIAL_SEC", 5), "Initial STUN handshake read timeout on TCP in seconds")
	tcpIdleSec := flag.Int("tcp-idle-sec", envInt("TURN_TCP_IDLE_SEC", 300), "Idle TCP read timeout in seconds")
	flag.Parse()

	if *maxProcs > 0 {
		runtime.GOMAXPROCS(*maxProcs)
	}
	if *memLimitMB > 0 {
		debug.SetMemoryLimit(int64(*memLimitMB) * 1024 * 1024)
	}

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
		ListenIP:   *listenIP,
		PublicIP:   resolvedPub,
		Port:       *port,
		MinPort:    uint16(*minPort),
		MaxPort:    uint16(*maxPort),
		Realm:      *realm,
		Secret:     *secret,
		MaxMbps:    *maxMbps,
		MaxAllocs:  *maxAllocs,
		DisableTCP: !*enableTCP,
		TCPGuard: TCPGuardConfig{
			MaxConns:       *maxTCPConns,
			MaxPerIP:       *maxTCPPerIP,
			PerIPPerMin:    *tcpRatePerMin,
			InitialTimeout: time.Duration(*tcpInitialSec) * time.Second,
			IdleTimeout:    time.Duration(*tcpIdleSec) * time.Second,
		},
	})
	if err != nil {
		log.Fatalf("failed to start shiru-turn: %v", err)
	}
	defer running.Close()

	protoMode := "udp+tcp"
	if !*enableTCP {
		protoMode = "udp"
	}
	log.Printf(
		"shiru-turn listening on %s %s (public=%s, relay=%d-%d, realm=%s, max=%.1fMbps, maxAllocs=%d, maxProcs=%d, memLimit=%dMiB, maxTCP=%d)",
		protoMode,
		running.UDPAddr.String(),
		resolvedPub,
		*minPort,
		*maxPort,
		*realm,
		*maxMbps,
		*maxAllocs,
		runtime.GOMAXPROCS(0),
		*memLimitMB,
		*maxTCPConns,
	)

	sigs := make(chan os.Signal, 1)
	signal.Notify(sigs, syscall.SIGINT, syscall.SIGTERM)
	<-sigs
	log.Println("shiru-turn shutting down")
}
