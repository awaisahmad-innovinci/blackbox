import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { Tenant } from "./tenant.entity";
import { TillSession } from "./till-session.entity";
import { User } from "./user.entity";

@Entity({ name: "till_cash_injections" })
@Index("till_cash_injections_tenant_id_idx", ["tenantId"])
@Index("till_cash_injections_till_session_id_idx", ["tillSessionId"])
@Index("till_cash_injections_funded_by_user_id_idx", ["tenantId", "fundedByUserId"])
export class TillCashInjection {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "till_session_id", type: "uuid" })
  tillSessionId!: string;

  @Column({ name: "funded_by_user_id", type: "uuid" })
  fundedByUserId!: string;

  @Column({ name: "funded_by_name", type: "text", default: "" })
  fundedByName!: string;

  @Column({ name: "injected_by_user_id", type: "uuid" })
  injectedByUserId!: string;

  @Column({ name: "injected_by_name", type: "text", default: "" })
  injectedByName!: string;

  @Column({ type: "numeric", precision: 14, scale: 4 })
  amount!: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @ManyToOne(() => Tenant, { onDelete: "CASCADE" })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @ManyToOne(() => TillSession, { onDelete: "CASCADE" })
  @JoinColumn({ name: "till_session_id" })
  tillSession!: TillSession;

  @ManyToOne(() => User, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "funded_by_user_id" })
  fundedByUser!: User;

  @ManyToOne(() => User, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "injected_by_user_id" })
  injectedByUser!: User;
}