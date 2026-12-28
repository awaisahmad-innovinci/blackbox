import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import type { TenantContext } from "../common/tenant-context";
import { PermissionsGuard } from "../rbac/permissions.guard";
import { RequirePermissions } from "../rbac/require-permissions.decorator";
import { ListDevicesQueryDto } from "./dto/list-devices-query.dto";
import { RegisterDeviceDto } from "./dto/register-device.dto";
import { DevicesService } from "./devices.service";

@Controller("devices")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Get()
  @RequirePermissions("devices.read")
  list(
    @CurrentUser() user: TenantContext,
    @Query() query: ListDevicesQueryDto,
  ) {
    return this.devicesService.list(user.tenantId, query.status);
  }

  /** Declared before `:id` so the literal segment wins route matching. */
  @Get("me")
  @RequirePermissions("desktop.access")
  current(@CurrentUser() user: TenantContext) {
    return this.devicesService.current(user.tenantId, user.deviceId);
  }

  @Post("me/wipe-acknowledged")
  @RequirePermissions("desktop.access")
  acknowledgeWipe(@CurrentUser() user: TenantContext) {
    return this.devicesService.acknowledgeLocalWipe(
      user.tenantId,
      user.deviceId,
    );
  }

  @Post("resync-all")
  @RequirePermissions("devices.manage")
  resyncAll(@CurrentUser() user: TenantContext) {
    return this.devicesService.forceResyncAll(user.tenantId);
  }

  @Post(":id/resync")
  @RequirePermissions("devices.manage")
  resync(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.forceResync(user.tenantId, id);
  }

  @Post("register")
  @RequirePermissions("desktop.access")
  register(
    @CurrentUser() user: TenantContext,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.devicesService.register(
      user.tenantId,
      user.userId,
      dto.fingerprint,
      dto.name,
    );
  }

  @Get(":id")
  @RequirePermissions("devices.read")
  getById(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.getById(user.tenantId, id);
  }

  @Post(":id/trust")
  @RequirePermissions("devices.manage")
  trust(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.trust(user.tenantId, id);
  }

  @Post(":id/revoke")
  @RequirePermissions("devices.manage")
  revoke(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.revoke(user.tenantId, id);
  }

  @Post(":id/delete")
  @RequirePermissions("devices.manage")
  softDelete(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.softDelete(user.tenantId, id);
  }

  @Post(":id/restore")
  @RequirePermissions("devices.manage")
  restore(
    @CurrentUser() user: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.devicesService.restore(user.tenantId, id);
  }
}
