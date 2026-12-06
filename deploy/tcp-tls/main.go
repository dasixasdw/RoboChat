// RoboChat TCP TLS 终端（服务端）。
//
// 在 8443 监听 TLS 1.3，强制优先 X25519MLKEM768（PQ 混合组，回退 X25519），
// 然后把明文 TCP 转发给内部 8001 的自定义帧协议网关。
//
// Go 1.24+ 的 crypto/tls 支持 X25519MLKEM768；镜像使用 golang:1.26-alpine 构建。
package main

import (
	"context"
	"crypto/tls"
	"io"
	"log"
	"net"
	"os"
	"sync"
	"time"
)

const (
	handshakeTimeout = 10 * time.Second
	dialTimeout      = 10 * time.Second
	keepAlivePeriod  = 30 * time.Second
	maxConnections   = 2048
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func newTLSConfig(certFile, keyFile string) (*tls.Config, error) {
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		Certificates: []tls.Certificate{cert},
		MinVersion:   tls.VersionTLS13,
		// 优先 PQ 混合组；客户端不支持时回退经典 X25519。
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519},
	}, nil
}

func proxy(rawConn net.Conn, config *tls.Config, upstream string) {
	defer rawConn.Close()

	if tcpConn, ok := rawConn.(*net.TCPConn); ok {
		_ = tcpConn.SetKeepAlive(true)
		_ = tcpConn.SetKeepAlivePeriod(keepAlivePeriod)
	}

	// 先完成带超时的 TLS 握手，再连接上游，防止空 TCP 连接耗尽内部 server:8001 槽位（Slowloris DoS）
	client := tls.Server(rawConn, config)
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	err := client.HandshakeContext(ctx)
	cancel()
	if err != nil {
		log.Printf("tls handshake failed from %s: %v", rawConn.RemoteAddr(), err)
		return
	}

	dialer := &net.Dialer{Timeout: dialTimeout, KeepAlive: keepAlivePeriod}
	server, err := dialer.Dial("tcp", upstream)
	if err != nil {
		log.Printf("upstream dial failed: %v", err)
		return
	}
	defer server.Close()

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

func main() {
	listen := env("TCP_TLS_LISTEN", ":8443")
	upstream := env("TCP_TLS_UPSTREAM", "server:8001")
	certFile := env("TCP_TLS_CERT", "/certs/server.crt")
	keyFile := env("TCP_TLS_KEY", "/certs/server.key")

	logger := log.New(os.Stdout, "[tcp-tls] ", log.LstdFlags)

	config, err := newTLSConfig(certFile, keyFile)
	if err != nil {
		logger.Fatalf("load cert failed: %v", err)
	}

	listener, err := net.Listen("tcp", listen)
	if err != nil {
		logger.Fatalf("listen %s failed: %v", listen, err)
	}
	defer listener.Close()
	logger.Printf("listening on %s (TLS1.3, X25519MLKEM768 -> %s, max_conns=%d)", listen, upstream, maxConnections)

	sem := make(chan struct{}, maxConnections)
	for {
		conn, err := listener.Accept()
		if err != nil {
			logger.Printf("accept failed: %v", err)
			continue
		}
		select {
		case sem <- struct{}{}:
			go func(c net.Conn) {
				defer func() { <-sem }()
				proxy(c, config, upstream)
			}(conn)
		default:
			logger.Printf("connection limit reached (%d), rejecting %s", maxConnections, conn.RemoteAddr())
			_ = conn.Close()
		}
	}
}
