import { PROFILES_FORMAT_VERSION, type DeviceProfile, type ProfilesDocument } from '../../../../shared/profiles.js'

/**
 * 机型规则文档校验。
 *
 * 规则与 casdon_link `DeviceProfileParser` 保持同一份约束（id 格式、match.all 非空、路径、正则
 * 至少一个捕获组、模板占位符、快捷命令长度等），但服务端更严格：任何一条规则不合法都拒绝
 * 保存/发布，而不是像 App 那样跳过坏规则。未知字段保留并随文档一起下发，供未来版本兼容。
 */

type Dict = Record<string, unknown>

export interface ProfilesValidationResult {
  document: ProfilesDocument | null
  errors: string[]
}

function isObject(value: unknown): value is Dict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}

function validatePath(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string') {
    errors.push(`${path} 必须是字符串`)
    return
  }
  if (!value.startsWith('/')) errors.push(`${path} 必须是绝对路径`)
  if (value.length > 512) errors.push(`${path} 过长`)
  if (hasControlChars(value)) errors.push(`${path} 包含控制字符`)
  if (value.split('/').includes('..')) errors.push(`${path} 不能包含 ..`)
}

function validateRegex(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string') {
    errors.push(`${path} 必须是字符串`)
    return
  }
  if (value.length > 512) {
    errors.push(`${path} 过长`)
    return
  }
  try {
    new RegExp(value)
    // Appending an empty alternative makes exec() always match; match.length - 1 is the total
    // number of capturing groups in the original expression.
    const groups = new RegExp(`${value}|`).exec('')!.length - 1
    if (groups < 1) errors.push(`${path} 至少需要一个捕获组`)
  } catch {
    errors.push(`${path} 不是合法正则`)
  }
}

function validateChecks(items: unknown[], path: string, errors: string[]): void {
  items.forEach((raw, index) => {
    const itemPath = `${path}[${index}]`
    if (!isObject(raw)) {
      errors.push(`${itemPath} 必须是对象`)
      return
    }
    validatePath(raw.path, `${itemPath}.path`, errors)
    if (raw.op !== undefined) {
      if (typeof raw.op !== 'string' || !['EXISTS', 'REGULAR', 'EXECUTABLE'].includes(raw.op.toUpperCase())) {
        errors.push(`${itemPath}.op 不支持（仅 EXISTS / REGULAR / EXECUTABLE）`)
      }
    }
  })
}

function validateMatch(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    errors.push(`${path} 必须是对象`)
    return
  }
  if (!Array.isArray(value.all) || value.all.length === 0) {
    errors.push(`${path}.all 必须是非空数组`)
  } else {
    validateChecks(value.all, `${path}.all`, errors)
  }
  if (value.none !== undefined) {
    if (!Array.isArray(value.none)) errors.push(`${path}.none 必须是数组`)
    else validateChecks(value.none, `${path}.none`, errors)
  }
}

function validateLicense(value: unknown, path: string, errors: string[]): void {
  if (value === undefined || value === null) return
  if (!isObject(value)) {
    errors.push(`${path} 必须是对象`)
    return
  }
  if (typeof value.pid !== 'string' || !value.pid.trim() || value.pid.trim().length > 100 || hasControlChars(value.pid)) {
    errors.push(`${path}.pid 无效`)
  }
  if (value.networkInterface !== undefined) {
    if (typeof value.networkInterface !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(value.networkInterface.trim())) {
      errors.push(`${path}.networkInterface 格式不正确`)
    }
  }
  validatePath(value.targetPath, `${path}.targetPath`, errors)
  if (typeof value.targetPath === 'string') {
    if (value.targetPath === '/') errors.push(`${path}.targetPath 必须是文件路径`)
    if (value.targetPath.endsWith('/')) errors.push(`${path}.targetPath 必须以文件名结尾`)
  }
  const template = value.contentTemplate
  if (typeof template !== 'string') {
    errors.push(`${path}.contentTemplate 必须是字符串`)
  } else {
    if (template.length > 8192) errors.push(`${path}.contentTemplate 过长`)
    for (const slot of ['{{pid}}', '{{did}}', '{{license}}']) {
      if (!template.includes(slot)) errors.push(`${path}.contentTemplate 缺少 ${slot}`)
    }
  }
  const read = value.read
  if (!isObject(read)) {
    errors.push(`${path}.read 必须是对象`)
    return
  }
  validateRegex(read.pidPattern, `${path}.read.pidPattern`, errors)
  validateRegex(read.didPattern, `${path}.read.didPattern`, errors)
  if (read.licensePattern !== undefined) {
    if (typeof read.licensePattern !== 'string') {
      errors.push(`${path}.read.licensePattern 必须是字符串`)
    } else if (read.licensePattern.trim() !== '') {
      validateRegex(read.licensePattern, `${path}.read.licensePattern`, errors)
    }
  }
}

function validateQuickAction(raw: unknown, path: string, actionIds: Set<string>, errors: string[]): void {
  if (!isObject(raw)) {
    errors.push(`${path} 必须是对象`)
    return
  }
  const idRaw = raw.id
  if (typeof idRaw !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(idRaw.trim())) {
    errors.push(`${path}.id 格式不正确`)
  } else {
    const id = idRaw.trim()
    if (actionIds.has(id)) errors.push(`${path}.id 重复：${id}`)
    actionIds.add(id)
  }
  if (typeof raw.label !== 'string' || !raw.label.trim() || raw.label.trim().length > 60) {
    errors.push(`${path}.label 无效（1-60 字符）`)
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    errors.push(`${path}.description 必须是字符串`)
  }

  const commands: string[] = []
  if (raw.commands !== undefined) {
    if (!Array.isArray(raw.commands)) {
      errors.push(`${path}.commands 必须是数组`)
    } else {
      raw.commands.forEach((item, index) => {
        if (typeof item !== 'string') {
          errors.push(`${path}.commands[${index}] 必须是字符串`)
          return
        }
        const command = item.trim()
        if (command) commands.push(command)
      })
    }
  } else if (raw.command !== undefined) {
    if (typeof raw.command === 'string') {
      const command = raw.command.trim()
      if (command) commands.push(command)
    } else {
      errors.push(`${path}.command 必须是字符串`)
    }
  }
  if (!commands.length) errors.push(`${path} 没有命令`)
  commands.forEach((command, index) => {
    if (command.length > 4096) errors.push(`${path} 的第 ${index + 1} 条命令过长`)
    if (command.includes('\u0000')) errors.push(`${path} 的命令包含 NUL`)
  })
  for (const key of ['confirm', 'danger', 'output', 'continueOnError', 'reboot']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') errors.push(`${path}.${key} 必须是布尔值`)
  }
  if (raw.timeoutSeconds !== undefined && !Number.isInteger(raw.timeoutSeconds)) {
    errors.push(`${path}.timeoutSeconds 必须是整数`)
  }
}

function validateQuickActions(value: unknown, path: string, errors: string[]): void {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    errors.push(`${path} 必须是数组`)
    return
  }
  const actionIds = new Set<string>()
  value.forEach((group, groupIndex) => {
    const groupPath = `${path}[${groupIndex}]`
    if (!isObject(group)) {
      errors.push(`${groupPath} 必须是对象`)
      return
    }
    if (group.title !== undefined && typeof group.title !== 'string') errors.push(`${groupPath}.title 必须是字符串`)
    if (group.actions === undefined) return
    if (!Array.isArray(group.actions)) {
      errors.push(`${groupPath}.actions 必须是数组`)
      return
    }
    group.actions.forEach((action, actionIndex) =>
      validateQuickAction(action, `${groupPath}.actions[${actionIndex}]`, actionIds, errors),
    )
  })
}

function validateProfiles(profiles: unknown[], errors: string[]): void {
  const ids = new Set<string>()
  profiles.forEach((raw, index) => {
    const base = `profiles[${index}]`
    if (!isObject(raw)) {
      errors.push(`${base} 必须是对象`)
      return
    }
    const idRaw = raw.id
    if (typeof idRaw !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(idRaw.trim())) {
      errors.push(`${base}.id 格式不正确（字母、数字、_ . -，长度 1-64）`)
    } else {
      const id = idRaw.trim()
      if (ids.has(id)) errors.push(`${base}.id 重复：${id}`)
      ids.add(id)
    }
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 100) {
      errors.push(`${base}.name 无效（1-100 字符）`)
    }
    if (raw.priority !== undefined && !Number.isInteger(raw.priority)) errors.push(`${base}.priority 必须是整数`)
    validateMatch(raw.match, `${base}.match`, errors)
    validateLicense(raw.license, `${base}.license`, errors)
    validateQuickActions(raw.quickActions, `${base}.quickActions`, errors)
  })
}

/**
 * @param expectedConfigVersion 服务端当前工作版本/签名包版本；提供时输入里的 configVersion 可省略，
 *   若出现则必须与它一致（版本是单调递增的安全边界，不允许客户端静默改写）。
 */
export function validateProfilesDocument(input: unknown, expectedConfigVersion?: number): ProfilesValidationResult {
  if (!isObject(input)) return { document: null, errors: ['规则文档必须是 JSON 对象'] }
  const errors: string[] = []
  if (input.formatVersion !== PROFILES_FORMAT_VERSION) errors.push(`formatVersion 必须为 ${PROFILES_FORMAT_VERSION}`)

  let configVersion = expectedConfigVersion
  if (input.configVersion !== undefined) {
    if (!Number.isInteger(input.configVersion) || (input.configVersion as number) < 1) {
      errors.push('configVersion 必须是正整数')
    } else if (expectedConfigVersion !== undefined && input.configVersion !== expectedConfigVersion) {
      errors.push(`configVersion 与当前版本不一致（应为 ${expectedConfigVersion}）`)
    } else if (expectedConfigVersion === undefined) {
      configVersion = input.configVersion as number
    }
  }
  if (configVersion === undefined) errors.push('缺少 configVersion')

  if (!Array.isArray(input.profiles)) errors.push('profiles 必须是数组')
  else validateProfiles(input.profiles, errors)

  if (errors.length || configVersion === undefined || configVersion === null) return { document: null, errors }
  const { formatVersion: _formatVersion, configVersion: _configVersion, profiles: _profiles, ...rest } = input
  return {
    document: {
      formatVersion: PROFILES_FORMAT_VERSION,
      configVersion,
      profiles: input.profiles as DeviceProfile[],
      ...rest,
    },
    errors: [],
  }
}
