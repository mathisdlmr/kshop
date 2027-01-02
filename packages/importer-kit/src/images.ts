import { readFile } from 'node:fs/promises';
import { HeadObjectCommand, NotFound, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '@kshop/nest-kit';
import { USER_AGENT } from './json.js';

const DEFAULT_KEY = 'default.webp';
export const DEFAULT_IMAGE = path(DEFAULT_KEY);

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

  async copyDefault(file: URL) {
    await this.put(DEFAULT_KEY, await readFile(file));
  }

  // Copies the image if the bucket does not have it, and returns its path in the shop, or nothing
  // if there is no image.
  async copy(name: string, url?: string) {
    const key = `${name}.webp`;
    // The gateway serves only these names (ADR 0009). A card whose number has another
    // character has no image.
    if (!url || !/^[A-Za-z0-9.-]+$/.test(key)) return undefined;
    if (await this.exists(key)) return path(key);

    const image = await download(url);
    if (!image) {
      console.warn(`${name}: no image at ${url}`);
      return undefined;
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
  const headers = { 'User-Agent': USER_AGENT };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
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
