import { describe, expect, it } from 'vitest'
import { validateProfilesDocument } from '../server/modules/casdon_link/profiles/validation.js'
import { sampleDocument } from './helpers.js'

describe('profiles document validation', () => {
  it('accepts a valid document, fills the server-managed configVersion and keeps unknown fields', () => {
    const input = sampleDocument()
    input.futureField = { enabled: true }
    ;(input.profiles as Record<string, unknown>[])[0]!.futureProfileField = 'kept'
    const result = validateProfilesDocument(input, 7)
    expect(result.errors).toEqual([])
    expect(result.document?.configVersion).toBe(7)
    expect(result.document?.futureField).toEqual({ enabled: true })
    expect((result.document?.profiles[0] as Record<string, unknown>).futureProfileField).toBe('kept')
  })

  it('rejects a document whose configVersion differs from the expected version', () => {
    const result = validateProfilesDocument(sampleDocument(3), 4)
    expect(result.document).toBeNull()
    expect(result.errors.join('\n')).toMatch(/configVersion 与当前版本不一致/)
  })

  it('rejects invalid rule documents instead of silently skipping bad profiles', () => {
    const cases: Array<{ name: string; mutate: (doc: Record<string, unknown>) => void; pattern: RegExp }> = [
      {
        name: 'empty match.all',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          ;(profile.match as Record<string, unknown>).all = []
        },
        pattern: /match\.all 必须是非空数组/,
      },
      {
        name: 'duplicate profile id',
        mutate: (doc) => {
          const profiles = doc.profiles as Record<string, unknown>[]
          profiles.push(structuredClone(profiles[0]!))
        },
        pattern: /id 重复/,
      },
      {
        name: 'invalid id',
        mutate: (doc) => {
          ;(doc.profiles as Record<string, unknown>[])[0]!.id = 'bad id!'
        },
        pattern: /\.id 格式不正确/,
      },
      {
        name: 'missing template slot',
        mutate: (doc) => {
          const license = (doc.profiles as Record<string, unknown>[])[0]!.license as Record<string, unknown>
          license.contentTemplate = 'no slots here'
        },
        pattern: /缺少 \{\{pid\}\}/,
      },
      {
        name: 'regex without capture group',
        mutate: (doc) => {
          const license = (doc.profiles as Record<string, unknown>[])[0]!.license as Record<string, unknown>
          ;(license.read as Record<string, unknown>).pidPattern = '<item name="pid">[^<]*</item>'
        },
        pattern: /至少需要一个捕获组/,
      },
      {
        name: 'invalid regex syntax',
        mutate: (doc) => {
          const license = (doc.profiles as Record<string, unknown>[])[0]!.license as Record<string, unknown>
          ;(license.read as Record<string, unknown>).didPattern = '(['
        },
        pattern: /不是合法正则/,
      },
      {
        name: 'target path with parent segment',
        mutate: (doc) => {
          const license = (doc.profiles as Record<string, unknown>[])[0]!.license as Record<string, unknown>
          license.targetPath = '/userdata/../etc/passwd'
        },
        pattern: /不能包含 \.\./,
      },
      {
        name: 'relative match path',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const match = profile.match as Record<string, unknown>
          ;(match.all as Record<string, unknown>[])[0]!.path = 'userdata/app'
        },
        pattern: /必须是绝对路径/,
      },
      {
        name: 'unsupported file op',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const match = profile.match as Record<string, unknown>
          ;(match.all as Record<string, unknown>[])[0]!.op = 'DIRECTORY'
        },
        pattern: /op 不支持/,
      },
      {
        name: 'duplicate action ids across groups',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const groups = profile.quickActions as Record<string, unknown>[]
          const first = (groups[0]!.actions as Record<string, unknown>[])[0]!
          groups.push({ title: '另一组', actions: [structuredClone(first)] })
        },
        pattern: /id 重复/,
      },
      {
        name: 'action without command',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const action = ((profile.quickActions as Record<string, unknown>[])[0]!.actions as Record<string, unknown>[])[0]!
          delete action.command
        },
        pattern: /没有命令/,
      },
      {
        name: 'command with NUL',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const action = ((profile.quickActions as Record<string, unknown>[])[0]!.actions as Record<string, unknown>[])[0]!
          action.command = 'touch /userdata/a\u0000b'
        },
        pattern: /包含 NUL/,
      },
      {
        name: 'oversized command',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const action = ((profile.quickActions as Record<string, unknown>[])[0]!.actions as Record<string, unknown>[])[0]!
          action.command = 'a'.repeat(4097)
        },
        pattern: /过长/,
      },
      {
        name: 'non-boolean confirm',
        mutate: (doc) => {
          const profile = (doc.profiles as Record<string, unknown>[])[0]!
          const action = ((profile.quickActions as Record<string, unknown>[])[0]!.actions as Record<string, unknown>[])[0]!
          action.confirm = 'yes'
        },
        pattern: /confirm 必须是布尔值/,
      },
      {
        name: 'wrong formatVersion',
        mutate: (doc) => {
          doc.formatVersion = 2
        },
        pattern: /formatVersion 必须为 1/,
      },
      {
        name: 'profiles not an array',
        mutate: (doc) => {
          doc.profiles = {}
        },
        pattern: /profiles 必须是数组/,
      },
    ]

    for (const testCase of cases) {
      const doc = sampleDocument()
      testCase.mutate(doc)
      const result = validateProfilesDocument(doc, 1)
      expect(result.document, testCase.name).toBeNull()
      expect(result.errors.join('\n'), testCase.name).toMatch(testCase.pattern)
    }
  })
})
