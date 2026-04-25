import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv } from './env.js';
import { CoreModule } from './core.module.js';
import { DianModule } from './dian/dian.module.js';
import { InvoiceModule } from './invoices/invoice.module.js';
import { ControlPlaneModule } from './control-plane/control-plane.module.js';
import { AdapterModule } from './adapter.module.js';
import { ProblemFilter } from './common/problem.filter.js';

const env = loadEnv();

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        genReqId: (req: IncomingMessage, res: ServerResponse) => {
          const incoming = req.headers['x-request-id'];
          const id =
            typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
          res.setHeader('X-Request-Id', id);
          res.setHeader('X-Instance-Id', env.INSTANCE_ID);
          (req as IncomingMessage & { id?: string }).id = id;
          return id;
        },
        customProps: () => ({ instance_id: env.INSTANCE_ID }),
        autoLogging: { ignore: (req) => req.url === '/cp/v1/health' },
      },
    }),
    CoreModule,
    DianModule,
    InvoiceModule,
    ControlPlaneModule,
    AdapterModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
})
export class AppModule {}
