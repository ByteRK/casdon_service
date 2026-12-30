/** 设备备注清单每页条数；与后端 pageSize 上限（100）兼容。 */
export const REMARKS_PAGE_SIZE = 10

/** 总页数至少为 1（空列表也显示“第 1 / 1 页”）。 */
export function remarkTotalPages(total: number, pageSize = REMARKS_PAGE_SIZE): number {
  if (!Number.isFinite(total) || total <= 0 || pageSize <= 0) return 1
  return Math.max(1, Math.ceil(total / pageSize))
}

/** 搜索/删除使结果集缩小时，把页码夹在有效范围内。 */
export function clampRemarkPage(page: number, total: number, pageSize = REMARKS_PAGE_SIZE): number {
  const lastPage = remarkTotalPages(total, pageSize)
  if (!Number.isFinite(page) || page < 1) return 1
  return Math.min(Math.floor(page), lastPage)
}
