package main

import (
	"bytes"
	"context"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// The final states of a reservation. It starts as RESERVED.
const (
	confirmed = "CONFIRMED"
	released  = "RELEASED"
)

// store reads and sets the stock. The functions that take a transaction are for the messages.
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

// reserve sets aside every line, or none: it returns false if a product is missing.
func reserve(ctx context.Context, tx pgx.Tx, orderID uuid.UUID, lines []orderLine) (bool, error) {
	// A transaction in a transaction is a savepoint: its rollback keeps what came before.
	savepoint, err := tx.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("create savepoint: %w", err)
	}
	for _, line := range sorted(lines) {
		// Two orders for the last card: the second waits here for the first, then finds 0.
		result, err := savepoint.Exec(ctx, `
			UPDATE stock SET available = available - $2, reserved = reserved + $2
			WHERE product_id = $1 AND available >= $2`, line.ProductID, line.Quantity)
		if err != nil {
			return false, fmt.Errorf("reserve product %s: %w", line.ProductID, err)
		}
		if result.RowsAffected() == 0 {
			return false, savepoint.Rollback(ctx)
		}
		_, err = savepoint.Exec(ctx, `
			INSERT INTO reservations (order_id, product_id, quantity, status)
			VALUES ($1, $2, $3, 'RESERVED')`, orderID, line.ProductID, line.Quantity)
		if err != nil {
			return false, fmt.Errorf("record reservation of %s: %w", line.ProductID, err)
		}
	}
	return true, savepoint.Commit(ctx)
}

// closeReservations gives its final status to what is still RESERVED for an order, and returns the
// number of lines. The quantity leaves "reserved", and is for sale again if it is released.
func closeReservations(ctx context.Context, tx pgx.Tx, orderID uuid.UUID, status string) (int, error) {
	rows, _ := tx.Query(ctx, `
		UPDATE reservations SET status = $2 WHERE order_id = $1 AND status = 'RESERVED'
		RETURNING product_id, quantity`, orderID, status)
	lines, err := pgx.CollectRows(rows, pgx.RowToStructByPos[orderLine])
	if err != nil {
		return 0, fmt.Errorf("close reservations: %w", err)
	}
	for _, line := range sorted(lines) {
		var backForSale int32
		if status == released {
			backForSale = line.Quantity
		}
		_, err := tx.Exec(ctx, `
			UPDATE stock SET reserved = reserved - $2, available = available + $3
			WHERE product_id = $1`, line.ProductID, line.Quantity, backForSale)
		if err != nil {
			return 0, fmt.Errorf("update stock of %s: %w", line.ProductID, err)
		}
	}
	return len(lines), nil
}

// sorted puts the lines in the same order for everyone. Otherwise two orders for the same two
// products could each hold one and wait for the other.
func sorted(lines []orderLine) []orderLine {
	return slices.SortedFunc(slices.Values(lines), func(a, b orderLine) int {
		return bytes.Compare(a.ProductID[:], b.ProductID[:])
	})
}
