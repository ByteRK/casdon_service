/**
 * 机型规则（profiles）模块的共享契约。
 *
 * 规则以「签名包」形式分发：payload 是原始 JSON 文档的 UTF-8 字节（base64 编码后放入
 * envelope），signature 是 RSA-SHA256 对**未编码的 payload 字节**的签名。签名由服务端
 * 在保存编辑时自动完成；casdon_link 只需信任随包内置的公钥即可校验。
 */

export const PROFILE_BUNDLE_FORMAT = 'casdonlink.profiles'
export const PROFILE_ENVELOPE_VERSION = 1
export const PROFILES_FORMAT_VERSION = 1

export type ProfileFileOperation = 'EXISTS' | 'REGULAR' | 'EXECUTABLE'

/** 对设备上某个绝对路径做一次只读检查。 */
export interface ProfileFileCheck {
  path: string
  op?: ProfileFileOperation | string
}

/** 规则命中条件：all 全部为真，none 全部为假。 */
export interface ProfileMatch {
  all: ProfileFileCheck[]
  none?: ProfileFileCheck[]
}

export interface ProfileLicenseRead {
  pidPattern: string
  didPattern: string
  licensePattern?: string
}

/** 补发授权码所需的规则配置。 */
export interface ProfileLicense {
  pid: string
  networkInterface?: string
  targetPath: string
  contentTemplate: string
  read: ProfileLicenseRead
}

/** 快捷操作里的一条动作，命令可放在 commands 数组或单个 command 中。 */
export interface ProfileQuickAction {
  id: string
  label: string
  description?: string
  command?: string
  commands?: string[]
  confirm?: boolean
  danger?: boolean
  output?: boolean
  timeoutSeconds?: number
  continueOnError?: boolean
  reboot?: boolean
}

export interface ProfileQuickActionGroup {
  title?: string
  actions: ProfileQuickAction[]
}

/** 一个机型的完整规则；与 casdon_link assets/profiles.json 的结构一致，未知字段保留。 */
export interface DeviceProfile {
  id: string
  name: string
  priority?: number
  match: ProfileMatch
  license?: ProfileLicense | null
  quickActions?: ProfileQuickActionGroup[]
  [key: string]: unknown
}

/** 被签名 payload 解析后的文档；与 assets/profiles.json 结构一致，只多一个 configVersion。 */
export interface ProfilesDocument {
  formatVersion: 1
  configVersion: number
  profiles: DeviceProfile[]
}

/** 对外下发的签名包。 */
export interface SignedProfilesBundle {
  format: typeof PROFILE_BUNDLE_FORMAT
  envelopeVersion: typeof PROFILE_ENVELOPE_VERSION
  configVersion: number
  /** RSA 公钥 DER 的 SHA-256 前 4 字节（8 位十六进制），用于识别签名密钥。 */
  keyId: string
  /** 原始 payload 字节的 SHA-256（小写十六进制）。 */
  payloadSha256: string
  /** 原始 payload 字节的 base64。 */
  payload: string
  /** SHA256withRSA 签名（base64）。 */
  signature: string
}

/** 管理页机型列表状态；version=0 表示尚无已生效版本。 */
export interface ProfilesState {
  version: number
  keyId: string
  updatedAt: string
  updatedBy: string
  items: DeviceProfile[]
}

export interface SaveProfileRequest {
  profile: DeviceProfile
  operationPassword: string
}

export function serializeProfilesDocument(document: ProfilesDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

export function serializeProfilesEnvelope(envelope: SignedProfilesBundle): string {
  return `${JSON.stringify(envelope, null, 2)}\n`
}
