import { api, downloadFile, json } from './client'

const BASE = '/api/admin/auth_code/auth_data/v1'

export type AuthDataSourceStatus = 'ok' | 'stale' | 'never' | 'disabled'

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

export interface AuthDataSnapshotSummary {
  totalCodes: number
  availableCodes: number
  assignedCodes: number
  pidCount: number
  auditCount: number
  importBatchCount: number
}

export interface AuthDataArchive {
  file: string
  sha256: string
  bytes: number
  rows: number
}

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
  archives: AuthDataArchive[]
  integrity: 'ok'
  summary: AuthDataSnapshotSummary
}

export interface AuthDataSourceInput {
  supplierName: string
  name: string
}

export interface AuthDataSourcePatch {
  supplierName?: string
  name?: string
  enabled?: boolean
}

export interface AuthDataSourceList {
  items: AuthDataSource[]
}

export interface AuthDataSettings {
  snapshotServiceUrl: string | null
}

export interface AuthDataSourceResult {
  source: AuthDataSource
}

export interface AuthDataSourceWithToken extends AuthDataSourceResult {
  token: string
}

export interface AuthDataSnapshotQuery {
  sourceId?: number
  page?: number
  pageSize?: number
}

export interface AuthDataSnapshotPage {
  items: AuthDataSnapshot[]
  total: number
  page: number
  pageSize: number
}

/**
 * 授权码数据管理适配器。视图只通过这里访问管理端接口；令牌明文仅由创建/轮换响应返回一次。
 */
export const authDataApi = {
  settings() {
    return api<AuthDataSettings>(`${BASE}/settings`)
  },
  listSources() {
    return api<AuthDataSourceList>(`${BASE}/sources`)
  },
  createSource(input: AuthDataSourceInput) {
    return api<AuthDataSourceWithToken>(`${BASE}/sources`, json('POST', input))
  },
  updateSource(id: number, patch: AuthDataSourcePatch) {
    return api<AuthDataSourceResult>(`${BASE}/sources/${id}`, json('PUT', patch))
  },
  rotateToken(id: number) {
    return api<AuthDataSourceWithToken>(`${BASE}/sources/${id}/token`, { method: 'POST' })
  },
  listSnapshots(query: AuthDataSnapshotQuery = {}) {
    const params = new URLSearchParams()
    if (query.sourceId !== undefined) params.set('sourceId', String(query.sourceId))
    if (query.page !== undefined) params.set('page', String(query.page))
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
    const suffix = params.toString()
    return api<AuthDataSnapshotPage>(`${BASE}/snapshots${suffix ? `?${suffix}` : ''}`)
  },
  getSnapshot(id: number) {
    return api<AuthDataSnapshot>(`${BASE}/snapshots/${id}`)
  },
  downloadSnapshot(id: number) {
    return downloadFile(`${BASE}/snapshots/${id}/download`)
  },
}
