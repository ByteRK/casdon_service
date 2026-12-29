import { describe, expect, it } from 'vitest'
import { createTestContext, loginCookie } from './helpers.js'

describe('core: auth, health and fallbacks', () => {
  it('exposes a public health check and rejects unauthenticated admin requests', async () => {
    const ctx = await createTestContext()
    try {
      const health = await ctx.app.inject({ method: 'GET', url: '/healthz' })
      expect(health.statusCode).toBe(200)
      expect(health.json()).toEqual({ success: true, message: 'ok' })

      const denied = await ctx.app.inject({ method: 'GET', url: '/api/admin/casdon_link/profiles/v1/profiles' })
      expect(denied.statusCode).toBe(401)
      expect(denied.json()).toEqual({ success: false, message: '未登录或登录已失效' })

      const session = await ctx.app.inject({ method: 'GET', url: '/api/admin/session' })
      expect(session.statusCode).toBe(401)
    } finally {
      await ctx.close()
    }
  })

  it('logs in with configured credentials and returns session/time info', async () => {
    const ctx = await createTestContext()
    try {
      const wrong = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'admin', password: 'wrong' }),
      })
      expect(wrong.statusCode).toBe(401)
      expect(wrong.json()).toEqual({ success: false, message: '用户名或密码错误' })

      const cookie = await loginCookie(ctx.app, ctx.config)
      const session = await ctx.app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie } })
      expect(session.statusCode).toBe(200)
      expect(session.json()).toEqual({ success: true, data: { username: 'admin', permissions: ['*'] } })

      const time = await ctx.app.inject({ method: 'GET', url: '/api/admin/time', headers: { cookie } })
      expect(time.statusCode).toBe(200)
      expect(time.json().data).toMatchObject({ timeZone: 'UTC', offsetMinutes: 0 })
      expect(time.json().data.now).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    } finally {
      await ctx.close()
    }
  })

  it('sets Secure only on HTTPS logins so plain HTTP keeps a working session', async () => {
    const ctx = await createTestContext({ cookieSecure: true })
    try {
      const loginPayload = JSON.stringify({ username: ctx.config.adminUser, password: ctx.config.adminPassword })
      const httpLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        headers: { 'content-type': 'application/json' },
        payload: loginPayload,
      })
      expect(httpLogin.statusCode).toBe(200)
      const httpSetCookie = String(httpLogin.headers['set-cookie'])
      expect(httpSetCookie).toMatch(/HttpOnly/)
      expect(httpSetCookie).toMatch(/SameSite=Strict/)
      expect(httpSetCookie).not.toMatch(/;\s*Secure(?:;|$)/i)

      const cookie = httpSetCookie.split(';')[0]!
      const session = await ctx.app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie } })
      expect(session.statusCode).toBe(200)
      const profiles = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/casdon_link/profiles/v1/profiles',
        headers: { cookie },
      })
      expect(profiles.statusCode).toBe(200)

      const httpsLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https, http' },
        payload: loginPayload,
      })
      expect(httpsLogin.statusCode).toBe(200)
      expect(String(httpsLogin.headers['set-cookie'])).toMatch(/;\s*Secure(?:;|$)/i)

      const httpForwardedLogin = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'http' },
        payload: loginPayload,
      })
      expect(httpForwardedLogin.statusCode).toBe(200)
      expect(String(httpForwardedLogin.headers['set-cookie'])).not.toMatch(/;\s*Secure(?:;|$)/i)
    } finally {
      await ctx.close()
    }

    const disabledCtx = await createTestContext({ cookieSecure: false })
    try {
      const login = await disabledCtx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
        payload: JSON.stringify({
          username: disabledCtx.config.adminUser,
          password: disabledCtx.config.adminPassword,
        }),
      })
      expect(login.statusCode).toBe(200)
      expect(String(login.headers['set-cookie'])).not.toMatch(/;\s*Secure(?:;|$)/i)
    } finally {
      await disabledCtx.close()
    }
  })

  it('returns a JSON 404 for unknown APIs and does not fall back unknown admin paths', async () => {
    const ctx = await createTestContext()
    try {
      const cookie = await loginCookie(ctx.app, ctx.config)
      const unknown = await ctx.app.inject({ method: 'GET', url: '/api/admin/not-exists', headers: { cookie } })
      expect(unknown.statusCode).toBe(404)
      expect(unknown.json()).toEqual({ success: false, message: '接口不存在' })

      const anonymousUnknown = await ctx.app.inject({ method: 'GET', url: '/api/admin/not-exists' })
      expect(anonymousUnknown.statusCode).toBe(401)

      const invalidJson = await ctx.app.inject({
        method: 'PUT',
        url: '/api/admin/casdon_link/profiles/v1/profiles/sample-model',
        headers: { cookie, 'content-type': 'application/json' },
        payload: '{bad json',
      })
      expect(invalidJson.statusCode).toBe(400)
      expect(invalidJson.json()).toEqual({ success: false, message: '请求体格式不正确' })
    } finally {
      await ctx.close()
    }
  })
})
