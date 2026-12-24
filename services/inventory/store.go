package main

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// store holds all the SQL of the service.
type store struct {
	pool *pgxpool.Pool
}

// stock is a row of the table. The fields have the same names and order as the columns.
type stock struct {
	ProductID uuid.UUID
	Available int32
	Reserved  int32
}

// getStock returns nothing for a product whose stock was never set.
func (s store) getStock(ctx context.Context, productIDs []uuid.UUID) ([]stock, error) {
	rows, _ := s.pool.Query(ctx, `
		SELECT product_id, available, reserved FROM stock WHERE product_id = ANY($1)`, productIDs)
	// An error of Query is also returned here.
	stocks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[stock])
	if err != nil {
		return nil, fmt.Errorf("get stock: %w", err)
	}
	return stocks, nil
}

// setStock replaces the available quantity and leaves what is reserved.
func (s store) setStock(ctx context.Context, productID uuid.UUID, available int32) (stock, error) {
	rows, _ := s.pool.Query(ctx, `
		INSERT INTO stock (product_id, available) VALUES ($1, $2)
		ON CONFLICT (product_id) DO UPDATE SET available = $2
		RETURNING product_id, available, reserved`, productID, available)
	result, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[stock])
	if err != nil {
		return result, fmt.Errorf("set stock of %s: %w", productID, err)
	}
	return result, nil
}
