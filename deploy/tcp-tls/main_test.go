package main

import (
	"crypto/tls"
	"crypto/x509"
	"os"
	"testing"
)

func loadCA(t *testing.T) *x509.CertPool {
	t.Helper()
	pem, err := os.ReadFile("../tls/ca.crt")
	if err != nil {
		t.Fatalf("read CA: %v", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		t.Fatal("append CA failed")
	}
	return pool
}

func TestTLSConfigPrefersPQHybrid(t *testing.T) {
	config, err := newTLSConfig("../tls/server.crt", "../tls/server.key")
	if err != nil {
		t.Fatalf("newTLSConfig: %v", err)
	}
	if config.MinVersion != tls.VersionTLS13 {
		t.Fatalf("MinVersion = %x, want TLS1.3", config.MinVersion)
	}
	if len(config.CurvePreferences) == 0 || config.CurvePreferences[0] != tls.X25519MLKEM768 {
		t.Fatalf("CurvePreferences = %v, want X25519MLKEM768 first", config.CurvePreferences)
	}
}

func TestHandshakeNegotiatesX25519MLKEM768(t *testing.T) {
	config, err := newTLSConfig("../tls/server.crt", "../tls/server.key")
	if err != nil {
		t.Fatalf("newTLSConfig: %v", err)
	}
	listener, err := tls.Listen("tcp", "127.0.0.1:0", config)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer listener.Close()

	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = conn.Write([]byte("ok"))
	}()

	clientConfig := &tls.Config{
		RootCAs:          loadCA(t),
		ServerName:       "1.12.238.52",
		MinVersion:       tls.VersionTLS13,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
	}
	conn, err := tls.Dial("tcp", listener.Addr().String(), clientConfig)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	state := conn.ConnectionState()
	if state.CurveID != tls.X25519MLKEM768 {
		t.Fatalf("negotiated curve = %v, want X25519MLKEM768", state.CurveID)
	}
}
