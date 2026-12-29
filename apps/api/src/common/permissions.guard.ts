import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { can } from '@tev/shared';
import { PERMISSION, PermissionRequirement } from './decorators';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(PERMISSION, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!req) return true;
    const auth = ctx.switchToHttp().getRequest<Request>().auth;
    if (!auth || !can(auth.role, req.area, req.action)) {
      throw new ForbiddenException(`Your role cannot ${req.action} ${req.area}`);
    }
    return true;
  }
}
