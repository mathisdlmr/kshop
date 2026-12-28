package main

import (
	"cmp"
	"context"
	"maps"
	"regexp"
	"slices"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	catalogv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/catalog/v1"
	searchv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/search/v1"
)

const (
	maxPageSize = 100
	maxText     = 200
	maxFilters  = 20
	maxValues   = 100
)

// The key of an attribute goes into the filter as it is, so it must be a simple word.
var attributeKey = regexp.MustCompile(`^[a-z][a-z0-9_]{0,49}$`)

var sorts = map[searchv1.Sort][]string{
	searchv1.Sort_SORT_PRICE_ASC:  {"price_cents:asc", "name:asc"},
	searchv1.Sort_SORT_PRICE_DESC: {"price_cents:desc", "name:asc"},
	searchv1.Sort_SORT_NAME:       {"name:asc", "sku:asc"},
}

var saleModes = map[string]catalogv1.SaleMode{
	"direct":  catalogv1.SaleMode_SALE_MODE_DIRECT,
	"auction": catalogv1.SaleMode_SALE_MODE_AUCTION,
}

// grpcServer checks the requests and translates them for the index.
type grpcServer struct {
	searchv1.UnimplementedSearchServiceServer
	index index
}

func (s *grpcServer) SearchProducts(ctx context.Context, request *searchv1.SearchProductsRequest) (*searchv1.SearchProductsResponse, error) {
	query, err := toQuery(request)
	if err != nil {
		return nil, err
	}
	found, err := s.index.search(ctx, query)
	if err != nil {
		return nil, err
	}
	response := &searchv1.SearchProductsResponse{Total: int32(found.total)}
	for _, product := range found.products {
		response.Products = append(response.Products, toMessage(product))
	}
	for _, key := range request.FacetKeys {
		counts := found.counts
		if query.filters[key] != nil {
			// Count again without the filter on this attribute, or only the chosen values would be left.
			others := query
			others.filters = maps.Clone(query.filters)
			delete(others.filters, key)
			found, err := s.index.search(ctx, others)
			if err != nil {
				return nil, err
			}
			counts = found.counts
		}
		response.Facets = append(response.Facets, toFacet(key, counts["attributes."+key]))
	}
	return response, nil
}

func toQuery(request *searchv1.SearchProductsRequest) (query, error) {
	invalid := func(format string, arguments ...any) (query, error) {
		return query{}, status.Errorf(codes.InvalidArgument, format, arguments...)
	}
	if len(request.Text) > maxText {
		return invalid("text is longer than %d bytes", maxText)
	}
	if request.Page < 1 {
		return invalid("page starts at 1")
	}
	if request.PageSize < 1 || request.PageSize > maxPageSize {
		return invalid("page_size is 1 to %d", maxPageSize)
	}
	if len(request.Filters) > maxFilters || len(request.FacetKeys) > maxFilters {
		return invalid("%d filters and %d facet_keys at most", maxFilters, maxFilters)
	}
	filters := map[string][]string{}
	for _, filter := range request.Filters {
		if !attributeKey.MatchString(filter.Key) || filters[filter.Key] != nil {
			return invalid("filter %q is not an attribute, or is there twice", filter.Key)
		}
		if len(filter.Values) < 1 || len(filter.Values) > maxValues {
			return invalid("filter %s: 1 to %d values", filter.Key, maxValues)
		}
		filters[filter.Key] = filter.Values
	}
	for _, key := range request.FacetKeys {
		if !attributeKey.MatchString(key) {
			return invalid("facet key %q is not an attribute", key)
		}
	}
	sort, known := sorts[request.Sort]
	if !known && request.Sort != searchv1.Sort_SORT_UNSPECIFIED {
		return invalid("unknown sort %d", request.Sort)
	}
	if !known && request.Text == "" {
		sort = []string{"category:asc", "sku:asc"} // no best match without text: the order of catalog
	}
	return query{
		text: request.Text, category: request.Category, filters: filters, sort: sort,
		page: int64(request.Page), pageSize: int64(request.PageSize), attributes: request.FacetKeys,
	}, nil
}

func toMessage(product product) *catalogv1.Product {
	return &catalogv1.Product{
		Id:             product.ProductID.String(),
		Sku:            product.SKU,
		Name:           product.Name,
		Description:    product.Description,
		PriceCents:     product.PriceCents,
		ImageUrl:       product.ImageURL,
		Category:       product.Category,
		SaleMode:       saleModes[product.SaleMode],
		AttributesJson: string(product.Attributes),
	}
}

// toFacet puts the most frequent values first.
func toFacet(key string, counts map[string]int32) *searchv1.Facet {
	facet := &searchv1.Facet{Key: key}
	values := slices.SortedFunc(maps.Keys(counts), func(a, b string) int {
		return cmp.Or(cmp.Compare(counts[b], counts[a]), cmp.Compare(a, b))
	})
	for _, value := range values {
		facet.Values = append(facet.Values, &searchv1.FacetValue{Value: value, ProductCount: counts[value]})
	}
	return facet
}
