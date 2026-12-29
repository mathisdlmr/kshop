import { ANALYTICS_SERVICE_NAME, type AnalyticsServiceClient } from '@kshop/contracts/analytics';
import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { AdminGuard } from './session.js';

@Controller('api/admin/stats')
@UseGuards(AdminGuard)
export class StatsController {
  constructor(@Inject(ANALYTICS_SERVICE_NAME) private readonly analytics: AnalyticsServiceClient) {}

  @Get()
  get() {
    return firstValueFrom(this.analytics.getSalesStats({}));
  }
}
