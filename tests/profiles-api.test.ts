import { describe, expect, it } from 'vitest'
import type { ProfilesState, SignedProfilesBundle } from '../shared/profiles.js'
import { createTestContext, jsonHeaders, loginCookie, sampleProfile, verifyWithPublicKeyPem } from './helpers.js'

const ADMIN_BASE = '/api/admin/casdon_link/profiles/v1'
const DEVICE_LATEST = '/api/device/casdon_link/profiles/v1/latest'

describe('profiles module API (interactive editing, auto-signed)', () => {
  it('serves nothing before the first save and requires admin login', async () => {
    const ctx = await createTestContext()
    try {
      const anonymous = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles` })
      expect(anonymous.statusCode).toBe(401)

      const empty = await ctx.app.inject({ method: 'GET', url: DEVICE_LATEST })
      expect(empty.statusCode).toBe(404)
      expect(empty.json()).toEqual({ success: false, message: '暂无机型规则发布' })

      const cookie = await loginCookie(ctx.app, ctx.config)
      const list = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles`, headers: { cookie } })
      expect(list.statusCode).toBe(200)
      const state = list.json().data as ProfilesState
      expect(state.version).toBe(0)
      expect(state.items).toEqual([])
      expect(state.keyId).toMatch(/^[0-9a-f]{8}$/)

      const oldPath = await ctx.app.inject({ method: 'GET', url: '/api/admin/profiles/v1/overview', headers: { cookie } })
      expect(oldPath.statusCode).toBe(404)
    } finally {
      await ctx.close()
    }
  })

  it('creates, edits and deletes a profile with immediate signed effect', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const op = ctx.config.operationPassword
      const profile = sampleProfile()

      const created = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(created.statusCode).toBe(200)
      const stateV1 = created.json().data as ProfilesState
      expect(stateV1.version).toBe(1)
      expect(stateV1.items).toHaveLength(1)
      expect(stateV1.items[0]).toMatchObject({ id: 'sample-model', name: '示例机型' })

      const latestV1 = await ctx.app.inject({ method: 'GET', url: DEVICE_LATEST })
      expect(latestV1.statusCode).toBe(200)
      const envelopeV1 = latestV1.json() as SignedProfilesBundle
      expect(envelopeV1.configVersion).toBe(1)
      expect(latestV1.headers.etag).toBe(`"${envelopeV1.payloadSha256}"`)
      expect(latestV1.headers['cache-control']).toBe('no-cache')
      const verifiedV1 = verifyWithPublicKeyPem(envelopeV1, ctx.publicKeyPem)
      expect(verifiedV1.errors).toEqual([])
      expect(JSON.parse(verifiedV1.payloadText!).profiles[0].name).toBe('示例机型')
      const payloadTextV1 = verifiedV1.payloadText!

      const notModified = await ctx.app.inject({
        method: 'GET',
        url: DEVICE_LATEST,
        headers: { 'if-none-match': latestV1.headers.etag as string },
      })
      expect(notModified.statusCode).toBe(304)

      // Saving identical content must not create a new version.
      const unchanged = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(unchanged.statusCode).toBe(200)
      expect(unchanged.json().data.version).toBe(1)

      const renamed = { ...(profile as Record<string, unknown>), name: '示例机型 更新' }
      const updated = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: renamed, operationPassword: op }),
      })
      expect(updated.statusCode).toBe(200)
      const stateV2 = updated.json().data as ProfilesState
      expect(stateV2.version).toBe(2)
      expect(stateV2.items[0]!.name).toBe('示例机型 更新')

      const latestV2 = await ctx.app.inject({ method: 'GET', url: DEVICE_LATEST })
      const envelopeV2 = latestV2.json() as SignedProfilesBundle
      expect(envelopeV2.configVersion).toBe(2)
      const verifiedV2 = verifyWithPublicKeyPem(envelopeV2, ctx.publicKeyPem)
      expect(verifiedV2.errors).toEqual([])
      expect(JSON.parse(verifiedV2.payloadText!).profiles[0].name).toBe('示例机型 更新')
      expect(verifiedV2.payloadText).not.toBe(payloadTextV1)

      const second = sampleProfile('sample-model-2', 'SamplePid2', '第二个机型')
      const added = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: second, operationPassword: op }),
      })
      expect(added.statusCode).toBe(200)
      expect(added.json().data.version).toBe(3)
      expect(added.json().data.items).toHaveLength(2)

      const deleted = await ctx.app.inject({
        method: 'DELETE',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ operationPassword: op }),
      })
      expect(deleted.statusCode).toBe(200)
      expect(deleted.json().data.version).toBe(4)
      expect(deleted.json().data.items).toHaveLength(1)
      expect(deleted.json().data.items[0].id).toBe('sample-model-2')

      const latestV4 = await ctx.app.inject({ method: 'GET', url: DEVICE_LATEST })
      const envelopeV4 = latestV4.json() as SignedProfilesBundle
      expect(envelopeV4.configVersion).toBe(4)
      const verifiedV4 = verifyWithPublicKeyPem(envelopeV4, ctx.publicKeyPem)
      expect(verifiedV4.errors).toEqual([])
      const payloadV4 = JSON.parse(verifiedV4.payloadText!)
      expect(payloadV4.profiles).toHaveLength(1)
      expect(payloadV4.profiles[0].id).toBe('sample-model-2')
      expect(payloadV4.profiles[0].license.pid).toBe('SamplePid2')
    } finally {
      await ctx.close()
    }
  })

  it('rejects invalid profiles, duplicate ids, id changes and unknown targets', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const op = ctx.config.operationPassword

      const invalid = sampleProfile()
      ;(invalid.match as Record<string, unknown>).all = []
      const invalidCreate = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: invalid, operationPassword: op }),
      })
      expect(invalidCreate.statusCode).toBe(400)
      expect(invalidCreate.json().errors.join('\n')).toMatch(/match\.all 必须是非空数组/)

      const profile = sampleProfile()
      const first = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(first.statusCode).toBe(200)

      const duplicate = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(duplicate.statusCode).toBe(400)
      expect(duplicate.json().errors.join('\n')).toMatch(/id 重复/)
      // Rejected writes must not publish a new version.
      const state = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles`, headers: { cookie } })
      expect(state.json().data.version).toBe(1)
      expect(state.json().data.items).toHaveLength(1)

      const changeId = { ...(profile as Record<string, unknown>), id: 'other-id' }
      const idChange = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: changeId, operationPassword: op }),
      })
      expect(idChange.statusCode).toBe(400)
      expect(idChange.json().message).toMatch(/不能修改机型规则的 id/)

      const missingUpdate = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/not-found`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(missingUpdate.statusCode).toBe(404)

      const missingDelete = await ctx.app.inject({
        method: 'DELETE',
        url: `${ADMIN_BASE}/profiles/not-found`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ operationPassword: op }),
      })
      expect(missingDelete.statusCode).toBe(404)

      const missingBody = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({}),
      })
      expect(missingBody.statusCode).toBe(400)
      expect(missingBody.json().message).toMatch(/缺少 profile 字段/)
    } finally {
      await ctx.close()
    }
  })

  it('requires the operation password for create, update and delete', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const op = ctx.config.operationPassword
      const profile = sampleProfile()

      const noPassword = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile }),
      })
      expect(noPassword.statusCode).toBe(400)
      expect(noPassword.json().message).toBe('请输入操作密码')

      for (const badPassword of ['wrong-operation-password', ctx.config.adminPassword]) {
        const wrong = await ctx.app.inject({
          method: 'POST',
          url: `${ADMIN_BASE}/profiles`,
          headers: jsonHeaders(cookie),
          payload: JSON.stringify({ profile, operationPassword: badPassword }),
        })
        expect(wrong.statusCode).toBe(403)
        expect(wrong.json().message).toBe('操作密码错误')
      }

      let state = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles`, headers: { cookie } })
      expect(state.json().data.version).toBe(0)
      expect(state.json().data.items).toEqual([])

      const created = await ctx.app.inject({
        method: 'POST',
        url: `${ADMIN_BASE}/profiles`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile, operationPassword: op }),
      })
      expect(created.statusCode).toBe(200)
      expect(created.json().data.version).toBe(1)

      const renamed = { ...(profile as Record<string, unknown>), name: '不应被保存' }
      const updateWithoutPassword = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: renamed }),
      })
      expect(updateWithoutPassword.statusCode).toBe(400)
      const updateWrongPassword = await ctx.app.inject({
        method: 'PUT',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ profile: renamed, operationPassword: ctx.config.adminPassword }),
      })
      expect(updateWrongPassword.statusCode).toBe(403)

      state = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles`, headers: { cookie } })
      expect(state.json().data.version).toBe(1)
      expect(state.json().data.items[0].name).toBe('示例机型')

      const deleteWithoutPassword = await ctx.app.inject({
        method: 'DELETE',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: { cookie },
      })
      expect(deleteWithoutPassword.statusCode).toBe(400)
      expect(deleteWithoutPassword.json().message).toBe('请输入操作密码')
      const deleteWrongPassword = await ctx.app.inject({
        method: 'DELETE',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ operationPassword: 'wrong-operation-password' }),
      })
      expect(deleteWrongPassword.statusCode).toBe(403)
      expect(deleteWrongPassword.json().message).toBe('操作密码错误')

      state = await ctx.app.inject({ method: 'GET', url: `${ADMIN_BASE}/profiles`, headers: { cookie } })
      expect(state.json().data.version).toBe(1)
      expect(state.json().data.items).toHaveLength(1)

      const deleted = await ctx.app.inject({
        method: 'DELETE',
        url: `${ADMIN_BASE}/profiles/sample-model`,
        headers: jsonHeaders(cookie),
        payload: JSON.stringify({ operationPassword: op }),
      })
      expect(deleted.statusCode).toBe(200)
      expect(deleted.json().data.version).toBe(2)
      expect(deleted.json().data.items).toEqual([])
    } finally {
      await ctx.close()
    }
  })

  it('auto-signs and rejects writes when the configured signing key cannot be loaded', async () => {
    // A bad key path must make buildApp reject (fail fast) rather than silently serve unsigned rules.
    await expect(createTestContext({ privateKeyPath: 'does-not-exist.pem' })).rejects.toThrow(/签名私钥/)
  })
})
