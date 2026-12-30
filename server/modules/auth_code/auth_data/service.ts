import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { HttpError } from '../../../core/errors.js'
import type { Database } from '../../../db/database.js'
import {
  type AuthDataArchiveEntry,
  type AuthDataArchiveUploadResult,
  type AuthDataManifest,
  type AuthDataSnapshot,
  type AuthDataSnapshotList,
  type AuthDataSnapshotUploadResult,
  type AuthDataSource,
  type AuthDataSourceStatus,
  type AuthDataSummary,
} from '../../../../shared/auth-data.js'
import { inspectArchiveDatabase, inspectMainDatabase } from './inspect.js'
import { AuthDataRepository, type SnapshotJoinRow, type SourceRow } from './repository.js'
import { extractTar, gunzipFile, receiveRequestBody, sha256File, writeTarGz, type TarGzEntry } from './tar.js'
import {
  isPlainObject,
  isValidArchiveName,
  normalizeArchiveShaHeader,
  normalizeSourceName,
  parseContentLength,
  parseManifestText,
  parsePositiveInt,
  requireObject,
  sha256Hex,
} from './validation.js'

export const DEFAULT_AUTH_DATA_MAX_UPLOAD_BYTES = 512 * 1024 * 1024
export const DEFAULT_AUTH_DATA_MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024
export const MAX_AUTH_DATA_MANIFEST_BYTES = 8 * 1024 * 1024

const TOKEN_RANDOM_BYTES = 32
const TOKEN_PREFIX_LENGTH = 8
const SNAPSHOT_MAX_ENTRIES = 16
const ALLOWED_SNAPSHOT_ENTRIES = new Set(['manifest.json', 'main.db'])

export interface AuthDataServiceOptions {
  maxUploadBytes?: number
  maxExtractedBytes?: number
}

export interface DownloadPackage {
  path: string
  fileName: string
  size: number
  cleanup: () => void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isUniqueConstraintError(error: unknown): boolean {
  return errorMessage(error).includes('UNIQUE constraint failed')
}

function singleHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name]
  return typeof value === 'string' ? value : undefined
}

function generateToken(): { token: string; tokenHash: string; tokenPrefix: string } {
  const token = randomBytes(TOKEN_RANDOM_BYTES).toString('base64url')
  return { token, tokenHash: sha256Hex(token), tokenPrefix: token.slice(0, TOKEN_PREFIX_LENGTH) }
}

function extractBearerToken(authorization: unknown): string | null {
  if (typeof authorization !== 'string') return null
  const match = /^Bearer[ \t]+([A-Za-z0-9_-]+)[ \t]*$/i.exec(authorization.trim())
  return match ? match[1]! : null
}

function requireId(value: unknown, label: string): number {
  const parsed = parsePositiveInt(value)
  if (parsed === null) throw new HttpError(400, `${label}必须是正整数`)
  return parsed
}

function parseOptionalQueryId(value: unknown, label: string): number | null {
  if (value === undefined || value === '') return null
  const parsed = parsePositiveInt(value)
  if (parsed === null) throw new HttpError(400, `${label}必须是正整数`)
  return parsed
}

function parseQueryInteger(value: unknown, label: string, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback
  const parsed = parsePositiveInt(value)
  if (parsed === null || parsed < min || parsed > max) {
    throw new HttpError(400, `${label}必须是 ${min}-${max} 的整数`)
  }
  return parsed
}

/**
 * auth_data 业务逻辑：数据源/令牌、归档与快照接收校验、查询、完整离线包下载。
 *
 * 并发语义：上传先在异步流中落盘到临时目录，之后所有校验、幂等判断与元数据/文件落位
 * 都在同一个同步临界区内完成，避免归档与快照任务交错；内容寻址存储保证重试幂等。
 */
export class AuthDataService {
  private readonly repo: AuthDataRepository
  private readonly rootDir: string
  private readonly tmpDir: string
  private readonly snapshotsDir: string
  private readonly archivesDir: string
  private readonly maxUploadBytes: number
  private readonly maxExtractedBytes: number

  constructor(database: Database, dataDir: string, options: AuthDataServiceOptions = {}) {
    this.repo = new AuthDataRepository(database)
    this.rootDir = join(dataDir, 'auth-data')
    this.tmpDir = join(this.rootDir, 'tmp')
    this.snapshotsDir = join(this.rootDir, 'snapshots')
    this.archivesDir = join(this.rootDir, 'archives')
    this.maxUploadBytes = options.maxUploadBytes ?? DEFAULT_AUTH_DATA_MAX_UPLOAD_BYTES
    this.maxExtractedBytes = options.maxExtractedBytes ?? DEFAULT_AUTH_DATA_MAX_EXTRACTED_BYTES

    mkdirSync(this.snapshotsDir, { recursive: true })
    mkdirSync(this.archivesDir, { recursive: true })
    // 启动时清理上次进程中断遗留的上传/下载临时文件；只触碰 auth-data/tmp。
    rmSync(this.tmpDir, { recursive: true, force: true })
    mkdirSync(this.tmpDir, { recursive: true })
  }

  private archiveFilePath(sourceId: number, sha256: string): string {
    return join(this.archivesDir, String(sourceId), `${sha256}.db`)
  }

  private snapshotFilePath(sourceId: number, snapshotId: string): string {
    return join(this.snapshotsDir, String(sourceId), `${snapshotId}.db`)
  }

  // ---------------------------------------------------------------- 数据源与令牌

  listSources(): AuthDataSource[] {
    const now = Date.now()
    return this.repo.listSources().map((row) => this.toSource(row, now))
  }

  createSource(body: unknown): { source: AuthDataSource; token: string } {
    const record = requireObject(body, '请求体必须是 JSON 对象')
    const supplierName = normalizeSourceName(record.supplierName, '供应商名称')
    const name = normalizeSourceName(record.name, '数据源名称')
    if (this.repo.findSourceByName(supplierName, name)) {
      throw new HttpError(409, '相同供应商下已存在同名数据源')
    }

    const now = new Date().toISOString()
    const credentials = generateToken()
    let id: number
    try {
      id = this.repo.insertSource({
        supplierName,
        name,
        enabled: true,
        tokenHash: credentials.tokenHash,
        tokenPrefix: credentials.tokenPrefix,
        createdAt: now,
        updatedAt: now,
      })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new HttpError(409, '相同供应商下已存在同名数据源')
      throw error
    }
    return { source: this.toSource(this.requireSource(id), Date.now()), token: credentials.token }
  }

  updateSource(idParam: unknown, body: unknown): { source: AuthDataSource } {
    const id = requireId(idParam, '数据源 ID')
    const existing = this.repo.getSource(id)
    if (!existing) throw new HttpError(404, '数据源不存在')
    const record = requireObject(body, '请求体必须是 JSON 对象')

    const hasSupplierName = 'supplierName' in record
    const hasName = 'name' in record
    const hasEnabled = 'enabled' in record
    if (!hasSupplierName && !hasName && !hasEnabled) throw new HttpError(400, '没有需要更新的字段')

    const supplierName = hasSupplierName ? normalizeSourceName(record.supplierName, '供应商名称') : existing.supplier_name
    const name = hasName ? normalizeSourceName(record.name, '数据源名称') : existing.name
    let enabled = Number(existing.enabled) === 1
    if (hasEnabled) {
      if (typeof record.enabled !== 'boolean') throw new HttpError(400, 'enabled 必须为布尔值')
      enabled = record.enabled
    }

    if (this.repo.findSourceByName(supplierName, name, id)) {
      throw new HttpError(409, '相同供应商下已存在同名数据源')
    }
    try {
      this.repo.updateSource(id, { supplierName, name, enabled, updatedAt: new Date().toISOString() })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new HttpError(409, '相同供应商下已存在同名数据源')
      throw error
    }
    return { source: this.toSource(this.requireSource(id), Date.now()) }
  }

  rotateSourceToken(idParam: unknown): { source: AuthDataSource; token: string } {
    const id = requireId(idParam, '数据源 ID')
    if (!this.repo.getSource(id)) throw new HttpError(404, '数据源不存在')
    const credentials = generateToken()
    this.repo.updateSourceToken(id, credentials.tokenHash, credentials.tokenPrefix, new Date().toISOString())
    return { source: this.toSource(this.requireSource(id), Date.now()), token: credentials.token }
  }

  /** 上报接口鉴权：Bearer token → 数据源；缺失/未知 401，停用 403。 */
  authenticate(authorization: string | undefined): SourceRow {
    const token = extractBearerToken(authorization)
    if (!token) throw new HttpError(401, '上报令牌缺失或无效')
    const source = this.repo.getSourceByTokenHash(sha256Hex(token))
    if (!source) throw new HttpError(401, '上报令牌缺失或无效')
    if (Number(source.enabled) !== 1) throw new HttpError(403, '数据源已停用')
    return source
  }

  // ---------------------------------------------------------------- 查询

  listSnapshots(query: unknown): AuthDataSnapshotList {
    const params = isPlainObject(query) ? query : {}
    const sourceId = parseOptionalQueryId(params.sourceId, 'sourceId')
    const page = parseQueryInteger(params.page, 'page', 1, 1, Number.MAX_SAFE_INTEGER)
    const pageSize = parseQueryInteger(params.pageSize, 'pageSize', 20, 1, 100)
    const offset = (page - 1) * pageSize
    if (!Number.isSafeInteger(offset)) throw new HttpError(400, 'page 过大')

    const total = this.repo.countSnapshots(sourceId)
    const rows = offset < total ? this.repo.listSnapshots({ sourceId, limit: pageSize, offset }) : []
    return { items: rows.map((row) => this.toSnapshot(row)), total, page, pageSize }
  }

  getSnapshot(idParam: unknown): AuthDataSnapshot {
    const id = requireId(idParam, '快照 ID')
    const row = this.repo.getSnapshotById(id)
    if (!row) throw new HttpError(404, '快照不存在')
    return this.toSnapshot(row)
  }

  // ---------------------------------------------------------------- 上报：归档与快照

  async ingestArchive(
    source: SourceRow,
    headers: IncomingHttpHeaders,
    stream: Readable,
  ): Promise<AuthDataArchiveUploadResult> {
    const archiveName = singleHeader(headers, 'x-macauth-archive-name')
    if (!isValidArchiveName(archiveName)) {
      throw new HttpError(400, 'X-Macauth-Archive-Name 必须为合法归档文件名（audit-YYYY-MM.db）')
    }
    const expectedSha256 = normalizeArchiveShaHeader(singleHeader(headers, 'x-macauth-archive-sha256'))
    if (!expectedSha256) {
      throw new HttpError(400, 'X-Macauth-Archive-Sha256 必须为 64 位十六进制 SHA-256')
    }
    const declaredLength = parseContentLength(singleHeader(headers, 'content-length'))

    const workDir = mkdtempSync(join(this.tmpDir, 'archive-'))
    try {
      const compressedPath = join(workDir, 'archive.db.gz')
      const extractedPath = join(workDir, 'archive.db')
      await receiveRequestBody(stream, compressedPath, {
        maxBytes: this.maxUploadBytes,
        declaredLength,
        label: '归档上传内容',
      })
      const { bytes, sha256 } = await gunzipFile(compressedPath, extractedPath, {
        maxBytes: this.maxExtractedBytes,
        label: '归档',
      })
      if (sha256 !== expectedSha256) {
        throw new HttpError(400, '归档 SHA-256 与请求头不一致', [`请求头=${expectedSha256}，实际=${sha256}`])
      }
      const { rows } = inspectArchiveDatabase(extractedPath)
      return this.persistArchive(source, archiveName, sha256, bytes, rows, extractedPath)
    } finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  }

  private persistArchive(
    source: SourceRow,
    archiveName: string,
    sha256: string,
    bytes: number,
    rows: number,
    extractedPath: string,
  ): AuthDataArchiveUploadResult {
    const finalPath = this.archiveFilePath(source.id, sha256)
    const existing = this.repo.getArchiveBySha(source.id, sha256)
    if (existing) {
      if (existing.file_name !== archiveName) {
        throw new HttpError(409, '同一归档哈希已存在不同文件名', [
          `已存在：${existing.file_name}，本次：${archiveName}`,
        ])
      }
      // 内容寻址文件若丢失，借这次幂等重传修复。
      if (!existsSync(finalPath)) {
        mkdirSync(dirname(finalPath), { recursive: true })
        renameSync(extractedPath, finalPath)
      }
      return { file: existing.file_name, sha256, bytes: Number(existing.bytes), rows: Number(existing.row_count) }
    }

    mkdirSync(dirname(finalPath), { recursive: true })
    renameSync(extractedPath, finalPath)
    try {
      this.repo.insertArchive({
        sourceId: source.id,
        fileName: archiveName,
        sha256,
        bytes,
        rows,
        storedAt: new Date().toISOString(),
      })
    } catch (error) {
      const raced = this.repo.getArchiveBySha(source.id, sha256)
      if (raced) {
        if (raced.file_name !== archiveName) {
          throw new HttpError(409, '同一归档哈希已存在不同文件名', [
            `已存在：${raced.file_name}，本次：${archiveName}`,
          ])
        }
        return { file: raced.file_name, sha256, bytes: Number(raced.bytes), rows: Number(raced.row_count) }
      }
      rmSync(finalPath, { force: true })
      throw error
    }
    return { file: archiveName, sha256, bytes, rows }
  }

  async ingestSnapshot(
    source: SourceRow,
    headers: IncomingHttpHeaders,
    stream: Readable,
  ): Promise<AuthDataSnapshotUploadResult> {
    const declaredLength = parseContentLength(singleHeader(headers, 'content-length'))

    const workDir = mkdtempSync(join(this.tmpDir, 'snapshot-'))
    try {
      const compressedPath = join(workDir, 'upload.tar.gz')
      const tarPath = join(workDir, 'package.tar')
      const extractDir = join(workDir, 'extract')

      await receiveRequestBody(stream, compressedPath, {
        maxBytes: this.maxUploadBytes,
        declaredLength,
        label: '快照上传内容',
      })
      await gunzipFile(compressedPath, tarPath, { maxBytes: this.maxExtractedBytes, label: '快照包' })
      mkdirSync(extractDir, { recursive: true })
      const entries = await extractTar(tarPath, extractDir, {
        maxExtractedBytes: this.maxExtractedBytes,
        maxEntries: SNAPSHOT_MAX_ENTRIES,
      })

      const unexpected = entries.filter((entry) => !ALLOWED_SNAPSHOT_ENTRIES.has(entry.name))
      if (unexpected.length) {
        throw new HttpError(
          400,
          '快照包包含不允许的条目',
          unexpected.map((entry) => `不允许的条目：${entry.name}`),
        )
      }
      const byName = new Map(entries.map((entry) => [entry.name, entry]))
      const manifestEntry = byName.get('manifest.json')
      if (!manifestEntry) throw new HttpError(400, '快照包缺少 manifest.json')
      const mainEntry = byName.get('main.db')
      if (!mainEntry) throw new HttpError(400, '快照包缺少 main.db')
      if (manifestEntry.bytes > MAX_AUTH_DATA_MANIFEST_BYTES) {
        throw new HttpError(413, 'manifest.json 过大', [`上限 ${MAX_AUTH_DATA_MANIFEST_BYTES} 字节`])
      }

      let manifestText: string
      try {
        manifestText = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(manifestEntry.path))
      } catch {
        throw new HttpError(400, 'manifest.json 不是有效的 UTF-8 文本')
      }
      const manifest = parseManifestText(manifestText)

      const mainBytes = statSync(mainEntry.path).size
      if (mainBytes !== manifest.mainDatabase.bytes) {
        throw new HttpError(400, 'main.db 大小与清单不一致', [
          `清单=${manifest.mainDatabase.bytes}，实际=${mainBytes}`,
        ])
      }
      const mainSha256 = await sha256File(mainEntry.path)
      if (mainSha256 !== manifest.mainDatabase.sha256) {
        throw new HttpError(400, 'main.db 的 SHA-256 与清单不一致', [
          `清单=${manifest.mainDatabase.sha256}，实际=${mainSha256}`,
        ])
      }

      return this.finalizeSnapshot(source, manifest, manifestText, mainEntry.path, mainSha256, mainBytes)
    } finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  }

  /** 同步临界区：幂等/冲突判断 → 主库校验 → 归档引用校验 → 落盘与元数据写入。 */
  private finalizeSnapshot(
    source: SourceRow,
    manifest: AuthDataManifest,
    manifestText: string,
    extractedMainPath: string,
    mainSha256: string,
    mainBytes: number,
  ): AuthDataSnapshotUploadResult {
    const canonicalManifest = JSON.stringify(manifest)
    const existing = this.repo.getSnapshotBySourceAndSnapshotId(source.id, manifest.snapshotId)
    if (existing && (existing.sha256 !== mainSha256 || this.canonicalManifestOf(existing) !== canonicalManifest)) {
      throw new HttpError(409, '同一 snapshotId 的快照内容不一致')
    }

    const { summary } = inspectMainDatabase(extractedMainPath, manifest.schemaVersion)

    const missingArchives: string[] = []
    for (const item of manifest.archiveSet) {
      const archive = this.repo.getArchiveBySha(source.id, item.sha256)
      const matches =
        archive !== undefined &&
        archive.file_name === item.file &&
        Number(archive.bytes) === item.bytes &&
        Number(archive.row_count) === item.rows &&
        existsSync(this.archiveFilePath(source.id, item.sha256))
      if (!matches) missingArchives.push(`${item.file}:${item.sha256}`)
    }
    if (missingArchives.length) throw new HttpError(422, '快照引用的归档尚未上传', missingArchives)

    if (existing) {
      return {
        id: Number(existing.id),
        snapshotId: existing.snapshot_id,
        snapshotSha256: existing.sha256,
        receivedAt: existing.received_at,
      }
    }

    const receivedAt = new Date().toISOString()
    const finalMainPath = this.snapshotFilePath(source.id, manifest.snapshotId)
    mkdirSync(dirname(finalMainPath), { recursive: true })
    renameSync(extractedMainPath, finalMainPath)
    try {
      const id = this.repo.insertSnapshot({
        sourceId: source.id,
        snapshotId: manifest.snapshotId,
        sha256: mainSha256,
        mainBytes,
        generatedAt: manifest.generatedAt,
        receivedAt,
        appVersion: manifest.appVersion,
        schemaVersion: manifest.schemaVersion,
        uploadIntervalMinutes: manifest.uploadIntervalMinutes,
        manifestJson: manifestText,
        archiveSetJson: JSON.stringify(manifest.archiveSet),
        summaryJson: JSON.stringify(summary),
      })
      return { id, snapshotId: manifest.snapshotId, snapshotSha256: mainSha256, receivedAt }
    } catch (error) {
      const raced = this.repo.getSnapshotBySourceAndSnapshotId(source.id, manifest.snapshotId)
      if (raced) {
        if (raced.sha256 === mainSha256 && this.canonicalManifestOf(raced) === canonicalManifest) {
          return {
            id: Number(raced.id),
            snapshotId: raced.snapshot_id,
            snapshotSha256: raced.sha256,
            receivedAt: raced.received_at,
          }
        }
        throw new HttpError(409, '同一 snapshotId 的快照内容不一致')
      }
      rmSync(finalMainPath, { force: true })
      throw error
    }
  }

  // ---------------------------------------------------------------- 完整离线包下载

  async prepareDownload(idParam: unknown): Promise<DownloadPackage> {
    const id = requireId(idParam, '快照 ID')
    const row = this.repo.getSnapshotById(id)
    if (!row) throw new HttpError(404, '快照不存在')

    const archives = JSON.parse(row.archive_set_json) as AuthDataArchiveEntry[]
    const mainPath = this.snapshotFilePath(row.source_id, row.snapshot_id)
    if (!existsSync(mainPath)) {
      throw new HttpError(409, '快照主库文件缺失，无法生成完整下载包', [`快照 ${row.id}`])
    }

    const missing: string[] = []
    const archiveFiles: Array<{ entry: AuthDataArchiveEntry; path: string }> = []
    for (const entry of archives) {
      const archive = this.repo.getArchiveBySha(row.source_id, entry.sha256)
      const archivesPath = this.archiveFilePath(row.source_id, entry.sha256)
      const matches =
        archive !== undefined &&
        archive.file_name === entry.file &&
        Number(archive.bytes) === Number(entry.bytes) &&
        Number(archive.row_count) === Number(entry.rows) &&
        existsSync(archivesPath)
      if (!matches) {
        missing.push(`${entry.file}:${entry.sha256}`)
        continue
      }
      archiveFiles.push({ entry, path: archivesPath })
    }
    if (missing.length) {
      throw new HttpError(409, '归档资产缺失或与清单不一致，无法生成完整下载包', missing)
    }

    const tempPath = join(this.tmpDir, `download-${randomBytes(12).toString('hex')}.tar.gz`)
    const entries: TarGzEntry[] = [
      { name: 'manifest.json', data: Buffer.from(row.manifest_json, 'utf8') },
      {
        name: 'main.db',
        filePath: mainPath,
        expectedBytes: Number(row.main_bytes),
        expectedSha256: row.sha256,
      },
      ...archiveFiles.map(({ entry, path }) => ({
        name: `archives/${entry.file}`,
        filePath: path,
        expectedBytes: Number(entry.bytes),
        expectedSha256: entry.sha256,
      })),
    ]

    try {
      await writeTarGz(tempPath, entries)
    } catch (error) {
      rmSync(tempPath, { force: true })
      if (error instanceof HttpError) throw error
      throw new HttpError(500, '生成完整下载包失败', [errorMessage(error)])
    }

    const size = statSync(tempPath).size
    const shortId = row.snapshot_id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'snapshot'
    const fileName = `auth-data-${row.source_id}-${shortId}.tar.gz`
    const cleanup = () => {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        /* 清理失败留给下次启动的 tmp 清理，不影响响应 */
      }
    }
    return { path: tempPath, fileName, size, cleanup }
  }

  // ---------------------------------------------------------------- 行 → API 对象

  private requireSource(id: number): SourceRow {
    const row = this.repo.getSource(id)
    if (!row) throw new HttpError(404, '数据源不存在')
    return row
  }

  private canonicalManifestOf(row: SnapshotJoinRow): string {
    return JSON.stringify(parseManifestText(row.manifest_json))
  }

  private sourceStatus(source: SourceRow, latest: AuthDataSnapshot | null, now: number): AuthDataSourceStatus {
    if (Number(source.enabled) !== 1) return 'disabled'
    if (!latest) return 'never'
    const receivedAt = Date.parse(latest.receivedAt)
    if (!Number.isFinite(receivedAt)) return 'stale'
    const threshold = (2 * latest.uploadIntervalMinutes + 60) * 60_000
    return now - receivedAt > threshold ? 'stale' : 'ok'
  }

  private toSource(row: SourceRow, now: number): AuthDataSource {
    const latestRow = this.repo.getLatestSnapshotBySource(row.id)
    const latest = latestRow ? this.toSnapshot(latestRow) : null
    const snapshotCount = this.repo.countSnapshotsBySource(row.id)
    return {
      id: Number(row.id),
      supplierName: row.supplier_name,
      name: row.name,
      enabled: Number(row.enabled) === 1,
      tokenPrefix: row.token_prefix,
      createdAt: row.created_at,
      lastUploadAt: latest ? latest.receivedAt : null,
      snapshotCount,
      intervalMinutes: latest ? latest.uploadIntervalMinutes : null,
      status: this.sourceStatus(row, latest, now),
      latest,
    }
  }

  private toSnapshot(row: SnapshotJoinRow): AuthDataSnapshot {
    const storedArchives = JSON.parse(row.archive_set_json) as AuthDataArchiveEntry[]
    const archives: AuthDataArchiveEntry[] = storedArchives.map((item) => ({
      file: item.file,
      sha256: item.sha256,
      bytes: Number(item.bytes),
      rows: Number(item.rows),
    }))
    const summary = JSON.parse(row.summary_json) as AuthDataSummary
    return {
      id: Number(row.id),
      sourceId: Number(row.source_id),
      supplierName: row.supplier_name,
      sourceName: row.source_name,
      snapshotId: row.snapshot_id,
      generatedAt: row.generated_at,
      receivedAt: row.received_at,
      appVersion: row.app_version,
      schemaVersion: Number(row.schema_version),
      uploadIntervalMinutes: Number(row.upload_interval_minutes),
      mainBytes: Number(row.main_bytes),
      sha256: row.sha256,
      archiveCount: archives.length,
      archiveBytes: archives.reduce((sum, item) => sum + item.bytes, 0),
      archives,
      integrity: 'ok',
      summary,
    }
  }
}
