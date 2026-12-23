import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import {
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

@Controller('api/products')
export class ProductsController {
  constructor(@Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient) {}

  // Only the type is checked here. Catalog refuses the values out of range.
  @Get()
  async list(
    @Query('category') category = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    const request = { category, page, pageSize };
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
