import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { PermissionAction, PermissionArea } from '@tev/shared';
import type { AuthContext } from './auth-context';

export const IS_PUBLIC = 'tev:isPublic';
/** Route needs no access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSION = 'tev:permission';
export interface PermissionRequirement {
  area: PermissionArea;
  action: PermissionAction;
}
/** Route requires the caller's role to have this permission (spec §2 matrix). */
export const Can = (area: PermissionArea, action: PermissionAction) =>
  SetMetadata(PERMISSION, { area, action } satisfies PermissionRequirement);

export const SKIP_IDEMPOTENCY = 'tev:skipIdempotency';
/** Never store this route's responses (e.g. ones containing tokens). */
export const SkipIdempotency = () => SetMetadata(SKIP_IDEMPOTENCY, true);

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return req.auth!;
});
