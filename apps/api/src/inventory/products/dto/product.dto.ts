import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsNumber,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  Max,
  MinLength,
  ValidateIf,
} from "class-validator";
import {
  ENTITY_STATUSES,
  ENTITY_STATUS_FILTERS,
  type EntityStatusFilter,
  FBR_SALE_TYPES,
  HS_CODE_MESSAGE,
  HS_CODE_PATTERN,
  PRODUCT_TYPES,
  normalizeHsCode,
} from "@blackbox/shared";

export class ListProductsQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== "")
  @IsUUID()
  brandId?: string;

  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== "")
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsIn([...ENTITY_STATUS_FILTERS])
  status?: EntityStatusFilter;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  pageSize?: number;
}

export class CreateProductDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsUUID()
  brandId!: string;

  @IsUUID()
  categoryId!: string;

  @IsOptional()
  @IsIn(PRODUCT_TYPES)
  productType?: (typeof PRODUCT_TYPES)[number];

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(ENTITY_STATUSES)
  status?: (typeof ENTITY_STATUSES)[number];
}

export class UpdateProductDto extends CreateProductDto {}

export class CreateProductSkuDto {
  @IsString()
  @MinLength(1)
  variantName!: string;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsOptional()
  @IsString()
  barcode?: string | null;

  @IsOptional()
  @IsString()
  sizeValue?: string | null;

  @IsOptional()
  @IsString()
  sizeUnit?: string | null;

  @IsUUID()
  baseUnitId!: string;

  @IsUUID()
  purchaseUnitId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.0001)
  unitsPerPurchaseUnit!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costPrice!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  gstPercent?: number;

  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== "string") return value;
    return normalizeHsCode(value) ?? value;
  })
  @ValidateIf((_, value) => value != null && String(value).trim() !== "")
  @IsString()
  @Matches(HS_CODE_PATTERN, {
    message: HS_CODE_MESSAGE,
  })
  hsCode?: string | null;

  @IsOptional()
  @IsIn(FBR_SALE_TYPES)
  saleType?: (typeof FBR_SALE_TYPES)[number];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  sellingPrice!: number;

  @IsOptional()
  @ValidateIf((_, v) => v != null)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  sellingPricePerPurchaseUnit?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  saleDiscountPercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  reorderLevel?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minimumStockLevel?: number;

  @IsOptional()
  @ValidateIf((_, v) => v != null)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maximumStockLevel?: number | null;

  @IsOptional()
  @IsBoolean()
  trackInventory?: boolean;

  @IsOptional()
  @IsIn(ENTITY_STATUSES)
  status?: (typeof ENTITY_STATUSES)[number];
}

export class UpdateProductSkuDto extends CreateProductSkuDto {
  @IsString()
  @MinLength(1)
  sku!: string;
}
