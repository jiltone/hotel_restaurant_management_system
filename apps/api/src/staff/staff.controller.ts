import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createStaffSchema, EVENTS, updateStaffSchema, type CreateStaffInput, type StaffDto, type UpdateStaffInput } from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import { hashSecret } from '../auth/passwords';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { isManager, STAFF_AUDIENCE, staffInclude, toStaffDto } from './staff.util';

const dateOrNull = (d: string | null | undefined) => (d === undefined ? undefined : d === null ? null : new Date(`${d}T00:00:00Z`));
/** undefined = leave, null = clear, digits = set. */
const pinHash = async (pin: string | null | undefined) => (pin === undefined ? undefined : pin === null ? null : await hashSecret(pin));
/** The audit log never stores the PIN hash — only whether one is set. */
const auditView = (d: StaffDto) => d;

@Controller('staff')
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Owner/manager see everyone; other roles only see their own record (spec §2 "own"). */
  @Get()
  @Can('staff', 'read')
  async list(@CurrentAuth() auth: AuthContext, @Query('includeArchived') includeArchived?: string): Promise<StaffDto[]> {
    const manager = isManager(auth);
    if (!manager && !auth.staffId) return [];
    const rows = await this.prisma.staff.findMany({
      where: {
        ...(manager ? {} : { id: auth.staffId! }),
        ...(includeArchived === 'true' ? {} : { archivedAt: null }),
      },
      include: staffInclude,
      orderBy: { fullName: 'asc' },
    });
    return rows.map(toStaffDto);
  }

  @Get(':id')
  @Can('staff', 'read')
  async get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StaffDto> {
    // Non-managers asking for someone else get the same 404 as a missing record.
    const s = await this.prisma.staff.findFirstOrThrow({
      where: { id, ...(isManager(auth) ? {} : { id: auth.staffId ?? '' }) },
      include: staffInclude,
    });
    return toStaffDto(s);
  }

  @Post()
  @Can('staff', 'write')
  async create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createStaffSchema)) body: CreateStaffInput) {
    const dto = await this.prisma.$transaction(async (tx) => {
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
          clockPinHash: (await pinHash(body.clockPin)) ?? null,
        },
        include: staffInclude,
      });
      const d = toStaffDto(s);
      await this.audit.record({ actor, action: 'staff.create', entity: 'staff', entityId: s.id, after: auditView(d) }, tx);
      return d;
    });
    this.realtime.emit({ roles: STAFF_AUDIENCE }, EVENTS.staffChanged, dto, dto.id);
    return dto;
  }

  @Patch(':id')
  @Can('staff', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateStaffSchema)) body: UpdateStaffInput,
  ) {
    const dto = await this.prisma.$transaction(async (tx) => {
      const before = await tx.staff.findUniqueOrThrow({ where: { id }, include: staffInclude });
      const { archived, joinedOn, clockPin, ...rest } = body;
      const s = await tx.staff.update({
        where: { id },
        data: {
          ...rest,
          joinedOn: dateOrNull(joinedOn),
          clockPinHash: await pinHash(clockPin),
          archivedAt: archived === undefined ? undefined : archived ? (before.archivedAt ?? new Date()) : null,
          version: { increment: 1 },
        },
        include: staffInclude,
      });
      const d = toStaffDto(s);
      await this.audit.record(
        {
          actor,
          action: clockPin !== undefined && Object.keys(body).length === 1 ? 'staff.clock_pin' : 'staff.update',
          entity: 'staff',
          entityId: id,
          before: auditView(toStaffDto(before)),
          after: auditView(d),
        },
        tx,
      );
      return d;
    });
    this.realtime.emit({ roles: STAFF_AUDIENCE }, EVENTS.staffChanged, dto, dto.id);
    return dto;
  }
}
