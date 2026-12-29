import type { FastifyInstance } from 'fastify'
import { HttpError } from '../../../core/errors.js'
import type { ProfilesService } from './service.js'

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * 对外路径（统一归入 casdon_link 应用命名空间，后续修复包等模块沿用同一前缀）：
 *   管理端 /api/admin/casdon_link/profiles/v1/*（全局会话鉴权保护）
 *   设备端 /api/device/casdon_link/profiles/v1/latest（公开读取，内容自带签名）
 * 管理端保存编辑即自动签名生效，没有草稿/发布/上传流程。
 */
export function registerProfilesRoutes(app: FastifyInstance, service: ProfilesService): void {
  app.register(
    async (scope) => {
      scope.get('/profiles', async () => ({ success: true, data: service.state() }))

      scope.post('/profiles', async (request) => {
        const body = asRecord(request.body)
        if (!body || !('profile' in body)) throw new HttpError(400, '请求体缺少 profile 字段')
        return { success: true, data: service.createProfile(body.profile, body.operationPassword) }
      })

      scope.put('/profiles/:id', async (request) => {
        const id = decodeURIComponent((request.params as { id: string }).id)
        const body = asRecord(request.body)
        if (!body || !('profile' in body)) throw new HttpError(400, '请求体缺少 profile 字段')
        return { success: true, data: service.updateProfile(id, body.profile, body.operationPassword) }
      })

      scope.delete('/profiles/:id', async (request) => {
        const id = decodeURIComponent((request.params as { id: string }).id)
        const body = asRecord(request.body)
        return { success: true, data: service.deleteProfile(id, body?.operationPassword) }
      })
    },
    { prefix: '/api/admin/casdon_link/profiles/v1' },
  )

  app.register(
    async (scope) => {
      scope.get('/latest', async (request, reply) => {
        const latest = service.latestEnvelope()
        if (!latest) return reply.code(404).send({ success: false, message: '暂无机型规则发布' })
        const etag = `"${latest.payloadSha256}"`
        reply.header('ETag', etag).header('Cache-Control', 'no-cache')
        const ifNoneMatch = request.headers['if-none-match']
        if (typeof ifNoneMatch === 'string') {
          const tags = ifNoneMatch.split(',').map((tag) => tag.trim().replace(/^W\//, ''))
          if (tags.includes(etag) || tags.includes('*')) return reply.code(304).send()
        }
        return reply.type('application/json; charset=utf-8').send(latest.envelopeJson)
      })
    },
    { prefix: '/api/device/casdon_link/profiles/v1' },
  )
}
