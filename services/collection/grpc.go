package main

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	collectionv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/collection/v1"
)

const maxPageSize = 100

// grpcServer checks the requests and translates them for the store.
type grpcServer struct {
	collectionv1.UnimplementedCollectionServiceServer
	pool *pgxpool.Pool
}

func (s *grpcServer) GetCollection(ctx context.Context, request *collectionv1.GetCollectionRequest) (*collectionv1.GetCollectionResponse, error) {
	// Written by the gateway, which has checked who is calling.
	user := metadata.ValueFromIncomingContext(ctx, "x-user-id")
	if len(user) == 0 || user[0] == "" {
		return nil, status.Error(codes.Unauthenticated, "x-user-id is missing")
	}
	if request.Page < 1 {
		return nil, status.Error(codes.InvalidArgument, "page starts at 1")
	}
	if request.PageSize < 1 || request.PageSize > maxPageSize {
		return nil, status.Errorf(codes.InvalidArgument, "page_size is 1 to %d", maxPageSize)
	}
	// PostgreSQL would reject it with an internal error.
	if strings.ContainsRune(request.Category, 0) {
		return nil, status.Error(codes.InvalidArgument, "category contains a null byte")
	}

	products, err := listProducts(ctx, s.pool, user[0], request.Category, request.Page, request.PageSize)
	if err != nil {
		return nil, err
	}
	categories, err := countByCategory(ctx, s.pool, user[0])
	if err != nil {
		return nil, err
	}
	response := &collectionv1.GetCollectionResponse{}
	for _, product := range products {
		response.Products = append(response.Products, &collectionv1.OwnedProduct{
			ProductId: product.ProductID.String(),
			Name:      product.Name,
			ImageUrl:  product.ImageURL,
			Category:  product.Category,
			Quantity:  product.Quantity,
		})
	}
	for _, category := range categories {
		response.Categories = append(response.Categories, &collectionv1.OwnedCategory{Name: category.Name, OwnedCount: category.OwnedCount})
		if request.Category == "" || request.Category == category.Name {
			response.Total += category.OwnedCount
		}
	}
	return response, nil
}
