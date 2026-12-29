import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  loginSchema,
  pinLoginSchema,
  refreshSchema,
  type LoginInput,
  type PinLoginInput,
  type RefreshInput,
} from '@tev/shared';
import { config } from '../config';
import { CurrentAuth, Public, SkipIdempotency } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { AuthService } from './auth.service';

const authLimit = () => ({ default: { limit: config.authRateLimit, ttl: 60_000 } });

@Controller('auth')
@SkipIdempotency() // responses contain tokens: never store them
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle(authLimit())
  login(@Body(new ZodPipe(loginSchema)) body: LoginInput) {
    return this.auth.login(body);
  }

  @Post('pin')
  @Public()
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle(authLimit())
  pin(@Body(new ZodPipe(pinLoginSchema)) body: PinLoginInput) {
    return this.auth.pinLogin(body);
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  refresh(@Body(new ZodPipe(refreshSchema)) body: RefreshInput) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  logout(@Body(new ZodPipe(refreshSchema)) body: RefreshInput) {
    return this.auth.logout(body.refreshToken);
  }

  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth.userId);
  }
}
