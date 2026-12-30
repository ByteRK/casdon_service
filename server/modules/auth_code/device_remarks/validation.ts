import { HttpError } from '../../../core/errors.js'
import {
  DEVICE_REMARKS_PID_MAX_LENGTH,
  DEVICE_REMARKS_REMARK_MAX_LENGTH,
  DEVICE_REMARKS_TOKEN_MAX_LENGTH,
  DEVICE_REMARKS_TOKEN_MIN_LENGTH,
} from '../../../../shared/device-remarks.js'

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function requireObject(value: unknown, message: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw new HttpError(400, message)
  return value
}

/** PID 与 MacToAuthCode 的 normalizePid 保持一致：仅去首尾空白、非空、≤100，不改变大小写。 */
export function normalizeRemarkPid(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'PID 必须为字符串')
  const pid = value.trim()
  if (!pid) throw new HttpError(400, 'PID 不能为空')
  if (pid.length > DEVICE_REMARKS_PID_MAX_LENGTH) {
    throw new HttpError(400, `PID 长度不能超过 ${DEVICE_REMARKS_PID_MAX_LENGTH} 个字符`)
  }
  return pid
}

/** 备注必须非空；空备注通过删除该条记录表达。 */
export function normalizeRemarkText(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, '备注必须为字符串')
  const remark = value.trim()
  if (!remark) throw new HttpError(400, '备注不能为空')
  if (remark.length > DEVICE_REMARKS_REMARK_MAX_LENGTH) {
    throw new HttpError(400, `备注长度不能超过 ${DEVICE_REMARKS_REMARK_MAX_LENGTH} 个字符`)
  }
  return remark
}

/**
 * 解析可选的设备备注拉取令牌。空值/空白表示禁用拉取；非空时必须是 24–256 字符且不含空白。
 * 这是模块配置而非管理端数据，非法配置会让服务启动失败。
 */
export function parsePullToken(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new Error('配置项 modules.device-remarks.pullToken 必须是字符串')
  }
  const token = value.trim()
  if (!token) return null
  if (/\s/.test(token)) {
    throw new Error('配置项 modules.device-remarks.pullToken 不能包含空白字符')
  }
  if (token.length < DEVICE_REMARKS_TOKEN_MIN_LENGTH || token.length > DEVICE_REMARKS_TOKEN_MAX_LENGTH) {
    throw new Error(
      `配置项 modules.device-remarks.pullToken 长度必须在 ${DEVICE_REMARKS_TOKEN_MIN_LENGTH}-${DEVICE_REMARKS_TOKEN_MAX_LENGTH} 个字符之间`,
    )
  }
  return token
}
