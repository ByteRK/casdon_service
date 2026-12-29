import type { CasdonModule } from '../../core/module.js'
import { profilesModule } from './profiles/index.js'

/**
 * casdon_link 应用的全部服务模块。
 * 后续修复包管理等模块放在 `server/modules/casdon_link/<module>/`，并在此数组登记；
 * 对外路径与后台栏目统一使用 `/casdon_link/` 命名空间（见 docs/architecture.md）。
 */
export const casdonLinkModules: CasdonModule[] = [profilesModule]
