/**
 * device_remarks（设备备注）共享契约。
 *
 * Casdon 管理 MacToAuthCode 产品备注列表；MacToAuthCode 通过设备端只读接口定时全量拉取。
 * 字段、版本算法与配置约定见 docs/api.md 与 `.tmp/device-remarks-contract.md`。
 */

export const DEVICE_REMARKS_MODULE_ID = 'device-remarks'
export const DEVICE_REMARKS_ADMIN_BASE = '/api/admin/auth_code/device_remarks/v1'
export const DEVICE_REMARKS_DEVICE_BASE = '/api/device/auth_code/device_remarks/v1'
export const DEVICE_REMARKS_PULL_PATH = '/remarks'

export const DEVICE_REMARKS_PID_MAX_LENGTH = 100
export const DEVICE_REMARKS_REMARK_MAX_LENGTH = 200
export const DEVICE_REMARKS_TOKEN_MIN_LENGTH = 24
export const DEVICE_REMARKS_TOKEN_MAX_LENGTH = 256
export const DEVICE_REMARKS_DEFAULT_PAGE_SIZE = 20
export const DEVICE_REMARKS_MAX_PAGE_SIZE = 100

export interface DeviceRemark {
  id: number
  pid: string
  remark: string
  /** UTC ISO 8601，如 2026-12-30T10:00:00.000Z。 */
  createdAt: string
  updatedAt: string
}

export interface DeviceRemarksPage {
  items: DeviceRemark[]
  total: number
  page: number
  pageSize: number
}

export interface DeviceRemarksPullItem {
  pid: string
  remark: string
  updatedAt: string
}

export interface DeviceRemarksPullData {
  /** 对 `items.map(({pid, remark}) => [pid, remark])` 做 JSON.stringify 后的 UTF-8 SHA-256 hex。 */
  version: string
  items: DeviceRemarksPullItem[]
}
