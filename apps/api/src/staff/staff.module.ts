import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { AttendanceController, TimeClockController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { PayrollController } from './payroll.controller';
import { ShiftsController } from './shifts.controller';
import { StaffController } from './staff.controller';

@Module({
  imports: [SettingsModule],
  controllers: [StaffController, ShiftsController, TimeClockController, AttendanceController, PayrollController],
  providers: [AttendanceService],
})
export class StaffModule {}
