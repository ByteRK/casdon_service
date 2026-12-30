/**
 * auth_data（授权码数据管理）共享契约。
 *
 * Casdon Service 收集 MacToAuthCode 上传的主库快照与归档资产，管理端展示数据源/快照并
 * 支持下载完整离线包（manifest.json + main.db + archives/*）。字段与路径以
 * `.tmp/auth-data-link-contract.md` 为准，不要随意改名字。
 */

export const AUTH_DATA_MANIFEST_FORMAT = 'macauth.snapshot'
export const AUTH_DATA_FORMAT_VERSION = 1
/** 归档文件名固定为 `audit-YYYY-MM.db`；服务端会再次校验该正则与路径安全性。 */
export const AUTH_DATA_ARCHIVE_FILE_REGEX = /^audit-\d{4}-\d{2}\.db$/

export interface AuthDataArchiveEntry {
  file: string
  sha256: string
  bytes: number
  rows: number
}

export interface AuthDataManifestMainDatabase {
  fileName: 'main.db'
  bytes: number
  sha256: string
}

/** 快照包（上传/下载）内的 manifest.json。 */
export interface AuthDataManifest {
  format: typeof AUTH_DATA_MANIFEST_FORMAT
  formatVersion: typeof AUTH_DATA_FORMAT_VERSION
  snapshotId: string
  generatedAt: string
  appVersion: string
  schemaVersion: number
  uploadIntervalMinutes: number
  mainDatabase: AuthDataManifestMainDatabase
  archiveSet: AuthDataArchiveEntry[]
}

/** 从主库提取的摘要；旧快照没有 import_batches 时 importBatchCount 为 0。 */
export interface AuthDataSummary {
  totalCodes: number
  availableCodes: number
  assignedCodes: number
  pidCount: number
  auditCount: number
  importBatchCount: number
}

export type AuthDataSourceStatus = 'ok' | 'stale' | 'never' | 'disabled'

export interface AuthDataSnapshot {
  id: number
  sourceId: number
  supplierName: string
  sourceName: string
  snapshotId: string
  generatedAt: string
  receivedAt: string
  appVersion: string
  schemaVersion: number
  uploadIntervalMinutes: number
  mainBytes: number
  sha256: string
  archiveCount: number
  archiveBytes: number
  archives: AuthDataArchiveEntry[]
  integrity: 'ok'
  summary: AuthDataSummary
}

export interface AuthDataSource {
  id: number
  supplierName: string
  name: string
  enabled: boolean
  tokenPrefix: string
  createdAt: string
  lastUploadAt: string | null
  snapshotCount: number
  intervalMinutes: number | null
  status: AuthDataSourceStatus
  latest: AuthDataSnapshot | null
}

/** 数据管理页的模块设置（来自 Casdon 配置文件，不来自浏览器本地存储）。 */
export interface AuthDataSettings {
  /** 已配置并规范化的快照服务地址；null 表示不显示入口。 */
  snapshotServiceUrl: string | null
}

/** POST /archives 成功响应。 */
export interface AuthDataArchiveUploadResult {
  file: string
  sha256: string
  bytes: number
  rows: number
}

/** POST /snapshots 成功响应。 */
export interface AuthDataSnapshotUploadResult {
  id: number
  snapshotId: string
  snapshotSha256: string
  receivedAt: string
}

export interface AuthDataSnapshotList {
  items: AuthDataSnapshot[]
  total: number
  page: number
  pageSize: number
}
