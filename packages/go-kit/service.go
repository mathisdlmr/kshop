package kit

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib" // lets database/sql, used by goose, talk to PostgreSQL
	"github.com/pressly/goose/v3"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/contrib/instrumentation/google.golang.org/grpc/otelgrpc"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Every call must end within 2 seconds (docs/specs/01-architecture.md).
const callTimeout = 2 * time.Second

const migrateTimeout = time.Minute

// Main runs a service with JSON logs. The context is cancelled on SIGTERM or Ctrl+C.
func Main(service string, run func(context.Context) error) {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("service", service))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	stopTracing, err := startTracing(ctx, service)
	if err == nil {
		err = run(ctx)
		stopTracing()
	}
	if err != nil {
		slog.Error("the service stopped", "error", err)
		os.Exit(1)
	}
}

// Env reads a variable that must be set, so that a service stops at startup if it is missing.
func Env(name string) (string, error) {
	value := os.Getenv(name)
	if value == "" {
		return "", fmt.Errorf("%s is not set", name)
	}
	return value, nil
}

// EnvNumber reads a variable that must be a positive number.
func EnvNumber(name string) (int, error) {
	value, err := Env(name)
	if err != nil {
		return 0, err
	}
	number, err := strconv.Atoi(value)
	if err != nil || number <= 0 {
		return 0, fmt.Errorf("%s is %q, it must be a positive number", name, value)
	}
	return number, nil
}

// Migrate applies the SQL files that the database has not seen yet.
func Migrate(ctx context.Context, databaseURL string, files fs.FS) error {
	ctx, cancel := context.WithTimeout(ctx, migrateTimeout)
	defer cancel()
	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files)
	if err != nil {
		return fmt.Errorf("read migrations: %w", err)
	}
	results, err := provider.Up(ctx)
	if err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	slog.Info("database is up to date", "applied", len(results))
	return nil
}

// ServeHealth answers /healthz and /metrics on their own port. check fails when the service cannot work.
func ServeHealth(port int, check func(context.Context) error) {
	http.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
		defer cancel()
		if err := check(ctx); err != nil {
			slog.Warn("health check failed", "error", err)
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		}
		fmt.Fprint(w, "ok")
	})
	http.Handle("GET /metrics", promhttp.Handler()) // memory, CPU, goroutines
	go func() {
		err := http.ListenAndServe(fmt.Sprintf(":%d", port), nil)
		slog.Error("health server stopped", "error", err)
		os.Exit(1)
	}()
}

// ServeGRPC answers calls until ctx is cancelled, then finishes the ones in progress.
func ServeGRPC(ctx context.Context, port int, register func(*grpc.Server)) error {
	listener, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	// otelgrpc makes a span for each call.
	server := grpc.NewServer(grpc.StatsHandler(otelgrpc.NewServerHandler()), grpc.UnaryInterceptor(limitAndLog))
	register(server)
	// Runs when ctx is cancelled. Serve, below, returns once the last call is finished.
	context.AfterFunc(ctx, server.GracefulStop)
	slog.Info("receiving calls", "port", port)
	if err := server.Serve(listener); err != nil && ctx.Err() == nil {
		return fmt.Errorf("serve gRPC: %w", err)
	}
	return nil
}

// limitAndLog runs around every call: it gives it a time limit and logs its failure.
func limitAndLog(ctx context.Context, request any, info *grpc.UnaryServerInfo, handle grpc.UnaryHandler) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	response, err := handle(ctx, request)
	// Gives a code to an error that has none: Canceled or DeadlineExceeded if the time is over,
	// Unknown for the rest.
	if _, ok := status.FromError(err); !ok {
		err = status.FromContextError(err).Err()
	}
	switch status.Code(err) {
	case codes.OK:
	case codes.Unknown, codes.Internal:
		Log(ctx).Error("call failed", "method", info.FullMethod, "error", err)
	default:
		Log(ctx).Warn("call refused", "method", info.FullMethod, "error", err)
	}
	return response, err
}
