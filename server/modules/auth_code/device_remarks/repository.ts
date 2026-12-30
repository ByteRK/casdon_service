import type { Database } from '../../../db/database.js'

export interface DeviceRemarkRow {
  id: number
  pid: string
  remark: string
  created_at: string
  updated_at: string
}

export interface DeviceRemarkInsert {
  pid: string
  remark: string
  createdAt: string
  updatedAt: string
}

export interface DeviceRemarkUpdate {
  pid: string
  remark: string
  updatedAt: string
}

const COLUMNS = 'id, pid, remark, created_at, updated_at'

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/** device-remarks 模块的全部 SQL；时间字段为 UTC ISO 8601 字符串。 */
export class DeviceRemarksRepository {
  constructor(private readonly database: Database) {}

  count(search: string): number {
    const where = search ? "WHERE pid LIKE ? ESCAPE '\\' OR remark LIKE ? ESCAPE '\\'" : ''
    const params = search ? [`%${escapeLike(search)}%`, `%${escapeLike(search)}%`] : []
    return Number(
      (this.database.raw.prepare(`SELECT COUNT(*) total FROM device_remarks ${where}`).get(...params) as { total: number })
        .total,
    )
  }

  list(search: string, limit: number, offset: number): DeviceRemarkRow[] {
    const where = search ? "WHERE pid LIKE ? ESCAPE '\\' OR remark LIKE ? ESCAPE '\\'" : ''
    const params = search ? [`%${escapeLike(search)}%`, `%${escapeLike(search)}%`] : []
    return this.database.raw
      .prepare(
        `SELECT ${COLUMNS} FROM device_remarks ${where}
         ORDER BY pid COLLATE NOCASE ASC, pid ASC, id ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as DeviceRemarkRow[]
  }

  listAllForPull(): DeviceRemarkRow[] {
    return this.database.raw
      .prepare(
        `SELECT ${COLUMNS} FROM device_remarks
         ORDER BY pid COLLATE NOCASE ASC, pid ASC, id ASC`,
      )
      .all() as unknown as DeviceRemarkRow[]
  }

  getById(id: number): DeviceRemarkRow | undefined {
    return this.database.raw.prepare(`SELECT ${COLUMNS} FROM device_remarks WHERE id = ?`).get(id) as
      | DeviceRemarkRow
      | undefined
  }

  findByPid(pid: string, excludeId?: number): DeviceRemarkRow | undefined {
    if (excludeId !== undefined) {
      return this.database.raw
        .prepare(`SELECT ${COLUMNS} FROM device_remarks WHERE pid = ? AND id <> ? LIMIT 1`)
        .get(pid, excludeId) as DeviceRemarkRow | undefined
    }
    return this.database.raw.prepare(`SELECT ${COLUMNS} FROM device_remarks WHERE pid = ? LIMIT 1`).get(pid) as
      | DeviceRemarkRow
      | undefined
  }

  insert(input: DeviceRemarkInsert): number {
    const result = this.database.raw
      .prepare('INSERT INTO device_remarks(pid, remark, created_at, updated_at) VALUES(?, ?, ?, ?)')
      .run(input.pid, input.remark, input.createdAt, input.updatedAt)
    return Number(result.lastInsertRowid)
  }

  update(id: number, input: DeviceRemarkUpdate): void {
    this.database.raw
      .prepare('UPDATE device_remarks SET pid = ?, remark = ?, updated_at = ? WHERE id = ?')
      .run(input.pid, input.remark, input.updatedAt, id)
  }

  delete(id: number): boolean {
    return this.database.raw.prepare('DELETE FROM device_remarks WHERE id = ?').run(id).changes === 1
  }
}
