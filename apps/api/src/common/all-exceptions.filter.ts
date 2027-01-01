import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import type { ApiError } from '@tev/shared';

/** Every error leaves the API in the same shape: { statusCode, error, message, details? }. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toApiError(exception);
    if (body.statusCode >= 500) this.logger.error(exception);
    res.status(body.statusCode).json(body);
  }

  private toApiError(e: unknown): ApiError {
    if (e instanceof HttpException) {
      const status = e.getStatus();
      const r = e.getResponse();
      const obj = typeof r === 'string' ? { message: r } : (r as Record<string, unknown>);
      const message = Array.isArray(obj.message) ? obj.message.join('; ') : String(obj.message ?? e.message);
      return {
        statusCode: status,
        error: HttpStatus[status] ?? 'Error',
        message,
        ...(obj.details ? { details: obj.details } : {}),
      };
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') return conflict('A record with the same unique value already exists', e.meta);
      if (e.code === 'P2025') return { statusCode: 404, error: 'NOT_FOUND', message: 'Record not found' };
      if (e.code === 'P2003') return { statusCode: 400, error: 'BAD_REQUEST', message: 'Referenced record does not exist' };
      // Raw Postgres errors surfaced through Prisma (e.g. exclusion / check constraints)
      const msg = e.message ?? '';
      if (msg.includes('23P01') || msg.includes('exclusion constraint')) return conflict(overlapMessage(msg));
      if (msg.includes('23514') || msg.includes('check constraint'))
        return { statusCode: 400, error: 'BAD_REQUEST', message: 'A value is outside its allowed range' };
    }
    if (e instanceof Prisma.PrismaClientUnknownRequestError) {
      const msg = e.message ?? '';
      if (msg.includes('23P01') || msg.includes('exclusion constraint') || msg.includes('reservation_rooms_no_double_booking'))
        return conflict(overlapMessage(msg));
      if (msg.includes('23514') || msg.includes('check constraint'))
        return { statusCode: 400, error: 'BAD_REQUEST', message: 'A value is outside its allowed range' };
    }
    return { statusCode: 500, error: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' };
  }
}

/** Exclusion constraints, by name, to a message staff understand. */
function overlapMessage(msg: string): string {
  if (msg.includes('shifts_no_overlap')) return 'That person already has a shift at that time';
  if (msg.includes('attendance_no_overlap')) return 'That overlaps another attendance record for this person';
  return 'That room is already booked for an overlapping stay';
}

function conflict(message: string, details?: unknown): ApiError {
  return { statusCode: 409, error: 'CONFLICT', message, ...(details ? { details } : {}) };
}
