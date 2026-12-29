import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { User } from '@prisma/client';
import {
  createUserSchema,
  EVENTS,
  updateUserSchema,
  type CreateUserInput,
  type UpdateUserInput,
  type UserDto,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { hashSecret } from '../auth/passwords';
import { RealtimeService } from '../realtime/realtime.service';

export function toUserDto(u: User): UserDto {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    staffId: u.staffId,
    isActive: u.isActive,
    hasPin: !!u.pinHash,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @Can('admin', 'read')
  async list(): Promise<UserDto[]> {
    const users = await this.prisma.user.findMany({ orderBy: { username: 'asc' } });
    return users.map(toUserDto);
  }

  @Get(':id')
  @Can('admin', 'read')
  async get(@Param('id', ParseUUIDPipe) id: string): Promise<UserDto> {
    return toUserDto(await this.prisma.user.findUniqueOrThrow({ where: { id } }));
  }

  @Post()
  @Can('admin', 'write')
  async create(
    @CurrentAuth() actor: AuthContext,
    @Body(new ZodPipe(createUserSchema)) body: CreateUserInput,
  ): Promise<UserDto> {
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          id: body.id ?? randomUUID(),
          username: body.username.toLowerCase(),
          passwordHash: await hashSecret(body.password),
          pinHash: body.pin ? await hashSecret(body.pin) : null,
          role: body.role,
          staffId: body.staffId ?? null,
        },
      });
      await this.audit.record(
        { actor, action: 'user.create', entity: 'users', entityId: created.id, after: toUserDto(created) },
        tx,
      );
      return created;
    });
    const dto = toUserDto(user);
    this.realtime.emit({ roles: ['owner', 'manager'] }, EVENTS.userUpdated, dto, dto.id);
    return dto;
  }

  @Patch(':id')
  @Can('admin', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateUserSchema)) body: UpdateUserInput,
  ): Promise<UserDto> {
    if (id === actor.userId && (body.isActive === false || (body.role && body.role !== actor.role))) {
      throw new BadRequestException('You cannot deactivate yourself or change your own role');
    }
    const user = await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id } });
      const updated = await tx.user.update({
        where: { id },
        data: {
          passwordHash: body.password ? await hashSecret(body.password) : undefined,
          pinHash: body.pin === null ? null : body.pin ? await hashSecret(body.pin) : undefined,
          role: body.role,
          staffId: body.staffId,
          isActive: body.isActive,
          version: { increment: 1 },
        },
      });
      // Deactivation or a password change signs the user out everywhere.
      if (body.isActive === false || body.password) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit.record(
        {
          actor,
          action: 'user.update',
          entity: 'users',
          entityId: id,
          before: toUserDto(before),
          after: { ...toUserDto(updated), passwordChanged: !!body.password, pinChanged: body.pin !== undefined },
        },
        tx,
      );
      return updated;
    });
    const dto = toUserDto(user);
    this.realtime.emit({ roles: ['owner', 'manager'], users: [id] }, EVENTS.userUpdated, dto, id);
    return dto;
  }
}
