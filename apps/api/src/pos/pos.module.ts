import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { SettingsModule } from '../settings/settings.module';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';
import { MenuController } from './menu.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/** Phase 3: restaurant POS — menu, tables, orders, kitchen tickets, bills. */
@Module({
  // Inventory: kitchen tickets deduct recipe stock.
  imports: [SettingsModule, InventoryModule],
  controllers: [MenuController, OrdersController, BillsController],
  providers: [OrdersService, BillsService],
})
export class PosModule {}
