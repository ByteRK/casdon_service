import type { AppIconName } from './components/icons'

export interface NavigationItem {
  path: string
  label: string
  icon: AppIconName
  permission?: string
}

export interface NavigationSection {
  label: string
  items: NavigationItem[]
}

export const NAVIGATION: NavigationSection[] = [
  {
    label: '总览',
    items: [{ path: '/', label: '首页', icon: 'overview' }],
  },
  {
    label: 'casdon_link',
    items: [{ path: '/casdon_link/profiles', label: '机型规则', icon: 'box', permission: 'profiles.read' }],
  },
  {
    label: '授权码',
    items: [
      { path: '/auth_code/auth_data', label: '数据管理', icon: 'database', permission: 'auth_data.read' },
      { path: '/auth_code/device_remarks', label: '设备备注', icon: 'pids', permission: 'device_remarks.read' },
    ],
  },
]
