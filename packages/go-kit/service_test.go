package kit

import (
	"context"
	"fmt"
	"net"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"
)

// slowServer uses a small service that comes with gRPC, only to have something to call.
type slowServer struct {
	grpc_health_v1.UnimplementedHealthServer
	started chan struct{}
	work    time.Duration
}

func (s slowServer) Check(ctx context.Context, _ *grpc_health_v1.HealthCheckRequest) (*grpc_health_v1.HealthCheckResponse, error) {
	close(s.started)
	select {
	case <-time.After(s.work):
		return &grpc_health_v1.HealthCheckResponse{}, nil
	case <-ctx.Done():
		return nil, fmt.Errorf("work: %w", ctx.Err())
	}
}

// call starts a server, calls it, and runs during once the call has begun. It returns the error of
// the call and stops the server.
func call(t *testing.T, work time.Duration, during func(stop func())) error {
	t.Helper()
	listener, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()

	ctx, stop := context.WithCancel(context.Background())
	server := slowServer{started: make(chan struct{}), work: work}
	served := make(chan error, 1)
	go func() {
		served <- ServeGRPC(ctx, port, func(s *grpc.Server) { grpc_health_v1.RegisterHealthServer(s, server) })
	}()
	connection, err := grpc.NewClient(fmt.Sprintf("localhost:%d", port), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	answered := make(chan error, 1)
	go func() {
		_, err := grpc_health_v1.NewHealthClient(connection).
			Check(context.Background(), &grpc_health_v1.HealthCheckRequest{}, grpc.WaitForReady(true))
		answered <- err
	}()
	select {
	case <-server.started:
	case err := <-served:
		t.Fatalf("the server did not start: %v", err)
	}
	during(stop)
	err = <-answered
	stop()
	if serveErr := <-served; serveErr != nil {
		t.Errorf("the server stopped with %v", serveErr)
	}
	return err
}

func TestStopFinishesTheCallInProgress(t *testing.T) {
	t.Parallel()
	err := call(t, 300*time.Millisecond, func(stop func()) { stop() })
	if err != nil {
		t.Errorf("the call was interrupted: %v", err)
	}
}

func TestSlowCallIsStopped(t *testing.T) {
	t.Parallel()
	err := call(t, time.Minute, func(func()) {})
	if status.Code(err) != codes.DeadlineExceeded {
		t.Errorf("got %v, want DeadlineExceeded", err)
	}
}
