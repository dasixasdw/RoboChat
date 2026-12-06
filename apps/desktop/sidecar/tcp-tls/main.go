// RoboChat TCP TLS 客户端代理（随桌面端分发）。
//
// 桌面 Rust 侧只连本机明文端口；本代理负责：
//   本机 127.0.0.1:PORT  <--明文-->  Rust 帧编解码
//        │
//        └── TLS 1.3（优先 X25519MLKEM768）──> 服务器 8443
//
// CA 通过 go:embed 内置（构建脚本从 src-tauri/certs/ca.crt 复制），
// 因此不依赖系统证书库，也不需要用户安装证书。
package main

import (
	_ "embed"
	"crypto/tls"
	"crypto/x509"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"strings"
	"sync"
	"time"
)

//go:embed ca.crt
var embeddedCA []byte

func loadRoots(path string) (*x509.CertPool, error) {
	pemData := embeddedCA
	if path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("read CA %s: %w", path, err)
		}
		pemData = data
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(pemData) {
		return nil, fmt.Errorf("CA PEM 中没有可用证书")
	}
	return roots, nil
}

func splitHost(addr string) (string, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return "", fmt.Errorf("非法服务器地址 %q: %w", addr, err)
	}
	return host, nil
}

func newClientConfig(serverAddr, caPath string) (*tls.Config, error) {
	host, err := splitHost(serverAddr)
	if err != nil {
		return nil, err
	}
	roots, err := loadRoots(caPath)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		RootCAs:    roots,
		ServerName: host,
		MinVersion: tls.VersionTLS13,
		// 优先 PQ 混合组，服务端不支持时回退 X25519。
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519},
	}, nil
}

func proxyClient(client net.Conn, serverAddr string, config *tls.Config, logger *log.Logger) {
	defer client.Close()

	if tcpConn, ok := client.(*net.TCPConn); ok {
		_ = tcpConn.SetKeepAlive(true)
		_ = tcpConn.SetKeepAlivePeriod(30 * time.Second)
	}

	server, err := tls.DialWithDialer(
		&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second},
		"tcp",
		serverAddr,
		config,
	)
	if err != nil {
		logger.Printf("TLS 连接 %s 失败: %v", serverAddr, err)
		return
	}
	defer server.Close()
	logger.Printf("TLS 已建立: %s（曲线 %s）", serverAddr, tlsVersionName(server.ConnectionState()))

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(server, client)
		_ = server.Close()
	}()
	go func() {
		defer wg.Done()
		_, _ = io.Copy(client, server)
		_ = client.Close()
	}()
	wg.Wait()
}

func tlsVersionName(state tls.ConnectionState) string {
	if state.CurveID != 0 {
		return state.CurveID.String()
	}
	return "unknown"
}

func main() {
	serverAddr := flag.String("server", "", "服务器 TLS 地址（host:port）")
	listenAddr := flag.String("listen", "127.0.0.1:0", "本机明文监听地址")
	caPath := flag.String("ca", "", "覆盖内置 CA 的证书路径（可选）")
	flag.Parse()

	logger := log.New(os.Stderr, "[tcp-tls-client] ", log.LstdFlags)

	if *serverAddr == "" {
		logger.Fatal("缺少 --server host:port")
	}
	config, err := newClientConfig(*serverAddr, *caPath)
	if err != nil {
		logger.Fatalf("初始化 TLS 失败: %v", err)
	}

	listener, err := net.Listen("tcp", *listenAddr)
	if err != nil {
		logger.Fatalf("监听 %s 失败: %v", *listenAddr, err)
	}
	defer listener.Close()

	// 把实际端口写回给 Rust（stdout 只输出这一行协议信息）。
	// 父进程（RoboChat.exe）退出/崩溃后 stdin 管道会关闭：
	// 收到 EOF 立即关闭监听并退出，避免 robochat-tcp-tls.exe 变成孤儿进程。
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		_ = listener.Close()
	}()

	fmt.Printf("PORT=%d\n", listener.Addr().(*net.TCPAddr).Port)
	_ = os.Stdout.Sync()

	// 每个 sidecar 仅服务父进程单次连接：接受首个连接后立即关闭监听，
	// 防止同机其他低权限进程持续借用明文回环入口或发起连接洪泛。
	if tcpListener, ok := listener.(*net.TCPListener); ok {
		_ = tcpListener.SetDeadline(time.Now().Add(15 * time.Second))
	}
	client, err := listener.Accept()
	if err != nil {
		if strings.Contains(err.Error(), "use of closed network connection") {
			return
		}
		logger.Printf("accept 失败: %v", err)
		return
	}
	_ = listener.Close()
	proxyClient(client, *serverAddr, config, logger)
}
