import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

export class InvoiceNotRetryableError extends Error {
  constructor(public readonly currentStatus: string) {
    super(`Invoice is in non-retryable state '${currentStatus}'`);
    this.name = 'InvoiceNotRetryableError';
  }
}

export class DianUnavailableError extends Error {
  constructor(message = 'DIAN web service unavailable') {
    super(message);
    this.name = 'DianUnavailableError';
  }
}

interface FieldError {
  field: string;
  code: string;
  message: string;
}

interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  errors?: FieldError[];
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = (req as Request & { id?: string }).id;
    const problem = this.toProblem(exception, requestId);
    if (problem.status >= 500) {
      this.logger.error({ msg: problem.title, err: exception, requestId });
    }
    res.status(problem.status).type('application/problem+json').send(problem);
  }

  private toProblem(exception: unknown, requestId?: string): Problem {
    if (exception instanceof ZodError) {
      return {
        type: 'https://scalia.co/errors/validation_failed',
        title: 'Validation failed.',
        status: HttpStatus.BAD_REQUEST,
        code: 'validation_failed',
        detail: 'One or more request parameters were invalid.',
        instance: requestId,
        errors: exception.issues.map((i) => ({
          field: i.path.join('.') || '(root)',
          code: i.code,
          message: i.message,
        })),
      };
    }

    if (exception instanceof BadRequestException) {
      const resp = exception.getResponse() as
        | string
        | { message?: unknown; errors?: FieldError[] };
      const errors: FieldError[] | undefined =
        typeof resp === 'object' && resp.errors ? resp.errors : undefined;
      const detail =
        typeof resp === 'string'
          ? resp
          : Array.isArray((resp as { message?: unknown }).message)
            ? ((resp as { message: string[] }).message.join('; '))
            : ((resp as { message?: string }).message ?? 'Bad request.');
      return {
        type: 'https://scalia.co/errors/validation_failed',
        title: 'Validation failed.',
        status: HttpStatus.BAD_REQUEST,
        code: 'validation_failed',
        detail,
        instance: requestId,
        errors,
      };
    }

    if (exception instanceof UnauthorizedException) {
      return {
        type: 'https://scalia.co/errors/unauthorized',
        title: 'Unauthorized.',
        status: HttpStatus.UNAUTHORIZED,
        code: 'unauthorized',
        detail: 'Missing or invalid X-Control-Plane-Key header.',
        instance: requestId,
      };
    }

    if (exception instanceof NotFoundException) {
      return {
        type: 'https://scalia.co/errors/not_found',
        title: 'Not found.',
        status: HttpStatus.NOT_FOUND,
        code: 'not_found',
        detail: exception.message,
        instance: requestId,
      };
    }

    if (exception instanceof InvoiceNotRetryableError) {
      return {
        type: 'https://scalia.co/errors/invoice_not_retryable',
        title: 'Invoice is not in a retryable state.',
        status: HttpStatus.CONFLICT,
        code: 'invoice_not_retryable',
        detail: `Invoice is currently in state \`${exception.currentStatus}\`; only \`failed\`, \`rejected\`, and timed-out \`submitted\` invoices can be retried.`,
        instance: requestId,
      };
    }

    if (exception instanceof DianUnavailableError) {
      return {
        type: 'https://scalia.co/errors/dian_unavailable',
        title: 'DIAN web service unavailable.',
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'dian_unavailable',
        detail: exception.message,
        instance: requestId,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        type: `https://scalia.co/errors/http_${status}`,
        title: exception.message,
        status,
        code: `http_${status}`,
        detail: exception.message,
        instance: requestId,
      };
    }

    return {
      type: 'https://scalia.co/errors/internal_error',
      title: 'Internal server error.',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'internal_error',
      detail: 'An unexpected error occurred.',
      instance: requestId,
    };
  }
}
