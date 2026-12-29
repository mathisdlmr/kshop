import { fileURLToPath } from 'node:url';
import { type ChannelCredentials, credentials, loadPackageDefinition } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';

const folder = fileURLToPath(new URL('../../contracts/proto', import.meta.url));
const definition = loadSync('kshop/catalog/v1/catalog.proto', {
  includeDirs: [folder],
  enums: String,
});
// The parts of the library's types that are too wide to be useful here.
type Catalog = new (
  address: string,
  credentials: ChannelCredentials,
) => {
  upsertProduct(request: object, options: object, done: (e: Error | null, a: Saved) => void): void;
};
interface Saved {
  product: { id: string };
}
const { CatalogService } = (
  loadPackageDefinition(definition) as unknown as {
    kshop: { catalog: { v1: { CatalogService: Catalog } } };
  }
).kshop.catalog.v1;
const client = new CatalogService('localhost:50051', credentials.createInsecure());

// Creates or changes a card like the importer does, so that Kafka also hears about it. Returns its id.
export function saveCard(sku: string, name: string, saleMode: 'DIRECT' | 'HIDDEN') {
  const request = {
    sku,
    name,
    priceCents: 250,
    imageUrl: '/api/images/none.webp',
    category: 'E2E',
    saleMode: `SALE_MODE_${saleMode}`,
  };
  return new Promise<string>((resolve, reject) => {
    const deadline = Date.now() + 10_000;
    client.upsertProduct(request, { deadline }, (error, answer) =>
      error ? reject(error) : resolve(answer.product.id),
    );
  });
}
