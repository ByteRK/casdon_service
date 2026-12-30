import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { gzipSync, gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../server/app.js'
import type { AppConfig } from '../server/config.js'
import { normalizeSnapshotServiceUrl } from '../server/modules/auth_code/auth_data/index.js'
import type {
  AuthDataArchiveEntry,
  AuthDataArchiveUploadResult,
  AuthDataManifest,
  AuthDataSnapshot,
  AuthDataSnapshotUploadResult,
  AuthDataSource,
  AuthDataSummary,
} from '../shared/auth-data.js'
import { createTestContext, loginCookie } from './helpers.js'

const ADMIN_BASE = '/api/admin/auth_code/auth_data/v1'
const DEVICE_BASE = '/api/device/auth_code/auth_data/v1'

// ---------------------------------------------------------------- 通用测试工具

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return []
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listFilesRecursive(full))
    else files.push(full)
  }
  return files
}

async function waitFor(check: () => boolean, timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return true
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return check()
}

function fixturesDir(baseDir: string): string {
  const dir = join(baseDir, 'fixtures')
  mkdirSync(dir, { recursive: true })
  return dir
}

function expectError(
  response: { statusCode: number; json: () => any; body: string },
  status: number,
  message?: string | RegExp,
): Record<string, unknown> {
  expect(response.statusCode, response.body.slice(0, 400)).toBe(status)
  const body = response.json() as Record<string, unknown>
  expect(body.success).toBe(false)
  if (message !== undefined) {
    if (typeof message === 'string') expect(body.message).toBe(message)
    else expect(String(body.message)).toMatch(message)
  }
  return body
}

function adminJson(
  app: FastifyInstance,
  cookie: string,
  method: 'POST' | 'PUT',
  url: string,
  body: unknown,
): ReturnType<FastifyInstance['inject']> {
  return app.inject({
    method,
    url,
    headers: { cookie, 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  })
}

async function createSource(
  app: FastifyInstance,
  cookie: string,
  supplierName: string,
  name: string,
): Promise<{ source: AuthDataSource; token: string }> {
  const response = await adminJson(app, cookie, 'POST', `${ADMIN_BASE}/sources`, { supplierName, name })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().data as { source: AuthDataSource; token: string }
}

// ---------------------------------------------------------------- 合成数据库与包

interface MainDbOptions {
  schemaVersion?: number
  includeImportBatches?: boolean
  codes?: Array<{ pid: string; status: 'available' | 'assigned' }>
  auditRows?: number
  importBatches?: number
  randomBlobBytes?: number
  compressibleBlobBytes?: number
}

function createMainDatabase(path: string, options: MainDbOptions = {}): { summary: AuthDataSummary } {
  const codes = options.codes ?? [
    { pid: 'PID-A', status: 'available' },
    { pid: 'PID-A', status: 'assigned' },
    { pid: 'PID-B', status: 'available' },
    { pid: 'PID-B', status: 'assigned' },
    { pid: 'PID-C', status: 'assigned' },
  ]
  const auditRows = options.auditRows ?? 4
  const includeImportBatches = options.includeImportBatches ?? true
  const importBatches = options.importBatches ?? 2
  const schemaVersion = options.schemaVersion ?? 3

  const db = new DatabaseSync(path)
  try {
    db.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE auth_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pid TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'available'
      );
      CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL);
    `)
    if (includeImportBatches) db.exec('CREATE TABLE import_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, batch_key TEXT NOT NULL)')
    if (options.randomBlobBytes || options.compressibleBlobBytes) {
      db.exec('CREATE TABLE test_blobs (id INTEGER PRIMARY KEY, payload NOT NULL)')
    }
    db.prepare("INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)").run(String(schemaVersion))
    const insertCode = db.prepare('INSERT INTO auth_codes (pid, status) VALUES (?, ?)')
    for (const code of codes) insertCode.run(code.pid, code.status)
    const insertAudit = db.prepare('INSERT INTO audit_logs (message) VALUES (?)')
    for (let index = 0; index < auditRows; index += 1) insertAudit.run(`audit row ${index}`)
    if (includeImportBatches) {
      const insertBatch = db.prepare('INSERT INTO import_batches (batch_key) VALUES (?)')
      for (let index = 0; index < importBatches; index += 1) insertBatch.run(`batch-${index}`)
    }
    if (options.randomBlobBytes) {
      db.prepare('INSERT INTO test_blobs (id, payload) VALUES (1, ?)').run(randomBytes(options.randomBlobBytes))
    }
    if (options.compressibleBlobBytes) {
      db.prepare('INSERT INTO test_blobs (id, payload) VALUES (2, ?)').run('a'.repeat(options.compressibleBlobBytes))
    }
  } finally {
    db.close()
  }
  return {
    summary: {
      totalCodes: codes.length,
      availableCodes: codes.filter((code) => code.status === 'available').length,
      assignedCodes: codes.filter((code) => code.status === 'assigned').length,
      pidCount: new Set(codes.map((code) => code.pid)).size,
      auditCount: auditRows,
      importBatchCount: includeImportBatches ? importBatches : 0,
    },
  }
}

interface MainFixture {
  path: string
  raw: Buffer
  bytes: number
  sha256: string
  summary: AuthDataSummary
}

function makeMainFixture(dir: string, options: MainDbOptions = {}): MainFixture {
  const path = join(dir, `${randomUUID()}.db`)
  const { summary } = createMainDatabase(path, options)
  const raw = readFileSync(path)
  return { path, raw, bytes: raw.length, sha256: sha256(raw), summary }
}

interface ArchiveFixture {
  file: string
  path: string
  raw: Buffer
  bytes: number
  sha256: string
  rows: number
  gzip: Buffer
  entry: AuthDataArchiveEntry
}

function makeArchiveFixture(
  dir: string,
  file: string,
  rows: number,
  options: { randomBlobBytes?: number; compressibleBlobBytes?: number } = {},
): ArchiveFixture {
  const path = join(dir, `${randomUUID()}.db`)
  const db = new DatabaseSync(path)
  try {
    db.exec('CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL)')
    const insert = db.prepare('INSERT INTO audit_logs (message) VALUES (?)')
    for (let index = 0; index < rows; index += 1) insert.run(`audit row ${index}`)
    if (options.randomBlobBytes || options.compressibleBlobBytes) {
      db.exec('CREATE TABLE test_blobs (id INTEGER PRIMARY KEY, payload NOT NULL)')
      if (options.randomBlobBytes) {
        db.prepare('INSERT INTO test_blobs (id, payload) VALUES (1, ?)').run(randomBytes(options.randomBlobBytes))
      }
      if (options.compressibleBlobBytes) {
        db.prepare('INSERT INTO test_blobs (id, payload) VALUES (2, ?)').run('a'.repeat(options.compressibleBlobBytes))
      }
    }
  } finally {
    db.close()
  }
  const raw = readFileSync(path)
  const digest = sha256(raw)
  return {
    file,
    path,
    raw,
    bytes: raw.length,
    sha256: digest,
    rows,
    gzip: gzipSync(raw, { level: 6 }),
    entry: { file, sha256: digest, bytes: raw.length, rows },
  }
}

interface ManifestInput {
  snapshotId?: string
  generatedAt?: string
  appVersion?: string
  schemaVersion?: number
  uploadIntervalMinutes?: number
  main: { bytes: number; sha256: string }
  archives?: AuthDataArchiveEntry[]
  overrides?: Record<string, unknown>
}

function makeManifest(input: ManifestInput): AuthDataManifest {
  const manifest: Record<string, unknown> = {
    format: 'macauth.snapshot',
    formatVersion: 1,
    snapshotId: input.snapshotId ?? randomUUID(),
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    appVersion: input.appVersion ?? '2.2.0',
    schemaVersion: input.schemaVersion ?? 3,
    uploadIntervalMinutes: input.uploadIntervalMinutes ?? 300,
    mainDatabase: { fileName: 'main.db', bytes: input.main.bytes, sha256: input.main.sha256 },
    archiveSet: input.archives ?? [],
    ...(input.overrides ?? {}),
  }
  return manifest as unknown as AuthDataManifest
}

function tarHeader(name: string, size: number): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header[156] = 0x30
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (let index = 0; index < 512; index += 1) sum += header[index]!
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

/** 测试侧独立实现的极简 ustar 写入，用来构造上传包（不复用生产代码）。 */
function buildTar(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = []
  for (const entry of entries) {
    parts.push(tarHeader(entry.name, entry.data.length))
    parts.push(entry.data)
    const padding = (512 - (entry.data.length % 512)) % 512
    if (padding) parts.push(Buffer.alloc(padding))
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

/** 测试侧独立实现的极简 ustar 读取，用来校验下载包（不复用生产代码）。 */
function readTarGz(archive: Buffer): Array<{ name: string; data: Buffer }> {
  const tar = gunzipSync(archive)
  const entries: Array<{ name: string; data: Buffer }> = []
  let offset = 0
  let sawEnd = false
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) {
      sawEnd = true
      break
    }
    const name = header.subarray(0, 100).toString('utf8').replace(/\0[\s\S]*$/, '')
    const stored = Number.parseInt(header.subarray(148, 156).toString('ascii').replace(/\0/g, ' ').trim(), 8)
    let sum = 0
    for (let index = 0; index < 512; index += 1) {
      sum += index >= 148 && index < 156 ? 0x20 : header[index]!
    }
    expect(sum).toBe(stored)
    const size = Number.parseInt(
      header.subarray(124, 136).toString('ascii').replace(/\0/g, '').trim() || '0',
      8,
    )
    offset += 512
    expect(offset + size).toBeLessThanOrEqual(tar.length)
    entries.push({ name, data: Buffer.from(tar.subarray(offset, offset + size)) })
    offset += size
    offset += (512 - (size % 512)) % 512
  }
  expect(sawEnd).toBe(true)
  return entries
}

interface PackageInput {
  manifest: unknown
  mainPath?: string
  mainRaw?: Buffer
  manifestRaw?: Buffer
  extraEntries?: Array<{ name: string; data: Buffer }>
  omitManifest?: boolean
  omitMain?: boolean
}

function buildSnapshotPackage(input: PackageInput): { gzip: Buffer; manifestText: string | null } {
  const entries: Array<{ name: string; data: Buffer }> = []
  let manifestText: string | null = null
  if (!input.omitManifest) {
    const raw =
      input.manifestRaw ?? Buffer.from(`${JSON.stringify(input.manifest, null, 2)}\n`, 'utf8')
    manifestText = raw.toString('utf8')
    entries.push({ name: 'manifest.json', data: raw })
  }
  if (!input.omitMain) {
    const raw = input.mainRaw ?? readFileSync(input.mainPath!)
    entries.push({ name: 'main.db', data: raw })
  }
  for (const extra of input.extraEntries ?? []) entries.push(extra)
  return { gzip: gzipSync(buildTar(entries), { level: 6 }), manifestText }
}

function sendArchive(
  app: FastifyInstance,
  token: string,
  input: { name: string; sha256: string; gzip: Buffer },
): ReturnType<FastifyInstance['inject']> {
  return app.inject({
    method: 'POST',
    url: `${DEVICE_BASE}/archives`,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/gzip',
      'x-macauth-archive-name': input.name,
      'x-macauth-archive-sha256': input.sha256,
    },
    payload: input.gzip,
  })
}

function sendSnapshot(app: FastifyInstance, token: string, gzip: Buffer): ReturnType<FastifyInstance['inject']> {
  return app.inject({
    method: 'POST',
    url: `${DEVICE_BASE}/snapshots`,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/gzip' },
    payload: gzip,
  })
}

async function uploadArchiveFixture(
  app: FastifyInstance,
  token: string,
  fixture: ArchiveFixture,
): Promise<AuthDataArchiveUploadResult> {
  const response = await sendArchive(app, token, {
    name: fixture.file,
    sha256: fixture.sha256,
    gzip: fixture.gzip,
  })
  expect(response.statusCode, response.body.slice(0, 400)).toBe(200)
  return response.json().data as AuthDataArchiveUploadResult
}

async function uploadSnapshot(
  app: FastifyInstance,
  token: string,
  input: PackageInput,
): Promise<{ data: AuthDataSnapshotUploadResult; manifestText: string | null; gzip: Buffer }> {
  const built = buildSnapshotPackage(input)
  const response = await sendSnapshot(app, token, built.gzip)
  expect(response.statusCode, response.body.slice(0, 500)).toBe(200)
  return {
    data: response.json().data as AuthDataSnapshotUploadResult,
    manifestText: built.manifestText,
    gzip: built.gzip,
  }
}

async function createContextWithModuleConfig(moduleConfig: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'casdon-auth-data-limit-'))
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const privateKeyPath = join(dir, 'profiles-private.pem')
  writeFileSync(privateKeyPath, privateKey)
  const config: AppConfig = {
    appName: 'Casdon auth-data 测试',
    host: '127.0.0.1',
    port: 0,
    adminUser: 'admin',
    adminPassword: 'test-password',
    operationPassword: 'test-operation-password',
    dataDir: join(dir, 'data'),
    databasePath: join(dir, 'data', 'test.db'),
    publicDir: join(dir, 'public'),
    configDir: dir,
    cookieSecure: false,
    debug: false,
    timeZone: 'UTC',
    modules: { profiles: { privateKeyPath }, 'auth-data': moduleConfig },
  }
  mkdirSync(config.dataDir, { recursive: true })
  const app = await buildApp(config)
  return {
    app,
    config,
    dir,
    async close() {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

// ---------------------------------------------------------------- 测试

describe('auth_data module: sources, uploads, snapshots and downloads', () => {
  it('protects admin routes, trims/validates sources, returns tokens only on create/rotate and lists sorted', async () => {
    const ctx = await createTestContext()
    try {
      for (const [method, url] of [
        ['GET', `${ADMIN_BASE}/settings`],
        ['GET', `${ADMIN_BASE}/sources`],
        ['POST', `${ADMIN_BASE}/sources`],
        ['GET', `${ADMIN_BASE}/snapshots`],
        ['GET', `${ADMIN_BASE}/snapshots/1`],
        ['GET', `${ADMIN_BASE}/snapshots/1/download`],
      ] as const) {
        const response = await ctx.app.inject({ method, url })
        expect(response.statusCode, `${method} ${url}`).toBe(401)
        expect(response.json()).toEqual({ success: false, message: '未登录或登录已失效' })
      }

      const cookie = await loginCookie(ctx.app, ctx.config)
      const settings = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/settings`, headers: { cookie } })
      expect(settings.statusCode).toBe(200)
      expect(settings.json()).toEqual({ success: true, data: { snapshotServiceUrl: null } })
      const main = await createSource(ctx.app, cookie, '  Acme  ', '  Main  ')
      const zeta = await createSource(ctx.app, cookie, 'Zeta', 'Primary')
      const alpha = await createSource(ctx.app, cookie, 'Acme', 'Alpha')

      expect(main.source).toMatchObject({
        supplierName: 'Acme',
        name: 'Main',
        enabled: true,
        tokenPrefix: main.token.slice(0, 8),
        snapshotCount: 0,
        intervalMinutes: null,
        lastUploadAt: null,
        status: 'never',
        latest: null,
      })
      expect(main.token).toMatch(/^[A-Za-z0-9_-]{32,}$/)
      expect(main.source).not.toHaveProperty('token')
      expect(Object.keys(main.source).sort()).toEqual(
        [
          'createdAt',
          'enabled',
          'id',
          'intervalMinutes',
          'lastUploadAt',
          'latest',
          'name',
          'snapshotCount',
          'status',
          'supplierName',
          'tokenPrefix',
        ].sort(),
      )

      // 重复（忽略首尾空白与 ASCII 大小写）→ 409。
      const duplicate = await adminJson(ctx.app, cookie, 'POST', `${ADMIN_BASE}/sources`, {
        supplierName: 'acme',
        name: 'main',
      })
      expectError(duplicate, 409)

      for (const payload of [
        {},
        { supplierName: 'OnlySupplier' },
        { name: 'OnlyName' },
        { supplierName: '', name: 'B' },
        { supplierName: '   ', name: 'B' },
        { supplierName: 'A', name: '   ' },
        { supplierName: 'A', name: 'x'.repeat(101) },
        { supplierName: 'x'.repeat(101), name: 'B' },
        { supplierName: 1, name: 'B' },
        { supplierName: 'A', name: 2 },
      ]) {
        const invalid = await adminJson(ctx.app, cookie, 'POST', `${ADMIN_BASE}/sources`, payload)
        expectError(invalid, 400)
      }

      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/sources`, headers: { cookie } })
      expect(list.statusCode).toBe(200)
      const items = list.json().data.items as AuthDataSource[]
      expect(items.map((item) => `${item.supplierName}/${item.name}`)).toEqual([
        'Acme/Alpha',
        'Acme/Main',
        'Zeta/Primary',
      ])
      expect(items.map((item) => item.id)).toEqual([alpha.source.id, main.source.id, zeta.source.id])
      for (const item of items) {
        expect(item).not.toHaveProperty('token')
        expect(item).not.toHaveProperty('tokenHash')
      }
      expect(list.body).not.toContain(main.token)
      expect(list.body).not.toContain(alpha.token)
      expect(list.body).not.toContain(zeta.token)

      // 数据库只存 SHA-256 哈希与展示前缀，不存明文 token。
      const rawDb = new DatabaseSync(ctx.config.databasePath)
      try {
        const row = rawDb
          .prepare('SELECT token_hash, token_prefix FROM auth_data_sources WHERE id = ?')
          .get(main.source.id) as { token_hash: string; token_prefix: string }
        expect(row.token_hash).toBe(sha256(main.token))
        expect(row.token_hash).not.toBe(main.token)
        expect(row.token_prefix).toBe(main.token.slice(0, 8))
      } finally {
        rawDb.close()
      }

      const updated = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${main.source.id}`, {
        name: 'Main 2',
      })
      expect(updated.statusCode).toBe(200)
      expect(updated.body).not.toContain(main.token)
      const updatedSource = updated.json().data.source as AuthDataSource
      expect(updatedSource.name).toBe('Main 2')
      expect(updatedSource.tokenPrefix).toBe(main.source.tokenPrefix)
      expect(updatedSource.createdAt).toBe(main.source.createdAt)

      // 改名冲突 → 409 且不生效。
      const renameConflict = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${alpha.source.id}`, {
        name: 'main 2',
      })
      expectError(renameConflict, 409)
      const afterConflict = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/sources`,
        headers: { cookie },
      })
      const namesAfter = (afterConflict.json().data.items as AuthDataSource[]).map(
        (item) => `${item.supplierName}/${item.name}`,
      )
      expect(namesAfter).toEqual(['Acme/Alpha', 'Acme/Main 2', 'Zeta/Primary'])

      expect((await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/999999`, { name: 'x' })).statusCode).toBe(404)
      expect((await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/abc`, { name: 'x' })).statusCode).toBe(400)
      expect((await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${main.source.id}`, {})).statusCode).toBe(400)
      expect(
        (await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${main.source.id}`, { enabled: 'yes' }))
          .statusCode,
      ).toBe(400)
      expect(
        (await adminJson(ctx.app, cookie, 'POST', `${ADMIN_BASE}/sources/999999/token`, {})).statusCode,
      ).toBe(404)
      expect((await adminJson(ctx.app, cookie, 'POST', `${ADMIN_BASE}/sources/abc/token`, {})).statusCode).toBe(400)
    } finally {
      await ctx.close()
    }
  })

  it('exposes the configured snapshot service URL and validates its config value', async () => {
    expect(normalizeSnapshotServiceUrl(undefined)).toBeNull()
    expect(normalizeSnapshotServiceUrl(null)).toBeNull()
    expect(normalizeSnapshotServiceUrl('')).toBeNull()
    expect(normalizeSnapshotServiceUrl('   ')).toBeNull()
    expect(normalizeSnapshotServiceUrl('  http://127.0.0.1:8080/  ')).toBe('http://127.0.0.1:8080')
    expect(normalizeSnapshotServiceUrl('https://snapshots.example.com:8443/mirror')).toBe(
      'https://snapshots.example.com:8443/mirror',
    )
    for (const invalid of [
      '127.0.0.1:8080',
      'ftp://127.0.0.1:8080',
      'javascript:alert(1)',
      'http://user:pass@127.0.0.1:8080',
      'http://127.0.0.1:8080/?tab=1',
      'http://127.0.0.1:8080/#top',
      'http://127.0.0.1:8080/a b',
      42,
      true,
    ]) {
      expect(() => normalizeSnapshotServiceUrl(invalid), `should reject ${JSON.stringify(invalid)}`).toThrow()
    }

    const ctx = await createTestContext({
      modules: { 'auth-data': { snapshotServiceUrl: '  https://snapshots.example.com/mirror  ' } },
    })
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const response = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/settings`,
        headers: { cookie },
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        success: true,
        data: { snapshotServiceUrl: 'https://snapshots.example.com/mirror' },
      })
    } finally {
      await ctx.close()
    }
  })

  it('enforces device token auth, disabled-source 403 and token rotation', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 2)

      const missingAuth = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/archives`,
        headers: {
          'content-type': 'application/gzip',
          'x-macauth-archive-name': archive.file,
          'x-macauth-archive-sha256': archive.sha256,
        },
        payload: archive.gzip,
      })
      expectError(missingAuth, 401)

      for (const authorization of ['Bearer unknown-token', 'Basic abc', 'Bearer', token]) {
        const rejected = await ctx.app.inject({
          method: 'POST',
          url: `${DEVICE_BASE}/archives`,
          headers: {
            authorization,
            'content-type': 'application/gzip',
            'x-macauth-archive-name': archive.file,
            'x-macauth-archive-sha256': archive.sha256,
          },
          payload: archive.gzip,
        })
        expectError(rejected, 401)
      }

      // 只有管理员 Cookie 不能调用设备上报接口。
      const cookieOnly = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/archives`,
        headers: {
          cookie,
          'content-type': 'application/gzip',
          'x-macauth-archive-name': archive.file,
          'x-macauth-archive-sha256': archive.sha256,
        },
        payload: archive.gzip,
      })
      expectError(cookieOnly, 401)

      const accepted = await sendArchive(ctx.app, token, {
        name: archive.file,
        sha256: archive.sha256,
        gzip: archive.gzip,
      })
      expect(accepted.statusCode, accepted.body).toBe(200)

      const disabled = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${source.id}`, {
        enabled: false,
      })
      expect(disabled.statusCode).toBe(200)
      expect(disabled.json().data.source).toMatchObject({ enabled: false, status: 'disabled' })

      expectError(
        await sendArchive(ctx.app, token, { name: archive.file, sha256: archive.sha256, gzip: archive.gzip }),
        403,
        '数据源已停用',
      )
      expectError(await sendSnapshot(ctx.app, token, gzipSync(Buffer.from('ignored'))), 403, '数据源已停用')

      const rotated = await adminJson(ctx.app, cookie, 'POST', `${ADMIN_BASE}/sources/${source.id}/token`, {})
      expect(rotated.statusCode).toBe(200)
      const rotatedData = rotated.json().data as { source: AuthDataSource; token: string }
      const newToken = rotatedData.token
      expect(newToken).not.toBe(token)
      expect(newToken).toMatch(/^[A-Za-z0-9_-]{32,}$/)
      expect(rotatedData.source.tokenPrefix).toBe(newToken.slice(0, 8))
      expect(rotated.body).not.toContain(token)

      // 旧令牌立即失效（401）；新令牌在停用状态下仍 403。
      expectError(
        await sendArchive(ctx.app, token, { name: archive.file, sha256: archive.sha256, gzip: archive.gzip }),
        401,
      )
      expectError(
        await sendArchive(ctx.app, newToken, { name: archive.file, sha256: archive.sha256, gzip: archive.gzip }),
        403,
        '数据源已停用',
      )

      const reEnabled = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${source.id}`, {
        enabled: true,
      })
      expect(reEnabled.statusCode).toBe(200)
      expect(reEnabled.json().data.source).toMatchObject({ enabled: true, status: 'never' })

      const afterEnable = await sendArchive(ctx.app, newToken, {
        name: archive.file,
        sha256: archive.sha256,
        gzip: archive.gzip,
      })
      expect(afterEnable.statusCode, afterEnable.body).toBe(200)
    } finally {
      await ctx.close()
    }
  })

  it('validates archive headers/contents and deduplicates by (source, sha256)', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)

      expectError(
        await sendArchive(ctx.app, token, { name: 'not-an-archive.db', sha256: archive.sha256, gzip: archive.gzip }),
        400,
      )
      expectError(
        await sendArchive(ctx.app, token, { name: 'audit-2026-08.db', sha256: 'abc', gzip: archive.gzip }),
        400,
      )
      expectError(
        await sendArchive(ctx.app, token, { name: archive.file, sha256: sha256('something else'), gzip: archive.gzip }),
        400,
        '归档 SHA-256 与请求头不一致',
      )
      expectError(
        await sendArchive(ctx.app, token, {
          name: archive.file,
          sha256: archive.sha256,
          gzip: Buffer.from('definitely not gzip'),
        }),
        400,
        /gzip/,
      )
      expectError(
        await sendArchive(ctx.app, token, { name: archive.file, sha256: archive.sha256, gzip: Buffer.alloc(0) }),
        400,
      )

      // 合法 gzip 但不是 SQLite。
      const notSqlite = Buffer.from('hello auth data')
      expectError(
        await sendArchive(ctx.app, token, {
          name: archive.file,
          sha256: sha256(notSqlite),
          gzip: gzipSync(notSqlite),
        }),
        400,
        /归档/,
      )

      // SQLite 但没有 audit_logs 表。
      const noAuditPath = join(fixtures, `${randomUUID()}.db`)
      const noAuditDb = new DatabaseSync(noAuditPath)
      try {
        noAuditDb.exec('CREATE TABLE something_else (id INTEGER PRIMARY KEY)')
      } finally {
        noAuditDb.close()
      }
      const noAuditRaw = readFileSync(noAuditPath)
      expectError(
        await sendArchive(ctx.app, token, {
          name: archive.file,
          sha256: sha256(noAuditRaw),
          gzip: gzipSync(noAuditRaw),
        }),
        400,
        /audit_logs/,
      )

      const uploaded = await uploadArchiveFixture(ctx.app, token, archive)
      expect(uploaded).toEqual(archive.entry)

      const archivesDir = join(ctx.config.dataDir, 'auth-data', 'archives')
      const snapshotCount = (): number => {
        const db = new DatabaseSync(ctx.config.databasePath)
        try {
          return Number(
            (db.prepare('SELECT COUNT(*) AS n FROM auth_data_archives').get() as { n: number }).n,
          )
        } finally {
          db.close()
        }
      }

      // 同源同哈希同文件名：幂等，不重复存储。
      const duplicate = await sendArchive(ctx.app, token, {
        name: archive.file,
        sha256: archive.sha256,
        gzip: archive.gzip,
      })
      expect(duplicate.statusCode).toBe(200)
      expect(duplicate.json().data).toEqual(archive.entry)
      expect(listFilesRecursive(archivesDir)).toHaveLength(1)
      expect(snapshotCount()).toBe(1)

      // 同源同哈希不同文件名：409。
      expectError(
        await sendArchive(ctx.app, token, {
          name: 'audit-2026-09.db',
          sha256: archive.sha256,
          gzip: archive.gzip,
        }),
        409,
      )
      expect(listFilesRecursive(archivesDir)).toHaveLength(1)
      expect(snapshotCount()).toBe(1)

      const second = makeArchiveFixture(fixtures, 'audit-2026-09.db', 4)
      const secondUploaded = await uploadArchiveFixture(ctx.app, token, second)
      expect(secondUploaded).toEqual(second.entry)
      expect(listFilesRecursive(archivesDir)).toHaveLength(2)
      expect(snapshotCount()).toBe(2)

      // 错误 Content-Type（JSON 解析成功但类型不符）→ 400。
      const wrongType = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/archives`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: JSON.stringify({ anything: true }),
      })
      expectError(wrongType, 400, 'Content-Type 必须为 application/gzip')

      // 未注册的媒体类型也走统一 400（而不是 Fastify 默认 415）。
      const octetType = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/archives`,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/octet-stream',
          'x-macauth-archive-name': archive.file,
          'x-macauth-archive-sha256': archive.sha256,
        },
        payload: archive.gzip,
      })
      expectError(octetType, 400, 'Content-Type 必须为 application/gzip')

      expect(source.enabled).toBe(true)
    } finally {
      await ctx.close()
    }
  })

  it('uploads a snapshot referencing uploaded archives and exposes metadata, summary and source status', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archiveA = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)
      const archiveB = makeArchiveFixture(fixtures, 'audit-2026-09.db', 5)
      await uploadArchiveFixture(ctx.app, token, archiveA)
      await uploadArchiveFixture(ctx.app, token, archiveB)
      const main = makeMainFixture(fixtures)
      const manifest = makeManifest({ main, archives: [archiveA.entry, archiveB.entry] })

      const { data } = await uploadSnapshot(ctx.app, token, { manifest, mainPath: main.path })
      expect(data.id).toBeGreaterThan(0)
      expect(data.snapshotId).toBe(manifest.snapshotId)
      expect(data.snapshotSha256).toBe(main.sha256)
      expect(data.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

      const expectedSnapshot: AuthDataSnapshot = {
        id: data.id,
        sourceId: source.id,
        supplierName: 'Acme',
        sourceName: 'Main',
        snapshotId: manifest.snapshotId,
        generatedAt: manifest.generatedAt,
        receivedAt: data.receivedAt,
        appVersion: '2.2.0',
        schemaVersion: 3,
        uploadIntervalMinutes: 300,
        mainBytes: main.bytes,
        sha256: main.sha256,
        archiveCount: 2,
        archiveBytes: archiveA.bytes + archiveB.bytes,
        archives: [archiveA.entry, archiveB.entry],
        integrity: 'ok',
        summary: main.summary,
      }

      const detail = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}`,
        headers: { cookie },
      })
      expect(detail.statusCode).toBe(200)
      expect(detail.json()).toEqual({ success: true, data: expectedSnapshot })

      const list = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots`,
        headers: { cookie },
      })
      expect(list.json()).toEqual({
        success: true,
        data: { items: [expectedSnapshot], total: 1, page: 1, pageSize: 20 },
      })

      const filtered = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots?sourceId=${source.id}`,
        headers: { cookie },
      })
      expect(filtered.json().data).toEqual({ items: [expectedSnapshot], total: 1, page: 1, pageSize: 20 })

      const otherSource = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots?sourceId=999999`,
        headers: { cookie },
      })
      expect(otherSource.json().data).toEqual({ items: [], total: 0, page: 1, pageSize: 20 })

      const sources = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/sources`,
        headers: { cookie },
      })
      const listedSource = (sources.json().data.items as AuthDataSource[])[0]!
      expect(listedSource).toEqual({
        id: source.id,
        supplierName: 'Acme',
        name: 'Main',
        enabled: true,
        tokenPrefix: source.tokenPrefix,
        createdAt: source.createdAt,
        lastUploadAt: data.receivedAt,
        snapshotCount: 1,
        intervalMinutes: 300,
        status: 'ok',
        latest: expectedSnapshot,
      })

      // 数据源改名后，快照对象展示当前数据源名称。
      const renamed = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${source.id}`, {
        supplierName: 'Acme 2',
        name: 'Main 2',
      })
      expect(renamed.statusCode).toBe(200)
      const detailAfterRename = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}`,
        headers: { cookie },
      })
      expect(detailAfterRename.json().data).toMatchObject({ supplierName: 'Acme 2', sourceName: 'Main 2' })

      expectError(
        await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots/999999`, headers: { cookie } }),
        404,
        '快照不存在',
      )
      expectError(
        await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots/abc`, headers: { cookie } }),
        400,
      )
    } finally {
      await ctx.close()
    }
  })

  it('treats snapshot retries with the same snapshotId as idempotent and rejects conflicting content', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)
      await uploadArchiveFixture(ctx.app, token, archive)
      const main = makeMainFixture(fixtures)
      const snapshotId = randomUUID()
      const generatedAt = new Date().toISOString()
      const manifest = makeManifest({ snapshotId, generatedAt, main, archives: [archive.entry] })
      const pkg = buildSnapshotPackage({ manifest, mainPath: main.path })

      const first = await sendSnapshot(ctx.app, token, pkg.gzip)
      expect(first.statusCode, first.body).toBe(200)
      const firstData = first.json().data as AuthDataSnapshotUploadResult

      const retry = await sendSnapshot(ctx.app, token, pkg.gzip)
      expect(retry.statusCode, retry.body).toBe(200)
      expect(retry.json().data).toEqual(firstData)

      const afterRetry = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots`,
        headers: { cookie },
      })
      expect(afterRetry.json().data).toMatchObject({ total: 1, items: [{ id: firstData.id }] })

      // 同 snapshotId、不同生成时间与主库：409，不新增快照。
      const otherMain = makeMainFixture(fixtures, { auditRows: 9 })
      const conflicting = makeManifest({
        snapshotId,
        generatedAt: new Date(Date.now() + 1000).toISOString(),
        main: otherMain,
        archives: [archive.entry],
      })
      const conflictResponse = await sendSnapshot(
        ctx.app,
        token,
        buildSnapshotPackage({ manifest: conflicting, mainPath: otherMain.path }).gzip,
      )
      expectError(conflictResponse, 409, '同一 snapshotId 的快照内容不一致')

      const conflictAfter = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots`,
        headers: { cookie },
      })
      expect(conflictAfter.json().data).toMatchObject({ total: 1, items: [{ id: firstData.id }] })

      // 同主库、仅 manifest 的 generatedAt 变化：仍按内容不同 409。
      const manifestOnlyConflict = makeManifest({
        snapshotId,
        generatedAt: new Date(Date.parse(generatedAt) + 5000).toISOString(),
        main,
        archives: [archive.entry],
      })
      const manifestConflictResponse = await sendSnapshot(
        ctx.app,
        token,
        buildSnapshotPackage({ manifest: manifestOnlyConflict, mainPath: main.path }).gzip,
      )
      expectError(manifestConflictResponse, 409, '同一 snapshotId 的快照内容不一致')
    } finally {
      await ctx.close()
    }
  })

  it('returns 422 listing missing archive references without creating snapshots', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const sourceA = await createSource(ctx.app, cookie, 'Acme', 'A')
      const sourceB = await createSource(ctx.app, cookie, 'Acme', 'B')
      const archiveA = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)
      const archiveB = makeArchiveFixture(fixtures, 'audit-2026-09.db', 4)
      const main = makeMainFixture(fixtures)

      const listCount = async (): Promise<number> => {
        const response = await ctx.app.inject({
          method: 'GET',
          url: `${ADMIN_BASE}/snapshots`,
          headers: { cookie },
        })
        return response.json().data.total as number
      }

      // 归档尚未上传 → 422，精确错误信封。
      const manifestMissing = makeManifest({ main, archives: [archiveA.entry] })
      const missing = await sendSnapshot(
        ctx.app,
        sourceA.token,
        buildSnapshotPackage({ manifest: manifestMissing, mainPath: main.path }).gzip,
      )
      expect(missing.statusCode).toBe(422)
      expect(missing.json()).toEqual({
        success: false,
        message: '快照引用的归档尚未上传',
        errors: [`audit-2026-08.db:${archiveA.sha256}`],
      })
      expect(await listCount()).toBe(0)

      await uploadArchiveFixture(ctx.app, sourceA.token, archiveA)

      // 归档元数据（rows）与清单不一致 → 同样视为缺失 422。
      const manifestRowsMismatch = makeManifest({
        main,
        archives: [{ ...archiveA.entry, rows: archiveA.rows + 1 }],
      })
      const rowsMismatch = await sendSnapshot(
        ctx.app,
        sourceA.token,
        buildSnapshotPackage({ manifest: manifestRowsMismatch, mainPath: main.path }).gzip,
      )
      expect(rowsMismatch.statusCode).toBe(422)
      expect(rowsMismatch.json().errors).toEqual([`audit-2026-08.db:${archiveA.sha256}`])

      // 两个引用中只缺一个 → errors 只列出缺失项。
      const manifestOneMissing = makeManifest({ main, archives: [archiveA.entry, archiveB.entry] })
      const oneMissing = await sendSnapshot(
        ctx.app,
        sourceA.token,
        buildSnapshotPackage({ manifest: manifestOneMissing, mainPath: main.path }).gzip,
      )
      expect(oneMissing.statusCode).toBe(422)
      expect(oneMissing.json().errors).toEqual([`audit-2026-09.db:${archiveB.sha256}`])

      // 归档按数据源隔离：A 上传的归档对 B 不可见。
      const manifestForB = makeManifest({ main, archives: [archiveA.entry] })
      const crossSource = await sendSnapshot(
        ctx.app,
        sourceB.token,
        buildSnapshotPackage({ manifest: manifestForB, mainPath: main.path }).gzip,
      )
      expect(crossSource.statusCode).toBe(422)
      expect(crossSource.json().errors).toEqual([`audit-2026-08.db:${archiveA.sha256}`])
      expect(await listCount()).toBe(0)

      // B 上传同一归档后即可引用。
      await uploadArchiveFixture(ctx.app, sourceB.token, archiveA)
      await uploadSnapshot(ctx.app, sourceB.token, { manifest: manifestForB, mainPath: main.path })
      expect(await listCount()).toBe(1)
    } finally {
      await ctx.close()
    }
  })

  it('rejects malformed manifests and mismatched main.db metadata', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const main = makeMainFixture(fixtures)
      const archiveEntry: AuthDataArchiveEntry = {
        file: 'audit-2026-08.db',
        sha256: 'b'.repeat(64),
        bytes: 100,
        rows: 1,
      }
      const baseManifest = makeManifest({ main, archives: [] })

      const overridesList: Array<Record<string, unknown>> = [
        { format: 'other.snapshot' },
        { formatVersion: 2 },
        { snapshotId: 'not-a-uuid' },
        { generatedAt: '2026-12-30 05:35:00' },
        { generatedAt: '2026-12-30T05:35:00+08:00' },
        { generatedAt: '2026-02-31T05:35:00.000Z' },
        { appVersion: '' },
        { schemaVersion: 0 },
        { uploadIntervalMinutes: 0 },
        { uploadIntervalMinutes: 1441 },
        { uploadIntervalMinutes: 1.5 },
        { mainDatabase: { fileName: 'other.db', bytes: main.bytes, sha256: main.sha256 } },
        { mainDatabase: { fileName: 'main.db', bytes: main.bytes, sha256: main.sha256.toUpperCase() } },
        { archiveSet: [{ file: 'audit-2026-8.db', sha256: 'c'.repeat(64), bytes: 1, rows: 1 }] },
        { archiveSet: [{ file: 'audit-2026-08.db', sha256: 'xyz', bytes: 1, rows: 1 }] },
        { archiveSet: [{ file: 'audit-2026-08.db', sha256: 'c'.repeat(64), bytes: -1, rows: 1 }] },
        { archiveSet: 'none' },
        { archiveSet: [archiveEntry, { ...archiveEntry }] },
        {
          archiveSet: [
            archiveEntry,
            { ...archiveEntry, file: 'audit-2026-09.db' },
          ],
        },
      ]
      // 大写 UUID 会被规范化接受，单独验证；其余均应 400。
      const uppercaseId = randomUUID().toUpperCase()
      const uppercaseManifest = { ...baseManifest, snapshotId: uppercaseId }
      const uppercaseResponse = await sendSnapshot(
        ctx.app,
        token,
        buildSnapshotPackage({ manifest: uppercaseManifest, mainPath: main.path }).gzip,
      )
      expect(uppercaseResponse.statusCode, uppercaseResponse.body).toBe(200)
      expect(uppercaseResponse.json().data.snapshotId).toBe(uppercaseId.toLowerCase())

      for (const overrides of overridesList) {
        const manifest = { ...baseManifest, ...overrides }
        const response = await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({ manifest, mainPath: main.path }).gzip,
        )
        expect(response.statusCode, `${JSON.stringify(overrides)} → ${response.body.slice(0, 300)}`).toBe(400)
        const body = response.json() as { success: boolean; message: string; errors?: string[] }
        expect(body.success).toBe(false)
        expect(Array.isArray(body.errors)).toBe(true)
      }

      // 主库哈希/大小与清单不符。
      const hashMismatch = makeManifest({
        main: { bytes: main.bytes, sha256: 'a'.repeat(64) },
      })
      expectError(
        await sendSnapshot(ctx.app, token, buildSnapshotPackage({ manifest: hashMismatch, mainPath: main.path }).gzip),
        400,
        'main.db 的 SHA-256 与清单不一致',
      )
      const sizeMismatch = makeManifest({
        main: { bytes: main.bytes + 1, sha256: main.sha256 },
      })
      expectError(
        await sendSnapshot(ctx.app, token, buildSnapshotPackage({ manifest: sizeMismatch, mainPath: main.path }).gzip),
        400,
        'main.db 大小与清单不一致',
      )

      // manifest.json 非 JSON / 非对象 / 非法 UTF-8。
      for (const raw of [Buffer.from('{bad json'), Buffer.from('[]'), Buffer.from([0xff, 0xfe, 0x00, 0x7b])]) {
        expectError(
          await sendSnapshot(
            ctx.app,
            token,
            buildSnapshotPackage({ manifest: baseManifest, mainPath: main.path, manifestRaw: raw }).gzip,
          ),
          400,
        )
      }

      // 缺 manifest.json / 缺 main.db。
      expectError(
        await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({ manifest: baseManifest, mainPath: main.path, omitManifest: true }).gzip,
        ),
        400,
        '快照包缺少 manifest.json',
      )
      expectError(
        await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({ manifest: baseManifest, mainPath: main.path, omitMain: true }).gzip,
        ),
        400,
        '快照包缺少 main.db',
      )

      // 只有上面的 1 个大写 UUID 快照成功，其余失败请求都没有落库。
      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots`, headers: { cookie } })
      expect(list.json().data.total).toBe(1)
    } finally {
      await ctx.close()
    }
  })

  it('rejects unsafe, duplicate, truncated and corrupt package entries', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const main = makeMainFixture(fixtures)
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 2)
      const manifest = makeManifest({ main, archives: [] })
      const validPkg = buildSnapshotPackage({ manifest, mainPath: main.path })
      const tmpDir = join(ctx.config.dataDir, 'auth-data', 'tmp')

      const expectBundleRejected = async (gzip: Buffer, message: string | RegExp) => {
        const response = await sendSnapshot(ctx.app, token, gzip)
        expectError(response, 400, message)
        expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
      }

      // 上传包只允许 manifest.json 与 main.db。
      await expectBundleRejected(
        buildSnapshotPackage({
          manifest,
          mainPath: main.path,
          extraEntries: [{ name: 'archives/audit-2026-08.db', data: archive.raw }],
        }).gzip,
        '快照包包含不允许的条目',
      )
      await expectBundleRejected(
        buildSnapshotPackage({
          manifest,
          mainPath: main.path,
          extraEntries: [{ name: 'notes.txt', data: Buffer.from('hello') }],
        }).gzip,
        '快照包包含不允许的条目',
      )

      // 各类目录穿越/绝对路径/Windows 路径。
      for (const evilName of [
        '../evil.txt',
        'archives/../../evil.txt',
        '/abs-evil.txt',
        'C:/evil.txt',
        '..\\evil.txt',
        'archives/..\\evil.txt',
      ]) {
        const response = await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({
            manifest,
            mainPath: main.path,
            extraEntries: [{ name: evilName, data: Buffer.from('evil') }],
          }).gzip,
        )
        expectError(response, 400)
        for (const dir of [ctx.dir, ctx.config.dataDir, join(ctx.config.dataDir, 'auth-data')]) {
          expect(existsSync(join(dir, 'evil.txt'))).toBe(false)
          expect(existsSync(join(dir, 'abs-evil.txt'))).toBe(false)
        }
        expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
      }

      // 重复条目（main.db / manifest.json）。
      await expectBundleRejected(
        buildSnapshotPackage({
          manifest,
          mainPath: main.path,
          extraEntries: [{ name: 'main.db', data: main.raw }],
        }).gzip,
        /重复条目/,
      )
      await expectBundleRejected(
        buildSnapshotPackage({
          manifest,
          mainPath: main.path,
          extraEntries: [{ name: 'manifest.json', data: Buffer.from(validPkg.manifestText!) }],
        }).gzip,
        /重复条目/,
      )

      // 校验和损坏。
      const entries = [
        { name: 'manifest.json', data: Buffer.from(validPkg.manifestText!) },
        { name: 'main.db', data: main.raw },
      ]
      const tar = buildTar(entries)
      const badChecksum = Buffer.from(tar)
      badChecksum[0] = badChecksum[0]! ^ 0xff
      await expectBundleRejected(gzipSync(badChecksum), /校验和/)

      // 截断的 tar 包。
      await expectBundleRejected(gzipSync(tar.subarray(0, 600)), /截断|不完整|损坏/)
      // 缺少结束标记（两个全零块）的 tar 包。
      await expectBundleRejected(gzipSync(tar.subarray(0, tar.length - 1024)), /结束标记/)

      // 非 gzip 数据 / 错误 Content-Type。
      await expectBundleRejected(Buffer.from('not gzip'), /gzip/)
      const wrongType = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/snapshots`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: JSON.stringify({}),
      })
      expectError(wrongType, 400, 'Content-Type 必须为 application/gzip')

      // 全部失败，没有快照落库。
      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots`, headers: { cookie } })
      expect(list.json().data.total).toBe(0)
    } finally {
      await ctx.close()
    }
  })

  it('rejects main databases failing integrity, schema version, core table or column checks', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')

      const attempt = async (mainPath: string, schemaVersion = 3, message?: string | RegExp) => {
        const raw = readFileSync(mainPath)
        const manifest = makeManifest({
          main: { bytes: raw.length, sha256: sha256(raw) },
          schemaVersion,
        })
        const response = await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({ manifest, mainPath }).gzip,
        )
        expectError(response, 400, message)
      }

      // schema_version 与清单不一致。
      const oldMain = makeMainFixture(fixtures, { schemaVersion: 2 })
      await attempt(oldMain.path, 3, /schema_version 与清单不一致/)

      // 缺少核心表 / 字段。
      const rawDb = (name: string, sql: string): string => {
        const path = join(fixtures, `${name}-${randomUUID()}.db`)
        const db = new DatabaseSync(path)
        try {
          db.exec(sql)
        } finally {
          db.close()
        }
        return path
      }

      const missingAuthCodes = rawDb(
        'missing-auth-codes',
        `CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         INSERT INTO schema_meta (key, value) VALUES ('schema_version', '3');
         CREATE TABLE audit_logs (id INTEGER PRIMARY KEY);`,
      )
      await attempt(missingAuthCodes, 3, /主库缺少核心表/)

      const missingAuditLogs = rawDb(
        'missing-audit-logs',
        `CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         INSERT INTO schema_meta (key, value) VALUES ('schema_version', '3');
         CREATE TABLE auth_codes (id INTEGER PRIMARY KEY, pid TEXT, status TEXT);`,
      )
      await attempt(missingAuditLogs, 3, /主库缺少核心表/)

      const missingSchemaMeta = rawDb(
        'missing-schema-meta',
        `CREATE TABLE auth_codes (id INTEGER PRIMARY KEY, pid TEXT, status TEXT);
         CREATE TABLE audit_logs (id INTEGER PRIMARY KEY);`,
      )
      await attempt(missingSchemaMeta, 3, /主库缺少核心表/)

      const missingStatusColumn = rawDb(
        'missing-status',
        `CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         INSERT INTO schema_meta (key, value) VALUES ('schema_version', '3');
         CREATE TABLE auth_codes (id INTEGER PRIMARY KEY, pid TEXT);
         CREATE TABLE audit_logs (id INTEGER PRIMARY KEY);`,
      )
      await attempt(missingStatusColumn, 3, /auth_codes 缺少必要字段/)

      const invalidSchemaValue = rawDb(
        'invalid-schema-value',
        `CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         INSERT INTO schema_meta (key, value) VALUES ('schema_version', 'abc');
         CREATE TABLE auth_codes (id INTEGER PRIMARY KEY, pid TEXT, status TEXT);
         CREATE TABLE audit_logs (id INTEGER PRIMARY KEY);`,
      )
      await attempt(invalidSchemaValue, 3, /schema_version/)

      // 损坏的 SQLite 文件（quick_check 抛出 malformed）。
      const healthy = makeMainFixture(fixtures)
      const corrupted = Buffer.from(healthy.raw)
      corrupted.fill(0xff, 4096, 4096 + 200)
      const corruptedPath = join(fixtures, `${randomUUID()}.db`)
      writeFileSync(corruptedPath, corrupted)
      const corruptedManifest = makeManifest({
        main: { bytes: corrupted.length, sha256: sha256(corrupted) },
        schemaVersion: 3,
      })
      expectError(
        await sendSnapshot(
          ctx.app,
          token,
          buildSnapshotPackage({ manifest: corruptedManifest, mainPath: corruptedPath }).gzip,
        ),
        400,
        /主库校验失败|quick_check/,
      )

      // 根本不是 SQLite 的文件。
      const textPath = join(fixtures, `${randomUUID()}.db`)
      writeFileSync(textPath, 'this is not a sqlite database at all')
      await attempt(textPath, 3, /主库校验失败|主库 quick_check/)

      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots`, headers: { cookie } })
      expect(list.json().data.total).toBe(0)
    } finally {
      await ctx.close()
    }
  })

  it('accepts older snapshots without import_batches and reports importBatchCount 0', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const main = makeMainFixture(fixtures, {
        includeImportBatches: false,
        codes: [
          { pid: 'PID-A', status: 'available' },
          { pid: 'PID-A', status: 'assigned' },
          { pid: 'PID-A', status: 'assigned' },
          { pid: 'PID-B', status: 'available' },
        ],
        auditRows: 6,
      })
      expect(main.summary).toEqual({
        totalCodes: 4,
        availableCodes: 2,
        assignedCodes: 2,
        pidCount: 2,
        auditCount: 6,
        importBatchCount: 0,
      })
      const manifest = makeManifest({ main, archives: [] })
      const { data } = await uploadSnapshot(ctx.app, token, { manifest, mainPath: main.path })

      const detail = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}`,
        headers: { cookie },
      })
      expect(detail.statusCode).toBe(200)
      expect(detail.json().data.summary).toEqual(main.summary)
      expect(detail.json().data).toMatchObject({ sourceId: source.id, archiveCount: 0, archiveBytes: 0, archives: [] })
    } finally {
      await ctx.close()
    }
  })

  it('paginates/filters snapshots and derives ok/stale/never/disabled source status', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const zeta = await createSource(ctx.app, cookie, 'Zeta', 'Z')
      const sourceB = await createSource(ctx.app, cookie, 'Acme', 'B')
      const sourceA = await createSource(ctx.app, cookie, 'Acme', 'A')

      const a1 = makeMainFixture(fixtures, { auditRows: 1 })
      const b1 = makeMainFixture(fixtures, { auditRows: 2 })
      const a2 = makeMainFixture(fixtures, { auditRows: 3 })
      const upload = async (token: string, main: MainFixture, snapshotId = randomUUID()) => {
        const manifest = makeManifest({ snapshotId, main, uploadIntervalMinutes: 1 })
        return uploadSnapshot(ctx.app, token, { manifest, mainPath: main.path })
      }

      const firstA = await upload(sourceA.token, a1)
      const firstB = await upload(sourceB.token, b1)
      const secondA = await upload(sourceA.token, a2)

      const list = async (query = ''): Promise<any> => {
        const response = await ctx.app.inject({
          method: 'GET',
          url: `${ADMIN_BASE}/snapshots${query}`,
          headers: { cookie },
        })
        expect(response.statusCode, response.body).toBe(200)
        return response.json().data
      }

      const all = await list()
      expect(all.total).toBe(3)
      expect(all.page).toBe(1)
      expect(all.pageSize).toBe(20)
      expect(all.items.map((item: AuthDataSnapshot) => item.id)).toEqual([
        secondA.data.id,
        firstB.data.id,
        firstA.data.id,
      ])

      const forA = await list(`?sourceId=${sourceA.source.id}`)
      expect(forA.total).toBe(2)
      expect(forA.items.map((item: AuthDataSnapshot) => item.id)).toEqual([secondA.data.id, firstA.data.id])

      const page1 = await list(`?sourceId=${sourceA.source.id}&page=1&pageSize=1`)
      expect(page1).toMatchObject({ total: 2, page: 1, pageSize: 1 })
      expect(page1.items.map((item: AuthDataSnapshot) => item.id)).toEqual([secondA.data.id])
      const page2 = await list(`?sourceId=${sourceA.source.id}&page=2&pageSize=1`)
      expect(page2.items.map((item: AuthDataSnapshot) => item.id)).toEqual([firstA.data.id])
      const page3 = await list(`?sourceId=${sourceA.source.id}&page=3&pageSize=1`)
      expect(page3.items).toEqual([])
      expect(page3.total).toBe(2)
      const maxPageSize = await list('?pageSize=100')
      expect(maxPageSize.pageSize).toBe(100)
      const unknownSource = await list('?sourceId=999999')
      expect(unknownSource).toEqual({ items: [], total: 0, page: 1, pageSize: 20 })

      for (const query of ['?page=0', '?page=abc', '?page=1.5', '?pageSize=0', '?pageSize=101', '?sourceId=abc', '?sourceId=0']) {
        const response = await ctx.app.inject({
          method: 'GET',
          url: `${ADMIN_BASE}/snapshots${query}`,
          headers: { cookie },
        })
        expectError(response, 400)
      }

      const readSources = async (): Promise<AuthDataSource[]> => {
        const response = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/sources`, headers: { cookie } })
        expect(response.statusCode).toBe(200)
        return response.json().data.items as AuthDataSource[]
      }
      const findSource = (items: AuthDataSource[], id: number): AuthDataSource => items.find((item) => item.id === id)!

      // 数据源按 supplierName/name/id 排序；未上报为 never。
      let sources = await readSources()
      expect(sources.map((item) => `${item.supplierName}/${item.name}`)).toEqual(['Acme/A', 'Acme/B', 'Zeta/Z'])
      expect(findSource(sources, zeta.source.id)).toMatchObject({
        status: 'never',
        latest: null,
        lastUploadAt: null,
        intervalMinutes: null,
        snapshotCount: 0,
      })

      sources = await readSources()
      const sourceAOk = findSource(sources, sourceA.source.id)
      expect(sourceAOk.status).toBe('ok')
      expect(sourceAOk.snapshotCount).toBe(2)
      expect(sourceAOk.intervalMinutes).toBe(1)
      expect(sourceAOk.lastUploadAt).toBe(secondA.data.receivedAt)
      expect(sourceAOk.latest?.id).toBe(secondA.data.id)
      expect(findSource(sources, sourceB.source.id)).toMatchObject({ status: 'ok', snapshotCount: 1 })

      // 2 小时前的接收时间 + interval=1 → 2*1+60=62 分钟阈值 → stale。
      const oldReceivedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
      const db = new DatabaseSync(ctx.config.databasePath)
      try {
        db.exec('PRAGMA busy_timeout=5000')
        db.prepare('UPDATE auth_data_snapshots SET received_at = ? WHERE source_id = ?').run(
          oldReceivedAt,
          sourceA.source.id,
        )
      } finally {
        db.close()
      }

      sources = await readSources()
      const staleA = findSource(sources, sourceA.source.id)
      expect(staleA.status).toBe('stale')
      expect(staleA.lastUploadAt).toBe(oldReceivedAt)
      expect(staleA.latest?.receivedAt).toBe(oldReceivedAt)
      expect(staleA.latest?.id).toBe(secondA.data.id)
      expect(findSource(sources, sourceB.source.id).status).toBe('ok')

      // 停用优先 disabled；重新启用后按快照时间回到 stale。
      const disabled = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${sourceA.source.id}`, {
        enabled: false,
      })
      expect(disabled.json().data.source.status).toBe('disabled')
      expect(disabled.json().data.source.latest?.id).toBe(secondA.data.id)
      const reEnabled = await adminJson(ctx.app, cookie, 'PUT', `${ADMIN_BASE}/sources/${sourceA.source.id}`, {
        enabled: true,
      })
      expect(reEnabled.json().data.source.status).toBe('stale')
    } finally {
      await ctx.close()
    }
  })

  it('downloads the complete offline package (manifest + main.db + archives) and cleans temp files', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)
      await uploadArchiveFixture(ctx.app, token, archive)
      const main = makeMainFixture(fixtures)
      const manifest = makeManifest({ main, archives: [archive.entry] })
      const { data, manifestText } = await uploadSnapshot(ctx.app, token, { manifest, mainPath: main.path })

      const download = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}/download`,
        headers: { cookie },
      })
      expect(download.statusCode, download.body.slice(0, 300)).toBe(200)
      expect(download.headers['content-type']).toMatch(/^application\/gzip/)
      expect(download.headers['content-disposition']).toBe(
        `attachment; filename="auth-data-${source.id}-${manifest.snapshotId.replace(/-/g, '').slice(0, 8)}.tar.gz"`,
      )
      expect(String(download.headers['content-disposition'])).toMatch(/^attachment; filename="auth-data-\d+-[0-9a-f]{8}\.tar\.gz"$/)
      expect(Number(download.headers['content-length'])).toBe(download.rawPayload.length)

      const entries = readTarGz(download.rawPayload)
      expect(entries.map((entry) => entry.name)).toEqual([
        'manifest.json',
        'main.db',
        'archives/audit-2026-08.db',
      ])
      expect(entries[0]!.data.equals(Buffer.from(manifestText!, 'utf8'))).toBe(true)
      expect(JSON.parse(entries[0]!.data.toString('utf8'))).toEqual(manifest)
      expect(entries[1]!.data.equals(main.raw)).toBe(true)
      expect(sha256(entries[1]!.data)).toBe(main.sha256)
      expect(entries[2]!.data.equals(archive.raw)).toBe(true)
      expect(sha256(entries[2]!.data)).toBe(archive.sha256)

      // 归档集合为空时，完整包只有 manifest.json 与 main.db。
      const sourceB = await createSource(ctx.app, cookie, 'Acme', 'EmptyArchives')
      const mainB = makeMainFixture(fixtures)
      const manifestB = makeManifest({ main: mainB, archives: [] })
      const uploadedB = await uploadSnapshot(ctx.app, sourceB.token, { manifest: manifestB, mainPath: mainB.path })
      const downloadB = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${uploadedB.data.id}/download`,
        headers: { cookie },
      })
      expect(downloadB.statusCode).toBe(200)
      expect(readTarGz(downloadB.rawPayload).map((entry) => entry.name)).toEqual(['manifest.json', 'main.db'])

      // 下载需要管理员会话；不存在 404；非法 id 400。
      expectError(
        await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots/${data.id}/download` }),
        401,
      )
      expectError(
        await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots/999999/download`, headers: { cookie } }),
        404,
        '快照不存在',
      )
      expectError(
        await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots/abc/download`, headers: { cookie } }),
        400,
      )

      // 临时下载包在发送后清理。
      const tmpDir = join(ctx.config.dataDir, 'auth-data', 'tmp')
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
    } finally {
      await ctx.close()
    }
  })

  it('refuses download with JSON errors when archive or main files are missing/corrupted', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { source, token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const archive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 3)
      await uploadArchiveFixture(ctx.app, token, archive)
      const main = makeMainFixture(fixtures)
      const manifest = makeManifest({ main, archives: [archive.entry] })
      const { data } = await uploadSnapshot(ctx.app, token, { manifest, mainPath: main.path })

      const archivePath = join(ctx.config.dataDir, 'auth-data', 'archives', String(source.id), `${archive.sha256}.db`)
      const mainPath = join(
        ctx.config.dataDir,
        'auth-data',
        'snapshots',
        String(source.id),
        `${manifest.snapshotId}.db`,
      )
      const tmpDir = join(ctx.config.dataDir, 'auth-data', 'tmp')
      expect(existsSync(archivePath)).toBe(true)
      expect(existsSync(mainPath)).toBe(true)

      const download = () =>
        ctx.app.inject({
          method: 'GET',
          url: `${ADMIN_BASE}/snapshots/${data.id}/download`,
          headers: { cookie },
        })

      // 归档存储文件丢失 → 409 JSON，不返回半截包。
      rmSync(archivePath)
      const missingArchive = await download()
      expectError(missingArchive, 409, '归档资产缺失或与清单不一致，无法生成完整下载包')
      expect(missingArchive.json().errors).toEqual([`audit-2026-08.db:${archive.sha256}`])
      expect(missingArchive.headers['content-type']).toMatch(/application\/json/)
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)

      // 幂等重传同一归档修复丢失的存储文件，之后下载恢复。
      await uploadArchiveFixture(ctx.app, token, archive)
      expect(existsSync(archivePath)).toBe(true)
      const repaired = await download()
      expect(repaired.statusCode, repaired.body.slice(0, 200)).toBe(200)
      expect(readTarGz(repaired.rawPayload).map((entry) => entry.name)).toEqual([
        'manifest.json',
        'main.db',
        'archives/audit-2026-08.db',
      ])

      // 存储的归档被篡改：生成完整包时哈希校验失败 → 500 JSON，不发送损坏包。
      const original = readFileSync(archivePath)
      writeFileSync(archivePath, Buffer.alloc(original.length, 0x5a))
      const corrupted = await download()
      expectError(corrupted, 500, /生成完整下载包失败/)
      expect(corrupted.headers['content-type']).toMatch(/application\/json/)
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)

      // 主库文件丢失 → 409 JSON。
      rmSync(mainPath)
      const missingMain = await download()
      expectError(missingMain, 409, '快照主库文件缺失，无法生成完整下载包')
      expect(missingMain.headers['content-type']).toMatch(/application\/json/)
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
    } finally {
      await ctx.close()
    }
  })

  it('streams snapshot and archive uploads larger than the global 2 MiB body limit', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')

      // 主库含 3 MiB 不可压缩随机数据：gzip 后的快照包 > 2 MiB。
      const main = makeMainFixture(fixtures, { randomBlobBytes: 3 * 1024 * 1024 })
      expect(main.bytes).toBeGreaterThan(2 * 1024 * 1024)
      const manifest = makeManifest({ main, archives: [] })
      const pkg = buildSnapshotPackage({ manifest, mainPath: main.path })
      expect(pkg.gzip.length).toBeGreaterThan(2 * 1024 * 1024)

      const upload = await sendSnapshot(ctx.app, token, pkg.gzip)
      expect(upload.statusCode, upload.body.slice(0, 300)).toBe(200)
      const data = upload.json().data as AuthDataSnapshotUploadResult

      // 无 Content-Length 的 chunked 流式请求同样可以上传 >2 MiB 快照。
      const streamedManifest = makeManifest({ main, archives: [] })
      const streamedPackage = buildSnapshotPackage({ manifest: streamedManifest, mainPath: main.path })
      const streamed = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/snapshots`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/gzip' },
        payload: Readable.from([streamedPackage.gzip]),
      })
      expect(streamed.statusCode, streamed.body.slice(0, 300)).toBe(200)
      expect(streamed.json().data.snapshotId).toBe(streamedManifest.snapshotId)
      const detail = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}`,
        headers: { cookie },
      })
      expect(detail.statusCode).toBe(200)
      expect(detail.json().data).toMatchObject({ mainBytes: main.bytes, sha256: main.sha256, summary: main.summary })

      // 下载同样 > 2 MiB，独立解包校验内容一致。
      const download = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/snapshots/${data.id}/download`,
        headers: { cookie },
      })
      expect(download.statusCode).toBe(200)
      expect(download.rawPayload.length).toBeGreaterThan(2 * 1024 * 1024)
      const downloaded = readTarGz(download.rawPayload)
      expect(downloaded.map((entry) => entry.name)).toEqual(['manifest.json', 'main.db'])
      expect(downloaded[1]!.data.equals(main.raw)).toBe(true)

      // 归档上传同样支持 > 2 MiB 的 gzip 请求体。
      const largeArchive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 2, {
        randomBlobBytes: 2.5 * 1024 * 1024,
      })
      expect(largeArchive.gzip.length).toBeGreaterThan(2 * 1024 * 1024)
      const archiveUpload = await sendArchive(ctx.app, token, {
        name: largeArchive.file,
        sha256: largeArchive.sha256,
        gzip: largeArchive.gzip,
      })
      expect(archiveUpload.statusCode, archiveUpload.body.slice(0, 300)).toBe(200)
      expect(archiveUpload.json().data).toEqual(largeArchive.entry)

      const tmpDir = join(ctx.config.dataDir, 'auth-data', 'tmp')
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
    } finally {
      await ctx.close()
    }
  })

  it('enforces module upload/extracted size limits with 413 JSON errors', async () => {
    const ctx = await createContextWithModuleConfig({
      maxUploadBytes: 64 * 1024,
      maxExtractedBytes: 128 * 1024,
    })
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const fixtures = fixturesDir(ctx.dir)
      const { token } = await createSource(ctx.app, cookie, 'Acme', 'Main')
      const tmpDir = join(ctx.config.dataDir, 'auth-data', 'tmp')
      const archivesDir = join(ctx.config.dataDir, 'auth-data', 'archives')

      // 压缩请求体超过 64 KiB → 413（content-length 预检）。
      const bigArchive = makeArchiveFixture(fixtures, 'audit-2026-08.db', 2, { randomBlobBytes: 200 * 1024 })
      expect(bigArchive.gzip.length).toBeGreaterThan(64 * 1024)
      const compressedTooLarge = await sendArchive(ctx.app, token, {
        name: bigArchive.file,
        sha256: bigArchive.sha256,
        gzip: bigArchive.gzip,
      })
      expectError(compressedTooLarge, 413, /归档上传内容过大/)
      expect(listFilesRecursive(archivesDir)).toHaveLength(0)

      // 没有 Content-Length 时也按流累计字节命中上限（chunked 上传）。
      const streamedTooLarge = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/archives`,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/gzip',
          'x-macauth-archive-name': bigArchive.file,
          'x-macauth-archive-sha256': bigArchive.sha256,
        },
        payload: Readable.from([bigArchive.gzip]),
      })
      expectError(streamedTooLarge, 413, /归档上传内容过大/)
      expect(listFilesRecursive(archivesDir)).toHaveLength(0)

      const bigMain = makeMainFixture(fixtures, { randomBlobBytes: 200 * 1024 })
      const bigManifest = makeManifest({ main: bigMain })
      const bigSnapshot = buildSnapshotPackage({ manifest: bigManifest, mainPath: bigMain.path })
      expect(bigSnapshot.gzip.length).toBeGreaterThan(64 * 1024)
      expectError(await sendSnapshot(ctx.app, token, bigSnapshot.gzip), 413, /快照上传内容过大/)

      // 压缩后很小但解压后超过 128 KiB → 413（解压流式限额）。
      const bombArchive = makeArchiveFixture(fixtures, 'audit-2026-09.db', 2, {
        compressibleBlobBytes: 300 * 1024,
      })
      expect(bombArchive.bytes).toBeGreaterThan(128 * 1024)
      expect(bombArchive.gzip.length).toBeLessThan(64 * 1024)
      expectError(
        await sendArchive(ctx.app, token, {
          name: bombArchive.file,
          sha256: bombArchive.sha256,
          gzip: bombArchive.gzip,
        }),
        413,
        /归档解压后过大/,
      )

      const bombMain = makeMainFixture(fixtures, { compressibleBlobBytes: 300 * 1024 })
      expect(bombMain.bytes).toBeGreaterThan(128 * 1024)
      const bombManifest = makeManifest({ main: bombMain })
      const bombSnapshot = buildSnapshotPackage({ manifest: bombManifest, mainPath: bombMain.path })
      expect(bombSnapshot.gzip.length).toBeLessThan(64 * 1024)
      expectError(await sendSnapshot(ctx.app, token, bombSnapshot.gzip), 413, /快照包解压后过大/)

      // 没有任何数据被部分写入。
      expect(listFilesRecursive(archivesDir)).toHaveLength(0)
      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/snapshots`, headers: { cookie } })
      expect(list.json().data.total).toBe(0)
      expect(await waitFor(() => listFilesRecursive(tmpDir).length === 0)).toBe(true)
    } finally {
      await ctx.close()
    }
  })

  it('returns JSON 401/404 envelopes for unknown admin and device paths', async () => {
    const ctx = await createTestContext()
    try {
      const anonymousRequests: Array<{ method: 'GET' | 'POST' | 'PUT'; url: string; payload?: string }> = [
        { method: 'GET', url: `${ADMIN_BASE}/sources` },
        { method: 'POST', url: `${ADMIN_BASE}/sources`, payload: '{}' },
        { method: 'PUT', url: `${ADMIN_BASE}/sources/1`, payload: '{}' },
        { method: 'POST', url: `${ADMIN_BASE}/sources/1/token`, payload: '{}' },
        { method: 'GET', url: `${ADMIN_BASE}/snapshots` },
        { method: 'GET', url: `${ADMIN_BASE}/snapshots/1` },
        { method: 'GET', url: `${ADMIN_BASE}/snapshots/1/download` },
      ]
      for (const request of anonymousRequests) {
        const response = await ctx.app.inject({
          method: request.method,
          url: request.url,
          headers: request.payload === undefined ? undefined : { 'content-type': 'application/json' },
          payload: request.payload,
        })
        expect(response.statusCode, `${request.method} ${request.url}`).toBe(401)
        expect(response.json()).toEqual({ success: false, message: '未登录或登录已失效' })
      }

      const cookie = await loginCookie(ctx.app, ctx.config)

      // 未知管理路径：已登录 404，未登录 401。
      const unknownAdmin = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/not-exists`,
        headers: { cookie },
      })
      expectError(unknownAdmin, 404, '接口不存在')
      const anonymousUnknownAdmin = await ctx.app.inject({
        method: 'GET',
        url: `${ADMIN_BASE}/not-exists`,
      })
      expectError(anonymousUnknownAdmin, 401, '未登录或登录已失效')

      // 未知设备路径 / 方法：404 JSON。
      for (const request of [
        { method: 'GET' as const, url: `${DEVICE_BASE}/not-exists` },
        { method: 'GET' as const, url: `${DEVICE_BASE}/archives` },
        { method: 'GET' as const, url: `${DEVICE_BASE}/snapshots` },
        { method: 'POST' as const, url: `${DEVICE_BASE}/sources` },
      ]) {
        const response = await ctx.app.inject(request)
        expectError(response, 404, '接口不存在')
      }

      // 管理端会话 Cookie 不能替代上报令牌。
      const cookieOnly = await ctx.app.inject({
        method: 'POST',
        url: `${DEVICE_BASE}/snapshots`,
        headers: { cookie, 'content-type': 'application/gzip' },
        payload: gzipSync(Buffer.from('data')),
      })
      expectError(cookieOnly, 401)

      // 正常管理端路由仍可访问。
      const sources = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/sources`, headers: { cookie } })
      expect(sources.statusCode).toBe(200)
      expect(sources.json()).toEqual({ success: true, data: { items: [] } })
    } finally {
      await ctx.close()
    }
  })
})
