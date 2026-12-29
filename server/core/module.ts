import type { FastifyInstance } from 'fastify'
import type { AppConfig } from '../config.js'
import type { Database } from '../db/database.js'

export interface ModuleMigration {
  version: number
  name: string
  sql: string
}

export interface ModuleContext {
  config: AppConfig
  database: Database
}

/**
 * 一个业务模块 = 独立的迁移 + 路由 + service/repository。
 * 模块只通过 ctx 使用核心能力，不直接依赖其他模块；未来要拆成独立进程时保留对外路径即可。
 */
export interface CasdonModule {
  id: string
  migrations?: ModuleMigration[]
  register(app: FastifyInstance, ctx: ModuleContext): Promise<void> | void
}
