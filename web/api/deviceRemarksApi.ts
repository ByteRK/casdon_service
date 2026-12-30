import { api, json } from './client'

const BASE = '/api/admin/auth_code/device_remarks/v1'

export interface DeviceRemark {
  id: number
  pid: string
  remark: string
  createdAt: string
  updatedAt: string
}

export interface DeviceRemarksPage {
  items: DeviceRemark[]
  total: number
  page: number
  pageSize: number
}

export interface DeviceRemarksQuery {
  search?: string
  page?: number
  pageSize?: number
}

export interface DeviceRemarkInput {
  pid: string
  remark: string
}

/**
 * 设备备注管理适配器。清单页只通过这里访问管理端接口；设备端拉取令牌不经过浏览器。
 */
export const deviceRemarksApi = {
  list(query: DeviceRemarksQuery = {}) {
    const params = new URLSearchParams()
    if (query.search?.trim()) params.set('search', query.search.trim())
    if (query.page !== undefined) params.set('page', String(query.page))
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
    const suffix = params.toString()
    return api<DeviceRemarksPage>(`${BASE}/remarks${suffix ? `?${suffix}` : ''}`)
  },
  create(input: DeviceRemarkInput) {
    return api<{ remark: DeviceRemark }>(`${BASE}/remarks`, json('POST', input))
  },
  update(id: number, input: Partial<DeviceRemarkInput>) {
    return api<{ remark: DeviceRemark }>(`${BASE}/remarks/${id}`, json('PUT', input))
  },
  remove(id: number) {
    return api<{ id: number }>(`${BASE}/remarks/${id}`, { method: 'DELETE' })
  },
}
