import { existsSync } from 'node:fs'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import type { AppConfig } from './config.js'
import { AuthService } from './core/auth-service.js'
import { HttpError } from './core/errors.js'
import { Database } from './db/database.js'
import { runModuleMigrations } from './db/migrations.js'
import { MODULES } from './modules/index.js'
import { localTimestamp, timeZoneOffsetMinutes } from './domain/time.js'

const SESSION_COOKIE = 'casdon_session'
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60

/** 只有请求确认经 HTTPS（直接 TLS 或可信反代传入 X-Forwarded-Proto）时才给会话 Cookie 加 Secure。 */
function isHttpsRequest(request: FastifyRequest) {
  const forwarded = request.headers['x-forwarded-proto']
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded
  const forwardedProto = raw?.split(',')[0]?.trim().toLowerCase()
  return request.protocol === 'https' || forwardedProto === 'https'
}

/**
 * 服务装配：核心只负责配置、数据库/迁移、会话、统一错误、静态后台与模块加载。
 * 业务路由（如机型规则）全部在 server/modules/<app>/<id> 中注册，核心不感知各模块路径。
 */
export async function buildApp(config: AppConfig, options: { database?: Database } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: config.debug === true, bodyLimit: 2 * 1024 * 1024 })
  const database = options.database ?? new Database(config.databasePath)
  const auth = new AuthService(config)

  try {
    runModuleMigrations(database, MODULES, { dataDir: config.dataDir })
  } catch (error) {
    database.close()
    throw error
  }

  app.addHook('onClose', async () => {
    database.close()
  })

  await app.register(cookie)

  app.get('/healthz', async () => ({ success: true, message: 'ok' }))

  app.post('/api/admin/login', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    const username = typeof body.username === 'string' ? body.username : ''
    const password = typeof body.password === 'string' ? body.password : ''
    if (!auth.verifyCredentials(username, password)) {
      return reply.code(401).send({ success: false, message: '用户名或密码错误' })
    }
    reply.setCookie(SESSION_COOKIE, auth.issue(), {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: config.cookieSecure && isHttpsRequest(request),
      maxAge: SESSION_MAX_AGE_SECONDS,
    })
    return { success: true, data: { username: config.adminUser, permissions: ['*'] } }
  })

  app.post('/api/admin/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { success: true }
  })

  // 在登录/退出之后加入，确保它们不受保护；其余 /api/admin/* 全部要求有效会话。
  app.addHook('preHandler', async (request, reply) => {
    if (
      request.url.startsWith('/api/admin/') &&
      !request.url.startsWith('/api/admin/login') &&
      !auth.verify(request.cookies[SESSION_COOKIE])
    ) {
      return reply.code(401).send({ success: false, message: '未登录或登录已失效' })
    }
  })

  app.get('/api/admin/session', async () => ({
    success: true,
    data: { username: config.adminUser, permissions: ['*'] },
  }))

  app.get('/api/admin/time', async () => ({
    success: true,
    data: {
      timeZone: config.timeZone,
      offsetMinutes: timeZoneOffsetMinutes(config.timeZone),
      now: localTimestamp(new Date(), config.timeZone),
    },
  }))

  for (const mod of MODULES) {
    await mod.register(app, { config, database })
  }

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        success: false,
        message: error.message,
        ...(error.errors?.length ? { errors: error.errors } : {}),
      })
    }
    const statusCode = typeof (error as { statusCode?: unknown }).statusCode === 'number' ? (error as { statusCode: number }).statusCode : 500
    if (statusCode >= 400 && statusCode < 500) {
      const message =
        statusCode === 400
          ? '请求体格式不正确'
          : statusCode === 413
            ? '请求内容过大'
            : (error as Error).message || '请求无效'
      return reply.code(statusCode).send({ success: false, message })
    }
    request.log.error({ err: error }, '未处理的服务器错误')
    return reply.code(500).send({ success: false, message: '服务器内部错误' })
  })

  if (existsSync(config.publicDir)) {
    await app.register(fastifyStatic, { root: config.publicDir, wildcard: false })
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.sendFile('index.html')
      return reply.code(404).send({ success: false, message: '接口不存在' })
    })
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ success: false, message: '接口不存在' }))
  }

  return app
}
