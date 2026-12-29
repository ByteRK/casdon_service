import { createHash, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  keyIdFromKey,
  loadPublicKey,
  signProfilesBundle,
  verifyProfilesBundle,
} from '../server/modules/casdon_link/profiles/signature.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serializeProfilesDocument, type ProfilesDocument } from '../shared/profiles.js'

function keys() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
}

function payload() {
  const doc: ProfilesDocument = { formatVersion: 1, configVersion: 1, profiles: [] }
  return Buffer.from(serializeProfilesDocument(doc), 'utf8')
}

describe('profiles bundle signature', () => {
  it('verifies a correctly signed bundle and derives the documented keyId', () => {
    const { publicKey, privateKey } = keys()
    const dir = mkdtempSync(join(tmpdir(), 'casdon-service-key-'))
    try {
      mkdirSync(join(dir, 'keys'), { recursive: true })
      const publicPath = join(dir, 'keys', 'public.pem')
      writeFileSync(publicPath, publicKey)
      const loaded = loadPublicKey(publicPath)
      const envelope = signProfilesBundle(payload(), 1, privateKey)
      expect(envelope.keyId).toBe(loaded.keyId)
      const result = verifyProfilesBundle(envelope, loaded)
      expect(result.errors).toEqual([])
      expect(result.envelope?.configVersion).toBe(1)
      expect(result.payloadText).toContain('"profiles": []')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects tampered payloads, wrong keys and malformed envelopes', () => {
    const first = keys()
    const second = keys()
    const dir = mkdtempSync(join(tmpdir(), 'casdon-service-key-'))
    try {
      mkdirSync(join(dir, 'keys'), { recursive: true })
      const publicPath = join(dir, 'keys', 'public.pem')
      writeFileSync(publicPath, first.publicKey)
      const loaded = loadPublicKey(publicPath)
      const envelope = signProfilesBundle(payload(), 1, first.privateKey)

      const tampered = { ...envelope, payload: Buffer.from('{"formatVersion":1,"configVersion":1,"profiles":[1]}').toString('base64') }
      const tamperedResult = verifyProfilesBundle(tampered, loaded)
      expect(tamperedResult.envelope).toBeNull()
      expect(tamperedResult.errors.join('\n')).toMatch(/哈希/)
      expect(tamperedResult.errors.join('\n')).toMatch(/签名校验失败/)

      const signedByOther = signProfilesBundle(payload(), 1, second.privateKey)
      expect(verifyProfilesBundle(signedByOther, loaded).errors.join('\n')).toMatch(/签名密钥不匹配/)

      const malformed = verifyProfilesBundle({ ...envelope, format: 'other', envelopeVersion: 2, signature: 'not-base64' }, loaded)
      expect(malformed.envelope).toBeNull()
      expect(malformed.errors.join('\n')).toMatch(/format/)
      expect(malformed.errors.join('\n')).toMatch(/envelopeVersion/)
      expect(malformed.errors.join('\n')).toMatch(/signature/)
      expect(verifyProfilesBundle('nope', loaded).errors).toEqual(['签名包必须是 JSON 对象'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
