import type { CasdonModule } from '../../core/module.js'
import { authDataModule } from './auth_data/index.js'
import { deviceRemarksModule } from './device_remarks/index.js'

/**
 * auth_code 应用的全部服务模块（后台栏目 `授权码`）。
 * 后续 auth_code 模块放在 `server/modules/auth_code/<module>/` 并在此数组登记；
 * 对外路径统一使用 `/api/admin/auth_code/<module>/v1` 与 `/api/device/auth_code/<module>/v1`。
 */
export const authCodeModules: CasdonModule[] = [authDataModule, deviceRemarksModule]
