import { createHash, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../../../core/errors.js'
import type { Database } from '../../../db/database.js'
import {
  DEVICE_REMARKS_DEFAULT_PAGE_SIZE,
  DEVICE_REMARKS_MAX_PAGE_SIZE,
  type DeviceRemark,
  type DeviceRemarksPage,
  type DeviceRemarksPullData,
} from '../../../../shared/device-remarks.js'
import {
  DeviceRemarksRepository,
  type DeviceRemarkInsert,
  type DeviceRemarkRow,
  type DeviceRemarkUpdate,
} from './repository.js'
import { normalizeRemarkPid, normalizeRemarkText, requireObject } from './validation.js'

export interface DeviceRemarksServiceOptions {
  /** 非空时启用设备端拉取；管理端不依赖该值。 */
  pullToken?: string | null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isUniqueConstraintError(error: unknown): boolean {
  return errorMessage(error).includes('UNIQUE constraint failed')
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

function requireId(value: unknown, label: string): number {
  const parsed = parsePositiveInt(value)
  if (parsed === null) throw new HttpError(400, `${label}必须是正整数`)
  return parsed
}

function parseQueryInteger(value: unknown, label: string, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback
  const parsed = parsePositiveInt(value)
  if (parsed === null || parsed < min || parsed > max) {
    throw new HttpError(400, `${label}必须是 ${min}-${max} 的整数`)
  }
  return parsed
}

/** 从 Bearer 头提取令牌；允许任意非空白字符，长度与内容由配置校验/摘要比较兜底。 */
function extractBearerToken(authorization: unknown): string | null {
  if (typeof authorization !== 'string') return null
  const match = /^Bearer[ \t]+([^\s]+)[ \t]*$/i.exec(authorization.trim())
  return match ? match[1]! : null
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

/**
 * 设备备注业务逻辑：管理员维护全局 PID→备注列表；MacToAuthCode 用配置令牌全量拉取。
 * 拉取版本只由（pid, remark）内容决定，不依赖更新时间或数据库 ID。
 */
export class DeviceRemarksService {
  private readonly repo: DeviceRemarksRepository
  private readonly pullTokenDigest: Buffer | null

  constructor(database: Database, options: DeviceRemarksServiceOptions = {}) {
    this.repo = new DeviceRemarksRepository(database)
    const pullToken = options.pullToken ?? null
    this.pullTokenDigest = pullToken ? digestToken(pullToken) : null
  }

  // ---------------------------------------------------------------- 管理端

  list(query: unknown): DeviceRemarksPage {
    const params = query && typeof query === 'object' && !Array.isArray(query) ? (query as Record<string, unknown>) : {}
    const page = parseQueryInteger(params.page, 'page', 1, 1, Number.MAX_SAFE_INTEGER)
    const pageSize = parseQueryInteger(
      params.pageSize,
      'pageSize',
      DEVICE_REMARKS_DEFAULT_PAGE_SIZE,
      1,
      DEVICE_REMARKS_MAX_PAGE_SIZE,
    )
    const offset = (page - 1) * pageSize
    if (!Number.isSafeInteger(offset)) throw new HttpError(400, 'page 过大')
    const search = typeof params.search === 'string' ? params.search.trim() : ''
    const total = this.repo.count(search)
    const rows = offset < total ? this.repo.list(search, pageSize, offset) : []
    return { items: rows.map((row) => this.toRemark(row)), total, page, pageSize }
  }

  create(body: unknown): { remark: DeviceRemark } {
    const record = requireObject(body, '请求体必须是 JSON 对象')
    const pid = normalizeRemarkPid(record.pid)
    const remark = normalizeRemarkText(record.remark)
    if (this.repo.findByPid(pid)) throw new HttpError(409, '该 PID 的设备备注已存在')
    const now = new Date().toISOString()
    let id: number
    try {
      id = this.repo.insert({ pid, remark, createdAt: now, updatedAt: now })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new HttpError(409, '该 PID 的设备备注已存在')
      throw error
    }
    return { remark: this.toRemark(this.requireRemark(id)) }
  }

  update(idParam: unknown, body: unknown): { remark: DeviceRemark } {
    const id = requireId(idParam, '设备备注 ID')
    const existing = this.repo.getById(id)
    if (!existing) throw new HttpError(404, '设备备注不存在')
    const record = requireObject(body, '请求体必须是 JSON 对象')
    const hasPid = 'pid' in record
    const hasRemark = 'remark' in record
    if (!hasPid && !hasRemark) throw new HttpError(400, '没有需要更新的字段')

    const pid = hasPid ? normalizeRemarkPid(record.pid) : existing.pid
    const remark = hasRemark ? normalizeRemarkText(record.remark) : existing.remark
    // 无实际变化不更新时间戳，避免无意义的拉取版本/状态抖动。
    if (pid === existing.pid && remark === existing.remark) return { remark: this.toRemark(existing) }
    if (pid !== existing.pid && this.repo.findByPid(pid, id)) {
      throw new HttpError(409, '该 PID 的设备备注已存在')
    }
    try {
      this.repo.update(id, { pid, remark, updatedAt: new Date().toISOString() })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new HttpError(409, '该 PID 的设备备注已存在')
      throw error
    }
    return { remark: this.toRemark(this.requireRemark(id)) }
  }

  remove(idParam: unknown): { id: number } {
    const id = requireId(idParam, '设备备注 ID')
    if (!this.repo.delete(id)) throw new HttpError(404, '设备备注不存在')
    return { id }
  }

  // ---------------------------------------------------------------- 设备端拉取

  /** 校验 Bearer 令牌并返回全量备注；未启用 503，缺失/无效 401。 */
  pull(authorization: string | undefined): DeviceRemarksPullData {
    if (!this.pullTokenDigest) throw new HttpError(503, '设备备注拉取未启用')
    const token = extractBearerToken(authorization)
    if (!token) throw new HttpError(401, '拉取令牌缺失或无效')
    const provided = digestToken(token)
    if (provided.length !== this.pullTokenDigest.length || !timingSafeEqual(provided, this.pullTokenDigest)) {
      throw new HttpError(401, '拉取令牌缺失或无效')
    }
    const items = this.repo.listAllForPull().map((row) => ({
      pid: row.pid,
      remark: row.remark,
      updatedAt: row.updated_at,
    }))
    const version = createHash('sha256')
      .update(JSON.stringify(items.map((item) => [item.pid, item.remark])))
      .digest('hex')
    return { version, items }
  }

  // ---------------------------------------------------------------- 内部

  private requireRemark(id: number): DeviceRemarkRow {
    const row = this.repo.getById(id)
    if (!row) throw new HttpError(404, '设备备注不存在')
    return row
  }

  private toRemark(row: DeviceRemarkRow): DeviceRemark {
    return {
      id: Number(row.id),
      pid: row.pid,
      remark: row.remark,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}

export type { DeviceRemarkInsert, DeviceRemarkUpdate }
