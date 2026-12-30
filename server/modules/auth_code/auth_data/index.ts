import type { CasdonModule } from '../../../core/module.js'
import { authDataMigrations } from './migrations.js'
import { registerAuthDataRoutes } from './routes.js'
import {
  AuthDataService,
  DEFAULT_AUTH_DATA_MAX_EXTRACTED_BYTES,
  DEFAULT_AUTH_DATA_MAX_UPLOAD_BYTES,
} from './service.js'

function positiveIntegerOption(value: unknown, name: string, fallback: number): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`配置项 modules.auth-data.${name} 必须是正整数`)
  }
  return value
}

/**
 * auth_data：授权码数据管理（数据源/令牌、归档与主库快照接收、完整离线包下载）。
 * 无需必填配置；数据落在 `<dataDir>/auth-data/`。可选的 `modules.auth-data.maxUploadBytes`
 * 与 `maxExtractedBytes` 用于压缩上传与解压总量上限（默认 512 MiB / 1 GiB），主要供测试与运维调优。
 */
export const authDataModule: CasdonModule = {
  id: 'auth-data',
  migrations: authDataMigrations,
  register(app, ctx) {
    const moduleConfig = ctx.config.modules['auth-data'] ?? {}
    const service = new AuthDataService(ctx.database, ctx.config.dataDir, {
      maxUploadBytes: positiveIntegerOption(
        moduleConfig.maxUploadBytes,
        'maxUploadBytes',
        DEFAULT_AUTH_DATA_MAX_UPLOAD_BYTES,
      ),
      maxExtractedBytes: positiveIntegerOption(
        moduleConfig.maxExtractedBytes,
        'maxExtractedBytes',
        DEFAULT_AUTH_DATA_MAX_EXTRACTED_BYTES,
      ),
    })
    registerAuthDataRoutes(app, service)
  },
}
