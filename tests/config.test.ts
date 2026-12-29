import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../server/config.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'casdon-service-config-'))
}

describe('config loading', () => {
  it('applies CLI > environment > file > defaults and resolves module paths from the config dir', () => {
    const dir = tempDir()
    try {
      writeFileSync(
        join(dir, 'config.json'),
        JSON.stringify({
          port: 8100,
          adminPassword: 'file-password',
          operationPassword: 'file-operation-password',
          dataDir: './custom-data',
          modules: { profiles: { privateKeyPath: './keys/private.pem' } },
        }),
      )
      const config = loadConfig({
        cwd: dir,
        argv: ['node', 'server', '--port', '8200'],
        env: {
          CASDON_ADMIN_PASSWORD: 'env-password',
          CASDON_OPERATION_PASSWORD: 'env-operation-password',
          CASDON_COOKIE_SECURE: 'false',
        },
      })
      expect(config.port).toBe(8200)
      expect(config.adminPassword).toBe('env-password')
      expect(config.operationPassword).toBe('env-operation-password')
      expect(config.dataDir).toBe(join(dir, 'custom-data'))
      expect(config.databasePath).toBe(join(dir, 'custom-data', 'casdon-service.db'))
      expect(config.publicDir).toBe(join(dir, 'dist', 'public'))
      expect(config.configDir).toBe(dir)
      expect(config.cookieSecure).toBe(false)
      expect(config.modules.profiles).toEqual({ privateKeyPath: './keys/private.pem' })
      expect(config.timeZone).toBeTruthy()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses to start without real independent passwords or with a missing explicit config', () => {
    const dir = tempDir()
    try {
      writeFileSync(join(dir, 'config.json'), JSON.stringify({ adminPassword: 'replace-with-a-strong-password' }))
      expect(() => loadConfig({ cwd: dir, argv: ['node', 'server'], env: {} })).toThrow(/管理员密码/)
      expect(() => loadConfig({ cwd: dir, argv: ['node', 'server', '--config', 'missing.json'], env: {} })).toThrow(/配置文件不存在/)

      writeFileSync(join(dir, 'missing-op.json'), JSON.stringify({ adminPassword: 'ok-password' }))
      expect(() =>
        loadConfig({ cwd: dir, argv: ['node', 'server', '--config', 'missing-op.json'], env: {} }),
      ).toThrow(/操作密码/)

      writeFileSync(
        join(dir, 'placeholder-op.json'),
        JSON.stringify({
          adminPassword: 'ok-password',
          operationPassword: 'replace-with-an-independent-operation-password',
        }),
      )
      expect(() =>
        loadConfig({ cwd: dir, argv: ['node', 'server', '--config', 'placeholder-op.json'], env: {} }),
      ).toThrow(/操作密码/)

      writeFileSync(
        join(dir, 'same-passwords.json'),
        JSON.stringify({ adminPassword: 'same-password', operationPassword: 'same-password' }),
      )
      expect(() =>
        loadConfig({ cwd: dir, argv: ['node', 'server', '--config', 'same-passwords.json'], env: {} }),
      ).toThrow(/不能与管理员登录密码相同/)

      writeFileSync(
        join(dir, 'bad.json'),
        JSON.stringify({
          adminPassword: 'ok-password',
          operationPassword: 'independent-operation-password',
          modules: { profiles: 'nope' },
        }),
      )
      expect(() =>
        loadConfig({ cwd: dir, argv: ['node', 'server', '--config', 'bad.json'], env: {} }),
      ).toThrow(/modules\.profiles/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
