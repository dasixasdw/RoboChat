// RoboChat TCP TLS 终端（服务端）。
//
// 在 8443 监听 TLS 1.3，强制优先 X25519MLKEM768（PQ 混合组，回退 X25519），
// 然后把明文 TCP 转发给内部 8001 的自定义帧协议网关。
//
// Go 1.24+ 的 crypto/tls 支持 X25519MLKEM768；镜像使用 golang:1.26-alpine 构建。
package main

import (
	"crypto/tls"
	"io"
	"log"
	"net"
	"os"
	"time"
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

func proxy(client net.Conn, upstream string) {
	defer client.Close()

	server, err := net.DialTimeout("tcp", upstream, 10*time.Second)
	if err != nil {
		log.Printf("upstream dial failed: %v", err)
		return
	}
	defer server.Close()

	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(server, client)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(client, server)
		done <- struct{}{}
	}()
	<-done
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

	listener, err := tls.Listen("tcp", listen, config)
	if err != nil {
		logger.Fatalf("listen %s failed: %v", listen, err)
	}
	defer listener.Close()
	logger.Printf("listening on %s (TLS1.3, X25519MLKEM768 -> %s)", listen, upstream)

	for {
		conn, err := listener.Accept()
		if err != nil {
			logger.Printf("accept failed: %v", err)
			continue
		}
		go proxy(conn, upstream)
	}
}
