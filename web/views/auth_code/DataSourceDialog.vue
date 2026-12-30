<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppDialog from '../../components/AppDialog.vue'
import AppIcon from '../../components/AppIcon.vue'
import ConfirmDialog from '../../components/ConfirmDialog.vue'
import { authDataApi, errorDetails, errorMessage, type AuthDataSource } from '../../api'
import { toast } from '../../composables/useToast'
import { copyToClipboard, groupSourcesBySupplier, sourceStatusMeta } from './authDataModel'

const props = defineProps<{
  modelValue: boolean
  sources: AuthDataSource[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  changed: [selectId?: number]
}>()

const supplierName = ref('')
const sourceName = ref('')
const creating = ref(false)
const createError = ref('')
const createDetails = ref<string[]>([])

const token = ref('')
const tokenTarget = ref('')
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const pendingId = ref<number | null>(null)
const pendingAction = ref<'toggle' | 'rotate' | null>(null)

const rotateOpen = ref(false)
const rotateTarget = ref<AuthDataSource | null>(null)
const rotateError = ref('')

const busy = () => creating.value || pendingId.value !== null
const sourceGroups = computed(() => groupSourcesBySupplier(props.sources))

function clearCopiedTimer() {
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
}

function reset() {
  clearCopiedTimer()
  supplierName.value = ''
  sourceName.value = ''
  creating.value = false
  createError.value = ''
  createDetails.value = []
  token.value = ''
  tokenTarget.value = ''
  copied.value = false
  pendingId.value = null
  pendingAction.value = null
  rotateOpen.value = false
  rotateTarget.value = null
  rotateError.value = ''
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) reset()
  },
)

watch(rotateOpen, (open) => {
  if (!open) {
    rotateTarget.value = null
    rotateError.value = ''
  }
})

onBeforeUnmount(clearCopiedTimer)

function revealToken(value: string, target: string) {
  clearCopiedTimer()
  token.value = value
  tokenTarget.value = target
  copied.value = false
}

async function copyToken() {
  if (!token.value) return
  const ok = await copyToClipboard(token.value)
  if (!ok) {
    toast.error('复制失败，请手动复制')
    return
  }
  copied.value = true
  toast.success('已复制')
  clearCopiedTimer()
  copiedTimer = setTimeout(() => {
    copied.value = false
    copiedTimer = null
  }, 2000)
}

async function createSource() {
  if (creating.value) return
  const supplier = supplierName.value.trim()
  const name = sourceName.value.trim()
  if (!supplier || !name) {
    createError.value = '请填写供应商名称和数据源名称'
    createDetails.value = []
    return
  }
  if (supplier.length > 100 || name.length > 100) {
    createError.value = '名称不能超过 100 个字符'
    createDetails.value = []
    return
  }
  creating.value = true
  createError.value = ''
  createDetails.value = []
  try {
    const result = await authDataApi.createSource({ supplierName: supplier, name })
    revealToken(result.token, `${result.source.supplierName} / ${result.source.name}`)
    supplierName.value = ''
    sourceName.value = ''
    toast.success('已新增数据源')
    emit('changed', result.source.id)
  } catch (error) {
    createError.value = errorMessage(error, '新增失败')
    createDetails.value = errorDetails(error)
  } finally {
    creating.value = false
  }
}

async function toggleSource(source: AuthDataSource) {
  if (pendingId.value !== null) return
  pendingId.value = source.id
  pendingAction.value = 'toggle'
  try {
    await authDataApi.updateSource(source.id, { enabled: !source.enabled })
    toast.success(source.enabled ? '已停用' : '已启用')
    emit('changed')
  } catch (error) {
    toast.error(errorMessage(error, source.enabled ? '停用失败' : '启用失败'))
  } finally {
    pendingId.value = null
    pendingAction.value = null
  }
}

function askRotate(source: AuthDataSource) {
  if (pendingId.value !== null) return
  rotateTarget.value = source
  rotateError.value = ''
  rotateOpen.value = true
}

async function confirmRotate() {
  const target = rotateTarget.value
  if (!target || pendingId.value !== null) return
  pendingId.value = target.id
  pendingAction.value = 'rotate'
  rotateError.value = ''
  try {
    const result = await authDataApi.rotateToken(target.id)
    revealToken(result.token, `${result.source.supplierName} / ${result.source.name}`)
    rotateOpen.value = false
    toast.success('令牌已轮换')
    emit('changed')
  } catch (error) {
    rotateError.value = errorMessage(error, '轮换失败')
  } finally {
    pendingId.value = null
    pendingAction.value = null
  }
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    title="数据源管理"
    icon="server"
    width="680px"
    :loading="busy()"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="auth-ds">
      <div v-if="token" class="auth-token" aria-live="polite">
        <div class="auth-token__head">
          <span class="auth-token__title">
            <AppIcon name="key" size="sm" />
            新令牌
            <span class="auth-token__target">{{ tokenTarget }}</span>
          </span>
          <el-button size="small" @click="copyToken">
            <AppIcon name="copy" size="xs" />
            {{ copied ? '已复制' : '复制' }}
          </el-button>
        </div>
        <code class="auth-token__value">{{ token }}</code>
        <p class="auth-token__hint field-hint">仅显示一次，请立即复制保存</p>
      </div>

      <form class="auth-source-form" @submit.prevent="createSource">
        <h3 class="auth-ds__section-title">新增数据源</h3>
        <div class="auth-source-form__grid">
          <div class="field-stack">
            <label class="field-label" for="auth-source-supplier">供应商名称</label>
            <el-input
              id="auth-source-supplier"
              v-model="supplierName"
              maxlength="100"
              placeholder="例如：华东区"
              autocomplete="off"
              :disabled="creating"
            />
          </div>
          <div class="field-stack">
            <label class="field-label" for="auth-source-name">数据源名称</label>
            <el-input
              id="auth-source-name"
              v-model="sourceName"
              maxlength="100"
              placeholder="例如：主库"
              autocomplete="off"
              :disabled="creating"
            />
          </div>
          <div class="auth-source-form__submit">
            <el-button native-type="submit" type="primary" :loading="creating">
              <AppIcon v-if="!creating" name="plus" size="sm" />
              新增
            </el-button>
          </div>
        </div>
        <div v-if="createError" class="auth-source-form__error" role="alert">
          <p class="field-error">{{ createError }}</p>
          <ul v-if="createDetails.length" class="auth-error-list">
            <li v-for="(detail, index) in createDetails" :key="index">{{ detail }}</li>
          </ul>
        </div>
      </form>

      <section class="auth-ds__section" aria-label="已有数据源">
        <div class="auth-ds__section-head">
          <h3 class="auth-ds__section-title">已有数据源</h3>
          <span class="auth-ds__count">{{ sources.length }}</span>
        </div>
        <p v-if="!sources.length" class="empty-inline">暂无数据源</p>
        <div v-else class="auth-ds-list">
          <div v-for="(group, groupIndex) in sourceGroups" :key="group.key" class="auth-ds-group">
            <div class="auth-ds-group__head">
              <h4 :id="`auth-ds-supplier-${groupIndex}`" class="auth-ds-group__name">{{ group.supplierName }}</h4>
              <span class="auth-ds-group__count">{{ group.sources.length }}</span>
            </div>
            <div
              class="auth-ds-group__items"
              role="group"
              :aria-labelledby="`auth-ds-supplier-${groupIndex}`"
            >
              <div v-for="source in group.sources" :key="source.id" class="auth-ds-row">
                <div class="auth-ds-row__main">
                  <div class="auth-ds-row__title">
                    <strong>{{ source.name }}</strong>
                    <span class="badge" :class="sourceStatusMeta(source.status).badgeClass">
                      <AppIcon :name="sourceStatusMeta(source.status).icon" size="xs" />
                      {{ sourceStatusMeta(source.status).label }}
                    </span>
                  </div>
                  <div class="auth-ds-row__meta">
                    <span>令牌前缀 <code class="auth-ds-row__prefix">{{ source.tokenPrefix }}</code></span>
                    <span>{{ source.snapshotCount }} 个快照</span>
                  </div>
                </div>
                <div class="auth-ds-row__actions">
                  <el-button
                    size="small"
                    :loading="pendingId === source.id && pendingAction === 'toggle'"
                    :disabled="pendingId !== null"
                    @click="toggleSource(source)"
                  >
                    <AppIcon
                      v-if="!(pendingId === source.id && pendingAction === 'toggle')"
                      :name="source.enabled ? 'ban' : 'power'"
                      size="xs"
                    />
                    {{ source.enabled ? '停用' : '启用' }}
                  </el-button>
                  <el-button
                    size="small"
                    :loading="pendingId === source.id && pendingAction === 'rotate'"
                    :disabled="pendingId !== null"
                    @click="askRotate(source)"
                  >
                    <AppIcon v-if="!(pendingId === source.id && pendingAction === 'rotate')" name="key" size="xs" />
                    轮换令牌
                  </el-button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </AppDialog>

  <ConfirmDialog
    v-model="rotateOpen"
    title="轮换令牌"
    confirm-text="轮换"
    tone="danger"
    icon="key"
    :loading="rotateTarget !== null && pendingId === rotateTarget.id && pendingAction === 'rotate'"
    @confirm="confirmRotate"
  >
    <div v-if="rotateError" class="inline-banner inline-banner--danger auth-rotate-error" role="alert">
      <AppIcon name="error" size="sm" />
      <div class="inline-banner__body">{{ rotateError }}</div>
    </div>
    <p>
      轮换“<strong>{{ rotateTarget?.name }}</strong>”的令牌？旧令牌将立即失效。
    </p>
  </ConfirmDialog>
</template>
