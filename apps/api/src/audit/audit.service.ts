import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';

const SECRET_KEYS = new Set(['passwordHash', 'pinHash', 'password', 'pin', 'tokenHash']);

export interface AuditInput {
  actor: AuthContext | null;
  action: string; // e.g. 'user.create', 'settings.update'
  entity: string; // table name
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

type Tx = Prisma.TransactionClient | PrismaService;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass `tx` to write the audit row in the same transaction as the change. */
  async record(input: AuditInput, tx: Tx = this.prisma) {
    await tx.auditLog.create({
      data: {
        userId: input.actor?.userId ?? null,
        deviceId: input.actor?.deviceId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        before: redact(input.before),
        after: redact(input.after),
        reason: input.reason ?? null,
      },
    });
  }
}

/** Remove secrets and make the value JSON-safe (BigInt, Decimal, Date). */
export function redact(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === undefined || value === null) return Prisma.DbNull;
  return JSON.parse(
    JSON.stringify(value, (k, v) => {
      if (SECRET_KEYS.has(k)) return v == null ? v : '[redacted]';
      if (typeof v === 'bigint') return v.toString();
      return v;
    }),
  );
}
