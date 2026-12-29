import { DatabaseSync } from 'node:sqlite'

/**
 * 轻量的 SQLite 封装：单文件、WAL、单实例假设（与授权码平台一致）。
 * 结构迁移由 buildApp 调用 runModuleMigrations 执行，模块自带迁移清单。
 */
export class Database {
  readonly raw: DatabaseSync

  constructor(readonly filePath: string) {
    this.raw = new DatabaseSync(filePath)
    this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=30000;')
  }

  transaction<T>(work: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.raw.exec('COMMIT')
      return result
    } catch (error) {
      this.raw.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    this.raw.close()
  }
}
