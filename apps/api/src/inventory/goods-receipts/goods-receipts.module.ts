import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import {
  GoodsReceipt,
  GoodsReceiptItem,
  InventoryMovement,
  InventoryStock,
  ProductSku,
  PurchaseOrder,
  PurchaseOrderItem,
  Vendor,
  VendorReturn,
  VendorReturnItem,
  VendorSku,
  Warehouse,
} from "../../db/entities";
import { GoodsReceiptsController } from "./goods-receipts.controller";
import { GoodsReceiptsService } from "./goods-receipts.service";
import { ActivityLogModule } from "../../activity-log/activity-log.module";
import { CashFlowModule } from "../../cash-flow/cash-flow.module";
import { SkusModule } from "../skus/skus.module";

@Module({
  imports: [
    ActivityLogModule,
    CashFlowModule,
    SkusModule,
    TypeOrmModule.forFeature([
      GoodsReceipt,
      GoodsReceiptItem,
      PurchaseOrder,
      PurchaseOrderItem,
      VendorSku,
      Vendor,
      Warehouse,
      InventoryStock,
      InventoryMovement,
      ProductSku,
      VendorReturn,
      VendorReturnItem,
    ]),
  ],
  controllers: [GoodsReceiptsController],
  providers: [GoodsReceiptsService],
  exports: [GoodsReceiptsService],
})
export class GoodsReceiptsModule {}
