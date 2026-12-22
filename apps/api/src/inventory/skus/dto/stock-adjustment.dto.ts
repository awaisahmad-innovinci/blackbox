import { Type } from "class-transformer";
import { IsIn, IsNumber, IsString, IsUUID, Min, MinLength } from "class-validator";
import {
  INVENTORY_ADJUSTMENT_LOCATIONS,
  INVENTORY_ADJUSTMENT_REASONS,
  type CreateInventoryAdjustmentRequest,
  type InventoryAdjustmentLocation,
  type InventoryAdjustmentReason,
} from "@blackbox/shared";

export class StockAdjustmentDto implements CreateInventoryAdjustmentRequest {
  @IsUUID()
  warehouseId!: string;

  @IsIn([...INVENTORY_ADJUSTMENT_LOCATIONS])
  location!: InventoryAdjustmentLocation;

  @Type(() => Number)
  @IsNumber()
  @Min(0.0001)
  quantity!: number;

  @IsIn([...INVENTORY_ADJUSTMENT_REASONS])
  reason!: InventoryAdjustmentReason;

  @IsString()
  @MinLength(6)
  ownerCode!: string;
}
