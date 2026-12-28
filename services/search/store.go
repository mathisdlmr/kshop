package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meilisearch/meilisearch-go"
)

const (
	indexName   = "products"
	callTimeout = 5 * time.Second
	// New settings can make Meilisearch sort the whole index again.
	configureTimeout = time.Minute
)

// index holds every call to Meilisearch.
type index struct {
	server meilisearch.ServiceManager
}

func newIndex(url, key string) index {
	client := &http.Client{Timeout: callTimeout}
	return index{meilisearch.New(url, meilisearch.WithAPIKey(key), meilisearch.WithCustomClient(client))}
}

// configure creates the index if needed. The same settings again change nothing.
func (i index) configure(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, configureTimeout)
	defer cancel()
	task, err := i.server.Index(indexName).UpdateSettings(ctx, &meilisearch.Settings{
		// A word found in the first ones counts more.
		SearchableAttributes: []string{"name", "category", "attributes", "description"},
		// "attributes" is for all its keys: the service does not know them.
		FilterableAttributes: []string{"category", "attributes"},
		SortableAttributes:   []string{"price_cents", "name", "category", "sku"},
		// "sort" is first: cheapest first means cheapest first. The others are the best matches.
		RankingRules: []string{"sort", "words", "typo", "proximity", "attribute", "exactness"},
		// By default, Meilisearch stops counting at 1000.
		Pagination: &meilisearch.Pagination{MaxTotalHits: 100_000},
		// By default, it gives 100 values of an attribute, in alphabetical order.
		Faceting: &meilisearch.Faceting{MaxValuesPerFacet: 1000},
	})
	if err := i.finish(ctx, task, err); err != nil {
		return fmt.Errorf("configure the index: %w", err)
	}
	return nil
}

func (i index) ping(ctx context.Context) error {
	_, err := i.server.Health(ctx)
	return err
}

func (i index) save(ctx context.Context, product product) error {
	key := "product_id"
	task, err := i.server.Index(indexName).AddDocuments(ctx, []any{product}, &meilisearch.DocumentOptions{PrimaryKey: &key})
	if err := i.finish(ctx, task, err); err != nil {
		return fmt.Errorf("save product %s: %w", product.ProductID, err)
	}
	return nil
}

func (i index) remove(ctx context.Context, id uuid.UUID) error {
	task, err := i.server.Index(indexName).DeleteDocument(ctx, id.String(), nil)
	if err := i.finish(ctx, task, err); err != nil {
		return fmt.Errorf("remove product %s: %w", id, err)
	}
	return nil
}

// finish waits for the end of a write. Meilisearch only takes note of it at first, and it can still
// fail, for example if the disk is full.
func (i index) finish(ctx context.Context, noted *meilisearch.TaskInfo, err error) error {
	if err != nil {
		return err
	}
	task, err := i.server.WaitForTask(ctx, noted.TaskUID, 10*time.Millisecond)
	if err != nil {
		return err
	}
	if task.Status != meilisearch.TaskStatusSucceeded {
		return fmt.Errorf("task %d %s: %s", task.UID, task.Status, task.Error.Message)
	}
	return nil
}

type query struct {
	text       string
	category   string
	filters    map[string][]string // attribute, accepted values
	sort       []string
	page       int64
	pageSize   int64
	attributes []string // those whose values are counted
}

type results struct {
	products []product
	total    int64
	counts   map[string]map[string]int32 // attribute, value, number of products
}

func (i index) search(ctx context.Context, query query) (results, error) {
	request := &meilisearch.SearchRequest{
		Page: query.page, HitsPerPage: &query.pageSize, Sort: query.sort,
		// A product must have every word. By default, one is enough: the cheapest first would be wrong.
		MatchingStrategy: meilisearch.All,
	}
	conditions := []string{}
	if query.category != "" {
		conditions = append(conditions, "category = "+quote(query.category))
	}
	for attribute, values := range query.filters {
		quoted := []string{}
		for _, value := range values {
			quoted = append(quoted, quote(value))
		}
		conditions = append(conditions, "attributes."+attribute+" IN ["+strings.Join(quoted, ", ")+"]")
	}
	request.Filter = conditions // all of them must be true
	for _, attribute := range query.attributes {
		request.Facets = append(request.Facets, "attributes."+attribute)
	}

	response, err := i.server.Index(indexName).Search(ctx, query.text, request)
	if err != nil {
		return results{}, fmt.Errorf("search: %w", err)
	}
	found := results{total: response.TotalHits, counts: map[string]map[string]int32{}}
	if err := response.Hits.Decode(&found.products); err != nil {
		return results{}, fmt.Errorf("read the products found: %w", err)
	}
	if len(response.FacetDistribution) > 0 {
		if err := json.Unmarshal(response.FacetDistribution, &found.counts); err != nil {
			return results{}, fmt.Errorf("read the counts: %w", err)
		}
	}
	return found, nil
}

// quote protects a value chosen by the user, so that it cannot change the filter.
func quote(value string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(value) + `"`
}
