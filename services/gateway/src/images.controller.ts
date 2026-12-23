import { GetObjectCommand, NoSuchKey, S3Client } from '@aws-sdk/client-s3';
import { env } from '@kshop/nest-kit';
import { Controller, Get, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

const TIMEOUT_MS = 5_000;
const CACHE = 'public, max-age=2592000'; // 30 days

// Images go through the gateway because the browser cannot reach the bucket (ADR 0009).
@Controller('api/images')
export class ImagesController {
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
  });

  @Get(':key')
  async get(@Param('key') key: string, @Res({ passthrough: true }) response: Response) {
    if (!/^[A-Za-z0-9.-]+\.webp$/.test(key)) throw new NotFoundException(`no image ${key}`);
    const image = await this.read(key);
    // Only now: an error must not stay in the cache of the browser.
    response.header('Cache-Control', CACHE);
    return new StreamableFile(image, { type: 'image/webp' });
  }

  // An image is about 80 KB, so it is read in memory: simpler than a stream that can break halfway.
  private async read(key: string) {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    try {
      const abortSignal = AbortSignal.timeout(TIMEOUT_MS);
      const { Body } = await this.s3.send(command, { abortSignal });
      return await Body!.transformToByteArray();
    } catch (error) {
      if (error instanceof NoSuchKey) throw new NotFoundException(`no image ${key}`);
      throw error;
    }
  }
}
