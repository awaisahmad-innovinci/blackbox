import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import * as QRCode from "qrcode";
import { TOTP, Secret } from "otpauth";
import { In, IsNull, Not, Repository } from "typeorm";
import type {
  SupervisorRoleKey,
  TotpEnrollStartResponse,
  TotpStatusResponse,
  TotpSupervisorCacheEntry,
} from "@blackbox/shared";
import { Role } from "../../db/entities/role.entity";
import { UserTotp } from "../../db/entities/user-totp.entity";
import { User } from "../../db/entities/user.entity";
import { UserRole } from "../../db/entities/user-role.entity";
import { decryptTotpSecret, encryptTotpSecret } from "./totp-crypto";
import { PermissionsService } from "../../rbac/permissions.service";

const SUPERVISOR_ROLE_KEYS = ["OWNER", "MANAGER"] as const;

@Injectable()
export class TotpService {
  constructor(
    private readonly config: ConfigService,
    @InjectRepository(UserTotp)
    private readonly userTotp: Repository<UserTotp>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(UserRole)
    private readonly userRoles: Repository<UserRole>,
    @InjectRepository(Role)
    private readonly roles: Repository<Role>,
    private readonly permissions: PermissionsService,
  ) {}

  private encryptionKey(): string {
    return (
      this.config.get<string>("TOTP_ENCRYPTION_KEY") ??
      this.config.getOrThrow<string>("JWT_ACCESS_SECRET")
    );
  }

  async assertSupervisorRole(userId: string, tenantId: string): Promise<void> {
    const userRoleRows = await this.userRoles.find({
      where: { userId, tenantId },
      select: { roleId: true },
    });
    if (userRoleRows.length === 0) {
      throw new ForbiddenException(
        "Only Manager or Owner accounts can set up an authentication code",
      );
    }
    const roles = await this.roles.find({
      where: {
        id: In(userRoleRows.map((row) => row.roleId)),
      },
    });
    const ok = roles.some((role) =>
      SUPERVISOR_ROLE_KEYS.includes(
        role.key as (typeof SUPERVISOR_ROLE_KEYS)[number],
      ),
    );
    if (!ok) {
      throw new ForbiddenException(
        "Only Manager or Owner accounts can set up an authentication code",
      );
    }
  }

  async status(userId: string, tenantId: string): Promise<TotpStatusResponse> {
    const row = await this.userTotp.findOne({
      where: { userId, tenantId },
    });
    return {
      enrolled: Boolean(row?.confirmedAt),
      confirmedAt: row?.confirmedAt?.toISOString() ?? null,
    };
  }

  async enrollStart(
    userId: string,
    tenantId: string,
  ): Promise<TotpEnrollStartResponse> {
    await this.assertSupervisorRole(userId, tenantId);

    const existing = await this.userTotp.findOne({
      where: { userId, tenantId, confirmedAt: Not(IsNull()) },
    });
    if (existing) {
      throw new ConflictException(
        "Authentication code is already configured. Reset before setting up again.",
      );
    }

    const user = await this.users.findOne({ where: { id: userId, tenantId } });
    if (!user) throw new NotFoundException("User not found");

    const secret = new Secret({ size: 20 });
    const totp = new TOTP({
      issuer: user.tenantId ? "Blackbox" : "Blackbox",
      // label: user.email,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret,
    });
    const otpauthUrl = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

    const ciphertext = encryptTotpSecret(secret.base32, this.encryptionKey());

    const pending = await this.userTotp.findOne({
      where: { userId, tenantId },
    });
    if (pending) {
      pending.secretCiphertext = ciphertext;
      pending.confirmedAt = null;
      await this.userTotp.save(pending);
    } else {
      await this.userTotp.save(
        this.userTotp.create({
          tenantId,
          userId,
          secretCiphertext: ciphertext,
          confirmedAt: null,
        }),
      );
    }

    return { otpauthUrl, qrDataUrl };
  }

  async enrollConfirm(
    userId: string,
    tenantId: string,
    code: string,
  ): Promise<TotpStatusResponse> {
    await this.assertSupervisorRole(userId, tenantId);

    const row = await this.userTotp.findOne({
      where: { userId, tenantId },
    });
    if (!row) {
      throw new BadRequestException("Start authentication code setup before confirming");
    }
    if (row.confirmedAt) {
      throw new ConflictException("Authentication code is already configured");
    }

    const secretBase32 = decryptTotpSecret(row.secretCiphertext, this.encryptionKey());
    const totp = new TOTP({
      secret: Secret.fromBase32(secretBase32),
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });

    const delta = totp.validate({ token: code, window: 1 });
    if (delta === null) {
      throw new BadRequestException("Invalid verification code");
    }

    row.confirmedAt = new Date();
    await this.userTotp.save(row);

    return this.status(userId, tenantId);
  }

  async reset(
    targetUserId: string,
    tenantId: string,
    actorUserId: string,
    canManageUsers: boolean,
  ): Promise<{ ok: true }> {
    if (targetUserId !== actorUserId) {
      if (!canManageUsers) {
        throw new ForbiddenException("Cannot reset another user's authentication code");
      }
    } else {
      await this.assertSupervisorRole(actorUserId, tenantId);
    }

    await this.userTotp.delete({ userId: targetUserId, tenantId });
    return { ok: true };
  }

  async listSupervisorSecretsForDevice(
    tenantId: string,
  ): Promise<TotpSupervisorCacheEntry[]> {
    const supervisorRoles = await this.roles.find({
      where: { key: In([...SUPERVISOR_ROLE_KEYS]) },
    });
    if (supervisorRoles.length === 0) return [];

    const roleIds = supervisorRoles.map((r) => r.id);
    const managerRoleIds = new Set(
      supervisorRoles.filter((r) => r.key === "MANAGER").map((r) => r.id),
    );
    const userRoleRows = await this.userRoles.find({
      where: { tenantId, roleId: In(roleIds) },
    });
    const roleKeyByUserId = new Map<string, SupervisorRoleKey>();
    for (const row of userRoleRows) {
      const next: SupervisorRoleKey = managerRoleIds.has(row.roleId)
        ? "MANAGER"
        : "OWNER";
      const current = roleKeyByUserId.get(row.userId);
      if (!current || next === "MANAGER") {
        roleKeyByUserId.set(row.userId, next);
      }
    }
    const supervisorUserIds = [...roleKeyByUserId.keys()];
    if (supervisorUserIds.length === 0) return [];

    // Users who hold the MANAGER role (only these may approve till open/close).
    const managerUserIds = new Set(
      userRoleRows
        .filter((r) => managerRoleIds.has(r.roleId))
        .map((r) => r.userId),
    );

    const rows = await this.userTotp.find({
      where: {
        tenantId,
        userId: In(supervisorUserIds),
        confirmedAt: Not(IsNull()),
      },
    });

    const key = this.encryptionKey();
    const users = await this.users.find({
      where: { tenantId, id: In(supervisorUserIds) },
    });
    const nameById = new Map(
      users.map((user) => [
        user.id,
        user.fullName?.trim() || user.username || "Manager",
      ]),
    );

    const ownerApproverByUserId = new Map<string, boolean>();
    await Promise.all(
      supervisorUserIds.map(async (userId) => {
        const perms = await this.permissions.getPermissionsForUser(
          userId,
          tenantId,
        );
        ownerApproverByUserId.set(userId, perms.includes("web.access"));
      }),
    );

    return rows.map((row) => ({
      userId: row.userId,
      secret: decryptTotpSecret(row.secretCiphertext, key),
      fullName: nameById.get(row.userId) ?? "Manager",
      roleKey: roleKeyByUserId.get(row.userId) ?? "OWNER",
      ownerApprover: ownerApproverByUserId.get(row.userId) ?? false,
    }));
  }

  async verifyOwnerApprovalCode(
    tenantId: string,
    code: string,
  ): Promise<{ userId: string; displayName: string }> {
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      throw new BadRequestException("Enter a 6-digit code");
    }

    const entries = await this.listSupervisorSecretsForDevice(tenantId);
    const ownerApprovers = entries.filter((row) => row.ownerApprover);
    if (ownerApprovers.length === 0) {
      throw new BadRequestException(
        "No owner authentication codes are configured. Set up an authentication code for an Owner account.",
      );
    }

    for (const row of ownerApprovers) {
      const totp = new TOTP({
        secret: Secret.fromBase32(row.secret),
        algorithm: "SHA1",
        digits: 6,
        period: 30,
      });
      const delta = totp.validate({ token: trimmed, window: 1 });
      if (delta !== null) {
        return {
          userId: row.userId,
          displayName: row.fullName.trim() || "Owner",
        };
      }
    }

    for (const row of entries) {
      if (row.ownerApprover) continue;
      const totp = new TOTP({
        secret: Secret.fromBase32(row.secret),
        algorithm: "SHA1",
        digits: 6,
        period: 30,
      });
      const delta = totp.validate({ token: trimmed, window: 1 });
      if (delta !== null) {
        throw new BadRequestException(
          "An owner authentication code is required.",
        );
      }
    }

    throw new BadRequestException("Invalid authentication code");
  }
}
