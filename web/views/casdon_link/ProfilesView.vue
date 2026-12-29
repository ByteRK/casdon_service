<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DeviceProfile, ProfilesState } from '@shared/profiles'
import AppIcon from '../../components/AppIcon.vue'
import ConfirmDialog from '../../components/ConfirmDialog.vue'
import ContentCard from '../../components/ContentCard.vue'
import PageHeader from '../../components/PageHeader.vue'
import ProfileEditorDialog from '../../components/ProfileEditorDialog.vue'
import StatePanel from '../../components/StatePanel.vue'
import { errorDetails, errorMessage, profilesApi } from '../../api'
import { toast } from '../../composables/useToast'
import { formatDateTime } from '../../utils/time'

const loading = ref(true)
const loadError = ref('')
const data = ref<ProfilesState | null>(null)

const editorOpen = ref(false)
const editingProfile = ref<DeviceProfile | null>(null)
const editorErrors = ref<string[]>([])
const saving = ref(false)

const deleteOpen = ref(false)
const deleteTarget = ref<DeviceProfile | null>(null)
const deleteErrors = ref<string[]>([])
const deleting = ref(false)
const deletePassword = ref('')

const profileCount = computed(() => data.value?.items.length ?? 0)

function applyState(state: ProfilesState) {
  data.value = state
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    applyState(await profilesApi.list())
  } catch (error) {
      loadError.value = errorMessage(error, '加载失败')
  } finally {
    loading.value = false
  }
}

onMounted(load)

function openCreate() {
  editingProfile.value = null
  editorErrors.value = []
  editorOpen.value = true
}

function openEdit(profile: DeviceProfile) {
  editingProfile.value = profile
  editorErrors.value = []
  editorOpen.value = true
}

async function saveProfile(payload: { profile: DeviceProfile; operationPassword: string }) {
  if (saving.value) return
  const { profile, operationPassword } = payload
  const targetId = editingProfile.value?.id ?? null
  saving.value = true
  editorErrors.value = []
  try {
    const state = targetId
      ? await profilesApi.update(targetId, profile, operationPassword)
      : await profilesApi.create(profile, operationPassword)
    applyState(state)
    editorOpen.value = false
    editingProfile.value = null
    toast.success(targetId ? '已保存' : '已创建')
  } catch (error) {
    editorErrors.value = [errorMessage(error, '保存失败'), ...errorDetails(error)]
  } finally {
    saving.value = false
  }
}

function askDelete(profile: DeviceProfile) {
  deleteTarget.value = profile
  deleteErrors.value = []
  deletePassword.value = ''
  deleteOpen.value = true
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  deleteErrors.value = []
  try {
    const state = await profilesApi.remove(target.id, deletePassword.value)
    applyState(state)
    deleteOpen.value = false
    deleteTarget.value = null
    deletePassword.value = ''
    toast.success('已删除')
  } catch (error) {
    deleteErrors.value = [errorMessage(error, '删除失败'), ...errorDetails(error)]
  } finally {
    deleting.value = false
  }
}

function matchSummary(profile: DeviceProfile) {
  const checks = profile.match?.all ?? []
  if (!checks.length) return '—'
  const first = checks[0]?.path ?? ''
  return checks.length > 1 ? `${first} 等 ${checks.length} 项` : first || '—'
}

function actionCount(profile: DeviceProfile) {
  return (profile.quickActions ?? []).reduce((sum, group) => sum + (group.actions?.length ?? 0), 0)
}

function licensePid(profile: DeviceProfile) {
  return profile.license?.pid || '—'
}
</script>

<template>
  <div class="profiles-page">
    <PageHeader
      title="机型规则"
      eyebrow="casdon_link"
      icon="box"
    >
      <template #actions>
        <el-button :loading="loading" @click="load">
          <AppIcon v-if="!loading" name="refresh" size="sm" />
          刷新
        </el-button>
        <el-button type="primary" @click="openCreate">
          <AppIcon name="plus" size="sm" />
          新增机型
        </el-button>
      </template>
    </PageHeader>

    <StatePanel
      v-if="loading"
      type="loading"
      title="加载中"
    />

    <StatePanel
      v-else-if="loadError"
      type="error"
      title="加载失败"
      :description="loadError"
      action-label="重试"
      @action="load"
    />

    <template v-else-if="data">
      <div class="profiles-stats">
        <div class="profile-stat">
          <span class="profile-stat__label">当前生效版本</span>
          <strong class="profile-stat__value numeric">{{ data.version > 0 ? `v${data.version}` : '未生效' }}</strong>
        </div>
        <div class="profile-stat">
          <span class="profile-stat__label">机型数量</span>
          <strong class="profile-stat__value numeric">{{ profileCount }}</strong>
        </div>
        <div class="profile-stat">
          <span class="profile-stat__label">签名密钥</span>
          <strong class="profile-stat__value mono">{{ data.keyId }}</strong>
        </div>
        <div class="profile-stat">
          <span class="profile-stat__label">最近更新</span>
          <strong class="profile-stat__value profile-stat__value--small">{{ formatDateTime(data.updatedAt) }}</strong>
        </div>
      </div>

      <ContentCard title="机型列表">
        <StatePanel
          v-if="!data.items.length"
          type="empty"
          icon="box"
          title="暂无机型"
          action-label="新增机型"
          @action="openCreate"
        />
        <div v-else class="profiles-table-wrap">
          <table class="profiles-table">
            <thead>
              <tr>
                <th scope="col">机型名称</th>
                <th scope="col">规则 ID</th>
                <th scope="col">优先级</th>
                <th scope="col">授权 PID</th>
                <th scope="col">识别条件</th>
                <th scope="col">快捷操作</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="profile in data.items" :key="profile.id">
                <td>
                  <strong>{{ profile.name }}</strong>
                </td>
                <td class="mono">{{ profile.id }}</td>
                <td class="numeric">{{ profile.priority ?? 0 }}</td>
                <td class="mono">{{ licensePid(profile) }}</td>
                <td>{{ matchSummary(profile) }}</td>
                <td class="numeric">{{ actionCount(profile) }}</td>
                <td class="profiles-table__actions">
                  <el-button size="small" text @click="openEdit(profile)">
                    <AppIcon name="edit" size="xs" />
                    编辑
                  </el-button>
                  <el-button size="small" text type="danger" @click="askDelete(profile)">
                    <AppIcon name="trash" size="xs" />
                    删除
                  </el-button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </ContentCard>
    </template>

    <ProfileEditorDialog
      v-model="editorOpen"
      :profile="editingProfile"
      :loading="saving"
      :server-errors="editorErrors"
      @submit="saveProfile"
    />

    <ConfirmDialog
      v-model="deleteOpen"
      title="删除机型"
      confirm-text="删除"
      tone="danger"
      :loading="deleting"
      @confirm="confirmDelete"
    >
      <div v-if="deleteErrors.length" class="inline-banner inline-banner--danger profile-delete-error" role="alert">
        <AppIcon name="error" size="sm" />
        <div class="inline-banner__body">
          <div>{{ deleteErrors[0] }}</div>
          <ul v-if="deleteErrors.length > 1" class="profiles-errors">
            <li v-for="(item, index) in deleteErrors.slice(1)" :key="index">{{ item }}</li>
          </ul>
        </div>
      </div>
      <p>
        删除机型“<strong>{{ deleteTarget?.name || deleteTarget?.id }}</strong>”？
      </p>
      <div class="field-stack profile-delete-password">
        <label class="field-label" for="profile-delete-password">二级操作密码</label>
        <el-input
          id="profile-delete-password"
          v-model="deletePassword"
          type="password"
          show-password
          autocomplete="new-password"
          placeholder="请输入二级操作密码"
          :disabled="deleting"
          aria-describedby="profile-delete-password-hint"
        />
        <p id="profile-delete-password-hint" class="field-hint">与登录密码不同</p>
      </div>
    </ConfirmDialog>
  </div>
</template>
