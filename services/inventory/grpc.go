package main

import (
	"context"

	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	inventoryv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/inventory/v1"
)

const maxProducts = 100

// grpcServer checks the requests and translates them for the store.
type grpcServer struct {
	inventoryv1.UnimplementedInventoryServiceServer
	store store
}

func (s *grpcServer) GetStock(ctx context.Context, request *inventoryv1.GetStockRequest) (*inventoryv1.GetStockResponse, error) {
	if len(request.ProductIds) > maxProducts {
		return nil, status.Errorf(codes.InvalidArgument, "%d products requested, the limit is %d", len(request.ProductIds), maxProducts)
	}
	productIDs := []uuid.UUID{}
	for _, text := range request.ProductIds {
		productID, err := parseID(text)
		if err != nil {
			return nil, err
		}
		productIDs = append(productIDs, productID)
	}

	stocks, err := s.store.getStock(ctx, productIDs)
	if err != nil {
		return nil, err
	}
	response := &inventoryv1.GetStockResponse{}
	for _, stock := range stocks {
		response.Stocks = append(response.Stocks, toMessage(stock))
	}
	return response, nil
}

func (s *grpcServer) SetStock(ctx context.Context, request *inventoryv1.SetStockRequest) (*inventoryv1.SetStockResponse, error) {
	productID, err := parseID(request.ProductId)
	if err != nil {
		return nil, err
	}
	if request.Available < 0 {
		return nil, status.Errorf(codes.InvalidArgument, "available is %d, it cannot be negative", request.Available)
	}
	stock, err := s.store.setStock(ctx, productID, request.Available)
	if err != nil {
		return nil, err
	}
	return &inventoryv1.SetStockResponse{Stock: toMessage(stock)}, nil
}

func parseID(text string) (uuid.UUID, error) {
	id, err := uuid.Parse(text)
	if err != nil {
		return id, status.Errorf(codes.InvalidArgument, "product_id %q is not a UUID", text)
	}
	return id, nil
}

func toMessage(stock stock) *inventoryv1.Stock {
	return &inventoryv1.Stock{
		ProductId: stock.ProductID.String(),
		Available: stock.Available,
		Reserved:  stock.Reserved,
	}
}
