import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  DEVICE_REMARKS_ADMIN_BASE,
  DEVICE_REMARKS_DEVICE_BASE,
  DEVICE_REMARKS_PULL_PATH,
} from '../../../../shared/device-remarks.js'
import type { DeviceRemarksService } from './service.js'

function routeId(request: FastifyRequest): string {
  return (request.params as { id: string }).id
}

/**
 * 路由：
 *   管理端 /api/admin/auth_code/device_remarks/v1/*（沿用全局 /api/admin/* 会话 hook 保护）
 *   设备端 GET /api/device/auth_code/device_remarks/v1/remarks（配置令牌 Bearer 鉴权，全量只读）
 */
export function registerDeviceRemarksRoutes(app: FastifyInstance, service: DeviceRemarksService): void {
  app.register(
    async (admin) => {
      admin.get('/remarks', async (request) => ({ success: true, data: service.list(request.query) }))

      admin.post('/remarks', async (request) => ({ success: true, data: service.create(request.body) }))

      admin.put('/remarks/:id', async (request) => ({
        success: true,
        data: service.update(routeId(request), request.body),
      }))

      admin.delete('/remarks/:id', async (request) => ({
        success: true,
        data: service.remove(routeId(request)),
      }))
    },
    { prefix: DEVICE_REMARKS_ADMIN_BASE },
  )

  app.register(
    async (device) => {
      device.get(DEVICE_REMARKS_PULL_PATH, async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        const data = service.pull(request.headers.authorization)
        return { success: true, data }
      })
    },
    { prefix: DEVICE_REMARKS_DEVICE_BASE },
  )
}
