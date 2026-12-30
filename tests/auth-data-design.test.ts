import { readFileSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APP_ICONS } from '../web/components/icons'
import type { AuthDataSource, AuthDataSnapshot, AuthDataSourceStatus } from '../web/api/authDataApi'
import {
  PAGE_SIZE,
  formatBytes,
  formatInterval,
  formatNumber,
  groupSourcesBySupplier,
  shortSnapshotId,
  snapshotMetrics,
  snapshotTotalPages,
  sourceSupplierKey,
  sourceStatusMeta,
} from '../web/views/auth_code/authDataModel'

function read(path: string) {
  return readFileSync(path, 'utf8')
}

const authViewFiles = readdirSync('web/views/auth_code').filter((name) => name.endsWith('.vue'))
const authViews = new Map(authViewFiles.map((name) => [name, read(`web/views/auth_code/${name}`)]))

function view(name: string) {
  const source = authViews.get(name)
  if (!source) throw new Error(`missing auth_code view: ${name}`)
  return source
}

function makeSnapshot(overrides: Partial<AuthDataSnapshot> = {}): AuthDataSnapshot {
  return {
    id: 123,
    sourceId: 7,
    supplierName: '华东区',
    sourceName: '主库',
    snapshotId: '12345678-abcd-4ef0-9abc-1234567890ab',
    generatedAt: '2026-12-30T05:35:00.000Z',
    receivedAt: '2026-12-30T05:36:00.000Z',
    appVersion: '2.2.0',
    schemaVersion: 3,
    uploadIntervalMinutes: 300,
    mainBytes: 123456,
    sha256: 'a'.repeat(64),
    archiveCount: 2,
    archiveBytes: 24690,
    archives: [
      { file: 'audit-2026-08.db', sha256: 'b'.repeat(64), bytes: 12345, rows: 4309 },
      { file: 'audit-2026-09.db', sha256: 'c'.repeat(64), bytes: 12345, rows: 500 },
    ],
    integrity: 'ok',
    summary: {
      totalCodes: 12345,
      availableCodes: 10000,
      assignedCodes: 2345,
      pidCount: 88,
      auditCount: 4309,
      importBatchCount: 12,
    },
    ...overrides,
  }
}

function makeSource(
  overrides: Partial<AuthDataSource> & Pick<AuthDataSource, 'id' | 'supplierName' | 'name'>,
): AuthDataSource {
  return {
    enabled: true,
    tokenPrefix: 'prefix01',
    createdAt: '2026-12-30T05:00:00.000Z',
    lastUploadAt: null,
    snapshotCount: 0,
    intervalMinutes: null,
    status: 'never',
    latest: null,
    ...overrides,
  }
}

describe('auth_data navigation and routing', () => {
  it('registers the 授权码 group with a lazy /auth_code/auth_data route', () => {
    const navigation = read('web/navigation.ts')
    expect(navigation).toContain("label: '授权码'")
    expect(navigation).toContain("path: '/auth_code/auth_data'")
    expect(navigation).toContain("label: '数据管理'")
    expect(navigation).toContain("icon: 'database'")
    expect(navigation).toContain("permission: 'auth_data.read'")

    const router = read('web/router.ts')
    expect(router).toContain("path: 'auth_code/auth_data'")
    expect(router).toContain("import('./views/auth_code/AuthDataView.vue')")
    expect(router).toContain("title: '数据管理'")
    expect(router).toContain("permission: 'auth_data.read'")
    expect(router.indexOf('auth_code/auth_data')).toBeLessThan(router.indexOf(':pathMatch'))
  })
})

describe('auth_data API adapter', () => {
  it('routes every request through the adapter and re-exports it from the API barrel', () => {
    const adapter = read('web/api/authDataApi.ts')
    expect(adapter.length).toBeGreaterThan(500)
    expect(adapter).toContain("const BASE = '/api/admin/auth_code/auth_data/v1'")
    for (const endpoint of ['/settings', '/sources', '/snapshots', '/token', '/download']) {
      expect(adapter).toContain(endpoint)
    }
    for (const method of [
      'settings',
      'listSources',
      'createSource',
      'updateSource',
      'rotateToken',
      'listSnapshots',
      'getSnapshot',
      'downloadSnapshot',
    ]) {
      expect(adapter, `authDataApi misses ${method}`).toContain(`${method}(`)
    }
    expect(adapter).toContain('downloadFile(')
    expect(adapter).toContain("json('POST'")
    expect(adapter).toContain("json('PUT'")
    expect(adapter).toContain('URLSearchParams')
    // 快照服务地址仅通过管理端设置接口读取；浏览器不再保存本地地址。
    expect(adapter).not.toMatch(/localStorage|localOrigin|127\.0\.0\.1/)

    const barrel = read('web/api/index.ts')
    expect(barrel).toContain("export { authDataApi } from './authDataApi'")
    expect(barrel).toMatch(/AuthDataSnapshot/)
    expect(read('web/api/client.ts')).toContain('export async function downloadFile')
  })
})

describe('auth_data page structure', () => {
  it('implements header actions, source switching, latest snapshot, history pagination and detail/download actions', () => {
    const source = view('AuthDataView.vue')
    expect(source).toContain('<PageHeader')
    expect(source).toContain('title="数据管理"')
    expect(source).toContain('刷新')
    expect(source).toContain('数据源')
    expect(source).toContain('打开快照服务')
    expect(source).toContain('v-if="snapshotServiceUrl"')
    expect(source).toContain('authDataApi.settings()')
    expect(source).not.toContain('本地 MacToAuthCode 地址')
    expect(source).not.toContain('打开本地服务')
    expect(source).not.toContain('LOCAL_ORIGIN')
    expect(source).not.toContain('localStorage')
    expect(source).not.toContain('<el-input')
    expect(source).not.toContain('127.0.0.1')
    const actionsStart = source.indexOf('<template #actions>')
    const actionsEnd = source.indexOf('</template>', actionsStart)
    expect(actionsStart).toBeGreaterThan(-1)
    expect(source.slice(actionsStart, actionsEnd)).toContain('打开快照服务')
    expect(source.slice(actionsStart, actionsEnd)).toContain('v-if="snapshotServiceUrl"')
    expect(source).toContain('下载完整包')
    expect(source).toContain('下载中')
    expect(source).toContain('最新快照')
    expect(source).toContain('历史快照')
    expect(source).toContain('查看详情')
    expect(source).toContain('el-pagination')
    expect(source).toContain(':current-page="snapshotPage"')
    expect(source).toContain('@current-change="changePage"')
    expect(source).toContain('StatePanel')
    expect(source).toContain('role="alert"')
    expect(source).toContain('aria-pressed')
    expect(source).toContain('formatDateTime(')
    expect(source).toContain('formatBytes(')
    expect(source).toContain('downloadSnapshot(latest)')
    expect(source).toContain('listSnapshots(')
    expect(source).toContain('getSnapshot(')
    expect(source).toContain('DataSourceDialog')
    expect(source).toContain('SnapshotDetailDialog')
  })

  it('opens the configured snapshot service only through a safe http/https target', () => {
    const source = view('AuthDataView.vue')
    // 跳转只针对配置下发并校验过的 http/https 地址；不直接请求快照服务。
    expect(source).not.toMatch(/fetch\s*\(/)
    expect(source).not.toMatch(/authDataApi\.[a-zA-Z]+\([^)]*snapshotServiceUrl/)
    expect(source).not.toMatch(/snapshotServiceUrl[^\n]*\/api\//)
    expect(source).not.toMatch(/window\.location/)
    expect(source).toContain('new URL(target)')
    expect(source).toContain("parsed.protocol !== 'http:' && parsed.protocol !== 'https:'")
    expect(source).toContain("window.open(parsed.href, '_blank', 'noopener,noreferrer')")
    expect(source).not.toContain('window.open(target')
  })

  it('manages data sources with one-time tokens, enable/disable and rotation', () => {
    const source = view('DataSourceDialog.vue')
    expect(source).toContain('<AppDialog')
    expect(source).toContain('<ConfirmDialog')
    expect(source).toContain('title="数据源管理"')
    expect(source).toContain('供应商名称')
    expect(source).toContain('数据源名称')
    expect(source).toContain('for="auth-source-supplier"')
    expect(source).toContain('for="auth-source-name"')
    expect(source).toContain('仅显示一次')
    expect(source).toContain('复制')
    expect(source).toContain('v-if="token"')
    expect(source).toContain('copyToClipboard(')
    expect(source).toContain('@submit.prevent="createSource"')
    expect(source).toContain('authDataApi.createSource(')
    expect(source).toContain('authDataApi.updateSource(')
    expect(source).toContain('authDataApi.rotateToken(')
    expect(source).toContain("source.enabled ? '停用' : '启用'")
    expect(source).toContain('轮换令牌')
    expect(source).toContain('groupSourcesBySupplier(')
    expect(source).toContain('v-for="(group, groupIndex) in sourceGroups"')
    expect(source).toContain('class="auth-ds-group"')
    expect(source).toContain('{{ group.supplierName }}')
    expect(source).not.toContain('auth-ds-row__supplier')
    expect(source).toContain('role="alert"')
    // The plaintext token is cleared when the dialog closes, so it is never shown twice.
    expect(source).toMatch(/if \(!open\) reset\(\)/)
    expect(source).toMatch(/token\.value = ''/)
  })

  it('shows full snapshot details and archives, with a loading download action', () => {
    const source = view('SnapshotDetailDialog.vue')
    expect(source).toContain('<AppDialog')
    expect(source).toContain('title="快照详情"')
    expect(source).toContain('archive.sha256')
    expect(source).toContain('archive.file')
    expect(source).toContain('archive.rows')
    expect(source).toContain('archive.bytes')
    expect(source).toContain('snapshotMetrics(props.snapshot, { detailed: true })')
    expect(source).toContain('校验通过')
    expect(source).toContain('下载完整包')
    expect(source).toContain('下载中')
    expect(source).toContain(':loading="downloading"')
    expect(source).toContain("emit('download', props.snapshot)")
    expect(source).toContain('role="alert"')
  })
})

describe('auth_data design constraints', () => {
  it('keeps styles centralized, token-based and responsive', () => {
    expect(statSync('web/styles/pages-auth-data.css').size).toBeGreaterThan(1000)
    expect(read('web/styles/index.css')).toContain("@import './pages-auth-data.css'")
    const css = read('web/styles/pages-auth-data.css')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\(|\bhsla?\(/)
    expect(css).toContain('var(--surface)')
    expect(css).toContain('var(--accent-soft)')
    expect(css).toContain('color-mix(in srgb, var(--accent)')
    for (const selector of [
      '.auth-data-layout',
      '.auth-source-list',
      '.auth-source-group',
      '.auth-source-item',
      '.auth-metrics',
      '.auth-facts',
      '.auth-table',
      '.auth-token',
      '.auth-ds-row',
      '.auth-ds-group',
      '.auth-detail',
    ]) {
      expect(css, `pages-auth-data.css misses ${selector}`).toContain(selector)
    }
    const mobileStart = css.indexOf('@media (max-width: 820px)')
    const mobileEnd = css.indexOf('@media (max-width: 640px)')
    expect(mobileStart).toBeGreaterThan(-1)
    expect(mobileEnd).toBeGreaterThan(mobileStart)
    const mobile = css.slice(mobileStart, mobileEnd)
    expect(mobile).toContain('.auth-data-layout')
    expect(mobile).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(css).toContain('.auth-source-form__grid')
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)')
    // The main column must shrink on phones so the history table scrolls inside its wrapper instead of widening the page.
    const mainRule = /\.auth-main\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? ''
    expect(mainRule).toMatch(/display:\s*grid/)
    expect(mainRule).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/)
    expect(css).toContain('.auth-main > *')
    const tableWrapRule = /\.auth-table-wrap\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? ''
    expect(tableWrapRule).toMatch(/overflow-x:\s*auto/)
  })

  it('keeps auth_code views free of style blocks, inline visual values and forbidden UI primitives', () => {
    expect(authViewFiles).toEqual(
      expect.arrayContaining(['AuthDataView.vue', 'DataSourceDialog.vue', 'SnapshotDetailDialog.vue']),
    )
    for (const [name, source] of authViews) {
      expect(source, `${name} should not define <style>`).not.toMatch(/<style[\s>]/i)
      expect(source, `${name} should not use inline visual style`).not.toMatch(/\s:?style="/i)
      expect(source, `${name} still uses ElMessage`).not.toMatch(/ElMessage(Box)?\b/)
      expect(source, `${name} still uses fetch`).not.toMatch(/\bfetch\s*\(/)
      expect(source, `${name} should not use raw /api/ paths`).not.toMatch(/['"`]\/api\//)
      expect(source, `${name} should not use native confirm`).not.toMatch(/\b(?:window\.)?confirm\s*\(/)
      expect(source, `${name} should not use native alert`).not.toMatch(/\b(?:window\.)?alert\s*\(/)
      expect(source, `${name} should use AppDialog instead of el-dialog`).not.toMatch(/<el-dialog\b/)

      const tags =
        source.match(/<(?:PageHeader|ContentCard|AppDialog|ConfirmDialog)\b[\s\S]*?>/g) ?? []
      for (const tag of tags) {
        expect(tag, `${name} should not stack description blocks`).not.toMatch(/\s(?::)?description=/)
      }

      const staticIcons = [
        ...source.matchAll(/<AppIcon\b[^>]*?(?<!:)\bname="([a-zA-Z0-9]+)"/g),
      ].map((match) => match[1]!)
      for (const icon of staticIcons) {
        expect(APP_ICONS[icon as keyof typeof APP_ICONS], `${name} uses unregistered icon ${icon}`).toBeTruthy()
      }
    }
  })

  it('uses only registered local icons for source statuses and snapshot metrics', () => {
    const statuses: AuthDataSourceStatus[] = ['ok', 'stale', 'never', 'disabled']
    for (const status of statuses) {
      expect(APP_ICONS[sourceStatusMeta(status).icon]).toBeTruthy()
    }
    for (const metric of snapshotMetrics(makeSnapshot(), { detailed: true })) {
      expect(APP_ICONS[metric.icon]).toBeTruthy()
    }
  })
})

describe('auth_data supplier grouping', () => {
  it('groups the same supplier together, ignoring case and surrounding whitespace, while preserving order', () => {
    expect(sourceSupplierKey('  Acme  ')).toBe('acme')
    const groups = groupSourcesBySupplier([
      makeSource({ id: 1, supplierName: '华东区', name: '主库' }),
      makeSource({ id: 2, supplierName: '华南区', name: '备用' }),
      makeSource({ id: 3, supplierName: ' 华东区 ', name: '二号' }),
      makeSource({ id: 4, supplierName: 'Acme', name: 'Main' }),
      makeSource({ id: 5, supplierName: 'acme', name: 'Backup' }),
    ])
    expect(groups.map((group) => [group.key, group.supplierName, group.sources.map((source) => source.id)])).toEqual([
      ['华东区', '华东区', [1, 3]],
      ['华南区', '华南区', [2]],
      ['acme', 'Acme', [4, 5]],
    ])
  })

  it('handles empty input and returns new group arrays without mutating the source list', () => {
    expect(groupSourcesBySupplier([])).toEqual([])
    const sources = [
      makeSource({ id: 1, supplierName: 'Acme', name: 'One' }),
      makeSource({ id: 2, supplierName: 'Acme', name: 'Two' }),
    ]
    const groups = groupSourcesBySupplier(sources)
    expect(groups[0]!.sources.map((source) => source.id)).toEqual([1, 2])
    expect(groups[0]!.sources).not.toBe(sources)
    sources.push(makeSource({ id: 3, supplierName: 'Acme', name: 'Three' }))
    expect(groups[0]!.sources).toHaveLength(2)
  })

  it('renders supplier group headings in both the source panel and data source dialog', () => {
    const page = view('AuthDataView.vue')
    expect(page).toContain('groupSourcesBySupplier(')
    expect(page).toContain('v-for="(group, groupIndex) in sourceGroups"')
    expect(page).toContain('class="auth-source-group"')
    expect(page).toContain('role="group"')
    expect(page).toContain(':aria-labelledby="`auth-supplier-group-${groupIndex}`"')
    expect(page).toContain('{{ group.supplierName }}')
    expect(page).not.toContain('auth-source-item__supplier')
    const dialog = view('DataSourceDialog.vue')
    expect(dialog).toContain('groupSourcesBySupplier(props.sources)')
    expect(dialog).toContain(':aria-labelledby="`auth-ds-supplier-${groupIndex}`"')
  })
})

describe('auth_data status and snapshot helpers', () => {
  it('maps every source status to the contract label and a valid badge', () => {
    const statuses: AuthDataSourceStatus[] = ['ok', 'stale', 'never', 'disabled']
    expect(statuses.map((status) => sourceStatusMeta(status).label)).toEqual([
      '正常',
      '数据陈旧',
      '等待首次上报',
      '已停用',
    ])
    for (const status of statuses) {
      expect(sourceStatusMeta(status).badgeClass).toMatch(/^badge--(success|warning|info|neutral)$/)
    }
  })

  it('builds the six latest metrics and eight detail metrics from the snapshot summary', () => {
    const snapshot = makeSnapshot()
    const latestMetrics = snapshotMetrics(snapshot)
    expect(latestMetrics.map((metric) => metric.key)).toEqual([
      'totalCodes',
      'availableCodes',
      'assignedCodes',
      'pidCount',
      'archiveCount',
      'archiveBytes',
    ])
    expect(latestMetrics.map((metric) => metric.label)).toEqual([
      '总授权码',
      '可用',
      '已分配',
      'PID 数',
      '归档文件数',
      '归档大小',
    ])
    const latestByKey = Object.fromEntries(latestMetrics.map((metric) => [metric.key, metric.value]))
    expect(latestByKey.totalCodes).toBe('12,345')
    expect(latestByKey.availableCodes).toBe('10,000')
    expect(latestByKey.assignedCodes).toBe('2,345')
    expect(latestByKey.pidCount).toBe('88')
    expect(latestByKey.archiveCount).toBe('2')
    expect(latestByKey.archiveBytes).toBe(formatBytes(24690))

    const detailed = snapshotMetrics(snapshot, { detailed: true })
    expect(detailed).toHaveLength(8)
    const detailedByKey = Object.fromEntries(detailed.map((metric) => [metric.key, metric.value]))
    expect(detailedByKey.auditCount).toBe('4,309')
    expect(detailedByKey.importBatchCount).toBe('12')
  })

  it('formats counts, bytes, intervals, short ids and page counts', () => {
    expect(PAGE_SIZE).toBe(10)
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(1_234_567)).toBe('1,234,567')
    expect(formatNumber(Number.NaN)).toBe('0')
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(-5)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(12345)).toBe('12.1 KB')
    expect(formatBytes(1234567)).toBe('1.18 MB')
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB')
    expect(formatInterval(300)).toBe('300 分钟')
    expect(formatInterval(null)).toBe('—')
    expect(shortSnapshotId('12345678-abcd')).toBe('12345678')
    expect(shortSnapshotId('abc')).toBe('abc')
    expect(snapshotTotalPages(0)).toBe(1)
    expect(snapshotTotalPages(1)).toBe(1)
    expect(snapshotTotalPages(10)).toBe(1)
    expect(snapshotTotalPages(11)).toBe(2)
    expect(snapshotTotalPages(25)).toBe(3)
    expect(snapshotTotalPages(40, 20)).toBe(2)
  })
})
