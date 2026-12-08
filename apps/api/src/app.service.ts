import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { PERMISSIONS } from "@blackbox/shared";
import { DataSource } from "typeorm";

@Injectable()
export class AppService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  getHello(): { message: string; permissionCount: number } {
    return {
      message: "Blackbox API",
      permissionCount: PERMISSIONS.length,
    };
  }

  async getHealth(): Promise<{
    status: string;
    db?: string;
    dbMs?: number;
    dbError?: string;
  }> {
    const started = Date.now();
    try {
      await this.dataSource.query("select 1");
      const dbMs = Date.now() - started;
      return { status: "ok", db: "ok", dbMs };
    } catch (err: unknown) {
      const e = err as {
        code?: string;
        message?: string;
        errors?: Array<{ code?: string; address?: string; port?: number }>;
      };
      const dbMs = Date.now() - started;
      return {
        status: "degraded",
        db: "error",
        dbMs,
        dbError: e.code ?? e.message ?? "unknown",
      };
    }
  }
}
