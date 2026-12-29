import type { Database } from '../../../db/database.js'

export interface DraftRow {
  config_version: number
  document_json: string
  updated_at: string
  updated_by: string
}

export interface ReleaseRow {
  config_version: number
  envelope_json: string
  payload_json: string
  payload_sha256: string
  key_id: string
  note: string
  profile_count: number
  created_at: string
  created_by: string
}

const RELEASE_COLUMNS =
  'config_version, envelope_json, payload_json, payload_sha256, key_id, note, profile_count, created_at, created_by'

export class ProfilesRepository {
  constructor(private readonly database: Database) {}

  getDraft(): DraftRow | undefined {
    return this.database.raw
      .prepare('SELECT config_version, document_json, updated_at, updated_by FROM profile_drafts WHERE id = 1')
      .get() as unknown as DraftRow | undefined
  }

  upsertDraft(configVersion: number, documentJson: string, updatedAt: string, updatedBy: string): void {
    this.database.raw
      .prepare(
        `INSERT INTO profile_drafts (id, config_version, document_json, updated_at, updated_by)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           config_version = excluded.config_version,
           document_json = excluded.document_json,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`,
      )
      .run(configVersion, documentJson, updatedAt, updatedBy)
  }

  getLatestRelease(): ReleaseRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${RELEASE_COLUMNS} FROM profile_releases ORDER BY config_version DESC LIMIT 1`)
      .get() as unknown as ReleaseRow | undefined
  }

  getRelease(configVersion: number): ReleaseRow | undefined {
    return this.database.raw
      .prepare(`SELECT ${RELEASE_COLUMNS} FROM profile_releases WHERE config_version = ?`)
      .get(configVersion) as unknown as ReleaseRow | undefined
  }

  listReleases(): ReleaseRow[] {
    return this.database.raw
      .prepare(`SELECT ${RELEASE_COLUMNS} FROM profile_releases ORDER BY config_version DESC`)
      .all() as unknown as ReleaseRow[]
  }

  maxReleaseVersion(): number {
    const row = this.database.raw
      .prepare('SELECT COALESCE(MAX(config_version), 0) AS version FROM profile_releases')
      .get() as unknown as { version: number }
    return Number(row.version)
  }

  insertRelease(row: ReleaseRow): void {
    this.database.raw
      .prepare(
        `INSERT INTO profile_releases (${RELEASE_COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.config_version,
        row.envelope_json,
        row.payload_json,
        row.payload_sha256,
        row.key_id,
        row.note,
        row.profile_count,
        row.created_at,
        row.created_by,
      )
  }
}
