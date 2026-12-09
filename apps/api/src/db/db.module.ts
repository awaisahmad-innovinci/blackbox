import { Global, Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { entities } from "./entities";
import { resolvePgPoolMax } from "./postgres-connection";

function typeOrmPostgresUrl(rawUrl: string): {
  url: string;
  ssl?: { rejectUnauthorized: boolean };
} {
  const isSupabase = /supabase\.(co|com)/i.test(rawUrl);
  if (!isSupabase) {
    return { url: rawUrl };
  }

  // Node pg treats sslmode=require like verify-full unless libpq-compat is set.
  let url = rawUrl;
  if (!/[?&]uselibpqcompat=/.test(url)) {
    url += (url.includes("?") ? "&" : "?") + "uselibpqcompat=true";
  }
  return {
    url,
    ssl: { rejectUnauthorized: false },
  };
}

@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const databaseUrl = config.getOrThrow<string>("DATABASE_URL");
        const { url, ssl } = typeOrmPostgresUrl(databaseUrl);
        const poolMax = resolvePgPoolMax(
          databaseUrl,
          config.get<string>("DATABASE_POOL_MAX"),
        );
        return {
          type: "postgres" as const,
          url,
          ...(ssl ? { ssl } : {}),
          entities: [...entities],
          synchronize: false,
          logging: false,
          poolSize: poolMax,
          extra: {
            max: poolMax,
            idleTimeoutMillis: 60_000,
            connectionTimeoutMillis: 20_000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10_000,
          },
        };
      },
    }),
    TypeOrmModule.forFeature([...entities]),
  ],
  exports: [TypeOrmModule],
})
export class DbModule {}
