import { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../../core/errors.js'
import type { AuthDataSummary } from '../../../../shared/auth-data.js'

export interface MainDatabaseInspection {
  schemaVersion: number
  summary: AuthDataSummary
}

export interface ArchiveDatabaseInspection {
  rows: number
}

/** 主库必备核心表；import_batches 属于较新 schema，旧快照可以没有。 */
const MAIN_REQUIRED_TABLES = ['schema_meta', 'auth_codes', 'audit_logs'] as const
const AUTH_CODE_REQUIRED_COLUMNS = ['status', 'pid'] as const

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function quickCheckProblem(db: DatabaseSync): string | null {
  const rows = db.prepare('PRAGMA quick_check').all() as Array<Record<string, unknown>>
  if (!rows.length) return 'quick_check 未返回结果'
  const values = rows.map((row) => String(Object.values(row)[0] ?? ''))
  if (values.length === 1 && values[0] === 'ok') return null
  return values.filter((value) => value !== 'ok').slice(0, 5).join('; ') || 'quick_check 未通过'
}

function listTableNames(db: DatabaseSync): Set<string> {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  return new Set(rows.map((row) => String(row.name).toLowerCase()))
}

function countRows(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as { n: number } | undefined
  return Number(row?.n ?? 0)
}

/**
 * 校验上传/下载的主库快照：quick_check、核心表与字段、schema_meta.schema_version 与清单一致，
 * 并提取管理端展示摘要。所有 SQLite 都只读打开，不修改上传文件。
 */
export function inspectMainDatabase(path: string, expectedSchemaVersion: number): MainDatabaseInspection {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(path, { readOnly: true })

    const integrityProblem = quickCheckProblem(db)
    if (integrityProblem) throw new HttpError(400, '主库 quick_check 未通过', [integrityProblem])

    const tables = listTableNames(db)
    const missingTables = MAIN_REQUIRED_TABLES.filter((table) => !tables.has(table))
    if (missingTables.length) {
      throw new HttpError(400, '主库缺少核心表', missingTables.map((table) => `缺少表 ${table}`))
    }

    const columns = new Set(
      (db.prepare('PRAGMA table_info(auth_codes)').all() as unknown as Array<{ name: string }>).map((column) =>
        String(column.name).toLowerCase(),
      ),
    )
    const missingColumns = AUTH_CODE_REQUIRED_COLUMNS.filter((column) => !columns.has(column))
    if (missingColumns.length) {
      throw new HttpError(400, '主库 auth_codes 缺少必要字段', missingColumns.map((column) => `auth_codes.${column}`))
    }

    let rawVersion: unknown
    try {
      const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get() as
        | { value?: unknown }
        | undefined
      rawVersion = row?.value
    } catch (error) {
      throw new HttpError(400, '主库 schema_meta.schema_version 无法读取', [errorMessage(error)])
    }
    const schemaVersion = Number(rawVersion)
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
      throw new HttpError(400, '主库 schema_meta.schema_version 无效')
    }
    if (schemaVersion !== expectedSchemaVersion) {
      throw new HttpError(400, '主库 schema_version 与清单不一致', [
        `清单=${expectedSchemaVersion}，主库=${schemaVersion}`,
      ])
    }

    const summary: AuthDataSummary = {
      totalCodes: countRows(db, 'SELECT COUNT(*) AS n FROM auth_codes'),
      availableCodes: countRows(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE status = 'available'"),
      assignedCodes: countRows(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE status = 'assigned'"),
      pidCount: countRows(db, 'SELECT COUNT(DISTINCT pid) AS n FROM auth_codes'),
      auditCount: countRows(db, 'SELECT COUNT(*) AS n FROM audit_logs'),
      importBatchCount: tables.has('import_batches')
        ? countRows(db, 'SELECT COUNT(*) AS n FROM import_batches')
        : 0,
    }

    return { schemaVersion, summary }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, '主库校验失败', [errorMessage(error)])
  } finally {
    try {
      db?.close()
    } catch {
      /* 已关闭/打开失败时忽略 */
    }
  }
}

/** 校验归档库：quick_check、存在 audit_logs 表，并返回 audit_logs 行数。 */
export function inspectArchiveDatabase(path: string): ArchiveDatabaseInspection {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(path, { readOnly: true })

    const integrityProblem = quickCheckProblem(db)
    if (integrityProblem) throw new HttpError(400, '归档 quick_check 未通过', [integrityProblem])

    const tables = listTableNames(db)
    if (!tables.has('audit_logs')) throw new HttpError(400, '归档缺少 audit_logs 表')

    return { rows: countRows(db, 'SELECT COUNT(*) AS n FROM audit_logs') }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, '归档校验失败', [errorMessage(error)])
  } finally {
    try {
      db?.close()
    } catch {
      /* 忽略关闭错误 */
    }
  }
}
