import { createHash, createPrivateKey, createPublicKey, sign as signBytes, verify as verifyBytes, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  PROFILE_BUNDLE_FORMAT,
  PROFILE_ENVELOPE_VERSION,
  type SignedProfilesBundle,
} from '../../../../shared/profiles.js'

export interface LoadedPublicKey {
  keyId: string
  keyObject: KeyObject
}

export interface LoadedSigningKey {
  keyId: string
  privateKey: KeyObject
  publicKey: KeyObject
}

export function keyIdFromKey(key: KeyObject): string {
  const der = key.export({ type: 'spki', format: 'der' }) as Buffer
  return createHash('sha256').update(der).digest().subarray(0, 4).toString('hex')
}

export function loadPublicKey(path: string): LoadedPublicKey {
  let pem: string
  try {
    pem = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`无法读取机型规则签名公钥：${path}（${(error as Error).message}）`)
  }
  let key: KeyObject
  try {
    key = createPublicKey(pem)
  } catch {
    throw new Error(`机型规则签名公钥格式不正确：${path}`)
  }
  if (key.asymmetricKeyType !== 'rsa') throw new Error(`机型规则签名公钥必须是 RSA 公钥：${path}`)
  return { keyId: keyIdFromKey(key), keyObject: key }
}

/** 服务端自动签名使用的私钥；同时派生公钥与 keyId，供验签/下发使用。 */
export function loadSigningKey(path: string): LoadedSigningKey {
  let pem: string
  try {
    pem = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`无法读取机型规则签名私钥：${path}（${(error as Error).message}）`)
  }
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey(pem)
  } catch {
    throw new Error(`机型规则签名私钥格式不正确：${path}`)
  }
  if (privateKey.asymmetricKeyType !== 'rsa') throw new Error(`机型规则签名私钥必须是 RSA 私钥：${path}`)
  const publicKey = createPublicKey(privateKey)
  return { keyId: keyIdFromKey(publicKey), privateKey, publicKey }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeBase64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !value) return null
  const compact = value.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) return null
  return Buffer.from(compact, 'base64')
}

export interface VerifiedBundle {
  envelope: SignedProfilesBundle | null
  payloadBytes: Buffer | null
  payloadText: string | null
  errors: string[]
}

/**
 * 校验签名包结构、密钥 id、payload 哈希与 RSA-SHA256 签名。签名覆盖的是原始 payload 字节；
 * 任何一处不符都返回可读错误且不产出 envelope（调用方不得继续解析/发布）。
 */
export function verifyProfilesBundle(input: unknown, key: LoadedPublicKey): VerifiedBundle {
  const errors: string[] = []
  if (!isObject(input)) return { envelope: null, payloadBytes: null, payloadText: null, errors: ['签名包必须是 JSON 对象'] }

  if (input.format !== PROFILE_BUNDLE_FORMAT) errors.push(`format 必须为 ${PROFILE_BUNDLE_FORMAT}`)
  if (input.envelopeVersion !== PROFILE_ENVELOPE_VERSION) errors.push(`不支持的 envelopeVersion（应为 ${PROFILE_ENVELOPE_VERSION}）`)
  if (!Number.isInteger(input.configVersion) || (input.configVersion as number) < 1) {
    errors.push('configVersion 必须是正整数')
  }
  if (typeof input.keyId !== 'string' || !input.keyId) errors.push('缺少 keyId')
  else if (input.keyId !== key.keyId) errors.push(`签名密钥不匹配（签名包 keyId=${input.keyId}，当前公钥 keyId=${key.keyId}）`)

  const payloadBytes = decodeBase64(input.payload)
  if (!payloadBytes || payloadBytes.length === 0) errors.push('payload 不是有效的 base64 内容')
  const signature = decodeBase64(input.signature)
  if (!signature || signature.length === 0) errors.push('signature 不是有效的 base64 内容')
  if (typeof input.payloadSha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(input.payloadSha256)) {
    errors.push('payloadSha256 格式不正确')
  }

  if (payloadBytes && typeof input.payloadSha256 === 'string') {
    const actual = createHash('sha256').update(payloadBytes).digest('hex')
    if (actual !== input.payloadSha256.toLowerCase()) errors.push('payload 哈希与 payloadSha256 不一致')
  }
  if (payloadBytes && signature) {
    let valid = false
    try {
      valid = verifyBytes('sha256', payloadBytes, key.keyObject, signature)
    } catch {
      valid = false
    }
    if (!valid) errors.push('签名校验失败：签名包不是由当前公钥对应的私钥签发，或内容已被修改')
  }

  if (errors.length || !payloadBytes || !signature) {
    return { envelope: null, payloadBytes: null, payloadText: null, errors: errors.length ? errors : ['签名包无效'] }
  }
  const envelope: SignedProfilesBundle = {
    format: PROFILE_BUNDLE_FORMAT,
    envelopeVersion: PROFILE_ENVELOPE_VERSION,
    configVersion: input.configVersion as number,
    keyId: input.keyId as string,
    payloadSha256: (input.payloadSha256 as string).toLowerCase(),
    payload: input.payload as string,
    signature: input.signature as string,
  }
  return { envelope, payloadBytes, payloadText: payloadBytes.toString('utf8'), errors: [] }
}

/** 使用已加载的私钥签名（服务端自动签名使用）。 */
export function signProfilesBundleWithKey(
  payloadBytes: Buffer,
  configVersion: number,
  key: { keyId: string; privateKey: KeyObject },
): SignedProfilesBundle {
  return {
    format: PROFILE_BUNDLE_FORMAT,
    envelopeVersion: PROFILE_ENVELOPE_VERSION,
    configVersion,
    keyId: key.keyId,
    payloadSha256: createHash('sha256').update(payloadBytes).digest('hex'),
    payload: payloadBytes.toString('base64'),
    signature: signBytes('sha256', payloadBytes, key.privateKey).toString('base64'),
  }
}

/** 测试与离线脚本使用的签名实现（从 PEM 私钥创建签名包）。 */
export function signProfilesBundle(payloadBytes: Buffer, configVersion: number, privateKeyPem: string): SignedProfilesBundle {
  const privateKey = createPrivateKey(privateKeyPem)
  if (privateKey.asymmetricKeyType !== 'rsa') throw new Error('机型规则签名私钥必须是 RSA 私钥')
  const publicKey = createPublicKey(privateKey)
  return signProfilesBundleWithKey(payloadBytes, configVersion, { keyId: keyIdFromKey(publicKey), privateKey })
}
