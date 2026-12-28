package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	searchv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/search/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

var products index

// One real Meilisearch for all the tests. Each test uses its own category.
func TestMain(m *testing.M) {
	container, err := startMeilisearch(context.Background())
	if err != nil {
		fmt.Println("start Meilisearch:", err)
		os.Exit(1)
	}
	code := m.Run()
	testcontainers.TerminateContainer(container)
	os.Exit(code)
}

func startMeilisearch(ctx context.Context) (testcontainers.Container, error) {
	container, err := testcontainers.Run(ctx, "getmeili/meilisearch:v1.60.2",
		testcontainers.WithEnv(map[string]string{"MEILI_MASTER_KEY": "a-key-for-the-tests", "MEILI_NO_ANALYTICS": "true"}),
		testcontainers.WithExposedPorts("7700/tcp"),
		testcontainers.WithWaitStrategy(wait.ForHTTP("/health")))
	if err != nil {
		return container, err
	}
	url, err := container.PortEndpoint(ctx, "7700/tcp", "http")
	if err != nil {
		return container, err
	}
	products = newIndex(url, "a-key-for-the-tests")
	return container, products.configure(ctx)
}

// announce handles the event that catalog sends for this product.
func announce(t *testing.T, product product) {
	t.Helper()
	if product.ProductID == uuid.Nil {
		product.ProductID = uuid.New()
	}
	if product.SaleMode == "" {
		product.SaleMode = "direct"
	}
	if product.Attributes == nil {
		product.Attributes = json.RawMessage(`{}`)
	}
	data, err := json.Marshal(product)
	if err != nil {
		t.Fatal(err)
	}
	if err := handleEvent(t.Context(), products, kit.Message{Type: "product.upserted", Data: data}); err != nil {
		t.Fatal(err)
	}
}

func search(t *testing.T, request *searchv1.SearchProductsRequest) *searchv1.SearchProductsResponse {
	t.Helper()
	request.Page = max(request.Page, 1)
	if request.PageSize == 0 {
		request.PageSize = 10
	}
	response, err := (&grpcServer{index: products}).SearchProducts(t.Context(), request)
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func expectNames(t *testing.T, response *searchv1.SearchProductsResponse, names ...string) {
	t.Helper()
	got := []string{}
	for _, product := range response.Products {
		got = append(got, product.Name)
	}
	if !slices.Equal(got, names) {
		t.Errorf("found %v, want %v", got, names)
	}
}

func TestSharedExample(t *testing.T) {
	body, err := os.ReadFile("../../contracts/events/product.upserted.json")
	if err != nil {
		t.Fatal(err)
	}
	var message kit.Message
	if err := json.Unmarshal(body, &message); err != nil {
		t.Fatal(err)
	}
	for range 2 { // Kafka can give the same event twice
		if err := handleEvent(t.Context(), products, message); err != nil {
			t.Fatal(err)
		}
	}
	response := search(t, &searchv1.SearchProductsRequest{Category: "First set"})
	if len(response.Products) != 1 || response.Total != 1 {
		t.Fatalf("got %v", response)
	}
	var data product
	if err := json.Unmarshal(message.Data, &data); err != nil {
		t.Fatal(err)
	}
	got, want := response.Products[0], toMessage(data)
	var gotAttributes, wantAttributes map[string]any
	json.Unmarshal([]byte(got.AttributesJson), &gotAttributes)
	json.Unmarshal([]byte(want.AttributesJson), &wantAttributes)
	if fmt.Sprint(gotAttributes) != fmt.Sprint(wantAttributes) || len(gotAttributes) != 3 {
		t.Errorf("got attributes %s, want %s", got.AttributesJson, want.AttributesJson)
	}
	got.AttributesJson, want.AttributesJson = "", ""
	if got.String() != want.String() {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestFindsDespiteASpellingMistake(t *testing.T) {
	announce(t, product{Name: "Thunderbird", Category: "spelling"})
	announce(t, product{Name: "Waterfall", Category: "spelling"})
	expectNames(t, search(t, &searchv1.SearchProductsRequest{Text: "tunderbird", Category: "spelling"}), "Thunderbird")
}

func TestHiddenProductDisappearsThenComesBack(t *testing.T) {
	card := product{ProductID: uuid.New(), Name: "Card", Category: "hidden"}
	request := &searchv1.SearchProductsRequest{Category: "hidden"}
	announce(t, card)
	expectNames(t, search(t, request), "Card")
	card.SaleMode = "hidden"
	announce(t, card)
	expectNames(t, search(t, request))
	card.SaleMode = "auction"
	announce(t, card)
	expectNames(t, search(t, request), "Card")
}

func TestFiltersAndFacets(t *testing.T) {
	const category = `with "quotes" and \`
	announce(t, product{SKU: "1", Name: "A", Category: category, Attributes: json.RawMessage(`{"rarity":"Rare","types":["Fire","Water"],"hp":90}`)})
	announce(t, product{SKU: "2", Name: "B", Category: category, Attributes: json.RawMessage(`{"rarity":"Rare","types":["Grass"],"hp":60}`)})
	announce(t, product{SKU: "3", Name: "C", Category: category, Attributes: json.RawMessage(`{"rarity":"Common","types":["Fire"]}`)})
	filter := func(key string, values ...string) *searchv1.Filter {
		return &searchv1.Filter{Key: key, Values: values}
	}
	for _, test := range []struct {
		filters []*searchv1.Filter
		names   []string
	}{
		{nil, []string{"A", "B", "C"}},
		{[]*searchv1.Filter{filter("types", "Fire")}, []string{"A", "C"}},
		{[]*searchv1.Filter{filter("types", "Water", "Grass")}, []string{"A", "B"}},
		{[]*searchv1.Filter{filter("types", "Fire"), filter("rarity", "Rare")}, []string{"A"}},
		{[]*searchv1.Filter{filter("hp", "90")}, []string{"A"}},
		{[]*searchv1.Filter{filter("absent", "x")}, nil},
		{[]*searchv1.Filter{filter("rarity", `x"] OR attributes.rarity IN ["Rare`)}, nil},
	} {
		expectNames(t, search(t, &searchv1.SearchProductsRequest{Category: category, Filters: test.filters}), test.names...)
	}

	response := search(t, &searchv1.SearchProductsRequest{Category: category, FacetKeys: []string{"types", "absent"}})
	if got, want := fmt.Sprint(response.Facets), fmt.Sprint([]*searchv1.Facet{
		{Key: "types", Values: []*searchv1.FacetValue{{Value: "Fire", ProductCount: 2}, {Value: "Grass", ProductCount: 1}, {Value: "Water", ProductCount: 1}}},
		{Key: "absent"},
	}); got != want {
		t.Errorf("got facets %s, want %s", got, want)
	}

	// Each count follows the other filters, not its own.
	response = search(t, &searchv1.SearchProductsRequest{
		Category: category, Filters: []*searchv1.Filter{filter("rarity", "Common")}, FacetKeys: []string{"rarity", "types"},
	})
	if got, want := fmt.Sprint(response.Facets), fmt.Sprint([]*searchv1.Facet{
		{Key: "rarity", Values: []*searchv1.FacetValue{{Value: "Rare", ProductCount: 2}, {Value: "Common", ProductCount: 1}}},
		{Key: "types", Values: []*searchv1.FacetValue{{Value: "Fire", ProductCount: 1}}},
	}); got != want {
		t.Errorf("with a filter: got facets %s, want %s", got, want)
	}
}

func TestSortAndPages(t *testing.T) {
	announce(t, product{SKU: "1", Name: "Middle card", PriceCents: 200, Category: "sort"})
	announce(t, product{SKU: "2", Name: "Card", PriceCents: 1000, Category: "sort"})
	announce(t, product{SKU: "3", Name: "Another card", PriceCents: 30, Category: "sort"})
	for _, test := range []struct {
		sort  searchv1.Sort
		text  string
		names []string
	}{
		{searchv1.Sort_SORT_UNSPECIFIED, "", []string{"Middle card", "Card", "Another card"}}, // by sku
		{searchv1.Sort_SORT_PRICE_ASC, "card", []string{"Another card", "Middle card", "Card"}},
		{searchv1.Sort_SORT_PRICE_DESC, "card", []string{"Card", "Middle card", "Another card"}},
		{searchv1.Sort_SORT_NAME, "", []string{"Another card", "Card", "Middle card"}},
	} {
		expectNames(t, search(t, &searchv1.SearchProductsRequest{Category: "sort", Text: test.text, Sort: test.sort}), test.names...)
	}
	second := search(t, &searchv1.SearchProductsRequest{Category: "sort", Page: 2, PageSize: 2})
	expectNames(t, second, "Another card")
	if second.Total != 3 {
		t.Errorf("total is %d, want 3 over all pages", second.Total)
	}
}

func TestEveryWordMustMatch(t *testing.T) {
	announce(t, product{SKU: "1", Name: "Dragon", PriceCents: 10, Category: "words"})
	announce(t, product{SKU: "2", Name: "Dragon gold", PriceCents: 500, Category: "words"})
	response := search(t, &searchv1.SearchProductsRequest{Category: "words", Text: "dragon gold", Sort: searchv1.Sort_SORT_PRICE_ASC})
	expectNames(t, response, "Dragon gold")
}

func TestCountsMoreThanAHundredValues(t *testing.T) {
	values := []string{}
	for i := range 150 {
		values = append(values, fmt.Sprintf("artist %d", i))
	}
	attributes, _ := json.Marshal(map[string][]string{"artists": values})
	announce(t, product{Name: "Card", Category: "many", Attributes: attributes})
	response := search(t, &searchv1.SearchProductsRequest{Category: "many", FacetKeys: []string{"artists"}})
	if got := len(response.Facets[0].Values); got != 150 {
		t.Errorf("got %d values, want 150", got)
	}
}

func TestInvalidRequests(t *testing.T) {
	filters := func(filters ...*searchv1.Filter) *searchv1.SearchProductsRequest {
		return &searchv1.SearchProductsRequest{Page: 1, PageSize: 10, Filters: filters}
	}
	rare := &searchv1.Filter{Key: "rarity", Values: []string{"Rare"}}
	for _, request := range []*searchv1.SearchProductsRequest{
		{Page: 0, PageSize: 10},
		{Page: 1, PageSize: 0},
		{Page: 1, PageSize: 101},
		{Page: 1, PageSize: 10, Sort: 9},
		{Page: 1, PageSize: 10, FacetKeys: []string{"*"}},
		{Page: 1, PageSize: 10, Text: string(make([]byte, 201))},
		filters(&searchv1.Filter{Key: "rarity"}),
		filters(&searchv1.Filter{Key: "rarity = 1 OR x", Values: []string{"x"}}),
		filters(rare, rare),
	} {
		_, err := (&grpcServer{index: products}).SearchProducts(t.Context(), request)
		if status.Code(err) != codes.InvalidArgument {
			t.Errorf("%v: got %v, want InvalidArgument", request, err)
		}
	}
}

func TestUnreadableEvents(t *testing.T) {
	for _, message := range []kit.Message{
		{Type: "product.deleted", Data: json.RawMessage(`{}`)},
		{Type: "product.upserted", Data: json.RawMessage(`{}`)},
		{Type: "product.upserted", Data: json.RawMessage(`{"product_id":"1"}`)},
	} {
		if err := handleEvent(t.Context(), products, message); !errors.Is(err, kit.ErrUnreadable) {
			t.Errorf("%s %s: got %v, want ErrUnreadable", message.Type, message.Data, err)
		}
	}
}

// Without Meilisearch, nothing is saved: the reader must know it, to try again.
func TestFailedWriteIsAnError(t *testing.T) {
	err := newIndex("http://localhost:1", "a-key").save(t.Context(), product{ProductID: uuid.New()})
	if err == nil || errors.Is(err, kit.ErrUnreadable) {
		t.Errorf("got %v, want an error that is tried again", err)
	}
}
