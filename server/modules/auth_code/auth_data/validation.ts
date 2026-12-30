import { createHash } from 'node:crypto'
import { HttpError } from '../../../core/errors.js'
import {
  AUTH_DATA_ARCHIVE_FILE_REGEX,
  AUTH_DATA_FORMAT_VERSION,
  AUTH_DATA_MANIFEST_FORMAT,
  type AuthDataArchiveEntry,
  type AuthDataManifest,
} from '../../../../shared/auth-data.js'

export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
const SHA256_HEX_ANY_CASE_PATTERN = /^[0-9a-fA-F]{64}$/
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const UTC_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const MAX_ARCHIVE_ENTRIES = 1000
const MAX_SOURCE_NAME_LENGTH = 100
const MAX_APP_VERSION_LENGTH = 100

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function requireObject(value: unknown, message: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw new HttpError(400, message)
  return value
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

/** 严格解析 UTC ISO 8601 时间（如 2026-12-30T05:35:00.000Z），返回规范化的 `.sssZ` 形式。 */
export function normalizeUtcIso(value: unknown): string | null {
  if (typeof value !== 'string' || !UTC_ISO_PATTERN.test(value)) return null
  const millis = Date.parse(value)
  if (!Number.isFinite(millis)) return null
  const iso = new Date(millis).toISOString()
  // 拒绝 2026-02-31 这类被 Date 自动进位的非法日期。
  if (iso.slice(0, 19) !== value.slice(0, 19)) return null
  return iso
}

export function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function normalizeArchiveShaHeader(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return SHA256_HEX_ANY_CASE_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null
}

export function isValidArchiveName(value: unknown): value is string {
  return typeof value === 'string' && AUTH_DATA_ARCHIVE_FILE_REGEX.test(value)
}

export function parseContentLength(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function normalizeSourceName(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new HttpError(400, `${label}必须为字符串`)
  const trimmed = value.trim()
  if (!trimmed) throw new HttpError(400, `${label}不能为空`)
  if (trimmed.length > MAX_SOURCE_NAME_LENGTH) throw new HttpError(400, `${label}长度不能超过 ${MAX_SOURCE_NAME_LENGTH} 个字符`)
  return trimmed
}

/**
 * 校验并规范化 manifest.json。字段固定为契约所列集合，未知字段忽略；任何不合法都抛出 400。
 * 返回的对象字段顺序稳定，可用于幂等比较（同一 snapshotId 重试）。
 */
export function parseManifestText(text: string): AuthDataManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'manifest.json 不是有效的 JSON')
  }
  if (!isPlainObject(parsed)) throw new HttpError(400, 'manifest.json 必须是 JSON 对象')
  return validateManifest(parsed)
}

export function validateManifest(input: Record<string, unknown>): AuthDataManifest {
  const errors: string[] = []

  if (input.format !== AUTH_DATA_MANIFEST_FORMAT) errors.push(`format 必须为 ${AUTH_DATA_MANIFEST_FORMAT}`)
  if (input.formatVersion !== AUTH_DATA_FORMAT_VERSION) {
    errors.push(`不支持的 formatVersion（仅支持 ${AUTH_DATA_FORMAT_VERSION}）`)
  }

  let snapshotId = ''
  if (typeof input.snapshotId !== 'string' || !UUID_V4_PATTERN.test(input.snapshotId)) {
    errors.push('snapshotId 必须是 UUID v4')
  } else {
    snapshotId = input.snapshotId.toLowerCase()
  }

  let generatedAt = ''
  const normalizedGeneratedAt = normalizeUtcIso(input.generatedAt)
  if (!normalizedGeneratedAt) {
    errors.push('generatedAt 必须是 UTC ISO 8601 时间（如 2026-12-30T05:35:00.000Z）')
  } else {
    generatedAt = normalizedGeneratedAt
  }

  let appVersion = ''
  if (typeof input.appVersion !== 'string' || !input.appVersion.trim()) {
    errors.push('appVersion 必须是非空字符串')
  } else if (input.appVersion.trim().length > MAX_APP_VERSION_LENGTH) {
    errors.push(`appVersion 长度不能超过 ${MAX_APP_VERSION_LENGTH} 个字符`)
  } else {
    appVersion = input.appVersion.trim()
  }

  let schemaVersion = 0
  if (!Number.isSafeInteger(input.schemaVersion) || (input.schemaVersion as number) < 1) {
    errors.push('schemaVersion 必须是正整数')
  } else {
    schemaVersion = input.schemaVersion as number
  }

  let uploadIntervalMinutes = 0
  if (
    !Number.isSafeInteger(input.uploadIntervalMinutes) ||
    (input.uploadIntervalMinutes as number) < 1 ||
    (input.uploadIntervalMinutes as number) > 1440
  ) {
    errors.push('uploadIntervalMinutes 必须是 1-1440 的整数')
  } else {
    uploadIntervalMinutes = input.uploadIntervalMinutes as number
  }

  let mainDatabase: AuthDataManifest['mainDatabase'] | null = null
  if (!isPlainObject(input.mainDatabase)) {
    errors.push('mainDatabase 必须是对象')
  } else {
    const main = input.mainDatabase
    let mainValid = true
    if (main.fileName !== 'main.db') {
      errors.push('mainDatabase.fileName 必须为 main.db')
      mainValid = false
    }
    if (!Number.isSafeInteger(main.bytes) || (main.bytes as number) < 0) {
      errors.push('mainDatabase.bytes 必须是非负整数')
      mainValid = false
    }
    if (typeof main.sha256 !== 'string' || !SHA256_HEX_PATTERN.test(main.sha256)) {
      errors.push('mainDatabase.sha256 必须是 64 位小写十六进制')
      mainValid = false
    }
    if (mainValid) {
      mainDatabase = {
        fileName: 'main.db',
        bytes: main.bytes as number,
        sha256: main.sha256 as string,
      }
    }
  }

  let archiveSet: AuthDataArchiveEntry[] = []
  if (!Array.isArray(input.archiveSet)) {
    errors.push('archiveSet 必须是数组')
  } else {
    if (input.archiveSet.length > MAX_ARCHIVE_ENTRIES) {
      errors.push(`archiveSet 条目不能超过 ${MAX_ARCHIVE_ENTRIES} 个`)
    }
    const files = new Set<string>()
    const hashes = new Set<string>()
    const limit = Math.min(input.archiveSet.length, MAX_ARCHIVE_ENTRIES)
    for (let index = 0; index < limit; index += 1) {
      const item: unknown = input.archiveSet[index]
      const prefix = `archiveSet[${index}]`
      if (!isPlainObject(item)) {
        errors.push(`${prefix} 必须是对象`)
        continue
      }
      const itemErrors: string[] = []
      if (!isValidArchiveName(item.file)) itemErrors.push(`${prefix}.file 必须匹配 audit-YYYY-MM.db`)
      if (typeof item.sha256 !== 'string' || !SHA256_HEX_PATTERN.test(item.sha256)) {
        itemErrors.push(`${prefix}.sha256 必须是 64 位小写十六进制`)
      }
      if (!Number.isSafeInteger(item.bytes) || (item.bytes as number) < 0) {
        itemErrors.push(`${prefix}.bytes 必须是非负整数`)
      }
      if (!Number.isSafeInteger(item.rows) || (item.rows as number) < 0) {
        itemErrors.push(`${prefix}.rows 必须是非负整数`)
      }
      if (itemErrors.length) {
        errors.push(...itemErrors)
        continue
      }
      const entry: AuthDataArchiveEntry = {
        file: item.file as string,
        sha256: item.sha256 as string,
        bytes: item.bytes as number,
        rows: item.rows as number,
      }
      if (files.has(entry.file)) errors.push(`${prefix}.file 重复：${entry.file}`)
      if (hashes.has(entry.sha256)) errors.push(`${prefix}.sha256 重复：${entry.sha256}`)
      files.add(entry.file)
      hashes.add(entry.sha256)
      archiveSet.push(entry)
    }
  }

  if (errors.length) throw new HttpError(400, 'manifest.json 校验失败', errors)

  return {
    format: AUTH_DATA_MANIFEST_FORMAT,
    formatVersion: AUTH_DATA_FORMAT_VERSION,
    snapshotId,
    generatedAt,
    appVersion,
    schemaVersion,
    uploadIntervalMinutes,
    mainDatabase: mainDatabase as AuthDataManifest['mainDatabase'],
    archiveSet,
  }
}
