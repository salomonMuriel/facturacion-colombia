import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { QueueService } from './queue.service.js';
import { EventsService } from './events.service.js';

@Global()
@Module({
  providers: [PrismaService, QueueService, EventsService],
  exports: [PrismaService, QueueService, EventsService],
})
export class CoreModule {}
