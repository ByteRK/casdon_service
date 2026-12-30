import type { Database } from '../../../db/database.js'

export interface SourceRow {
  id: number
  supplier_name: string
  name: string
  enabled: number
  token_hash: string
  token_prefix: string
  created_at: string
  updated_at: string
}

export interface ArchiveRow {
  id: number
  source_id: number
  file_name: string
  sha256: string
  bytes: number
  row_count: number
  stored_at: string
}

export interface SnapshotRow {
  id: number
  source_id: number
  snapshot_id: string
  sha256: string
  main_bytes: number
  generated_at: string
  received_at: string
  app_version: string
  schema_version: number
  upload_interval_minutes: number
  manifest_json: string
  archive_set_json: string
  summary_json: string
}

export interface SnapshotJoinRow extends SnapshotRow {
  supplier_name: string
  source_name: string
}

export interface InsertSnapshotInput {
  sourceId: number
  snapshotId: string
  sha256: string
  mainBytes: number
  generatedAt: string
  receivedAt: string
  appVersion: string
  schemaVersion: number
  uploadIntervalMinutes: number
  manifestJson: string
  archiveSetJson: string
  summaryJson: string
}

const SOURCE_COLUMNS = 'id, supplier_name, name, enabled, token_hash, token_prefix, created_at, updated_at'

const ARCHIVE_COLUMNS = 'id, source_id, file_name, sha256, bytes, row_count, stored_at'

const SNAPSHOT_COLUMNS =
  'id, source_id, snapshot_id, sha256, main_bytes, generated_at, received_at, app_version, schema_version, upload_interval_minutes, manifest_json, archive_set_json, summary_json'

const SNAPSHOT_JOIN_COLUMNS = `
  s.id, s.source_id, s.snapshot_id, s.sha256, s.main_bytes, s.generated_at, s.received_at,
  s.app_version, s.schema_version, s.upload_interval_minutes, s.manifest_json, s.archive_set_json,
  s.summary_json, src.supplier_name AS supplier_name, src.name AS source_name
`

const SNAPSHOT_JOIN_FROM = `
  FROM auth_data_snapshots s
  JOIN auth_data_sources src ON src.id = s.source_id
`

/** auth-data 模块的全部 SQL；时间字段为 UTC ISO 8601 字符串。 */
export class AuthDataRepository {
  constructor(private readonly database: Database) {}

  listSources(): SourceRow[] {
    return this.database.raw
      .prepare(
        `SELECT ${SOURCE_COLUMNS} FROM auth_data_sources
         ORDER BY supplier_name COLLATE NOCASE ASC, name COLLATE NOCASE ASC, id ASC`,
      )
      .all() as unknown as SourceRow[]
  }

  getSource(id: number): SourceRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${SOURCE_COLUMNS} FROM auth_data_sources WHERE id = ?`)
      .get(id) as unknown as SourceRow | undefined
  }

  getSourceByTokenHash(tokenHash: string): SourceRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${SOURCE_COLUMNS} FROM auth_data_sources WHERE token_hash = ?`)
      .get(tokenHash) as unknown as SourceRow | undefined
  }

  findSourceByName(supplierName: string, name: string, excludeId?: number): SourceRow | undefined {
    if (excludeId !== undefined) {
      return this.database.raw
        .prepare(
          `SELECT ${SOURCE_COLUMNS} FROM auth_data_sources
           WHERE supplier_name = ? COLLATE NOCASE AND name = ? COLLATE NOCASE AND id <> ?
           LIMIT 1`,
        )
        .get(supplierName, name, excludeId) as unknown as SourceRow | undefined
    }
    return this.database.raw
      .prepare(
        `SELECT ${SOURCE_COLUMNS} FROM auth_data_sources
         WHERE supplier_name = ? COLLATE NOCASE AND name = ? COLLATE NOCASE
         LIMIT 1`,
      )
      .get(supplierName, name) as unknown as SourceRow | undefined
  }

  insertSource(input: {
    supplierName: string
    name: string
    enabled: boolean
    tokenHash: string
    tokenPrefix: string
    createdAt: string
    updatedAt: string
  }): number {
    const result = this.database.raw
      .prepare(
        `INSERT INTO auth_data_sources (supplier_name, name, enabled, token_hash, token_prefix, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.supplierName,
        input.name,
        input.enabled ? 1 : 0,
        input.tokenHash,
        input.tokenPrefix,
        input.createdAt,
        input.updatedAt,
      )
    return Number(result.lastInsertRowid)
  }

  updateSource(id: number, input: { supplierName: string; name: string; enabled: boolean; updatedAt: string }): void {
    this.database.raw
      .prepare(
        `UPDATE auth_data_sources
         SET supplier_name = ?, name = ?, enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(input.supplierName, input.name, input.enabled ? 1 : 0, input.updatedAt, id)
  }

  updateSourceToken(id: number, tokenHash: string, tokenPrefix: string, updatedAt: string): void {
    this.database.raw
      .prepare('UPDATE auth_data_sources SET token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?')
      .run(tokenHash, tokenPrefix, updatedAt, id)
  }

  getArchiveBySha(sourceId: number, sha256: string): ArchiveRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${ARCHIVE_COLUMNS} FROM auth_data_archives WHERE source_id = ? AND sha256 = ?`)
      .get(sourceId, sha256) as unknown as ArchiveRow | undefined
  }

  insertArchive(input: {
    sourceId: number
    fileName: string
    sha256: string
    bytes: number
    rows: number
    storedAt: string
  }): number {
    const result = this.database.raw
      .prepare(
        `INSERT INTO auth_data_archives (source_id, file_name, sha256, bytes, row_count, stored_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(input.sourceId, input.fileName, input.sha256, input.bytes, input.rows, input.storedAt)
    return Number(result.lastInsertRowid)
  }

  countSnapshots(sourceId?: number | null): number {
    const row =
      sourceId === undefined || sourceId === null
        ? (this.database.raw.prepare('SELECT COUNT(*) AS n FROM auth_data_snapshots').get() as unknown as { n: number })
        : (this.database.raw
            .prepare('SELECT COUNT(*) AS n FROM auth_data_snapshots WHERE source_id = ?')
            .get(sourceId) as unknown as { n: number })
    return Number(row.n)
  }

  countSnapshotsBySource(sourceId: number): number {
    return this.countSnapshots(sourceId)
  }

  getLatestSnapshotBySource(sourceId: number): SnapshotJoinRow | undefined {
    return this.database.raw
      .prepare(
        `SELECT ${SNAPSHOT_JOIN_COLUMNS} ${SNAPSHOT_JOIN_FROM}
         WHERE s.source_id = ?
         ORDER BY s.received_at DESC, s.id DESC
         LIMIT 1`,
      )
      .get(sourceId) as unknown as SnapshotJoinRow | undefined
  }

  getSnapshotById(id: number): SnapshotJoinRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${SNAPSHOT_JOIN_COLUMNS} ${SNAPSHOT_JOIN_FROM} WHERE s.id = ?`)
      .get(id) as unknown as SnapshotJoinRow | undefined
  }

  getSnapshotBySourceAndSnapshotId(sourceId: number, snapshotId: string): SnapshotJoinRow | undefined {
    return this.database.raw
      .prepare(
        `SELECT ${SNAPSHOT_JOIN_COLUMNS} ${SNAPSHOT_JOIN_FROM}
         WHERE s.source_id = ? AND s.snapshot_id = ?
         LIMIT 1`,
      )
      .get(sourceId, snapshotId) as unknown as SnapshotJoinRow | undefined
  }

  listSnapshots(options: { sourceId?: number | null; limit: number; offset: number }): SnapshotJoinRow[] {
    if (options.sourceId !== undefined && options.sourceId !== null) {
      return this.database.raw
        .prepare(
          `SELECT ${SNAPSHOT_JOIN_COLUMNS} ${SNAPSHOT_JOIN_FROM}
           WHERE s.source_id = ?
           ORDER BY s.received_at DESC, s.id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(options.sourceId, options.limit, options.offset) as unknown as SnapshotJoinRow[]
    }
    return this.database.raw
      .prepare(
        `SELECT ${SNAPSHOT_JOIN_COLUMNS} ${SNAPSHOT_JOIN_FROM}
         ORDER BY s.received_at DESC, s.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(options.limit, options.offset) as unknown as SnapshotJoinRow[]
  }

  insertSnapshot(input: InsertSnapshotInput): number {
    const result = this.database.raw
      .prepare(
        `INSERT INTO auth_data_snapshots (
           source_id, snapshot_id, sha256, main_bytes, generated_at, received_at, app_version,
           schema_version, upload_interval_minutes, manifest_json, archive_set_json, summary_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.sourceId,
        input.snapshotId,
        input.sha256,
        input.mainBytes,
        input.generatedAt,
        input.receivedAt,
        input.appVersion,
        input.schemaVersion,
        input.uploadIntervalMinutes,
        input.manifestJson,
        input.archiveSetJson,
        input.summaryJson,
      )
    return Number(result.lastInsertRowid)
  }
}
