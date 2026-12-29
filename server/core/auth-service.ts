import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AppConfig } from '../config.js'

function safeEqualText(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** 二级操作密码校验（新增/编辑/删除机型）；与登录密码相互独立，不回退。 */
export function verifyOperationPassword(config: AppConfig, password: string) {
  return safeEqualText(password, config.operationPassword)
}

/** 单管理员会话：HMAC 令牌由进程级随机密钥签发，服务重启后旧 Cookie 失效。 */
export class AuthService {
  private readonly secret = randomBytes(32)

  constructor(private readonly config: AppConfig) {}

  verifyCredentials(username: string, password: string) {
    return safeEqualText(username, this.config.adminUser) && safeEqualText(password, this.config.adminPassword)
  }

  issue() {
    const expires = Date.now() + 8 * 60 * 60 * 1000
    const nonce = randomBytes(12).toString('hex')
    const payload = `${expires}.${nonce}`
    return `${payload}.${this.sign(payload)}`
  }

  verify(token: string | undefined) {
    if (!token) return false
    const parts = token.split('.')
    if (parts.length !== 3) return false
    const payload = `${parts[0]}.${parts[1]}`
    return Number(parts[0]) > Date.now() && safeEqualText(parts[2]!, this.sign(payload))
  }

  private sign(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('hex')
  }

}
