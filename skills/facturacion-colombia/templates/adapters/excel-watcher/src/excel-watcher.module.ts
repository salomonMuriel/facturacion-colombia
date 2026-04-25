import { Module } from '@nestjs/common';
import { InvoiceModule } from '@scalia/facturacion-instance/adapter-sdk';
import { ExcelWatcherAdapter } from './excel-watcher.adapter.js';

@Module({
  imports: [InvoiceModule],
  providers: [ExcelWatcherAdapter],
  exports: [ExcelWatcherAdapter],
})
export class ExcelWatcherModule {}
