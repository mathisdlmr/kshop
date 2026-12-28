package main

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// product is a line of an order, or what a user owns: the same fields.
type product struct {
	ProductID uuid.UUID `json:"product_id"`
	Name      string    `json:"name"`
	ImageURL  string    `json:"image_url"`
	Category  string    `json:"category"`
	Quantity  int32     `json:"quantity"`
}

type category struct {
	Name       string
	OwnedCount int32
}

func addProduct(ctx context.Context, tx pgx.Tx, userID string, bought product) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO owned_products (user_id, product_id, name, image_url, category, quantity)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (user_id, product_id) DO UPDATE SET
		  name = excluded.name, image_url = excluded.image_url, category = excluded.category,
		  quantity = owned_products.quantity + excluded.quantity`,
		userID, bought.ProductID, bought.Name, bought.ImageURL, bought.Category, bought.Quantity)
	if err != nil {
		return fmt.Errorf("add product %s: %w", bought.ProductID, err)
	}
	return nil
}

// listProducts returns a page of what the user owns. An empty category means all of them.
func listProducts(ctx context.Context, pool *pgxpool.Pool, userID, category string, page, pageSize int32) ([]product, error) {
	rows, _ := pool.Query(ctx, `
		SELECT product_id, name, image_url, category, quantity FROM owned_products
		WHERE user_id = $1 AND ($2 = '' OR category = $2)
		ORDER BY category, name, product_id
		LIMIT $3 OFFSET $4`,
		userID, category, pageSize, int64(page-1)*int64(pageSize))
	products, err := pgx.CollectRows(rows, pgx.RowToStructByPos[product]) // also returns the error of Query
	if err != nil {
		return nil, fmt.Errorf("list products: %w", err)
	}
	return products, nil
}

func countByCategory(ctx context.Context, pool *pgxpool.Pool, userID string) ([]category, error) {
	rows, _ := pool.Query(ctx, `
		SELECT category, count(*)::integer FROM owned_products
		WHERE user_id = $1 GROUP BY category ORDER BY category`, userID)
	categories, err := pgx.CollectRows(rows, pgx.RowToStructByPos[category])
	if err != nil {
		return nil, fmt.Errorf("count by category: %w", err)
	}
	return categories, nil
}
