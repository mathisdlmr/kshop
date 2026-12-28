package main

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// product is the data of product.upserted, and also what the index stores: nothing to translate.
type product struct {
	ProductID   uuid.UUID       `json:"product_id"`
	SKU         string          `json:"sku"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	PriceCents  int64           `json:"price_cents"`
	ImageURL    string          `json:"image_url"`
	Category    string          `json:"category"`
	SaleMode    string          `json:"sale_mode"`
	Attributes  json.RawMessage `json:"attributes"`
}

// handleEvent can get the same event twice: writing a product again changes nothing.
func handleEvent(ctx context.Context, index index, message kit.Message) error {
	if message.Type != "product.upserted" {
		return fmt.Errorf("%w: unknown type %s", kit.ErrUnreadable, message.Type)
	}
	var product product
	if err := kit.ReadData(message, &product); err != nil {
		return err
	}
	if product.ProductID == uuid.Nil {
		return fmt.Errorf("%w: product_id is missing", kit.ErrUnreadable)
	}
	// A hidden product is withdrawn from the shop (ADR 0011).
	if product.SaleMode == "hidden" {
		return index.remove(ctx, product.ProductID)
	}
	return index.save(ctx, product)
}
