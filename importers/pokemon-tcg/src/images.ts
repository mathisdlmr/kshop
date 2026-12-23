import { readFile } from 'node:fs/promises';
import { HeadObjectCommand, NotFound, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Card } from './tcgdex.js';

const DEFAULT_KEY = 'default.webp';
const DEFAULT_FILE = new URL('../../../themes/pokemon/default.webp', import.meta.url);

export class Images {
  private readonly bucket = env('S3_BUCKET');
  private readonly s3 = new S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION'),
    credentials: {
      accessKeyId: env('S3_ACCESS_KEY_ID'),
      secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
    },
    // Garage serves http://host/bucket/key, not http://bucket.host/key.
    forcePathStyle: true,
    // Without throwOnRequestTimeout, a late answer is only a warning and the import hangs.
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 20_000,
      throwOnRequestTimeout: true,
    },
  });

  async copyDefault() {
    await this.put(DEFAULT_KEY, await readFile(DEFAULT_FILE));
  }

  // Copies the image of the card if the bucket does not have it, and returns its path in the shop.
  async copy(card: Card) {
    const key = `${card.id}.webp`;
    // The gateway serves only these names (ADR 0009). Two old cards, "?" and "!", do not match.
    if (!card.image || !/^[A-Za-z0-9.-]+$/.test(key)) return path(DEFAULT_KEY);
    if (await this.exists(key)) return path(key);

    const url = `${card.image}/high.webp`;
    const image = await download(url);
    if (!image) {
      console.warn(`${card.id}: no image at ${url}, using the default one`);
      return path(DEFAULT_KEY);
    }
    await this.put(key, image);
    return path(key);
  }

  private async exists(key: string) {
    try {
      await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  }

  private async put(key: string, body: Uint8Array) {
    const object = { Bucket: this.bucket, Key: key, Body: body, ContentType: 'image/webp' };
    await this.s3.send(new PutObjectCommand(object));
  }
}

// Returns nothing if the image does not exist. Checks the content: a bad file would stay in the
// bucket for ever, since an image that is already there is not downloaded again.
export async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  const type = response.headers.get('content-type');
  const body = new Uint8Array(await response.arrayBuffer());
  if (type !== 'image/webp' || !body.length) {
    throw new Error(`GET ${url}: not an image (${type}, ${body.length} bytes)`);
  }
  return body;
}

function path(key: string) {
  return `/api/images/${key}`;
}

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
