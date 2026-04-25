import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { loadEnv } from '../env.js';

@Injectable()
export class ControlPlaneKeyGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor() {
    this.expected = Buffer.from(loadEnv().CONTROL_PLANE_API_KEY, 'utf8');
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const supplied = req.header('x-control-plane-key');
    if (!supplied) throw new UnauthorizedException();
    const provided = Buffer.from(supplied, 'utf8');
    if (provided.length !== this.expected.length) throw new UnauthorizedException();
    if (!timingSafeEqual(provided, this.expected)) throw new UnauthorizedException();
    return true;
  }
}
