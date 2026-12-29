import { isAbsolute, resolve } from 'node:path'
import type { CasdonModule } from '../../../core/module.js'
import { profilesMigrations } from './migrations.js'
import { registerProfilesRoutes } from './routes.js'
import { ProfilesService } from './service.js'
import { loadSigningKey } from './signature.js'

export const profilesModule: CasdonModule = {
  id: 'profiles',
  migrations: profilesMigrations,
  async register(app, ctx) {
    const moduleConfig = ctx.config.modules.profiles
    const configured = typeof moduleConfig?.privateKeyPath === 'string' ? moduleConfig.privateKeyPath.trim() : ''
    if (!configured) throw new Error('缺少 modules.profiles.privateKeyPath 配置（机型规则签名私钥）')
    const privateKeyPath = isAbsolute(configured) ? configured : resolve(ctx.config.configDir, configured)
    const key = loadSigningKey(privateKeyPath)
    const service = new ProfilesService(ctx.database, ctx.config, key)
    registerProfilesRoutes(app, service)
  },
}
