import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { isSea as runtimeIsSea } from 'node:sea'
import { resolveTimeZone } from './domain/time.js'

export interface AppConfig {
  appName: string
  host: string
  port: number
  adminUser: string
  adminPassword: string
  /** 二级操作密码：新增/编辑/删除机型时校验，必须与管理员登录密码不同。 */
  operationPassword: string
  dataDir: string
  databasePath: string
  publicDir: string
  /** 配置文件所在目录；模块配置里的相对路径（如签名公钥）以它为基准。 */
  configDir: string
  /** 经上级 HTTPS 节点访问时为 true；仅本地 HTTP 调试时可关掉（否则浏览器不会回传 Cookie）。 */
  cookieSecure: boolean
  debug: boolean
  /** 服务端显示时区（IANA）；存储一律 UTC。 */
  timeZone: string
  /** 模块配置段，例如 modules.profiles.privateKeyPath；由各模块自行校验。 */
  modules: Record<string, Record<string, unknown>>
}

interface FileConfig {
  appName?: string
  host?: string
  port?: number | string
  adminUser?: string
  adminPassword?: string
  operationPassword?: string
  dataDir?: string
  publicDir?: string
  cookieSecure?: boolean | string
  debug?: boolean | string
  timezone?: string
  modules?: Record<string, unknown>
}

export interface ConfigLoadOptions {
  argv?: string[]
  env?: NodeJS.ProcessEnv
  cwd?: string
  execPath?: string
  sea?: boolean
}

function argument(name: string, argv: string[]): string | undefined {
  const prefix = `--${name}=`
  const inline = argv.find((item) => item.startsWith(prefix))
  if (inline) return inline.slice(prefix.length)
  const index = argv.indexOf(`--${name}`)
  const value = index >= 0 ? argv[index + 1] : undefined
  return value && !value.startsWith('--') ? value : undefined
}

function parseBoolean(value: unknown, name: string): boolean {
  if (typeof value === 'boolean') return value
  const normalized = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  throw new Error(`配置项 ${name} 必须是 true 或 false`)
}

function readJsonConfig(path: string, required: boolean): FileConfig {
  if (!existsSync(path)) {
    if (required) throw new Error(`配置文件不存在：${path}`)
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`配置文件 JSON 格式不正确：${path}（${(error as Error).message}）`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`配置文件必须是 JSON 对象：${path}`)
  }
  const config = parsed as Record<string, unknown>
  for (const key of ['appName', 'host', 'adminUser', 'adminPassword', 'operationPassword', 'dataDir', 'publicDir', 'timezone']) {
    if (config[key] !== undefined && typeof config[key] !== 'string') throw new Error(`配置项 ${key} 必须是字符串`)
  }
  if (config.port !== undefined && typeof config.port !== 'number' && typeof config.port !== 'string') {
    throw new Error('配置项 port 必须是数字')
  }
  for (const key of ['debug', 'cookieSecure']) {
    if (config[key] !== undefined && typeof config[key] !== 'boolean' && typeof config[key] !== 'string') {
      throw new Error(`配置项 ${key} 必须是布尔值`)
    }
  }
  if (config.modules !== undefined) {
    if (!config.modules || typeof config.modules !== 'object' || Array.isArray(config.modules)) {
      throw new Error('配置项 modules 必须是 JSON 对象')
    }
    for (const [id, value] of Object.entries(config.modules as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`配置项 modules.${id} 必须是 JSON 对象`)
      }
    }
  }
  return config as FileConfig
}

const PLACEHOLDER_PASSWORDS = new Set([
  'replace-with-a-strong-password',
  'replace-with-an-independent-operation-password',
  'change-me',
  'changeme',
])

/** 配置优先级：命令行 > 环境变量（CASDON_*）> JSON 文件 > 内置默认值。密码只来自配置/环境变量。 */
export function loadConfig(options: ConfigLoadOptions = {}): AppConfig {
  const argv = options.argv ?? process.argv
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const sea = options.sea ?? runtimeIsSea()
  const runtimeDir = sea ? dirname(options.execPath ?? process.execPath) : cwd
  const explicitConfig = argument('config', argv)
  const hasConfigArgument = argv.some((item) => item === '--config' || item.startsWith('--config='))
  if (hasConfigArgument && !explicitConfig) throw new Error('--config 必须指定 JSON 文件路径')
  const configPath = explicitConfig ? resolve(cwd, explicitConfig) : resolve(runtimeDir, 'config.json')
  const file = readJsonConfig(configPath, explicitConfig !== undefined)
  const configDir = dirname(configPath)

  const cliDataDir = argument('data-dir', argv)
  const envDataDir = env.CASDON_DATA_DIR
  const dataDir = cliDataDir
    ? resolve(cwd, cliDataDir)
    : envDataDir
      ? resolve(cwd, envDataDir)
      : file.dataDir
        ? resolve(configDir, file.dataDir)
        : resolve(runtimeDir, 'data')

  const cliPublicDir = argument('public-dir', argv)
  const envPublicDir = env.CASDON_PUBLIC_DIR
  const publicDir = cliPublicDir
    ? resolve(cwd, cliPublicDir)
    : envPublicDir
      ? resolve(cwd, envPublicDir)
      : file.publicDir
        ? resolve(configDir, file.publicDir)
        : sea
          ? resolve(runtimeDir, 'public')
          : resolve(runtimeDir, 'dist', 'public')

  const adminPassword = argument('admin-password', argv) ?? env.CASDON_ADMIN_PASSWORD ?? file.adminPassword ?? ''
  if (!adminPassword || PLACEHOLDER_PASSWORDS.has(adminPassword.trim())) {
    throw new Error('管理员密码未配置或仍为示例值，请在配置文件设置 adminPassword，或使用 CASDON_ADMIN_PASSWORD / --admin-password')
  }
  const operationPassword =
    argument('operation-password', argv) ?? env.CASDON_OPERATION_PASSWORD ?? file.operationPassword ?? ''
  if (!operationPassword || PLACEHOLDER_PASSWORDS.has(operationPassword.trim())) {
    throw new Error(
      '操作密码未配置或仍为示例值，请在配置文件设置 operationPassword，或使用 CASDON_OPERATION_PASSWORD / --operation-password',
    )
  }
  if (operationPassword === adminPassword) {
    throw new Error('操作密码不能与管理员登录密码相同，请设置独立的 operationPassword')
  }

  const modules: Record<string, Record<string, unknown>> = {}
  for (const [id, value] of Object.entries(file.modules ?? {})) {
    modules[id] = { ...(value as Record<string, unknown>) }
  }

  const config: AppConfig = {
    appName: argument('app-name', argv) ?? env.CASDON_NAME ?? file.appName ?? 'Casdon 服务台',
    host: argument('host', argv) ?? env.CASDON_HOST ?? file.host ?? '0.0.0.0',
    port: Number(argument('port', argv) ?? env.CASDON_PORT ?? file.port ?? 8090),
    adminUser: argument('admin-user', argv) ?? env.CASDON_ADMIN_USER ?? file.adminUser ?? 'admin',
    adminPassword,
    operationPassword,
    dataDir,
    databasePath: resolve(dataDir, 'casdon-service.db'),
    publicDir,
    configDir,
    cookieSecure: parseBoolean(
      argument('cookie-secure', argv) ?? env.CASDON_COOKIE_SECURE ?? file.cookieSecure ?? true,
      'cookieSecure',
    ),
    debug: parseBoolean(argument('debug', argv) ?? env.CASDON_DEBUG ?? file.debug ?? false, 'debug'),
    timeZone: resolveTimeZone(argument('timezone', argv) ?? env.CASDON_TIMEZONE ?? file.timezone),
    modules,
  }

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('端口必须在 1-65535 之间')
  if (!config.appName.trim()) throw new Error('系统名称不能为空')
  if (!config.host.trim()) throw new Error('监听地址不能为空')
  if (!config.adminUser.trim()) throw new Error('管理员用户名不能为空')
  mkdirSync(config.dataDir, { recursive: true })
  return config
}
