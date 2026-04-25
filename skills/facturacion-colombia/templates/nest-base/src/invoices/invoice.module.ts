import { Module } from '@nestjs/common';
import { DianModule } from '../dian/dian.module.js';
import { InvoiceService } from './invoice.service.js';

@Module({
  imports: [DianModule],
  providers: [InvoiceService],
  exports: [InvoiceService],
})
export class InvoiceModule {}
