import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../server/app.js'
import type { AppConfig } from '../server/config.js'
import { Database } from '../server/db/database.js'
import { parsePullToken } from '../server/modules/auth_code/device_remarks/index.js'
import type {
  DeviceRemark,
  DeviceRemarksPage,
  DeviceRemarksPullData,
} from '../shared/device-remarks.js'
import { createTestContext, loginCookie } from './helpers.js'

const ADMIN_BASE = '/api/admin/auth_code/device_remarks/v1'
const DEVICE_BASE = '/api/device/auth_code/device_remarks/v1'
const PULL_TOKEN = 'test-device-remarks-pull-token-0001'
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

interface Envelope<T> {
  success: boolean
  data: T
  message?: string
  errors?: string[]
}

function adminRequest(
  app: FastifyInstance,
  cookie: string | undefined,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
) {
  return app.inject({
    method,
    url: `${ADMIN_BASE}${path}`,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  })
}

function pull(app: FastifyInstance, authorization?: string) {
  return app.inject({
    method: 'GET',
    url: `${DEVICE_BASE}/remarks`,
    ...(authorization !== undefined ? { headers: { authorization } } : {}),
  })
}

function createRemark(app: FastifyInstance, cookie: string, pid: string, remark: string) {
  return adminRequest(app, cookie, 'POST', '/remarks', { pid, remark })
}

function versionOf(items: DeviceRemarksPullData['items']): string {
  return createHash('sha256')
    .update(JSON.stringify(items.map((item) => [item.pid, item.remark])))
    .digest('hex')
}

describe('device_remarks admin API', () => {
  it('protects admin routes and supports CRUD, validation, search, pagination and sorting', async () => {
    const ctx = await createTestContext({ modules: { 'device-remarks': { pullToken: PULL_TOKEN } } })
    try {
      for (const [method, path] of [
        ['GET', '/remarks'],
        ['POST', '/remarks'],
        ['PUT', '/remarks/1'],
        ['DELETE', '/remarks/1'],
      ] as const) {
        const response = await adminRequest(ctx.app, undefined, method, path, method === 'GET' ? undefined : {})
        expect(response.statusCode, `${method} ${path}`).toBe(401)
        expect(response.json()).toEqual({ success: false, message: '未登录或登录已失效' })
      }

      const cookie = await loginCookie(ctx.app, ctx.config)

      for (const body of [
        {},
        { pid: '  ', remark: '备注' },
        { pid: 'P'.repeat(101), remark: '备注' },
        { pid: 123, remark: '备注' },
        { pid: 'P1', remark: '   ' },
        { pid: 'P1', remark: 'x'.repeat(201) },
        { pid: 'P1', remark: 5 },
      ]) {
        const response = await adminRequest(ctx.app, cookie, 'POST', '/remarks', body)
        expect(response.statusCode, JSON.stringify(body)).toBe(400)
        expect(response.json().success).toBe(false)
      }
      expect((await adminRequest(ctx.app, cookie, 'POST', '/remarks', ['x'])).statusCode).toBe(400)

      const p1001 = await createRemark(ctx.app, cookie, '  P1001  ', '  智能网关产品  ')
      expect(p1001.statusCode).toBe(200)
      const p1001Remark = (p1001.json() as Envelope<{ remark: DeviceRemark }>).data.remark
      expect(p1001Remark).toMatchObject({ pid: 'P1001', remark: '智能网关产品' })
      expect(p1001Remark.id).toBeGreaterThan(0)
      expect(p1001Remark.createdAt).toMatch(ISO_PATTERN)
      expect(p1001Remark.updatedAt).toBe(p1001Remark.createdAt)

      const alpha = (await createRemark(ctx.app, cookie, 'alpha', 'Alpha 产品')).json() as Envelope<{
        remark: DeviceRemark
      }>
      const zeta = (await createRemark(ctx.app, cookie, 'Zeta', '100% 备注')).json() as Envelope<{
        remark: DeviceRemark
      }>
      const beta = (await createRemark(ctx.app, cookie, 'beta', 'Beta 备注')).json() as Envelope<{
        remark: DeviceRemark
      }>
      expect((await createRemark(ctx.app, cookie, 'P1001', '重复')).statusCode).toBe(409)

      // 默认按 PID 忽略大小写排序；分页边界与搜索（含 LIKE 通配符转义）均正确。
      const list = await adminRequest(ctx.app, cookie, 'GET', '/remarks')
      expect(list.statusCode).toBe(200)
      const listed = (list.json() as Envelope<DeviceRemarksPage>).data
      expect(listed).toMatchObject({ total: 4, page: 1, pageSize: 20 })
      expect(listed.items.map((item) => item.pid)).toEqual(['alpha', 'beta', 'P1001', 'Zeta'])
      expect(list.body).not.toContain(PULL_TOKEN)

      const byPid = (await adminRequest(ctx.app, cookie, 'GET', '/remarks?search=alpha')).json() as Envelope<
        DeviceRemarksPage
      >
      expect(byPid.data.items.map((item) => item.pid)).toEqual(['alpha'])
      const byRemark = (await adminRequest(ctx.app, cookie, 'GET', `/remarks?search=${encodeURIComponent('网关')}`))
        .json() as Envelope<DeviceRemarksPage>
      expect(byRemark.data.items.map((item) => item.pid)).toEqual(['P1001'])
      const byPercent = (await adminRequest(ctx.app, cookie, 'GET', `/remarks?search=${encodeURIComponent('100%')}`))
        .json() as Envelope<DeviceRemarksPage>
      expect(byPercent.data.items.map((item) => item.pid)).toEqual(['Zeta'])
      const none = (await adminRequest(ctx.app, cookie, 'GET', '/remarks?search=missing')).json() as Envelope<
        DeviceRemarksPage
      >
      expect(none.data).toMatchObject({ items: [], total: 0, page: 1 })

      const page2 = (await adminRequest(ctx.app, cookie, 'GET', '/remarks?page=2&pageSize=2')).json() as Envelope<
        DeviceRemarksPage
      >
      expect(page2.data.items.map((item) => item.pid)).toEqual(['P1001', 'Zeta'])
      expect(page2.data).toMatchObject({ total: 4, page: 2, pageSize: 2 })
      const pastEnd = (await adminRequest(ctx.app, cookie, 'GET', '/remarks?page=3&pageSize=2')).json() as Envelope<
        DeviceRemarksPage
      >
      expect(pastEnd.data.items).toEqual([])
      for (const query of ['page=0', 'page=1.5', 'pageSize=0', 'pageSize=101']) {
        expect((await adminRequest(ctx.app, cookie, 'GET', `/remarks?${query}`)).statusCode, query).toBe(400)
      }

      // 无变化的 PUT 不更新时间戳；有效更新会刷新 updatedAt。
      const noop = (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${p1001Remark.id}`, {
        pid: 'P1001',
        remark: '智能网关产品',
      })).json() as Envelope<{ remark: DeviceRemark }>
      expect(noop.data.remark.updatedAt).toBe(p1001Remark.updatedAt)
      await new Promise((resolve) => setTimeout(resolve, 5))
      const renamed = (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${p1001Remark.id}`, {
        remark: '  新备注  ',
      })).json() as Envelope<{ remark: DeviceRemark }>
      expect(renamed.data.remark).toMatchObject({
        id: p1001Remark.id,
        pid: 'P1001',
        remark: '新备注',
        createdAt: p1001Remark.createdAt,
      })
      expect(renamed.data.remark.updatedAt).not.toBe(p1001Remark.updatedAt)

      const changedPid = (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${p1001Remark.id}`, {
        pid: 'P2002',
      })).json() as Envelope<{ remark: DeviceRemark }>
      expect(changedPid.data.remark).toMatchObject({ pid: 'P2002', remark: '新备注' })

      expect(
        (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${alpha.data.remark.id}`, { pid: 'P2002' })).statusCode,
      ).toBe(409)
      expect((await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${alpha.data.remark.id}`, {})).statusCode).toBe(400)
      expect(
        (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${alpha.data.remark.id}`, { pid: '  ' })).statusCode,
      ).toBe(400)
      expect(
        (await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${alpha.data.remark.id}`, { remark: 'x'.repeat(201) }))
          .statusCode,
      ).toBe(400)
      for (const id of ['abc', '0', '1.5']) {
        expect((await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${id}`, { remark: 'x' })).statusCode, id).toBe(400)
        expect((await adminRequest(ctx.app, cookie, 'DELETE', `/remarks/${id}`)).statusCode, id).toBe(400)
      }
      expect((await adminRequest(ctx.app, cookie, 'PUT', '/remarks/999999', { remark: 'x' })).statusCode).toBe(404)
      expect((await adminRequest(ctx.app, cookie, 'DELETE', '/remarks/999999')).statusCode).toBe(404)

      const removed = await adminRequest(ctx.app, cookie, 'DELETE', `/remarks/${beta.data.remark.id}`)
      expect(removed.statusCode).toBe(200)
      expect(removed.json()).toEqual({ success: true, data: { id: beta.data.remark.id } })
      expect((await adminRequest(ctx.app, cookie, 'DELETE', `/remarks/${beta.data.remark.id}`)).statusCode).toBe(404)

      const afterDelete = (await adminRequest(ctx.app, cookie, 'GET', '/remarks?search=beta')).json() as Envelope<
        DeviceRemarksPage
      >
      expect(afterDelete.data).toMatchObject({ items: [], total: 0 })
      const finalList = (await adminRequest(ctx.app, cookie, 'GET', '/remarks')).json() as Envelope<DeviceRemarksPage>
      expect(finalList.data.items.map((item) => item.pid)).toEqual(['alpha', 'P2002', 'Zeta'])
    } finally {
      await ctx.close()
    }
  })
})

describe('device_remarks pull endpoint', () => {
  it('requires the configured bearer token and returns a content-addressed full list', async () => {
    const ctx = await createTestContext({ modules: { 'device-remarks': { pullToken: PULL_TOKEN } } })
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const p1001 = (await createRemark(ctx.app, cookie, 'P1001', '智能网关')).json() as Envelope<{
        remark: DeviceRemark
      }>
      const alpha = (await createRemark(ctx.app, cookie, 'alpha', 'Alpha')).json() as Envelope<{
        remark: DeviceRemark
      }>

      for (const authorization of [undefined, 'Bearer wrong-token', 'Token abc', 'Bearer', 'Bearer  ']) {
        const response = await pull(ctx.app, authorization)
        expect(response.statusCode, String(authorization)).toBe(401)
        expect(response.json()).toEqual({ success: false, message: '拉取令牌缺失或无效' })
      }

      const first = await pull(ctx.app, `Bearer ${PULL_TOKEN}`)
      expect(first.statusCode).toBe(200)
      expect(first.headers['cache-control']).toBe('no-store')
      expect(first.body).not.toContain(PULL_TOKEN)
      const firstData = (first.json() as Envelope<DeviceRemarksPullData>).data
      expect(firstData.items.map((item) => item.pid)).toEqual(['alpha', 'P1001'])
      expect(firstData.items[0]).toEqual({ pid: 'alpha', remark: 'Alpha', updatedAt: alpha.data.remark.updatedAt })
      expect(firstData.items[1]).toEqual({
        pid: 'P1001',
        remark: '智能网关',
        updatedAt: p1001.data.remark.updatedAt,
      })
      for (const item of firstData.items) {
        expect(Object.keys(item).sort()).toEqual(['pid', 'remark', 'updatedAt'])
        expect(item.updatedAt).toMatch(ISO_PATTERN)
      }
      expect(firstData.version).toMatch(/^[0-9a-f]{64}$/)
      expect(firstData.version).toBe(versionOf(firstData.items))

      // 内容相同 version 不变；仅改备注也会改变 version。
      const repeated = (await pull(ctx.app, `Bearer   ${PULL_TOKEN}  `)).json() as Envelope<DeviceRemarksPullData>
      expect(repeated.data.version).toBe(firstData.version)
      await adminRequest(ctx.app, cookie, 'PUT', `/remarks/${alpha.data.remark.id}`, { remark: 'Alpha 新备注' })
      const updated = (await pull(ctx.app, `Bearer ${PULL_TOKEN}`)).json() as Envelope<DeviceRemarksPullData>
      expect(updated.data.items[0]).toMatchObject({ pid: 'alpha', remark: 'Alpha 新备注' })
      expect(updated.data.version).not.toBe(firstData.version)

      // 删除后下一次拉取即消失；全部删除后返回空列表和稳定的空版本。
      await adminRequest(ctx.app, cookie, 'DELETE', `/remarks/${alpha.data.remark.id}`)
      const afterDelete = (await pull(ctx.app, `Bearer ${PULL_TOKEN}`)).json() as Envelope<DeviceRemarksPullData>
      expect(afterDelete.data.items.map((item) => item.pid)).toEqual(['P1001'])
      expect(afterDelete.data.version).not.toBe(updated.data.version)
      await adminRequest(ctx.app, cookie, 'DELETE', `/remarks/${p1001.data.remark.id}`)
      const empty = (await pull(ctx.app, `Bearer ${PULL_TOKEN}`)).json() as Envelope<DeviceRemarksPullData>
      expect(empty.data.items).toEqual([])
      expect(empty.data.version).toBe(versionOf([]))
    } finally {
      await ctx.close()
    }
  })

  it('keeps admin CRUD usable and returns 503 when no pull token is configured', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const created = await createRemark(ctx.app, cookie, 'P1', '本地可维护')
      expect(created.statusCode).toBe(200)
      for (const authorization of [undefined, 'Bearer anything']) {
        const response = await pull(ctx.app, authorization)
        expect(response.statusCode).toBe(503)
        expect(response.json()).toEqual({ success: false, message: '设备备注拉取未启用' })
      }
      const listed = (await adminRequest(ctx.app, cookie, 'GET', '/remarks')).json() as Envelope<DeviceRemarksPage>
      expect(listed.data.items[0]).toMatchObject({ pid: 'P1', remark: '本地可维护' })
    } finally {
      await ctx.close()
    }
  })
})

describe('device_remarks pull token configuration', () => {
  it('normalises valid tokens and rejects malformed or unsafe values', () => {
    const example = JSON.parse(readFileSync('config.example.json', 'utf8')) as {
      modules: Record<string, Record<string, unknown>>
    }
    expect(example.modules['device-remarks']?.pullToken).toBe('')
    expect(parsePullToken(example.modules['device-remarks']?.pullToken)).toBeNull()
    expect(parsePullToken(undefined)).toBeNull()
    expect(parsePullToken(null)).toBeNull()
    expect(parsePullToken('')).toBeNull()
    expect(parsePullToken('   ')).toBeNull()
    const shortToken = 'a'.repeat(24)
    const longToken = 'b'.repeat(256)
    expect(parsePullToken(shortToken)).toBe(shortToken)
    expect(parsePullToken(longToken)).toBe(longToken)
    expect(parsePullToken(`  ${shortToken}  `)).toBe(shortToken)
    for (const invalid of [123, true, {}, [], 'short', 'a'.repeat(257), `${shortToken} with-space`]) {
      expect(() => parsePullToken(invalid), String(invalid)).toThrow(/pullToken/)
    }
  })

  it('fails startup when the configured token is invalid', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'casdon-device-remarks-config-'))
    const keyDir = join(dir, 'keys')
    mkdirSync(keyDir, { recursive: true })
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    const privateKeyPath = join(keyDir, 'profiles-private.pem')
    writeFileSync(privateKeyPath, privateKey)
    const dataDir = join(dir, 'data')
    const config: AppConfig = {
      appName: 'Casdon 配置校验',
      host: '127.0.0.1',
      port: 0,
      adminUser: 'admin',
      adminPassword: 'test-password',
      operationPassword: 'test-operation-password',
      dataDir,
      databasePath: join(dataDir, 'test.db'),
      publicDir: join(dir, 'public'),
      configDir: dir,
      cookieSecure: false,
      debug: false,
      timeZone: 'UTC',
      modules: {
        profiles: { privateKeyPath },
        'device-remarks': { pullToken: 'too-short' },
      },
    }
    mkdirSync(dataDir, { recursive: true })
    const database = new Database(config.databasePath)
    try {
      await expect(buildApp(config, { database })).rejects.toThrow(/pullToken/)
    } finally {
      database.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
