import { createReadStream } from 'node:fs'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Readable } from 'node:stream'
import { HttpError } from '../../../core/errors.js'
import type { AuthDataService } from './service.js'

export interface AuthDataRouteOptions {
  snapshotServiceUrl?: string | null
}

function routeId(request: FastifyRequest): string {
  return (request.params as { id: string }).id
}

function requireGzipStream(request: FastifyRequest): Readable {
  const contentType = request.headers['content-type']
  const essence = typeof contentType === 'string' ? contentType.split(';')[0]!.trim().toLowerCase() : ''
  if (essence !== 'application/gzip') throw new HttpError(400, 'Content-Type 必须为 application/gzip')
  const body = request.body as unknown
  if (!body || typeof (body as Readable).pipe !== 'function') {
    throw new HttpError(400, '请求体必须为 gzip 压缩的二进制内容')
  }
  return body as Readable
}

/**
 * 路由：
 *   管理端 /api/admin/auth_code/auth_data/v1/*（沿用全局 /api/admin/* 会话 hook 保护）
 *   上报端 /api/device/auth_code/auth_data/v1/*（Bearer token 鉴权，原始 gzip 流式上传）
 *
 * 上报路由在独立作用域内注册 `application/gzip` 自定义解析器，直接拿到原始流，
 * 不经过全局 2 MiB JSON bodyLimit，也不会把大文件缓冲进内存；大小上限由模块自行强制。
 */
export function registerAuthDataRoutes(
  app: FastifyInstance,
  service: AuthDataService,
  options: AuthDataRouteOptions = {},
): void {
  const snapshotServiceUrl = options.snapshotServiceUrl ?? null
  app.register(
    async (admin) => {
      admin.get('/settings', async () => ({ success: true, data: { snapshotServiceUrl } }))

      admin.get('/sources', async () => ({ success: true, data: { items: service.listSources() } }))

      admin.post('/sources', async (request) => ({ success: true, data: service.createSource(request.body) }))

      admin.put('/sources/:id', async (request) => ({
        success: true,
        data: service.updateSource(routeId(request), request.body),
      }))

      admin.post('/sources/:id/token', async (request) => ({
        success: true,
        data: service.rotateSourceToken(routeId(request)),
      }))

      admin.get('/snapshots', async (request) => ({ success: true, data: service.listSnapshots(request.query) }))

      admin.get('/snapshots/:id', async (request) => ({ success: true, data: service.getSnapshot(routeId(request)) }))

      admin.get('/snapshots/:id/download', async (request, reply) => sendDownload(service, routeId(request), reply))
    },
    { prefix: '/api/admin/auth_code/auth_data/v1' },
  )

  app.register(
    async (device) => {
      // 自定义流式解析器：直接把原始流交给处理器；挂一个兜底 error 监听，避免客户端中断或
      // 超限暂停后 Node 因 request 流无人监听 'error' 而崩溃。
      // 其它媒体类型也交给处理器统一返回 400 校验错误（避免 Fastify 默认 415 与契约错误码不一致）。
      const rawStreamParser = (
        _request: FastifyRequest,
        payload: { on(event: 'error', listener: () => void): unknown },
        done: (error: Error | null, body?: unknown) => void,
      ) => {
        payload.on('error', () => undefined)
        done(null, payload)
      }
      device.addContentTypeParser('application/gzip', rawStreamParser)
      device.addContentTypeParser('*', rawStreamParser)

      device.post('/archives', async (request) => {
        const source = service.authenticate(request.headers.authorization)
        const stream = requireGzipStream(request)
        return { success: true, data: await service.ingestArchive(source, request.headers, stream) }
      })

      device.post('/snapshots', async (request) => {
        const source = service.authenticate(request.headers.authorization)
        const stream = requireGzipStream(request)
        return { success: true, data: await service.ingestSnapshot(source, request.headers, stream) }
      })
    },
    { prefix: '/api/device/auth_code/auth_data/v1' },
  )
}

async function sendDownload(service: AuthDataService, id: string, reply: FastifyReply) {
  const pkg = await service.prepareDownload(id)
  const stream = createReadStream(pkg.path)
  // 文件流关闭后再删临时文件（Windows 下提前删除会失败）；raw close 作为客户端中断的兜底。
  // pkg.cleanup() 本身幂等（rmSync force + 忽略错误），多次调用安全。
  stream.once('close', pkg.cleanup)
  stream.once('error', pkg.cleanup)
  reply.raw.once('close', pkg.cleanup)

  reply.header('Content-Type', 'application/gzip')
  reply.header('Content-Disposition', `attachment; filename="${pkg.fileName}"`)
  reply.header('Content-Length', String(pkg.size))
  reply.header('Cache-Control', 'no-store')
  try {
    return reply.send(stream)
  } catch (error) {
    pkg.cleanup()
    throw error
  }
}
