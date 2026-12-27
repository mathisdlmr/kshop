import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import {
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

@Controller('api/products')
export class ProductsController {
  private readonly logger = new Logger('products');

  constructor(
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
    @Inject(INVENTORY_SERVICE_NAME) private readonly inventory: InventoryServiceClient,
  ) {}

  // The products of a cart, for example ?ids=a,b. Those that catalog does not know are left out.
  @Get('by-ids')
  async getMany(@Query('ids') ids = '') {
    const { products } = await firstValueFrom(this.catalog.getProducts({ ids: ids.split(',') }));
    return { products: await this.addStock(products) };
  }

  // Only the type is checked here. Catalog refuses the values out of range.
  @Get()
  async list(
    @Query('category') category = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    const request = { category, page, pageSize };
    const result = await firstValueFrom(this.catalog.listProducts(request));
    return { ...result, products: await this.addStock(result.products) };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const { product } = await firstValueFrom(this.catalog.getProduct({ id }));
    return (await this.addStock([product!]))[0];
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
