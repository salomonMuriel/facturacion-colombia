import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service.js';
import { loadEnv } from './env.js';

export type KnownEventType =
  | 'invoice.accepted'
  | 'invoice.rejected'
  | 'invoice.contingency_used'
  | 'cert.expiring'
  | 'numbering_range.exhausting'
  | 'webhook.test'
  | 'adapter.invoice_failed'
  | 'adapter.file_failed';

@Injectable()
export class EventsService {
  private readonly instanceId = loadEnv().INSTANCE_ID;

  constructor(private readonly prisma: PrismaService) {}

  async emit(type: KnownEventType, payload: Record<string, unknown>): Promise<void> {
    await this.prisma.event.create({
      data: {
        type,
        instance_id: this.instanceId,
        payload: payload as Prisma.InputJsonValue,
      },
    });
  }
}
