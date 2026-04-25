import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ControlPlaneKeyGuard } from '../common/auth.guard.js';
import { ControlPlaneService } from './control-plane.service.js';

@Controller('cp/v1')
@UseGuards(ControlPlaneKeyGuard)
export class ControlPlaneController {
  constructor(private readonly service: ControlPlaneService) {}

  @Get('health')
  health() {
    return this.service.getHealth();
  }

  @Get('info')
  info() {
    return this.service.getInfo();
  }

  @Get('invoices')
  listInvoices(@Query() query: Record<string, unknown>) {
    return this.service.listInvoices(query);
  }

  @Get('invoices/:id')
  getInvoice(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.getInvoice(id);
  }

  @Post('invoices/:id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  retryInvoice(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.retryInvoice(id, idempotencyKey || undefined);
  }

  @Get('queue')
  queue() {
    return this.service.getQueueSnapshot();
  }

  @Get('events')
  events(@Query() query: Record<string, unknown>) {
    return this.service.listEvents(query);
  }

  @Post('webhooks/test')
  testWebhook(@Body() body: unknown) {
    return this.service.testWebhook(body);
  }
}
