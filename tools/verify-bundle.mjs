#!/usr/bin/env node
/**
 * 离线校验签名包（无需启动服务）。App 端（casdon_link）按同样规则验签。
 *
 * 用法：node tools/verify-bundle.mjs --public-key ./keys/profiles-public.pem --bundle ./profiles-bundle-v1.json
 */
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
function option(name) {
  const index = args.indexOf(`--${name}`)
  const value = index >= 0 ? args[index + 1] : undefined
  if (!value || value.startsWith('--')) {
    console.error(`缺少参数 --${name}`)
    process.exit(1)
  }
  return value
}

let publicKeyPath, bundlePath
try {
  publicKeyPath = resolve(process.cwd(), option('public-key'))
  bundlePath = resolve(process.cwd(), option('bundle'))
} catch {
  process.exit(1)
}

const errors = []
let envelope
try {
  envelope = JSON.parse(readFileSync(bundlePath, 'utf8'))
} catch (error) {
  console.error(`无法读取/解析签名包：${error.message}`)
  process.exit(1)
}
if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
  console.error('签名包必须是 JSON 对象')
  process.exit(1)
}

let key
try {
  key = createPublicKey(readFileSync(publicKeyPath, 'utf8'))
} catch (error) {
  console.error(`无法读取公钥：${error.message}`)
  process.exit(1)
}
const der = key.export({ type: 'spki', format: 'der' })
const keyId = createHash('sha256').update(der).digest().subarray(0, 4).toString('hex')

if (envelope.format !== 'casdonlink.profiles') errors.push('format 不是 casdonlink.profiles')
if (envelope.envelopeVersion !== 1) errors.push('envelopeVersion 不是 1')
if (!Number.isInteger(envelope.configVersion) || envelope.configVersion < 1) errors.push('configVersion 无效')
if (envelope.keyId !== keyId) errors.push(`keyId 不匹配（签名包 ${envelope.keyId}，公钥 ${keyId}）`)
if (typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') {
  errors.push('缺少 payload 或 signature')
} else {
  const payloadBytes = Buffer.from(envelope.payload, 'base64')
  const actualSha = createHash('sha256').update(payloadBytes).digest('hex')
  if (actualSha !== String(envelope.payloadSha256).toLowerCase()) errors.push('payloadSha256 不匹配')
  let signatureOk = false
  try {
    signatureOk = verify('sha256', payloadBytes, key, Buffer.from(envelope.signature, 'base64'))
  } catch {
    signatureOk = false
  }
  if (!signatureOk) errors.push('RSA-SHA256 签名校验失败')
  try {
    const payload = JSON.parse(payloadBytes.toString('utf8'))
    if (payload.formatVersion !== 1) errors.push('载荷 formatVersion 不是 1')
    if (payload.configVersion !== envelope.configVersion) errors.push('载荷 configVersion 与签名包不一致')
    if (!Array.isArray(payload.profiles)) errors.push('载荷缺少 profiles 数组')
    else console.log(`载荷规则数量：${payload.profiles.length}`)
  } catch (error) {
    errors.push(`载荷不是合法 JSON：${error.message}`)
  }
}

if (errors.length) {
  console.error('校验失败：')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}
console.log(`校验通过：v${envelope.configVersion}，keyId ${keyId}`)
