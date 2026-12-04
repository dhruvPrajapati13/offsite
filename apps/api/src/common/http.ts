import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import type { output, ZodType } from 'zod';
import { Prisma } from '../generated/prisma/client.js';

/** Global validation: Zod schemas on @Body/@Query/@Param; errors carry field paths for forms. */
export function createValidationPipe() {
  return new StandardSchemaValidationPipe({
    transform: true,
    exceptionFactory: (issues) =>
      new BadRequestException({
        statusCode: 400,
        message: issues[0]?.message ?? 'Invalid input',
        errors: issues.map((i) => ({
          path: (i.path ?? []).map((p) => (typeof p === 'object' ? p.key : p)).join('.'),
          message: i.message,
        })),
      }),
  });
}

/** Turns Prisma errors into clean HTTP errors; logs anything unexpected. */
@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      res.status(exception.getStatus()).json(
        typeof body === 'string' ? { statusCode: exception.getStatus(), message: body } : body,
      );
      return;
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        res.status(HttpStatus.CONFLICT).json({ statusCode: 409, message: 'This already exists' });
        return;
      }
      if (exception.code === 'P2025') {
        res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
        return;
      }
    }
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({ statusCode: 500, message: 'Something went wrong' });
  }
}

/** Validates a value with a Zod schema, throwing the same 400 shape as the global pipe. */
export function parseOrThrow<S extends ZodType>(schema: S, raw: unknown): output<S> {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  throw new BadRequestException({
    statusCode: 400,
    message: r.error.issues[0]?.message ?? 'Invalid input',
    errors: r.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
  });
}
