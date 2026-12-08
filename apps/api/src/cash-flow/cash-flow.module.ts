import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import {
  CashExpense,
  ManagerDrawerOpening,
  ManagerDrawerSubmission,
  OwnerCashEntry,
  User,
} from "../db/entities";
import { RbacModule } from "../rbac/rbac.module";
import { ActivityLogModule } from "../activity-log/activity-log.module";
import { TotpModule } from "../auth/totp/totp.module";
import { CashFlowController } from "./cash-flow.controller";
import { CashFlowService } from "./cash-flow.service";

@Module({
  imports: [ActivityLogModule, RbacModule, TotpModule, TypeOrmModule.forFeature([
      CashExpense,
      ManagerDrawerOpening,
      ManagerDrawerSubmission,
      OwnerCashEntry,
      User,
    ])],
  controllers: [CashFlowController],
  providers: [CashFlowService],
  exports: [CashFlowService],
})
export class CashFlowModule {}
