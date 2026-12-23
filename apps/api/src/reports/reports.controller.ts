import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import type { ReportResult } from "@blackbox/shared";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import type { TenantContext } from "../common/tenant-context";
import { PermissionsGuard } from "../rbac/permissions.guard";
import { ReportQueryDto } from "./dto/report-query.dto";
import { ReportsService, type StoreReportFilters } from "./reports.service";

@Controller("reports")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get("filters")
  filters(@CurrentUser() user: TenantContext): Promise<StoreReportFilters> {
    return this.reports.filters(user);
  }

  @Get()
  run(@CurrentUser() user: TenantContext, @Query() query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run(user, query);
  }
}
