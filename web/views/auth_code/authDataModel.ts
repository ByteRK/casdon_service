import type { AppIconName } from '../../components/icons'
import type { AuthDataSnapshot, AuthDataSourceStatus } from '../../api/authDataApi'

/** 历史快照每页条数，需与后端 pageSize 上限（100）兼容。 */
export const PAGE_SIZE = 10

/** 本地 MacToAuthCode 地址只保存在当前浏览器。 */
export const LOCAL_ORIGIN_STORAGE_KEY = 'casdon.auth-data.local-origin'
export const LOCAL_ORIGIN_PLACEHOLDER = 'http://127.0.0.1:8080'

export interface OriginStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface SourceStatusMeta {
  label: string
  badgeClass: string
  icon: AppIconName
}

const SOURCE_STATUS_META: Record<AuthDataSourceStatus, SourceStatusMeta> = {
  ok: { label: '正常', badgeClass: 'badge--success', icon: 'checkCircle' },
  stale: { label: '数据陈旧', badgeClass: 'badge--warning', icon: 'warning' },
  never: { label: '等待首次上报', badgeClass: 'badge--info', icon: 'clock' },
  disabled: { label: '已停用', badgeClass: 'badge--neutral', icon: 'ban' },
}

export function sourceStatusMeta(status: AuthDataSourceStatus): SourceStatusMeta {
  return SOURCE_STATUS_META[status] ?? SOURCE_STATUS_META.never
}

export type AuthMetricTone = 'success' | 'info'

export interface AuthMetric {
  key: string
  label: string
  value: string
  icon: AppIconName
  tone?: AuthMetricTone
}

const numberFormatter = new Intl.NumberFormat('en-US')
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return numberFormatter.format(value)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const exponent = Math.min(BYTE_UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** exponent
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  const rounded = Number(value.toFixed(digits))
  return `${rounded} ${BYTE_UNITS[exponent]}`
}

export function formatInterval(minutes: number | null): string {
  return minutes === null ? '—' : `${minutes} 分钟`
}

export function shortSnapshotId(snapshotId: string): string {
  return snapshotId.length > 8 ? snapshotId.slice(0, 8) : snapshotId
}

export function snapshotTotalPages(total: number, pageSize = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

/** 最新快照展示 6 项摘要；详情弹窗额外展示审计记录与导入批次。 */
export function snapshotMetrics(snapshot: AuthDataSnapshot, options: { detailed?: boolean } = {}): AuthMetric[] {
  const summary = snapshot.summary
  const metrics: AuthMetric[] = [
    { key: 'totalCodes', label: '总授权码', value: formatNumber(summary.totalCodes), icon: 'database' },
    {
      key: 'availableCodes',
      label: '可用',
      value: formatNumber(summary.availableCodes),
      icon: 'checkCircle',
      tone: 'success',
    },
    {
      key: 'assignedCodes',
      label: '已分配',
      value: formatNumber(summary.assignedCodes),
      icon: 'send',
      tone: 'info',
    },
    { key: 'pidCount', label: 'PID 数', value: formatNumber(summary.pidCount), icon: 'pids' },
    { key: 'archiveCount', label: '归档文件数', value: formatNumber(snapshot.archiveCount), icon: 'file' },
    { key: 'archiveBytes', label: '归档大小', value: formatBytes(snapshot.archiveBytes), icon: 'hardDrive' },
  ]
  if (options.detailed) {
    metrics.push(
      { key: 'auditCount', label: '审计记录', value: formatNumber(summary.auditCount), icon: 'logs' },
      { key: 'importBatchCount', label: '导入批次', value: formatNumber(summary.importBatchCount), icon: 'list' },
    )
  }
  return metrics
}

/**
 * 校验并规范化本地 MacToAuthCode 地址：仅允许 http/https，保留主机与路径，丢弃 query/hash 与凭据。
 * 返回 null 表示不可打开。
 */
export function normalizeLocalOrigin(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (!parsed.hostname) return null
  const path = parsed.pathname === '/' ? '' : parsed.pathname
  return `${parsed.protocol}//${parsed.host}${path}`
}

function defaultOriginStorage(): OriginStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readLocalOrigin(storage: OriginStorage | null = defaultOriginStorage()): string {
  try {
    return storage?.getItem(LOCAL_ORIGIN_STORAGE_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function persistLocalOrigin(value: string, storage: OriginStorage | null = defaultOriginStorage()): void {
  try {
    if (!storage) return
    const trimmed = value.trim()
    if (trimmed) storage.setItem(LOCAL_ORIGIN_STORAGE_KEY, trimmed)
    else storage.removeItem(LOCAL_ORIGIN_STORAGE_KEY)
  } catch {
    // 浏览器禁用存储时本次会话仍可使用输入框。
  }
}

/** 复制一次性令牌：优先 Clipboard API，HTTP 场景回退到临时 textarea。 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 权限被拒绝或非安全上下文时回退。
  }
  let proxy: HTMLTextAreaElement | null = null
  try {
    if (typeof document === 'undefined') return false
    proxy = document.createElement('textarea')
    proxy.value = text
    proxy.setAttribute('readonly', '')
    proxy.className = 'visually-hidden'
    document.body.appendChild(proxy)
    proxy.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    proxy?.remove()
  }
}
