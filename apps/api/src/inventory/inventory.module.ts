import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { InventoryController } from './inventory.controller';
import { PurchaseOrdersService } from './purchase-orders.service';
import { StockService } from './stock.service';

/** Phase 4: stock items, recipes, movements, suppliers, purchase orders, counts. */
@Module({
  imports: [SettingsModule],
  controllers: [InventoryController],
  providers: [StockService, PurchaseOrdersService],
  exports: [StockService],
})
export class InventoryModule {}
