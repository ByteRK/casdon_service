import type { CasdonModule } from '../core/module.js'
import { authCodeModules } from './auth_code/index.js'
import { casdonLinkModules } from './casdon_link/index.js'

/**
 * 已安装应用模块清单。按“应用命名空间目录”分组：
 *   server/modules/casdon_link/  → 所有服务于 casdon_link App 的模块
 *   server/modules/auth_code/    → 所有服务于授权码（MacToAuthCode）联动的模块
 * 新增应用（或应用级模块）时在这里登记；模块显式登记而不是动态扫描目录，部署/排障/审计更可控。
 */
export const MODULES: CasdonModule[] = [...casdonLinkModules, ...authCodeModules]
