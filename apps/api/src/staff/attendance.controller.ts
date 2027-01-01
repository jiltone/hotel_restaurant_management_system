import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  attendanceListSchema,
  clockSchema,
  createAttendanceSchema,
  deleteAttendanceSchema,
  updateAttendanceSchema,
  type AttendanceListQuery,
  type ClockInput,
  type CreateAttendanceInput,
  type DeleteAttendanceInput,
  type UpdateAttendanceInput,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AttendanceService } from './attendance.service';

/**
 * The time clock. Any signed-in terminal shows it (every role can read staff); the person
 * clocking proves who they are with their own PIN.
 */
@Controller('time-clock')
export class TimeClockController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @Can('staff', 'read')
  board() {
    return this.attendance.board();
  }

  @Post()
  @Can('staff', 'read')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  clock(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(clockSchema)) body: ClockInput) {
    return this.attendance.clock(actor, body);
  }
}

/** Attendance records. Staff see their own; owners and managers see and correct everyone's. */
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @Can('staff', 'read')
  list(@CurrentAuth() actor: AuthContext, @Query(new ZodPipe(attendanceListSchema)) q: AttendanceListQuery) {
    return this.attendance.list(actor, q);
  }

  @Post()
  @Can('staff', 'write')
  create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createAttendanceSchema)) body: CreateAttendanceInput) {
    return this.attendance.create(actor, body);
  }

  @Patch(':id')
  @Can('staff', 'write')
  update(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateAttendanceSchema)) body: UpdateAttendanceInput) {
    return this.attendance.update(actor, id, body);
  }

  @Delete(':id')
  @Can('staff', 'write')
  @HttpCode(204)
  remove(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteAttendanceSchema)) body: DeleteAttendanceInput) {
    return this.attendance.remove(actor, id, body);
  }
}
