import type { ModuleMigration } from '../../../core/module.js'

/** profiles 模块的迁移版本链；已应用版本不可修改，只能追加新版本（v2、v3…）。 */
export const profilesMigrations: ModuleMigration[] = [
  {
    version: 1,
    name: 'profile drafts and signed releases',
    sql: `
      CREATE TABLE profile_drafts (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config_version INTEGER NOT NULL,
        document_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL
      );
      CREATE TABLE profile_releases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        config_version INTEGER NOT NULL UNIQUE,
        envelope_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        key_id TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        profile_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL
      );
      CREATE INDEX idx_profile_releases_created_at ON profile_releases(created_at);
    `,
  },
]
