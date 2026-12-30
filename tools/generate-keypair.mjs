#!/usr/bin/env node
/**
 * 生成机型规则与 casdon_link 修复包共用的 RSA 密钥对（默认 3072 位）。
 * 当前统一密钥为 package-signing 密钥对（keyId b4f58297）；已有该密钥对时直接复制为
 * profiles-private.pem / profiles-public.pem，不要另行生成第二套。仅在首次建立或整体轮换时使用本脚本。
 * 私钥放在服务端受控路径（modules.profiles.privateKeyPath）并限制权限，不要提交到仓库或公开位置。
 *
 * 用法：node tools/generate-keypair.mjs [--out-dir ./keys] [--force]
 */
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
function option(name, fallback) {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback
}

const outDir = resolve(process.cwd(), option('out-dir', 'keys'))
const force = args.includes('--force')
const privatePath = join(outDir, 'profiles-private.pem')
const publicPath = join(outDir, 'profiles-public.pem')

if (!force && (existsSync(privatePath) || existsSync(publicPath))) {
  console.error(`目标目录已存在密钥文件：${outDir}\n如确认要覆盖，请加 --force。`)
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 3072,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})

writeFileSync(privatePath, privateKey, { encoding: 'utf8', mode: 0o600 })
writeFileSync(publicPath, publicKey, { encoding: 'utf8' })
try {
  chmodSync(privatePath, 0o600)
} catch {
  // Windows 文件系统可能不支持 POSIX 权限位；私钥的保密依赖目录权限与离线保管。
}

const der = createPublicKey(publicKey).export({ type: 'spki', format: 'der' })
const keyId = createHash('sha256').update(der).digest().subarray(0, 4).toString('hex')

console.log(`已生成 RSA-3072 密钥对：`)
console.log(`  私钥（配置到服务的 modules.profiles.privateKeyPath，权限受控、勿提交）：${privatePath}`)
console.log(`  公钥（内置到 casdon_link 用于验签，也可用于 verify-bundle 离线核对）：${publicPath}`)
console.log(`  keyId（公钥 DER SHA-256 前 4 字节）：${keyId}`)
