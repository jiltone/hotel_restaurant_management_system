import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { config } from './config';
import { CommonModule } from './common/common.module';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { PermissionsGuard } from './common/permissions.guard';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { AuditModule } from './audit/audit.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { DevicesModule } from './devices/devices.module';
import { SettingsModule } from './settings/settings.module';
import { StaffModule } from './staff/staff.module';
import { HealthController } from './health/health.controller';
import { PmsModule } from './pms/pms.module';
import { PosModule } from './pos/pos.module';
import { InventoryModule } from './inventory/inventory.module';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({ secret: config.jwtSecret, signOptions: { algorithm: 'HS256' } }),
    }),
    // Throttling is applied per-route (auth endpoints) via ThrottlerGuard.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 1000 }]),
    CommonModule,
    AuditModule,
    RealtimeModule,
    AuthModule,
    UsersModule,
    DevicesModule,
    SettingsModule,
    StaffModule,
    PmsModule,
    PosModule,
    InventoryModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: authenticate first, then check role permissions.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
