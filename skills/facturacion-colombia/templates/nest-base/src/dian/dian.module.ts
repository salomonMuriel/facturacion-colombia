import { Module } from '@nestjs/common';
import { loadEnv } from '../env.js';
import { DIAN_ADAPTER, RealDianAdapter, StubDianAdapter } from './dian.adapter.js';

@Module({
  providers: [
    {
      provide: DIAN_ADAPTER,
      useFactory: () => (loadEnv().DIAN_CORE_STUB ? new StubDianAdapter() : new RealDianAdapter()),
    },
  ],
  exports: [DIAN_ADAPTER],
})
export class DianModule {}
