import type { CasdonModule } from '../../../core/module.js'
import { DEVICE_REMARKS_MODULE_ID } from '../../../../shared/device-remarks.js'
import { deviceRemarksMigrations } from './migrations.js'
import { registerDeviceRemarksRoutes } from './routes.js'
import { DeviceRemarksService } from './service.js'
import { parsePullToken } from './validation.js'

/**
 * device_remarks：授权码“设备备注”管理（全局 PID → 产品备注列表）与 MacToAuthCode 只读拉取接口。
 *
 * 可选配置 `modules["device-remarks"].pullToken`（24–256 字符、无空白）用于启用设备端拉取；
 * 未配置时管理端仍可使用，设备端返回 503。模块只通过配置与公共 core 交互，不依赖其他模块。
 */
export const deviceRemarksModule: CasdonModule = {
  id: DEVICE_REMARKS_MODULE_ID,
  migrations: deviceRemarksMigrations,
  register(app, ctx) {
    const moduleConfig = ctx.config.modules[DEVICE_REMARKS_MODULE_ID] ?? {}
    const service = new DeviceRemarksService(ctx.database, {
      pullToken: parsePullToken(moduleConfig.pullToken),
    })
    registerDeviceRemarksRoutes(app, service)
  },
}

export { parsePullToken }
