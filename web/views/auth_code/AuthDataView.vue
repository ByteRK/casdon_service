<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppIcon from '../../components/AppIcon.vue'
import ContentCard from '../../components/ContentCard.vue'
import PageHeader from '../../components/PageHeader.vue'
import StatePanel from '../../components/StatePanel.vue'
import DataSourceDialog from './DataSourceDialog.vue'
import SnapshotDetailDialog from './SnapshotDetailDialog.vue'
import { authDataApi, errorMessage, type AuthDataSnapshot, type AuthDataSource } from '../../api'
import { toast } from '../../composables/useToast'
import { formatDateTime } from '../../utils/time'
import {
  LOCAL_ORIGIN_PLACEHOLDER,
  PAGE_SIZE,
  formatBytes,
  formatInterval,
  formatNumber,
  normalizeLocalOrigin,
  persistLocalOrigin,
  readLocalOrigin,
  shortSnapshotId,
  snapshotMetrics,
  snapshotTotalPages,
  sourceStatusMeta,
} from './authDataModel'

const sources = ref<AuthDataSource[]>([])
const sourcesLoading = ref(true)
const sourcesError = ref('')
const activeSourceId = ref<number | null>(null)

const snapshots = ref<AuthDataSnapshot[]>([])
const snapshotTotal = ref(0)
const snapshotPage = ref(1)
const snapshotsLoading = ref(false)
const snapshotsError = ref('')

const sourcesOpen = ref(false)
const localOrigin = ref(readLocalOrigin())
const localOriginError = ref('')

const detailOpen = ref(false)
const detail = ref<AuthDataSnapshot | null>(null)
const detailLoading = ref(false)
const detailError = ref('')
const downloadingId = ref<number | null>(null)

let sourceRequest = 0
let snapshotRequest = 0
let detailRequest = 0

const initialLoading = computed(() => sourcesLoading.value && !sources.value.length && !sourcesError.value)
const activeSource = computed(() => sources.value.find((source) => source.id === activeSourceId.value) ?? null)
const activeStatus = computed(() => (activeSource.value ? sourceStatusMeta(activeSource.value.status) : null))
const latest = computed(() => activeSource.value?.latest ?? null)
const latestMetrics = computed(() => (latest.value ? snapshotMetrics(latest.value) : []))
const totalPages = computed(() => snapshotTotalPages(snapshotTotal.value))
const detailDownloading = computed(() => detail.value !== null && downloadingId.value === detail.value.id)
const detailDownloadDisabled = computed(
  () => downloadingId.value !== null && downloadingId.value !== detail.value?.id,
)

watch(localOrigin, (value) => {
  localOriginError.value = ''
  persistLocalOrigin(value)
})

function openLocalService() {
  const target = normalizeLocalOrigin(localOrigin.value)
  if (!target) {
    localOriginError.value = '请输入 http:// 或 https:// 地址'
    return
  }
  localOriginError.value = ''
  localOrigin.value = target
  persistLocalOrigin(target)
  window.open(target, '_blank', 'noopener,noreferrer')
}

function resetSnapshots() {
  snapshotRequest += 1
  snapshots.value = []
  snapshotTotal.value = 0
  snapshotPage.value = 1
  snapshotsError.value = ''
  snapshotsLoading.value = false
}

async function loadSources(preferredId?: number | null): Promise<boolean> {
  const seq = ++sourceRequest
  sourcesLoading.value = true
  sourcesError.value = ''
  try {
    const result = await authDataApi.listSources()
    if (seq !== sourceRequest) return false
    sources.value = result.items
    const wanted = preferredId ?? activeSourceId.value
    activeSourceId.value =
      wanted !== null && result.items.some((item) => item.id === wanted)
        ? wanted
        : (result.items[0]?.id ?? null)
    return true
  } catch (error) {
    if (seq === sourceRequest) sourcesError.value = errorMessage(error, '加载失败')
    return false
  } finally {
    if (seq === sourceRequest) sourcesLoading.value = false
  }
}

async function loadSnapshots(sourceId: number, page: number) {
  const seq = ++snapshotRequest
  snapshotsLoading.value = true
  snapshotsError.value = ''
  try {
    const data = await authDataApi.listSnapshots({ sourceId, page, pageSize: PAGE_SIZE })
    if (seq !== snapshotRequest) return
    if (!data.items.length && page > 1 && data.total > 0) {
      const lastPage = snapshotTotalPages(data.total, data.pageSize)
      if (lastPage < page) {
        await loadSnapshots(sourceId, lastPage)
        return
      }
    }
    snapshots.value = data.items
    snapshotTotal.value = data.total
    snapshotPage.value = data.page
  } catch (error) {
    if (seq !== snapshotRequest) return
    snapshotsError.value = errorMessage(error, '快照加载失败')
  } finally {
    if (seq === snapshotRequest) snapshotsLoading.value = false
  }
}

async function refreshAll(preferredId?: number | null) {
  const previousId = activeSourceId.value
  const ok = await loadSources(preferredId)
  if (!ok) return
  const currentId = activeSourceId.value
  if (currentId === null) {
    resetSnapshots()
    return
  }
  if (currentId !== previousId) resetSnapshots()
  await loadSnapshots(currentId, currentId === previousId ? snapshotPage.value : 1)
}

onMounted(() => {
  void refreshAll()
})

function selectSource(source: AuthDataSource) {
  if (source.id === activeSourceId.value) return
  activeSourceId.value = source.id
  resetSnapshots()
  void loadSnapshots(source.id, 1)
}

function retrySnapshots() {
  const sourceId = activeSourceId.value
  if (sourceId === null) return
  void loadSnapshots(sourceId, snapshotPage.value)
}

function changePage(page: number) {
  const sourceId = activeSourceId.value
  if (sourceId === null || page === snapshotPage.value) return
  void loadSnapshots(sourceId, page)
}

function openSources() {
  sourcesOpen.value = true
}

function onSourcesChanged(selectId?: number) {
  void refreshAll(selectId)
}

async function downloadSnapshot(target: AuthDataSnapshot) {
  if (downloadingId.value !== null) return
  downloadingId.value = target.id
  try {
    const file = await authDataApi.downloadSnapshot(target.id)
    toast.success(`已下载 ${file.filename}`)
  } catch (error) {
    toast.error(errorMessage(error, '下载失败'))
  } finally {
    downloadingId.value = null
  }
}

async function openDetail(snapshot: AuthDataSnapshot) {
  detail.value = snapshot
  detailError.value = ''
  detailOpen.value = true
  await loadDetail(snapshot)
}

async function loadDetail(snapshot: AuthDataSnapshot) {
  const seq = ++detailRequest
  detailLoading.value = true
  detailError.value = ''
  try {
    const fresh = await authDataApi.getSnapshot(snapshot.id)
    if (seq === detailRequest) detail.value = fresh
  } catch (error) {
    if (seq === detailRequest) detailError.value = errorMessage(error, '详情加载失败')
  } finally {
    if (seq === detailRequest) detailLoading.value = false
  }
}

function retryDetail() {
  if (detail.value) void loadDetail(detail.value)
}
</script>

<template>
  <div class="auth-data-page">
    <PageHeader
      title="数据管理"
      eyebrow="auth_code"
      icon="database"
    >
      <template #actions>
        <el-button :loading="sourcesLoading || snapshotsLoading" @click="refreshAll()">
          <AppIcon v-if="!(sourcesLoading || snapshotsLoading)" name="refresh" size="sm" />
          刷新
        </el-button>
        <el-button type="primary" @click="openSources">
          <AppIcon name="server" size="sm" />
          数据源
        </el-button>
      </template>
    </PageHeader>

    <section class="auth-local-bar" aria-label="本地服务">
      <span class="auth-local-bar__icon" aria-hidden="true">
        <AppIcon name="plug" size="md" />
      </span>
      <div class="auth-local-bar__body">
        <div class="auth-local-bar__row">
          <div class="field-stack auth-local-bar__field">
            <label class="field-label" for="auth-local-origin">本地 MacToAuthCode 地址</label>
            <el-input
              id="auth-local-origin"
              v-model="localOrigin"
              :placeholder="LOCAL_ORIGIN_PLACEHOLDER"
              clearable
              :aria-invalid="localOriginError ? 'true' : undefined"
              :aria-describedby="localOriginError ? 'auth-local-origin-error' : 'auth-local-origin-hint'"
              @keyup.enter="openLocalService"
            />
          </div>
          <el-button class="auth-local-bar__action" @click="openLocalService">
            <AppIcon name="external" size="sm" />
            打开本地服务
          </el-button>
        </div>
        <p v-if="localOriginError" id="auth-local-origin-error" class="field-error" role="alert">
          {{ localOriginError }}
        </p>
        <p v-else id="auth-local-origin-hint" class="field-hint">仅保存在本浏览器</p>
      </div>
    </section>

    <StatePanel
      v-if="initialLoading"
      type="loading"
      title="加载中"
    />

    <StatePanel
      v-else-if="sourcesError && !sources.length"
      type="error"
      title="加载失败"
      :description="sourcesError"
      action-label="重试"
      @action="refreshAll()"
    />

    <ContentCard v-else-if="!sources.length">
      <StatePanel
        type="empty"
        icon="database"
        title="暂无数据源"
        action-label="新增数据源"
        @action="openSources"
      />
    </ContentCard>

    <template v-else>
      <div v-if="sourcesError" class="inline-banner inline-banner--danger" role="alert">
        <AppIcon name="error" size="sm" />
        <div class="inline-banner__body">{{ sourcesError }}</div>
        <div class="inline-banner__actions">
          <el-button size="small" @click="refreshAll()">重试</el-button>
        </div>
      </div>

      <div class="auth-data-layout">
        <aside class="auth-source-panel" aria-label="数据源列表">
          <div class="auth-source-panel__head">
            <h2>数据源</h2>
            <span class="auth-source-panel__count">{{ sources.length }}</span>
          </div>
          <div class="auth-source-list">
            <button
              v-for="source in sources"
              :key="source.id"
              type="button"
              class="auth-source-item"
              :class="{ 'is-active': source.id === activeSourceId }"
              :aria-pressed="source.id === activeSourceId"
              @click="selectSource(source)"
            >
              <span class="auth-source-item__head">
                <span class="auth-source-item__supplier">{{ source.supplierName }}</span>
                <span class="badge" :class="sourceStatusMeta(source.status).badgeClass">
                  <AppIcon :name="sourceStatusMeta(source.status).icon" size="xs" />
                  {{ sourceStatusMeta(source.status).label }}
                </span>
              </span>
              <span class="auth-source-item__name">{{ source.name }}</span>
              <span class="auth-source-item__meta">
                <span>{{ source.lastUploadAt ? `最近上报 ${formatDateTime(source.lastUploadAt)}` : '尚无上报' }}</span>
                <span>{{ source.snapshotCount }} 个快照</span>
              </span>
            </button>
          </div>
        </aside>

        <div v-if="activeSource" class="auth-main">
          <div class="auth-main-head">
            <div class="auth-main-head__copy">
              <p class="auth-main-head__eyebrow">当前数据源</p>
              <h2>
                {{ activeSource.supplierName }}
                <span class="auth-main-head__sep">/</span>
                {{ activeSource.name }}
              </h2>
            </div>
            <div class="auth-main-head__meta">
              <span v-if="activeStatus" class="badge" :class="activeStatus.badgeClass">
                <AppIcon :name="activeStatus.icon" size="xs" />
                {{ activeStatus.label }}
              </span>
              <span class="auth-main-head__item">
                {{ activeSource.lastUploadAt ? `最近上报 ${formatDateTime(activeSource.lastUploadAt)}` : '尚无上报' }}
              </span>
              <span class="auth-main-head__item">
                令牌前缀
                <code class="auth-main-head__prefix">{{ activeSource.tokenPrefix }}</code>
              </span>
            </div>
          </div>

          <div v-if="snapshotsError && latest" class="inline-banner inline-banner--danger" role="alert">
            <AppIcon name="error" size="sm" />
            <div class="inline-banner__body">{{ snapshotsError }}</div>
            <div class="inline-banner__actions">
              <el-button size="small" @click="retrySnapshots">重试</el-button>
            </div>
          </div>

          <ContentCard title="最新快照">
            <template #actions>
              <el-button
                v-if="latest"
                type="primary"
                :loading="downloadingId === latest.id"
                :disabled="downloadingId !== null && downloadingId !== latest.id"
                @click="downloadSnapshot(latest)"
              >
                <AppIcon v-if="downloadingId !== latest.id" name="download" size="sm" />
                {{ downloadingId === latest.id ? '下载中' : '下载完整包' }}
              </el-button>
            </template>

            <StatePanel
              v-if="snapshotsError && !latest"
              type="error"
              title="快照加载失败"
              :description="snapshotsError"
              action-label="重试"
              @action="retrySnapshots"
            />
            <StatePanel
              v-else-if="snapshotsLoading && !latest"
              type="loading"
              title="加载中"
            />
            <StatePanel
              v-else-if="!latest"
              type="empty"
              icon="database"
              title="暂无快照"
              action-label="刷新"
              @action="refreshAll()"
            />
            <div v-else class="auth-latest">
              <div class="auth-metrics">
                <div
                  v-for="metric in latestMetrics"
                  :key="metric.key"
                  class="auth-metric"
                  :class="metric.tone ? `auth-metric--${metric.tone}` : undefined"
                >
                  <span class="auth-metric__label">
                    <AppIcon :name="metric.icon" size="xs" />
                    {{ metric.label }}
                  </span>
                  <strong class="auth-metric__value numeric">{{ metric.value }}</strong>
                </div>
              </div>

              <dl class="auth-facts">
                <div class="auth-fact">
                  <dt>接收时间</dt>
                  <dd>{{ formatDateTime(latest.receivedAt) }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>来源时间</dt>
                  <dd>{{ formatDateTime(latest.generatedAt) }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>应用版本</dt>
                  <dd>v{{ latest.appVersion }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>Schema 版本</dt>
                  <dd>v{{ latest.schemaVersion }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>主库大小</dt>
                  <dd>{{ formatBytes(latest.mainBytes) }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>上报间隔</dt>
                  <dd>{{ formatInterval(latest.uploadIntervalMinutes) }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>归档</dt>
                  <dd>{{ latest.archiveCount }} 个 · {{ formatBytes(latest.archiveBytes) }}</dd>
                </div>
                <div class="auth-fact">
                  <dt>校验状态</dt>
                  <dd>
                    <span class="badge badge--success">
                      <AppIcon name="checkCircle" size="xs" />
                      校验通过
                    </span>
                  </dd>
                </div>
                <div class="auth-fact auth-fact--wide">
                  <dt>快照 ID</dt>
                  <dd class="mono">{{ latest.snapshotId }}</dd>
                </div>
                <div class="auth-fact auth-fact--wide">
                  <dt>主库 SHA-256</dt>
                  <dd class="mono auth-sha">{{ latest.sha256 }}</dd>
                </div>
              </dl>
            </div>
          </ContentCard>

          <ContentCard v-if="snapshotTotal > 0 || snapshots.length" title="历史快照">
            <template #actions>
              <span class="toolbar-note">共 {{ snapshotTotal }} 条</span>
            </template>

            <StatePanel
              v-if="snapshotsLoading && !snapshots.length"
              type="loading"
              title="加载中"
            />
            <div v-else class="auth-table-wrap">
              <table class="auth-table">
                <thead>
                  <tr>
                    <th scope="col">接收时间</th>
                    <th scope="col">来源时间</th>
                    <th scope="col">授权码</th>
                    <th scope="col">归档</th>
                    <th scope="col">版本</th>
                    <th scope="col">大小</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="snapshot in snapshots" :key="snapshot.id">
                    <td>
                      <div class="cell-stack">
                        <span class="auth-table__time">{{ formatDateTime(snapshot.receivedAt) }}</span>
                        <span class="auth-table__sub mono" :title="snapshot.snapshotId">
                          {{ shortSnapshotId(snapshot.snapshotId) }}
                        </span>
                      </div>
                    </td>
                    <td>{{ formatDateTime(snapshot.generatedAt) }}</td>
                    <td>
                      <div class="cell-stack">
                        <span><strong class="numeric">{{ formatNumber(snapshot.summary.totalCodes) }}</strong> 总数</span>
                        <span class="auth-table__sub">
                          可用 {{ formatNumber(snapshot.summary.availableCodes) }} · 已分配
                          {{ formatNumber(snapshot.summary.assignedCodes) }}
                        </span>
                      </div>
                    </td>
                    <td class="auth-table__nowrap">
                      <div class="cell-stack">
                        <span>{{ snapshot.archiveCount }} 个</span>
                        <span class="auth-table__sub">{{ formatBytes(snapshot.archiveBytes) }}</span>
                      </div>
                    </td>
                    <td class="auth-table__nowrap">
                      <div class="cell-stack">
                        <span>v{{ snapshot.appVersion }}</span>
                        <span class="auth-table__sub">schema v{{ snapshot.schemaVersion }}</span>
                      </div>
                    </td>
                    <td class="auth-table__nowrap">{{ formatBytes(snapshot.mainBytes) }}</td>
                    <td class="auth-table__actions">
                      <el-button size="small" text @click="openDetail(snapshot)">
                        <AppIcon name="eye" size="xs" />
                        查看详情
                      </el-button>
                      <el-button
                        size="small"
                        text
                        :loading="downloadingId === snapshot.id"
                        :disabled="downloadingId !== null && downloadingId !== snapshot.id"
                        @click="downloadSnapshot(snapshot)"
                      >
                        <AppIcon v-if="downloadingId !== snapshot.id" name="download" size="xs" />
                        {{ downloadingId === snapshot.id ? '下载中' : '下载' }}
                      </el-button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <template v-if="snapshotTotal > 0" #footer>
              <div class="pagination-bar auth-pagination">
                <span class="pagination-meta">第 {{ snapshotPage }} / {{ totalPages }} 页</span>
                <el-pagination
                  background
                  layout="prev, pager, next"
                  :total="snapshotTotal"
                  :page-size="PAGE_SIZE"
                  :current-page="snapshotPage"
                  :disabled="snapshotsLoading"
                  @current-change="changePage"
                />
              </div>
            </template>
          </ContentCard>
        </div>
      </div>
    </template>

    <DataSourceDialog
      v-model="sourcesOpen"
      :sources="sources"
      @changed="onSourcesChanged"
    />

    <SnapshotDetailDialog
      v-model="detailOpen"
      :snapshot="detail"
      :refreshing="detailLoading"
      :error="detailError"
      :downloading="detailDownloading"
      :download-disabled="detailDownloadDisabled"
      @download="downloadSnapshot"
      @retry="retryDetail"
    />
  </div>
</template>
