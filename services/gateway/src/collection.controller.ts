import type { Metadata } from '@grpc/grpc-js';
import { COLLECTION_SERVICE_NAME, type CollectionServiceClient } from '@kshop/contracts/collection';
import {
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { UserGuard, UserMetadata } from './session.js';

@Controller('api/collection')
@UseGuards(UserGuard)
export class CollectionController {
  constructor(
    @Inject(COLLECTION_SERVICE_NAME) private readonly collection: CollectionServiceClient,
  ) {}

  @Get()
  get(
    @UserMetadata() user: Metadata,
    @Query('category') category = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    return firstValueFrom(this.collection.getCollection({ category, page, pageSize }, user));
  }
}
