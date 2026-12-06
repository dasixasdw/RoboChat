package main

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net"
	"os"
	"testing"
)

func testCA(t *testing.T) *x509.CertPool {
	t.Helper()
	pem, err := os.ReadFile("../../../../deploy/tls/ca.crt")
	if err != nil {
		t.Fatalf("read CA: %v", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		t.Fatal("append CA failed")
	}
	return pool
}

func TestClientConfigUsesEmbeddedCA(t *testing.T) {
	config, err := newClientConfig("1.12.238.52:8443", "")
	if err != nil {
		t.Fatalf("newClientConfig: %v", err)
	}
	if config.MinVersion != tls.VersionTLS13 {
		t.Fatalf("MinVersion = %x, want TLS1.3", config.MinVersion)
	}
	if len(config.CurvePreferences) == 0 || config.CurvePreferences[0] != tls.X25519MLKEM768 {
		t.Fatalf("CurvePreferences = %v, want X25519MLKEM768 first", config.CurvePreferences)
	}
	if config.ServerName != "1.12.238.52" {
		t.Fatalf("ServerName = %q", config.ServerName)
	}
}

func TestClientHandshakeNegotiatesX25519MLKEM768(t *testing.T) {
	cert, err := tls.LoadX509KeyPair("../../../../deploy/tls/server.crt", "../../../../deploy/tls/server.key")
	if err != nil {
		t.Fatalf("load server cert: %v", err)
	}
	serverConfig := &tls.Config{
		Certificates:     []tls.Certificate{cert},
		MinVersion:       tls.VersionTLS13,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519},
	}
	listener, err := tls.Listen("tcp", "127.0.0.1:0", serverConfig)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer listener.Close()

	port := listener.Addr().(*net.TCPAddr).Port
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = conn.Write([]byte("ok"))
	}()

	config, err := newClientConfig(fmt.Sprintf("1.12.238.52:%d", port), "")
	if err != nil {
		t.Fatalf("newClientConfig: %v", err)
	}
	conn, err := tls.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port), config)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()
	if conn.ConnectionState().CurveID != tls.X25519MLKEM768 {
		t.Fatalf("negotiated curve = %v", conn.ConnectionState().CurveID)
	}
}
