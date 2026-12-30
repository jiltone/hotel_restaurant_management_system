import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { FoliosController } from './folios.controller';
import { FoliosService } from './folios.service';
import { GuestsController } from './guests.controller';
import { HousekeepingController } from './housekeeping.controller';
import { NightAuditService } from './night-audit.service';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';
import { RoomsController } from './rooms.controller';

/** Phase 2: property management — rooms, rates, guests, reservations, folios, night audit. */
@Module({
  imports: [SettingsModule],
  controllers: [RoomsController, GuestsController, ReservationsController, FoliosController, HousekeepingController],
  providers: [ReservationsService, FoliosService, NightAuditService],
})
export class PmsModule {}
