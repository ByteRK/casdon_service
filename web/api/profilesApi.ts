import type { DeviceProfile, ProfilesState } from '@shared/profiles'
import { api, json } from './client'

const BASE = '/api/admin/casdon_link/profiles/v1'

/** 机型规则管理适配器：视图只通过这里访问后端；保存/删除后返回最新状态。 */
export const profilesApi = {
  list() {
    return api<ProfilesState>(`${BASE}/profiles`)
  },
  create(profile: DeviceProfile, operationPassword: string) {
    return api<ProfilesState>(`${BASE}/profiles`, json('POST', { profile, operationPassword }))
  },
  update(id: string, profile: DeviceProfile, operationPassword: string) {
    return api<ProfilesState>(`${BASE}/profiles/${encodeURIComponent(id)}`, json('PUT', { profile, operationPassword }))
  },
  remove(id: string, operationPassword: string) {
    return api<ProfilesState>(`${BASE}/profiles/${encodeURIComponent(id)}`, json('DELETE', { operationPassword }))
  },
}
