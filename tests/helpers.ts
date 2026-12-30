import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../server/app.js'
import type { AppConfig } from '../server/config.js'
import { keyIdFromKey, verifyProfilesBundle } from '../server/modules/casdon_link/profiles/signature.js'

export interface TestContext {
  app: FastifyInstance
  config: AppConfig
  dir: string
  privateKeyPem: string
  publicKeyPem: string
  close: () => Promise<void>
}

export async function createTestContext(
  options: {
    privateKeyPath?: string
    cookieSecure?: boolean
    modules?: Record<string, Record<string, unknown>>
  } = {},
): Promise<TestContext> {
  const dir = mkdtempSync(join(tmpdir(), 'casdon-service-test-'))
  const keyDir = join(dir, 'keys')
  mkdirSync(keyDir, { recursive: true })
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const publicKeyPath = join(keyDir, 'profiles-public.pem')
  const privateKeyPath = join(keyDir, 'profiles-private.pem')
  writeFileSync(publicKeyPath, publicKey)
  writeFileSync(privateKeyPath, privateKey)
  const config: AppConfig = {
    appName: 'Casdon 测试',
    host: '127.0.0.1',
    port: 0,
    adminUser: 'admin',
    adminPassword: 'test-password',
    operationPassword: 'test-operation-password',
    dataDir: join(dir, 'data'),
    databasePath: join(dir, 'data', 'test.db'),
    publicDir: join(dir, 'public'),
    configDir: dir,
    cookieSecure: options.cookieSecure ?? false,
    debug: false,
    timeZone: 'UTC',
    modules: {
      profiles: { privateKeyPath: options.privateKeyPath ?? privateKeyPath },
      ...(options.modules ?? {}),
    },
  }
  mkdirSync(config.dataDir, { recursive: true })
  const app = await buildApp(config)
  return {
    app,
    config,
    dir,
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    async close() {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function loginCookie(app: FastifyInstance, config: AppConfig): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/login',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ username: config.adminUser, password: config.adminPassword }),
  })
  if (response.statusCode !== 200) throw new Error(`测试登录失败：${response.statusCode} ${response.body}`)
  const setCookie = response.headers['set-cookie']
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie
  if (!raw) throw new Error('登录响应未设置 Cookie')
  return raw.split(';')[0]!
}

/** 测试用最小机型规则；不含真实产品 PID/命令。 */
export function sampleProfile(id = 'sample-model', pid = 'SamplePid1', name = '示例机型'): Record<string, unknown> {
  return {
    id,
    name,
    priority: 100,
    match: {
      all: [{ path: '/userdata/app/sample', op: 'EXECUTABLE' }],
      none: [],
    },
    license: {
      pid,
      networkInterface: 'wlan0',
      targetPath: '/userdata/devices.xml',
      contentTemplate:
        '<sections><section name="init"><item name="uuid">{{did}}</item><item name="key">{{license}}</item><item name="pid">{{pid}}</item></section></sections>',
      read: {
        pidPattern: '<item name="pid">([^<]*)</item>',
        didPattern: '<item name="uuid">([^<]*)</item>',
        licensePattern: '<item name="key">([^<]*)</item>',
      },
    },
    quickActions: [
      {
        title: '调试操作',
        actions: [
          { id: 'show', label: '查看目录', command: 'ls /userdata/app', output: true },
          { id: 'restart', label: '重启应用', command: 'sh /userdata/app/start.sh &', confirm: true },
        ],
      },
    ],
  }
}

export function sampleDocument(configVersion?: number): Record<string, unknown> {
  return {
    formatVersion: 1,
    ...(configVersion !== undefined ? { configVersion } : {}),
    profiles: [sampleProfile()],
  }
}

export function verifyWithPublicKeyPem(envelope: unknown, publicKeyPem: string) {
  const keyObject = createPublicKey(publicKeyPem)
  return verifyProfilesBundle(envelope, { keyId: keyIdFromKey(keyObject), keyObject })
}

export function jsonHeaders(cookie: string): Record<string, string> {
  return { cookie, 'content-type': 'application/json' }
}
