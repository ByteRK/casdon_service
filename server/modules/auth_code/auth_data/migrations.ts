import type { ModuleMigration } from '../../../core/module.js'

/**
 * auth-data 模块迁移版本链；已应用版本不可修改，只能追加新版本（v2、v3…）。
 * 文件资产（归档、快照主库）存放在 `<dataDir>/auth-data/` 下，不进入主库。
 * 时间字段统一存 UTC ISO 8601 字符串。
 */
export const authDataMigrations: ModuleMigration[] = [
  {
    version: 1,
    name: 'auth data sources archives snapshots',
    sql: `
      CREATE TABLE auth_data_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_name TEXT NOT NULL,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        token_hash TEXT NOT NULL UNIQUE,
        token_prefix TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX idx_auth_data_sources_name
        ON auth_data_sources(supplier_name COLLATE NOCASE, name COLLATE NOCASE);

      CREATE TABLE auth_data_archives (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id INTEGER NOT NULL REFERENCES auth_data_sources(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        row_count INTEGER NOT NULL,
        stored_at TEXT NOT NULL,
        UNIQUE (source_id, sha256)
      );
      CREATE INDEX idx_auth_data_archives_source ON auth_data_archives(source_id);

      CREATE TABLE auth_data_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id INTEGER NOT NULL REFERENCES auth_data_sources(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        main_bytes INTEGER NOT NULL,
        generated_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        app_version TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        upload_interval_minutes INTEGER NOT NULL,
        manifest_json TEXT NOT NULL,
        archive_set_json TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        UNIQUE (source_id, snapshot_id)
      );
      CREATE INDEX idx_auth_data_snapshots_source_received
        ON auth_data_snapshots(source_id, received_at DESC, id DESC);
      CREATE INDEX idx_auth_data_snapshots_received
        ON auth_data_snapshots(received_at DESC, id DESC);
    `,
  },
]
