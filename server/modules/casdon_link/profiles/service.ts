import type { AppConfig } from '../../../config.js'
import { verifyOperationPassword } from '../../../core/auth-service.js'
import { HttpError } from '../../../core/errors.js'
import { utcTimestamp } from '../../../domain/time.js'
import type { Database } from '../../../db/database.js'
import {
  serializeProfilesDocument,
  serializeProfilesEnvelope,
  type DeviceProfile,
  type ProfilesDocument,
  type ProfilesState,
} from '../../../../shared/profiles.js'
import { ProfilesRepository, type DraftRow } from './repository.js'
import { signProfilesBundleWithKey, type LoadedSigningKey } from './signature.js'
import { validateProfilesDocument } from './validation.js'

interface WorkingDraft {
  configVersion: number
  payloadJson: string
  updatedAt: string
  updatedBy: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 机型规则（保存即生效）：
 *   管理页对单条规则做新增/编辑/删除 → 组装完整文档并校验 → 服务端自动用私钥签名
 *   → 写入不可变版本并立即作为设备端当前版本 → 内容不变时不产生新版本。
 * 没有草稿/发布/上传步骤；profile_drafts 仅作为内部工作副本保存下一版本号。
 */
export class ProfilesService {
  private readonly repository: ProfilesRepository

  constructor(
    private readonly database: Database,
    private readonly config: AppConfig,
    private readonly key: LoadedSigningKey,
  ) {
    this.repository = new ProfilesRepository(database)
  }

  state(): ProfilesState {
    const draft = this.ensureWorkingDraft()
    const document = this.parseDocument(draft.payloadJson)
    const latest = this.repository.getLatestRelease()
    return {
      version: latest?.config_version ?? 0,
      keyId: this.key.keyId,
      updatedAt: latest?.created_at ?? draft.updatedAt,
      updatedBy: latest?.created_by ?? draft.updatedBy,
      items: document.profiles,
    }
  }

  createProfile(input: unknown, operationPassword: unknown): ProfilesState {
    this.authorizeOperation(operationPassword)
    if (!isObject(input)) throw new HttpError(400, '机型规则必须是对象')
    return this.mutate((profiles) => [...profiles, input as DeviceProfile])
  }

  updateProfile(idInput: string, input: unknown, operationPassword: unknown): ProfilesState {
    this.authorizeOperation(operationPassword)
    const id = idInput.trim()
    if (!isObject(input)) throw new HttpError(400, '机型规则必须是对象')
    const inputId = typeof input.id === 'string' ? input.id.trim() : ''
    return this.mutate((profiles) => {
      const index = profiles.findIndex((profile) => typeof profile.id === 'string' && profile.id.trim() === id)
      if (index < 0) throw new HttpError(404, '机型规则不存在')
      if (inputId !== id) throw new HttpError(400, '不能修改机型规则的 id')
      const next = [...profiles]
      next[index] = input as DeviceProfile
      return next
    })
  }

  deleteProfile(idInput: string, operationPassword: unknown): ProfilesState {
    this.authorizeOperation(operationPassword)
    const id = idInput.trim()
    return this.mutate((profiles) => {
      const index = profiles.findIndex((profile) => typeof profile.id === 'string' && profile.id.trim() === id)
      if (index < 0) throw new HttpError(404, '机型规则不存在')
      return profiles.filter((_, position) => position !== index)
    })
  }

  latestEnvelope(): { envelopeJson: string; payloadSha256: string; configVersion: number } | null {
    const release = this.repository.getLatestRelease()
    if (!release) return null
    return {
      envelopeJson: release.envelope_json,
      payloadSha256: release.payload_sha256,
      configVersion: release.config_version,
    }
  }

  private authorizeOperation(password: unknown): void {
    if (typeof password !== 'string' || !password) throw new HttpError(400, '请输入操作密码')
    if (!verifyOperationPassword(this.config, password)) throw new HttpError(403, '操作密码错误')
  }

  private mutate(mutator: (profiles: DeviceProfile[]) => DeviceProfile[]): ProfilesState {
    const draft = this.ensureWorkingDraft()
    const document = this.parseDocument(draft.payloadJson)
    const nextProfiles = mutator(document.profiles)
    const { document: validated, errors } = validateProfilesDocument(
      { ...document, profiles: nextProfiles },
      draft.configVersion,
    )
    if (!validated) throw new HttpError(400, '机型规则校验未通过', errors.length ? errors : ['机型规则无效'])
    const payloadJson = serializeProfilesDocument(validated)
    if (payloadJson === draft.payloadJson) return this.state()
    return this.commit(draft, validated, payloadJson)
  }

  private commit(draft: WorkingDraft, document: ProfilesDocument, payloadJson: string): ProfilesState {
    const latestVersion = this.repository.maxReleaseVersion()
    if (draft.configVersion !== latestVersion + 1) {
      throw new Error(`规则工作版本 v${draft.configVersion} 与已发布版本 v${latestVersion} 不衔接，请检查数据目录`)
    }
    const payloadBytes = Buffer.from(payloadJson, 'utf8')
    const envelope = signProfilesBundleWithKey(payloadBytes, draft.configVersion, {
      keyId: this.key.keyId,
      privateKey: this.key.privateKey,
    })
    const now = utcTimestamp()
    const nextVersion = draft.configVersion + 1
    const nextDocument: ProfilesDocument = { ...document, configVersion: nextVersion }

    this.database.transaction(() => {
      this.repository.insertRelease({
        config_version: envelope.configVersion,
        envelope_json: serializeProfilesEnvelope(envelope),
        payload_json: payloadJson,
        payload_sha256: envelope.payloadSha256,
        key_id: envelope.keyId,
        note: '',
        profile_count: document.profiles.length,
        created_at: now,
        created_by: this.config.adminUser,
      })
      this.repository.upsertDraft(
        nextVersion,
        serializeProfilesDocument(nextDocument),
        now,
        this.config.adminUser,
      )
    })
    return this.state()
  }

  private ensureWorkingDraft(): WorkingDraft {
    const existing = this.repository.getDraft()
    if (existing) return this.toWorkingDraft(existing)

    const latest = this.repository.getLatestRelease()
    let document: ProfilesDocument
    if (latest) {
      const parsed = this.parseDocument(latest.payload_json)
      const nextVersion = latest.config_version + 1
      const normalized = validateProfilesDocument({ ...parsed, configVersion: nextVersion }, nextVersion)
      if (!normalized.document) {
        throw new Error(`最新规则版本无法生成下一版工作副本：${normalized.errors.join('；')}`)
      }
      document = normalized.document
    } else {
      document = { formatVersion: 1, configVersion: 1, profiles: [] }
    }
    const now = utcTimestamp()
    this.repository.upsertDraft(document.configVersion, serializeProfilesDocument(document), now, this.config.adminUser)
    return { configVersion: document.configVersion, payloadJson: serializeProfilesDocument(document), updatedAt: now, updatedBy: this.config.adminUser }
  }

  private parseDocument(payloadJson: string): ProfilesDocument {
    let parsed: unknown
    try {
      parsed = JSON.parse(payloadJson)
    } catch {
      throw new Error('规则数据不是合法 JSON，无法读取')
    }
    if (!isObject(parsed) || !Array.isArray(parsed.profiles)) {
      throw new Error('规则数据结构已损坏，无法读取')
    }
    return parsed as unknown as ProfilesDocument
  }

  private toWorkingDraft(row: DraftRow): WorkingDraft {
    return {
      configVersion: row.config_version,
      payloadJson: row.document_json,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    }
  }
}
