import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DeviceRemark } from '../web/api/deviceRemarksApi'
import {
  REMARKS_PAGE_SIZE,
  clampRemarkPage,
  remarkTotalPages,
} from '../web/views/auth_code/deviceRemarksModel'

function read(path: string) {
  return readFileSync(path, 'utf8')
}

function makeRemark(overrides: Partial<DeviceRemark> = {}): DeviceRemark {
  return {
    id: 1,
    pid: 'P1001',
    remark: '智能网关产品',
    createdAt: '2026-12-30T05:00:00.000Z',
    updatedAt: '2026-12-30T05:05:00.000Z',
    ...overrides,
  }
}

describe('device_remarks navigation and routing', () => {
  it('adds the 设备备注 entry under 授权码 with a lazy admin route', () => {
    const navigation = read('web/navigation.ts')
    expect(navigation).toContain("label: '授权码'")
    expect(navigation).toContain("path: '/auth_code/auth_data'")
    expect(navigation).toContain("path: '/auth_code/device_remarks'")
    expect(navigation).toContain("label: '设备备注'")
    expect(navigation).toContain("icon: 'pids'")
    expect(navigation).toContain("permission: 'device_remarks.read'")

    const router = read('web/router.ts')
    expect(router).toContain("path: 'auth_code/device_remarks'")
    expect(router).toContain("import('./views/auth_code/DeviceRemarksView.vue')")
    expect(router).toContain("title: '设备备注'")
    expect(router).toContain("permission: 'device_remarks.read'")
    expect(router.indexOf('auth_code/device_remarks')).toBeLessThan(router.indexOf(':pathMatch'))
  })
})

describe('device_remarks API adapter', () => {
  it('routes every request through the adapter and re-exports it from the API barrel', () => {
    const adapter = read('web/api/deviceRemarksApi.ts')
    expect(adapter.length).toBeGreaterThan(400)
    expect(adapter).toContain("const BASE = '/api/admin/auth_code/device_remarks/v1'")
    expect(adapter).toContain('/remarks')
    for (const method of ['list(', 'create(', 'update(', 'remove(']) {
      expect(adapter, `deviceRemarksApi misses ${method}`).toContain(method)
    }
    expect(adapter).toContain("json('POST'")
    expect(adapter).toContain("json('PUT'")
    expect(adapter).toContain("method: 'DELETE'")
    expect(adapter).toContain('URLSearchParams')
    expect(adapter).not.toMatch(/pullToken|Authorization|localStorage/i)

    const barrel = read('web/api/index.ts')
    expect(barrel).toContain("export { deviceRemarksApi } from './deviceRemarksApi'")
    expect(barrel).toContain('DeviceRemark')
    expect(barrel).toContain('DeviceRemarksPage')
  })
})

describe('device_remarks page structure', () => {
  it('implements search, refresh, create/edit/delete dialogs, states and pagination', () => {
    const source = read('web/views/auth_code/DeviceRemarksView.vue')
    expect(source).toContain('<PageHeader')
    expect(source).toContain('title="设备备注"')
    expect(source).toContain('新增备注')
    expect(source).toContain('搜索 PID 或备注')
    expect(source).toContain('deviceRemarksApi.list(')
    expect(source).toContain('deviceRemarksApi.remove(')
    expect(source).toContain('<DeviceRemarkDialog')
    expect(source).toContain('<ConfirmDialog')
    expect(source).toContain('确定删除 PID')
    expect(source).toContain('StatePanel')
    expect(source).toContain('role="alert"')
    expect(source).toContain('el-pagination')
    expect(source).toContain(':current-page="page"')
    expect(source).toContain('@current-change="changePage"')
    expect(source).toContain('formatDateTime(')
    expect(source).toContain('device-remark-cards')
    expect(source).toContain('device-remarks-table')
    expect(source).toContain('placeholder="搜索 PID 或备注"')
    expect(source).not.toMatch(/<(?:PageHeader|ContentCard|AppDialog|ConfirmDialog)\b[^>]*\b:?description=/)
    expect(source).not.toMatch(/\bfetch\s*\(|ElMessage(Box)?\b|\b(?:window\.)?confirm\s*\(/)
    expect(source).not.toMatch(/['"`]\/api\//)
  })

  it('validates and submits create/update through the adapter', () => {
    const source = read('web/views/auth_code/DeviceRemarkDialog.vue')
    expect(source).toContain('<AppDialog')
    expect(source).toContain('for="device-remark-pid"')
    expect(source).toContain('for="device-remark-text"')
    expect(source).toContain('PID 长度不能超过 100 个字符')
    expect(source).toContain('备注长度不能超过 200 个字符')
    expect(source).toContain('deviceRemarksApi.create(')
    expect(source).toContain('deviceRemarksApi.update(')
    expect(source).toContain('role="alert"')
    expect(source).toContain('device-remark-form')
    expect(source).not.toMatch(/<(?:AppDialog|ConfirmDialog)\b[^>]*\b:?description=/)
    expect(source).not.toMatch(/ElMessage(Box)?\b/)
    expect(source).not.toMatch(/['"`]\/api\//)
  })

  it('keeps pagination helpers pure and bounded', () => {
    expect(REMARKS_PAGE_SIZE).toBe(10)
    expect(remarkTotalPages(0)).toBe(1)
    expect(remarkTotalPages(1)).toBe(1)
    expect(remarkTotalPages(10)).toBe(1)
    expect(remarkTotalPages(11)).toBe(2)
    expect(remarkTotalPages(25)).toBe(3)
    expect(remarkTotalPages(40, 20)).toBe(2)
    expect(clampRemarkPage(0, 0)).toBe(1)
    expect(clampRemarkPage(5, 10)).toBe(1)
    expect(clampRemarkPage(2, 25)).toBe(2)
    expect(clampRemarkPage(9, 25)).toBe(3)
    const remark = makeRemark()
    expect(remark.pid).toBe('P1001')
  })
})

describe('device_remarks design constraints', () => {
  it('keeps styles centralized, token-based and responsive', () => {
    expect(statSync('web/styles/pages-device-remarks.css').size).toBeGreaterThan(1000)
    expect(read('web/styles/index.css')).toContain("@import './pages-device-remarks.css'")
    const css = read('web/styles/pages-device-remarks.css')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\(|\bhsla?\(/)
    expect(css).toContain('var(--surface)')
    expect(css).toContain('var(--line)')
    expect(css).toContain('var(--ink-tertiary)')
    for (const selector of [
      '.device-remarks-page',
      '.device-remarks-table',
      '.device-remark-cards',
      '.device-remark-card',
      '.device-remark-form',
      '.device-remarks-pagination',
    ]) {
      expect(css, `pages-device-remarks.css misses ${selector}`).toContain(selector)
    }
    expect(css).toContain('@media (max-width: 760px)')
    const view = read('web/views/auth_code/DeviceRemarksView.vue')
    expect(view).not.toMatch(/<style[\s>]/i)
    expect(view).not.toMatch(/\sstyle="[^"]*(?:color|background|font-size|padding|margin|border-radius)\s*:/i)
  })
})
