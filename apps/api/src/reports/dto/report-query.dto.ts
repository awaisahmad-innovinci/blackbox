import { Type } from "class-transformer";
import { IsIn, IsOptional, IsString, Matches } from "class-validator";
import { REPORT_KINDS, type ReportKind } from "@blackbox/shared";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReportQueryDto {
  @IsIn([...REPORT_KINDS])
  kind!: ReportKind;

  @IsOptional()
  @Matches(ISO_DATE, { message: "dateFrom must be YYYY-MM-DD" })
  dateFrom?: string;

  @IsOptional()
  @Matches(ISO_DATE, { message: "dateTo must be YYYY-MM-DD" })
  dateTo?: string;

  @IsOptional()
  @IsIn(["high", "low"])
  sort?: "high" | "low";

  @IsOptional()
  @IsIn(["hour", "day"])
  groupBy?: "hour" | "day";

  @IsOptional()
  @Type(() => Number)
  @IsIn([30, 60, 90])
  days?: 30 | 60 | 90;

  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  cashierId?: string;

  @IsOptional()
  @IsString()
  vendorId?: string;

  @IsOptional()
  @IsIn(["return", "discount"])
  entryType?: "return" | "discount";

  @IsOptional()
  @IsIn(["low", "out"])
  stockStatus?: "low" | "out";

  @IsOptional()
  @IsIn(["lost", "stolen"])
  lossReason?: "lost" | "stolen";
}
