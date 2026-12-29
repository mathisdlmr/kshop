import { ANALYTICS_SERVICE_NAME, type AnalyticsServiceClient } from '@kshop/contracts/analytics';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import { SEARCH_SERVICE_NAME, type SearchServiceClient, Sort } from '@kshop/contracts/search';
import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  Logger,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

@Controller('api')
export class ProductsController {
  private readonly logger = new Logger('products');

  constructor(
    @Inject(ANALYTICS_SERVICE_NAME) private readonly analytics: AnalyticsServiceClient,
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
    @Inject(INVENTORY_SERVICE_NAME) private readonly inventory: InventoryServiceClient,
    @Inject(SEARCH_SERVICE_NAME) private readonly search: SearchServiceClient,
  ) {}

  // The products of a cart, for example ?ids=a,b. Those that catalog does not know are left out.
  @Get('products/by-ids')
  async getMany(@Query('ids') ids = '') {
    const { products } = await firstValueFrom(this.catalog.getProducts({ ids: ids.split(',') }));
    return { products: await this.addStock(products) };
  }

  // Only the type is checked here. Catalog refuses the values out of range.
  @Get('products')
  async list(
    @Query('category') category = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    const request = { category, page, pageSize };
    const result = await firstValueFrom(this.catalog.listProducts(request));
    return { ...result, products: await this.addStock(result.products) };
  }

  // For example ?q=fire&filter=rarity:Rare&filter=rarity:Common&sort=price_asc&facets=rarity,types
  @Get('search')
  async find(
    @Query('q') text = '',
    @Query('category') category = '',
    @Query('filter') filter: string | string[] = [],
    @Query('sort') sort = '',
    @Query('facets') facets: string | string[] = [],
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    if (!Object.hasOwn(SORTS, sort)) throw new BadRequestException(`unknown sort: ${sort}`);
    const request = {
      text,
      category,
      filters: toFilters([filter].flat()),
      sort: SORTS[sort],
      facetKeys: [facets].flat().join(',').split(',').filter(Boolean),
      page,
      pageSize,
    };
    const result = await firstValueFrom(this.search.searchProducts(request));
    return { ...result, products: await this.addStock(result.products) };
  }

  @Get('products/:id')
  async get(@Param('id') id: string) {
    const { product } = await firstValueFrom(this.catalog.getProduct({ id }));
    return (await this.addStock([product!]))[0];
  }

  // The products often bought with this one, best first. Those no longer for sale are left out.
  @Get('products/:id/recommendations')
  async recommend(@Param('id') productId: string) {
    const { productIds } = await firstValueFrom(this.analytics.getRecommendations({ productId }));
    if (productIds.length === 0) return { products: [] };
    const { products } = await firstValueFrom(this.catalog.getProducts({ ids: productIds }));
    const visible = products
      .filter(({ saleMode }) => saleMode !== SaleMode.SALE_MODE_HIDDEN)
      .sort((a, b) => productIds.indexOf(a.id) - productIds.indexOf(b.id));
    return { products: await this.addStock(visible) };
  }

  // `available` is null when the stock is unknown. Without inventory, the shop can still be visited.
  private async addStock(products: Product[]) {
    const productIds = products.map(({ id }) => id);
    const { stocks } = await firstValueFrom(this.inventory.getStock({ productIds })).catch(
      (error) => {
        this.logger.warn(`products shown without their stock: ${error}`);
        return { stocks: [] };
      },
    );
    const available = new Map(stocks.map((stock) => [stock.productId, stock.available]));
    return products.map((product) => ({
      ...toJson(product),
      available: available.get(product.id) ?? null,
    }));
  }
}

const SORTS: Record<string, Sort> = {
  '': Sort.SORT_UNSPECIFIED,
  price_asc: Sort.SORT_PRICE_ASC,
  price_desc: Sort.SORT_PRICE_DESC,
  name: Sort.SORT_NAME,
};

// "rarity:Rare" and "rarity:Common" become one filter on rarity, with two accepted values.
function toFilters(texts: string[]) {
  const filters = new Map<string, string[]>();
  for (const text of texts) {
    const [key, ...rest] = text.split(':');
    filters.set(key, [...(filters.get(key) ?? []), rest.join(':')]);
  }
  return [...filters].map(([key, values]) => ({ key, values }));
}

const SALE_MODES: Partial<Record<SaleMode, string>> = {
  [SaleMode.SALE_MODE_DIRECT]: 'direct',
  [SaleMode.SALE_MODE_AUCTION]: 'auction',
  [SaleMode.SALE_MODE_HIDDEN]: 'hidden',
};

function toJson({ attributesJson, saleMode, ...product }: Product) {
  return {
    ...product,
    saleMode: SALE_MODES[saleMode],
    attributes: JSON.parse(attributesJson),
  };
}
