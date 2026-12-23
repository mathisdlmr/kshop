import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

@Controller('api/products')
export class ProductsController {
  constructor(@Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient) {}

  // Catalog checks the values: a page that is not a number arrives as 0, which it refuses.
  @Get()
  async list(
    @Query('category') category = '',
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '24',
  ) {
    const request = { category, page: Number(page), pageSize: Number(pageSize) };
    const result = await firstValueFrom(this.catalog.listProducts(request));
    return { ...result, products: result.products.map(toJson) };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const { product } = await firstValueFrom(this.catalog.getProduct({ id }));
    return toJson(product!);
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
