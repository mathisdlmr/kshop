package main

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	paymentv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/payment/v1"
)

var statuses = map[string]paymentv1.PaymentStatus{
	"SUCCEEDED": paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED,
	"FAILED":    paymentv1.PaymentStatus_PAYMENT_STATUS_FAILED,
}

// grpcServer checks the requests and translates them for the store.
type grpcServer struct {
	paymentv1.UnimplementedPaymentServiceServer
	pool *pgxpool.Pool
}

func (s *grpcServer) GetPayment(ctx context.Context, request *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
	orderID, err := uuid.Parse(request.OrderId)
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "order_id %q is not a UUID", request.OrderId)
	}
	payment, err := getPayment(ctx, s.pool, orderID)
	if errors.Is(err, errNoPayment) {
		return nil, status.Errorf(codes.NotFound, "no payment for order %s", orderID)
	}
	if err != nil {
		return nil, err
	}
	return &paymentv1.GetPaymentResponse{Payment: &paymentv1.Payment{
		Id:          payment.ID.String(),
		OrderId:     payment.OrderID.String(),
		Status:      statuses[payment.Status],
		AmountCents: payment.AmountCents,
		Reason:      payment.Reason,
		CreatedAt:   timestamppb.New(payment.CreatedAt),
	}}, nil
}
