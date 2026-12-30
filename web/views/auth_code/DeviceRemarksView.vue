<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../../components/AppIcon.vue'
import ConfirmDialog from '../../components/ConfirmDialog.vue'
import ContentCard from '../../components/ContentCard.vue'
import PageHeader from '../../components/PageHeader.vue'
import StatePanel from '../../components/StatePanel.vue'
import DeviceRemarkDialog from './DeviceRemarkDialog.vue'
import { deviceRemarksApi, errorMessage, type DeviceRemark } from '../../api'
import { useMediaQuery } from '../../composables/useMediaQuery'
import { toast } from '../../composables/useToast'
import { formatDateTime } from '../../utils/time'
import { REMARKS_PAGE_SIZE, clampRemarkPage, remarkTotalPages } from './deviceRemarksModel'

const isMobile = useMediaQuery('(max-width: 760px)')

const items = ref<DeviceRemark[]>([])
const total = ref(0)
const page = ref(1)
const searchInput = ref('')
const appliedSearch = ref('')
const loading = ref(false)
const initialLoading = ref(true)
const error = ref('')
const hasSearch = computed(() => Boolean(searchInput.value.trim()))
const totalPages = computed(() => remarkTotalPages(total.value, REMARKS_PAGE_SIZE))

let alive = true
let requestSeq = 0
let searchTimer: number | undefined

function clearSearchTimer() {
  if (searchTimer !== undefined) {
    window.clearTimeout(searchTimer)
    searchTimer = undefined
  }
}

function seqOf(index: number) {
  return (page.value - 1) * REMARKS_PAGE_SIZE + index + 1
}

async function load(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  try {
    const data = await deviceRemarksApi.list({
      search: appliedSearch.value,
      page: page.value,
      pageSize: REMARKS_PAGE_SIZE,
    })
    if (seq !== requestSeq || !alive) return
    const lastPage = remarkTotalPages(data.total, REMARKS_PAGE_SIZE)
    if (page.value > lastPage) {
      page.value = lastPage
      return load()
    }
    items.value = data.items
    total.value = data.total
    page.value = data.page
    error.value = ''
  } catch (err) {
    if (seq !== requestSeq || !alive) return
    // 保留已加载的列表，模板显示 inline 失败提示。
    error.value = errorMessage(err, '设备备注加载失败')
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      initialLoading.value = false
    }
  }
}

function applySearch() {
  clearSearchTimer()
  appliedSearch.value = searchInput.value.trim()
  page.value = 1
  void load()
}

function clearSearch() {
  clearSearchTimer()
  searchInput.value = ''
  appliedSearch.value = ''
  page.value = 1
  void load()
}

function refresh() {
  if (loading.value) return
  clearSearchTimer()
  if (searchInput.value.trim() !== appliedSearch.value) {
    applySearch()
    return
  }
  void load()
}

function retry() {
  if (loading.value) return
  error.value = ''
  initialLoading.value = !items.value.length
  void load()
}

function changePage(next: number) {
  if (next === page.value || loading.value) return
  page.value = next
  void load()
}

watch(searchInput, (value) => {
  clearSearchTimer()
  const next = value.trim()
  if (next === appliedSearch.value) return
  searchTimer = window.setTimeout(() => {
    searchTimer = undefined
    applySearch()
  }, 350)
})

/* -------------------------------------------------------------------------- */
/* 新增 / 编辑                                                                */
/* -------------------------------------------------------------------------- */

const dialogOpen = ref(false)
const editingRemark = ref<DeviceRemark | null>(null)

function openCreate() {
  editingRemark.value = null
  dialogOpen.value = true
}

function openEdit(item: DeviceRemark) {
  editingRemark.value = item
  dialogOpen.value = true
}

function onSaved(saved: DeviceRemark) {
  const wasEditing = editingRemark.value !== null
  dialogOpen.value = false
  editingRemark.value = null
  if (!wasEditing) {
    // 新增后按 PID 筛选，确保刚创建的备注在列表中可见；用户可随时重置搜索。
    clearSearchTimer()
    searchInput.value = saved.pid
    appliedSearch.value = saved.pid
    page.value = 1
  }
  toast.success(wasEditing ? '已保存' : '已新增')
  void load()
}

/* -------------------------------------------------------------------------- */
/* 删除                                                                        */
/* -------------------------------------------------------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<DeviceRemark | null>(null)
const deleteError = ref('')
const deleting = ref(false)

function askDelete(item: DeviceRemark) {
  if (deleting.value) return
  deleteTarget.value = item
  deleteError.value = ''
  deleteOpen.value = true
}

watch(deleteOpen, (open) => {
  if (!open) {
    deleteTarget.value = null
    deleteError.value = ''
  }
})

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await deviceRemarksApi.remove(target.id)
    if (!alive) return
    deleteOpen.value = false
    toast.success('已删除')
    page.value = clampRemarkPage(page.value, Math.max(0, total.value - 1), REMARKS_PAGE_SIZE)
    void load()
  } catch (err) {
    if (!alive) return
    deleteError.value = errorMessage(err, '删除失败')
  } finally {
    deleting.value = false
  }
}

onMounted(() => {
  void load()
})

onBeforeUnmount(() => {
  alive = false
  requestSeq += 1
  clearSearchTimer()
})
</script>

<template>
  <div class="device-remarks-page">
    <PageHeader title="设备备注" eyebrow="auth_code" icon="pids">
      <template #actions>
        <el-button :loading="loading && !initialLoading" @click="refresh">
          <AppIcon v-if="!(loading && !initialLoading)" name="refresh" size="sm" />
          刷新
        </el-button>
        <el-button type="primary" @click="openCreate">
          <AppIcon name="plus" size="sm" />
          新增备注
        </el-button>
      </template>
    </PageHeader>

    <ContentCard>
      <div class="toolbar device-remarks-toolbar" role="search">
        <el-input
          v-model="searchInput"
          class="filter-search device-remarks-search"
          clearable
          placeholder="搜索 PID 或备注"
          aria-label="搜索 PID 或备注"
          @keyup.enter="applySearch"
          @clear="clearSearch"
        >
          <template #prefix><AppIcon name="search" size="sm" /></template>
        </el-input>
        <button v-if="hasSearch" type="button" class="quiet-button" @click="clearSearch">
          <AppIcon name="reset" size="sm" />重置
        </button>
        <span class="toolbar__spacer" />
        <span class="toolbar-note" aria-live="polite">共 <strong class="numeric">{{ total }}</strong> 条</span>
      </div>

      <div v-if="error && items.length" class="inline-banner inline-banner--warning device-remarks-banner" role="alert">
        <AppIcon name="warning" size="sm" />
        <div class="inline-banner__body">刷新失败：{{ error }}。当前显示上次加载的数据。</div>
        <div class="inline-banner__actions">
          <button type="button" class="row-action row-action--accent" :disabled="loading" @click="retry">
            <AppIcon name="refresh" size="xs" :spin="loading" />重试
          </button>
        </div>
      </div>

      <StatePanel
        v-if="error && !items.length"
        type="error"
        title="设备备注加载失败"
        :description="error"
        action-label="重试"
        @action="retry"
      />
      <StatePanel v-else-if="initialLoading" type="loading" title="加载中" />
      <StatePanel
        v-else-if="!items.length && appliedSearch"
        type="empty"
        icon="search"
        :title="`未找到匹配“${appliedSearch}”的设备备注`"
        description="试试更换关键词，或清除搜索查看全部。"
        action-label="清除搜索"
        secondary-action-label="刷新"
        @action="clearSearch"
        @secondary="refresh"
      />
      <StatePanel
        v-else-if="!items.length"
        type="empty"
        icon="pids"
        title="暂无设备备注"
        action-label="新增备注"
        @action="openCreate"
      />

      <template v-else>
        <div class="device-remarks-results" :aria-busy="loading ? 'true' : undefined">
          <span v-if="loading" class="table-refreshing">
            <AppIcon name="spinner" spin size="xs" />更新中
          </span>

          <div v-if="isMobile" class="device-remark-cards">
            <article v-for="(row, index) in items" :key="row.id" class="device-remark-card">
              <header class="device-remark-card__head">
                <span class="device-remark-card__index numeric">{{ seqOf(index) }}</span>
                <strong class="device-remark-card__pid mono">{{ row.pid }}</strong>
              </header>
              <p class="device-remark-card__text">{{ row.remark }}</p>
              <footer class="device-remark-card__foot">
                <span class="device-remark-card__time numeric">{{ formatDateTime(row.updatedAt) }}</span>
                <div class="device-remark-card__actions">
                  <el-button size="small" @click="openEdit(row)">
                    <AppIcon name="edit" size="xs" />编辑
                  </el-button>
                  <el-button size="small" text type="danger" @click="askDelete(row)">
                    <AppIcon name="trash" size="xs" />删除
                  </el-button>
                </div>
              </footer>
            </article>
          </div>

          <div v-else class="table-scroll device-remarks-table-wrap">
            <table class="device-remarks-table" aria-label="设备备注列表">
              <thead>
                <tr>
                  <th scope="col" class="device-remarks-table__seq">序号</th>
                  <th scope="col">PID</th>
                  <th scope="col">备注</th>
                  <th scope="col">更新时间</th>
                  <th scope="col" class="device-remarks-table__actions">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in items" :key="row.id">
                  <td class="device-remarks-table__seq numeric">{{ seqOf(index) }}</td>
                  <td><span class="mono device-remarks-table__pid">{{ row.pid }}</span></td>
                  <td class="device-remarks-table__remark">{{ row.remark }}</td>
                  <td class="device-remarks-table__time numeric">{{ formatDateTime(row.updatedAt) }}</td>
                  <td class="device-remarks-table__actions">
                    <el-button size="small" text @click="openEdit(row)">
                      <AppIcon name="edit" size="xs" />编辑
                    </el-button>
                    <el-button size="small" text type="danger" @click="askDelete(row)">
                      <AppIcon name="trash" size="xs" />删除
                    </el-button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>

      <template v-if="items.length" #footer>
        <div class="pagination-bar device-remarks-pagination">
          <span class="pagination-meta">第 {{ page }} / {{ totalPages }} 页</span>
          <el-pagination
            background
            layout="prev, pager, next"
            :total="total"
            :page-size="REMARKS_PAGE_SIZE"
            :current-page="page"
            :disabled="loading"
            @current-change="changePage"
          />
        </div>
      </template>
    </ContentCard>

    <DeviceRemarkDialog
      v-model="dialogOpen"
      :remark="editingRemark"
      @saved="onSaved"
    />

    <ConfirmDialog
      v-model="deleteOpen"
      title="删除设备备注"
      tone="danger"
      confirm-text="删除"
      :loading="deleting"
      @confirm="confirmDelete"
    >
      <div v-if="deleteError" class="inline-banner inline-banner--danger device-remark-delete__error" role="alert">
        <AppIcon name="error" size="sm" />
        <div class="inline-banner__body">{{ deleteError }}</div>
      </div>
      <p>确定删除 PID“<strong>{{ deleteTarget?.pid }}</strong>”的设备备注？</p>
    </ConfirmDialog>
  </div>
</template>
