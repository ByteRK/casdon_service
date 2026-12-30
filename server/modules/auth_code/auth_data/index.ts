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
 * 解析可选配置 modules['auth-data'].snapshotServiceUrl。
 * 空值/未配置返回 null；非空时必须是绝对 http/https 地址，只保留协议、主机与路径。
 */
export function normalizeSnapshotServiceUrl(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 必须是字符串')
  }
  const raw = value.trim()
  if (!raw) return null
  if (/\s/.test(raw)) {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 不能包含空白字符')
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 必须是有效的绝对 http/https 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 必须是有效的绝对 http/https 地址')
  }
  if (!parsed.hostname) {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 必须是有效的绝对 http/https 地址')
  }
  if (parsed.username || parsed.password) {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 不能包含用户名或密码')
  }
  if (parsed.search || parsed.hash) {
    throw new Error('配置项 modules.auth-data.snapshotServiceUrl 不能包含 query 或 hash')
  }
  const path = parsed.pathname === '/' ? '' : parsed.pathname
  return `${parsed.protocol}//${parsed.host}${path}`
}

/**
 * auth_data：授权码数据管理（数据源/令牌、归档与主库快照接收、完整离线包下载）。
 * 无需必填配置；数据落在 `<dataDir>/auth-data/`。可选的 `modules.auth-data.maxUploadBytes`
 * 与 `maxExtractedBytes` 用于压缩上传与解压总量上限（默认 512 MiB / 1 GiB）；
 * `snapshotServiceUrl` 用于数据管理页右上角“打开快照服务”入口（未配置/空串则隐藏）。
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
    registerAuthDataRoutes(app, service, {
      snapshotServiceUrl: normalizeSnapshotServiceUrl(moduleConfig.snapshotServiceUrl),
    })
  },
}
