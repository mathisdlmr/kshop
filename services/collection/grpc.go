package main

import (
	"context"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	collectionv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/collection/v1"
)

const (
	maxPageSize = 100
	maxAdded    = 999
)

// grpcServer checks the requests and translates them for the store.
type grpcServer struct {
	collectionv1.UnimplementedCollectionServiceServer
	pool *pgxpool.Pool
}

// getUserID reads what the gateway wrote, after it checked who is calling.
func getUserID(ctx context.Context) (string, error) {
	user := metadata.ValueFromIncomingContext(ctx, "x-user-id")
	if len(user) == 0 || user[0] == "" {
		return "", status.Error(codes.Unauthenticated, "x-user-id is missing")
	}
	return user[0], nil
}

func (s *grpcServer) GetCollection(ctx context.Context, request *collectionv1.GetCollectionRequest) (*collectionv1.GetCollectionResponse, error) {
	userID, err := getUserID(ctx)
	if err != nil {
		return nil, err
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

	products, err := listProducts(ctx, s.pool, userID, request.Category, request.Page, request.PageSize)
	if err != nil {
		return nil, err
	}
	categories, err := countByCategory(ctx, s.pool, userID)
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

func (s *grpcServer) GetOwnedQuantity(ctx context.Context, request *collectionv1.GetOwnedQuantityRequest) (*collectionv1.GetOwnedQuantityResponse, error) {
	userID, err := getUserID(ctx)
	if err != nil {
		return nil, err
	}
	productID, err := uuid.Parse(request.ProductId)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "product_id is not a UUID")
	}
	bought, added, err := countCopies(ctx, s.pool, userID, productID)
	if err != nil {
		return nil, err
	}
	return &collectionv1.GetOwnedQuantityResponse{Bought: bought, Added: added}, nil
}

func (s *grpcServer) SetAddedQuantity(ctx context.Context, request *collectionv1.SetAddedQuantityRequest) (*collectionv1.SetAddedQuantityResponse, error) {
	userID, err := getUserID(ctx)
	if err != nil {
		return nil, err
	}
	productID, err := uuid.Parse(request.ProductId)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "product_id is not a UUID")
	}
	if request.Quantity < 0 || request.Quantity > maxAdded {
		return nil, status.Errorf(codes.InvalidArgument, "quantity is 0 to %d", maxAdded)
	}
	if request.Quantity > 0 && (request.Name == "" || request.ImageUrl == "" || request.Category == "") {
		return nil, status.Error(codes.InvalidArgument, "name, image_url or category is missing")
	}
	err = setAdded(ctx, s.pool, userID, product{
		ProductID: productID,
		Name:      request.Name,
		ImageURL:  request.ImageUrl,
		Category:  request.Category,
		Quantity:  request.Quantity,
	})
	if err != nil {
		return nil, err
	}
	return &collectionv1.SetAddedQuantityResponse{}, nil
}
