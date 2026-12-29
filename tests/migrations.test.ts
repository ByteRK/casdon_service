import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Database } from '../server/db/database.js'
import { runModuleMigrations } from '../server/db/migrations.js'

describe('module migrations', () => {
  it('keeps independent version numbers per module and is idempotent', () => {
    const db = new Database(':memory:')
    try {
      const modules = [
        { id: 'alpha', migrations: [{ version: 1, name: 'a', sql: 'CREATE TABLE alpha_items (id INTEGER)' }] },
        { id: 'beta', migrations: [{ version: 1, name: 'b', sql: 'CREATE TABLE beta_items (id INTEGER)' }] },
      ]
      const first = runModuleMigrations(db, modules)
      expect(first.applied).toEqual(['alpha v1', 'beta v1'])
      const second = runModuleMigrations(db, modules)
      expect(second).toEqual({ applied: [], backupPath: null })
      const rows = db.raw.prepare('SELECT module, version, name FROM module_migrations ORDER BY module').all() as Array<{
        module: string
        version: number
      }>
      expect(rows).toEqual([
        { module: 'alpha', version: 1, name: 'a' },
        { module: 'beta', version: 1, name: 'b' },
      ])
    } finally {
      db.close()
    }
  })

  it('rolls back a failing migration and leaves it pending for retry', () => {
    const db = new Database(':memory:')
    try {
      const broken = [
        {
          id: 'alpha',
          migrations: [
            { version: 1, name: 'ok', sql: 'CREATE TABLE alpha_ok (id INTEGER)' },
            { version: 2, name: 'broken', sql: 'CREATE TABLE alpha_second (id INTEGER); THIS IS NOT SQL;' },
          ],
        },
      ]
      expect(() => runModuleMigrations(db, broken)).toThrow(/alpha 的迁移 v2/)
      const applied = db.raw.prepare('SELECT module, version FROM module_migrations ORDER BY version').all() as unknown as Array<{
        module: string
        version: number
      }>
      expect(applied).toEqual([{ module: 'alpha', version: 1 }])
      const tables = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'alpha_second'").all()
      expect(tables).toEqual([])

      const fixed = [
        {
          id: 'alpha',
          migrations: [
            { version: 1, name: 'ok', sql: 'CREATE TABLE alpha_ok (id INTEGER)' },
            { version: 2, name: 'broken', sql: 'CREATE TABLE alpha_second (id INTEGER);' },
          ],
        },
      ]
      const outcome = runModuleMigrations(db, fixed)
      expect(outcome.applied).toEqual(['alpha v2'])
    } finally {
      db.close()
    }
  })

  it('refuses to start when an applied migration was modified or is unknown', () => {
    const db = new Database(':memory:')
    try {
      const modules = [{ id: 'alpha', migrations: [{ version: 1, name: 'a', sql: 'CREATE TABLE alpha_items (id INTEGER)' }] }]
      runModuleMigrations(db, modules)
      expect(() =>
        runModuleMigrations(db, [
          { id: 'alpha', migrations: [{ version: 1, name: 'a', sql: 'CREATE TABLE alpha_items (id INTEGER, extra TEXT)' }] },
        ]),
      ).toThrow(/已被修改/)

      db.raw.prepare('INSERT INTO module_migrations (module, version, name, checksum, applied_at) VALUES (?, ?, ?, ?, ?)').run(
        'other',
        9,
        'future',
        'x',
        '2026-01-01 00:00:00',
      )
      expect(() => runModuleMigrations(db, modules)).toThrow(/未知的模块迁移/)
    } finally {
      db.close()
    }
  })

  it('backs up the database before applying pending migrations', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casdon-service-migrate-'))
    const dataDir = join(dir, 'data')
    const db = new Database(join(dir, 'test.db'))
    try {
      runModuleMigrations(db, [{ id: 'alpha', migrations: [{ version: 1, name: 'a', sql: 'CREATE TABLE alpha_items (id INTEGER)' }] }], {
        dataDir,
      })
      const outcome = runModuleMigrations(
        db,
        [
          {
            id: 'alpha',
            migrations: [
              { version: 1, name: 'a', sql: 'CREATE TABLE alpha_items (id INTEGER)' },
              { version: 2, name: 'b', sql: 'ALTER TABLE alpha_items ADD COLUMN note TEXT' },
            ],
          },
        ],
        { dataDir },
      )
      expect(outcome.applied).toEqual(['alpha v2'])
      expect(outcome.backupPath).toMatch(/pre-migration-.*\.db$/)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
