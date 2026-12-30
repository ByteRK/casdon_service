import type { ModuleMigration } from '../../../core/module.js'

/**
 * device-remarks 模块迁移；已应用版本不可修改，只能追加新版本。
 * 时间字段统一存 UTC ISO 8601 字符串。
 */
export const deviceRemarksMigrations: ModuleMigration[] = [
  {
    version: 1,
    name: 'device remarks',
    sql: `
      CREATE TABLE device_remarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pid TEXT NOT NULL UNIQUE,
        remark TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_device_remarks_pid_nocase
        ON device_remarks(pid COLLATE NOCASE, pid);
    `,
  },
]
