import {
  CatalogServiceController,
  CatalogServiceControllerMethods,
  GetProductRequest,
  GetProductsRequest,
  ListProductsRequest,
  Product as ProductMessage,
  SaleMode as SaleModeMessage,
  SetCategoryLogoRequest,
  SetSaleModeRequest,
  UpsertProductRequest,
} from '@kshop/contracts/catalog';
import { invalid } from '@kshop/nest-kit';
import { Controller } from '@nestjs/common';
import { CatalogService, SaleMode } from './catalog.service.js';
import type { Product } from './generated/prisma/client.js';

@Controller()
@CatalogServiceControllerMethods()
export class CatalogController implements CatalogServiceController {
  constructor(private readonly catalog: CatalogService) {}

  async getProduct({ id }: GetProductRequest) {
    return { product: toMessage(await this.catalog.getProduct(id)) };
  }

  async getProducts({ ids }: GetProductsRequest) {
    return { products: (await this.catalog.getProducts(ids)).map(toMessage) };
  }

  async listProducts({ category, page, pageSize }: ListProductsRequest) {
    const result = await this.catalog.listProducts(category, page, pageSize);
    return {
      products: result.products.map(toMessage),
      total: result.total,
      categories: result.categories,
    };
  }

  async upsertProduct({ saleMode, ...fields }: UpsertProductRequest) {
    if (saleMode !== SaleModeMessage.SALE_MODE_UNSPECIFIED && !SALE_MODES[saleMode]) {
      throw invalid(`product "${fields.sku}": unknown sale_mode ${saleMode}`);
    }
    const input = { ...fields, saleMode: SALE_MODES[saleMode] };
    return { product: toMessage(await this.catalog.upsertProduct(input)) };
  }

  async setSaleMode({ id, saleMode }: SetSaleModeRequest) {
    const mode = SALE_MODES[saleMode];
    if (!mode) throw invalid(`product ${id}: unknown sale_mode ${saleMode}`);
    return { product: toMessage(await this.catalog.setSaleMode(id, mode)) };
  }

  async setCategoryLogo({ category, logoUrl }: SetCategoryLogoRequest) {
    await this.catalog.setCategoryLogo(category, logoUrl);
    return {};
  }
}

// SALE_MODE_UNSPECIFIED has no entry: the service decides.
const SALE_MODES: Partial<Record<SaleModeMessage, SaleMode>> = {
  [SaleModeMessage.SALE_MODE_DIRECT]: 'direct',
  [SaleModeMessage.SALE_MODE_AUCTION]: 'auction',
  [SaleModeMessage.SALE_MODE_HIDDEN]: 'hidden',
};

const SALE_MODE_MESSAGES: Record<string, SaleModeMessage> = {
  direct: SaleModeMessage.SALE_MODE_DIRECT,
  auction: SaleModeMessage.SALE_MODE_AUCTION,
  hidden: SaleModeMessage.SALE_MODE_HIDDEN,
};

function toMessage(product: Product): ProductMessage {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    priceCents: Number(product.priceCents),
    imageUrl: product.imageUrl,
    category: product.category,
    saleMode: SALE_MODE_MESSAGES[product.saleMode],
    attributesJson: JSON.stringify(product.attributes),
  };
}
