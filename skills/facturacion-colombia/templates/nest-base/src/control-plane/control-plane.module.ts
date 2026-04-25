import { Module } from '@nestjs/common';
import { DianModule } from '../dian/dian.module.js';
import { InvoiceModule } from '../invoices/invoice.module.js';
import { ControlPlaneController } from './control-plane.controller.js';
import { ControlPlaneService } from './control-plane.service.js';

@Module({
  imports: [DianModule, InvoiceModule],
  controllers: [ControlPlaneController],
  providers: [ControlPlaneService],
})
export class ControlPlaneModule {}
