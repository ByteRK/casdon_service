import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ModuleMigration } from '../core/module.js'
import { utcTimestamp } from '../domain/time.js'
import type { Database } from './database.js'

export interface MigrationSource {
  id: string
  migrations?: ModuleMigration[]
}

export interface MigrationOutcome {
  applied: string[]
  backupPath: string | null
}

interface LedgerRow {
  module: string
  version: number
  name: string
  checksum: string
}

function migrationChecksum(moduleId: string, migration: ModuleMigration): string {
  return createHash('sha256').update(`${moduleId}:${migration.version}:${migration.name}:${migration.sql}`).digest('hex')
}

/**
 * 模块化迁移台账：`(module, version)` 唯一，各模块独立递增版本号，互不抢占。
 * 已应用的迁移不可修改（checksum 校验）；未知/超前版本拒绝启动；有 pending 时先用 VACUUM INTO 备份。
 */
export function runModuleMigrations(
  database: Database,
  modules: MigrationSource[],
  options: { dataDir?: string } = {},
): MigrationOutcome {
  const raw = database.raw
  raw.exec(`
    CREATE TABLE IF NOT EXISTS module_migrations (
      module TEXT NOT NULL,
      version INTEGER NOT NULL,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (module, version)
    );
  `)

  const appliedRows = raw
    .prepare('SELECT module, version, name, checksum FROM module_migrations ORDER BY module, version')
    .all() as unknown as LedgerRow[]

  const known = new Map<string, { source: MigrationSource; migration: ModuleMigration; checksum: string }>()
  for (const source of modules) {
    const seenVersions = new Set<number>()
    for (const migration of source.migrations ?? []) {
      if (!Number.isInteger(migration.version) || migration.version < 1) {
        throw new Error(`模块 ${source.id} 的迁移版本必须是正整数`)
      }
      if (seenVersions.has(migration.version)) {
        throw new Error(`模块 ${source.id} 的迁移版本 v${migration.version} 重复`)
      }
      seenVersions.add(migration.version)
      known.set(`${source.id}:${migration.version}`, {
        source,
        migration,
        checksum: migrationChecksum(source.id, migration),
      })
    }
  }

  const appliedKeys = new Set<string>()
  for (const row of appliedRows) {
    const key = `${row.module}:${row.version}`
    appliedKeys.add(key)
    const entry = known.get(key)
    if (!entry) {
      throw new Error(`数据库包含未知的模块迁移：${row.module} v${row.version}（当前程序不支持，可能使用了更旧/更新的程序）`)
    }
    if (entry.checksum !== row.checksum) {
      throw new Error(`模块 ${row.module} 的迁移 v${row.version}（${row.name}）已被修改，拒绝启动；请只新增迁移版本`)
    }
  }

  const pending: { moduleId: string; migration: ModuleMigration; checksum: string }[] = []
  for (const source of modules) {
    for (const migration of source.migrations ?? []) {
      if (!appliedKeys.has(`${source.id}:${migration.version}`)) {
        pending.push({ moduleId: source.id, migration, checksum: migrationChecksum(source.id, migration) })
      }
    }
  }
  if (!pending.length) return { applied: [], backupPath: null }

  let backupPath: string | null = null
  if (options.dataDir && database.filePath !== ':memory:') {
    const backupDir = join(options.dataDir, 'backups')
    mkdirSync(backupDir, { recursive: true })
    const stamp = utcTimestamp().replace(/[-: ]/g, '')
    let candidate = join(backupDir, `pre-migration-${stamp}.db`)
    let suffix = 1
    while (existsSync(candidate)) candidate = join(backupDir, `pre-migration-${stamp}-${suffix++}.db`)
    raw.exec(`VACUUM INTO '${candidate.replace(/'/g, "''")}'`)
    backupPath = candidate
  }

  const applied: string[] = []
  for (const item of pending) {
    raw.exec('BEGIN IMMEDIATE')
    try {
      raw.exec(item.migration.sql)
      raw
        .prepare('INSERT INTO module_migrations (module, version, name, checksum, applied_at) VALUES (?, ?, ?, ?, ?)')
        .run(item.moduleId, item.migration.version, item.migration.name, item.checksum, utcTimestamp())
      raw.exec('COMMIT')
      applied.push(`${item.moduleId} v${item.migration.version}`)
    } catch (error) {
      raw.exec('ROLLBACK')
      throw new Error(
        `模块 ${item.moduleId} 的迁移 v${item.migration.version}（${item.migration.name}）失败：${(error as Error).message}。本次迁移已回滚` +
          (backupPath ? `；迁移前备份：${backupPath}` : ''),
      )
    }
  }
  return { applied, backupPath }
}
