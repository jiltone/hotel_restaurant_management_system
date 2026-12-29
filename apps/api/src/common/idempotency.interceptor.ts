import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { from, Observable, of, switchMap } from 'rxjs';
import { SKIP_IDEMPOTENCY } from './decorators';
import { PrismaService } from './prisma.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Makes mutating requests safe to retry (offline outbox replays, flaky networks).
 * If a request carries an Idempotency-Key that was already applied, the stored response
 * is returned and the handler does not run again. Successful responses are stored.
 *
 * Note: two *concurrent* requests with the same key can both run; handlers that create
 * rows use client-generated ids, so the second one fails on the primary key instead of
 * duplicating data.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_IDEMPOTENCY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (req.method === 'GET' || skip || !key || !UUID_RE.test(key)) return next.handle();

    return from(this.prisma.appliedOperation.findUnique({ where: { opId: key } })).pipe(
      switchMap((existing) => {
        if (existing) {
          res.status(existing.statusCode);
          res.setHeader('Idempotent-Replay', 'true');
          return of(existing.result ?? undefined);
        }
        return next.handle().pipe(
          switchMap((body) =>
            from(
              this.prisma.appliedOperation
                .create({
                  data: {
                    opId: key,
                    deviceId: req.auth?.deviceId ?? null,
                    userId: req.auth?.userId ?? null,
                    method: req.method,
                    path: req.originalUrl.split('?')[0],
                    statusCode: res.statusCode,
                    result: toJson(body),
                  },
                })
                .catch(() => undefined) // a concurrent duplicate already stored it
                .then(() => body),
            ),
          ),
        );
      }),
    );
  }
}

function toJson(body: unknown): Prisma.InputJsonValue {
  if (body === undefined) return Prisma.JsonNull as unknown as Prisma.InputJsonValue;
  return JSON.parse(JSON.stringify(body));
}
