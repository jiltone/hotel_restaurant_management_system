import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Staff } from '@prisma/client';
import {
  createStaffSchema,
  updateStaffSchema,
  type CreateStaffInput,
  type StaffDto,
  type UpdateStaffInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';

const toDto = (s: Staff): StaffDto => ({
  id: s.id,
  fullName: s.fullName,
  phone: s.phone,
  nic: s.nic,
  position: s.position,
  hourlyRate: s.hourlyRate?.toString() ?? null,
  monthlySalary: s.monthlySalary?.toString() ?? null,
  joinedOn: s.joinedOn?.toISOString().slice(0, 10) ?? null,
  archivedAt: s.archivedAt?.toISOString() ?? null,
});

const dateOrNull = (d: string | null | undefined) => (d === undefined ? undefined : d === null ? null : new Date(d));

@Controller('staff')
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Owner/manager see everyone; other roles only see their own record (spec §2 "own"). */
  @Get()
  @Can('staff', 'read')
  async list(@CurrentAuth() auth: AuthContext, @Query('includeArchived') includeArchived?: string): Promise<StaffDto[]> {
    const isManager = auth.role === 'owner' || auth.role === 'manager';
    if (!isManager && !auth.staffId) return [];
    const rows = await this.prisma.staff.findMany({
      where: {
        ...(isManager ? {} : { id: auth.staffId! }),
        ...(includeArchived === 'true' ? {} : { archivedAt: null }),
      },
      orderBy: { fullName: 'asc' },
    });
    return rows.map(toDto);
  }

  @Get(':id')
  @Can('staff', 'read')
  async get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StaffDto> {
    const isManager = auth.role === 'owner' || auth.role === 'manager';
    // Non-managers asking for someone else get the same 404 as a missing record.
    const s = await this.prisma.staff.findFirstOrThrow({ where: { id, ...(isManager ? {} : { id: auth.staffId ?? '' }) } });
    return toDto(s);
  }

  @Post()
  @Can('staff', 'write')
  async create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createStaffSchema)) body: CreateStaffInput) {
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.staff.create({
        data: {
          id: body.id ?? randomUUID(),
          fullName: body.fullName,
          phone: body.phone ?? null,
          nic: body.nic ?? null,
          position: body.position ?? null,
          hourlyRate: body.hourlyRate ?? null,
          monthlySalary: body.monthlySalary ?? null,
          joinedOn: dateOrNull(body.joinedOn) ?? null,
        },
      });
      await this.audit.record({ actor, action: 'staff.create', entity: 'staff', entityId: s.id, after: toDto(s) }, tx);
      return toDto(s);
    });
  }

  @Patch(':id')
  @Can('staff', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateStaffSchema)) body: UpdateStaffInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.staff.findUniqueOrThrow({ where: { id } });
      const { archived, joinedOn, ...rest } = body;
      const s = await tx.staff.update({
        where: { id },
        data: {
          ...rest,
          joinedOn: dateOrNull(joinedOn),
          archivedAt: archived === undefined ? undefined : archived ? (before.archivedAt ?? new Date()) : null,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        { actor, action: 'staff.update', entity: 'staff', entityId: id, before: toDto(before), after: toDto(s) },
        tx,
      );
      return toDto(s);
    });
  }
}
