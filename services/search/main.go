// The search service finds products by words and filters. Its index can always be rebuilt from Kafka.
package main

import (
	"context"
	"sync"

	"google.golang.org/grpc"

	searchv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/search/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const (
	grpcPort   = 50056
	healthPort = 9056
)

func main() {
	kit.Main("search", run)
}

func run(ctx context.Context) error {
	url, err := kit.Env("MEILISEARCH_URL")
	if err != nil {
		return err
	}
	key, err := kit.Env("MEILISEARCH_KEY")
	if err != nil {
		return err
	}
	index := newIndex(url, key)
	if err := index.configure(ctx); err != nil {
		return err
	}
	reader, err := kit.NewReader("search", "catalog.events", func(ctx context.Context, message kit.Message) error {
		return handleEvent(ctx, index, message)
	})
	if err != nil {
		return err
	}
	kit.ServeHealth(healthPort, index.ping)

	// Events in the background, calls here. Both stop on SIGTERM.
	ctx, stop := context.WithCancel(ctx)
	var background sync.WaitGroup
	background.Go(func() { reader.Run(ctx) })
	err = kit.ServeGRPC(ctx, grpcPort, func(server *grpc.Server) {
		searchv1.RegisterSearchServiceServer(server, &grpcServer{index: index})
	})
	stop() // if the server failed, the reader is still running
	background.Wait()
	return err
}
