<script setup lang="ts">
import { computed } from 'vue'
import AppDialog from '../../components/AppDialog.vue'
import AppIcon from '../../components/AppIcon.vue'
import type { AuthDataSnapshot } from '../../api'
import { formatDateTime } from '../../utils/time'
import {
  formatBytes,
  formatInterval,
  formatNumber,
  shortSnapshotId,
  snapshotMetrics,
} from './authDataModel'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    snapshot: AuthDataSnapshot | null
    refreshing?: boolean
    error?: string
    downloading?: boolean
    downloadDisabled?: boolean
  }>(),
  { refreshing: false, error: '', downloading: false, downloadDisabled: false },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  download: [snapshot: AuthDataSnapshot]
  retry: []
}>()

const metrics = computed(() =>
  props.snapshot ? snapshotMetrics(props.snapshot, { detailed: true }) : [],
)
const shortId = computed(() => (props.snapshot ? shortSnapshotId(props.snapshot.snapshotId) : ''))

function requestDownload() {
  if (props.snapshot) emit('download', props.snapshot)
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    title="快照详情"
    icon="fileCheck"
    width="780px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="snapshot" class="auth-detail">
      <div v-if="refreshing || error" class="auth-detail__status">
        <span v-if="refreshing" class="toolbar-note" role="status">
          <AppIcon name="spinner" size="xs" spin />
          同步中
        </span>
        <div v-if="error" class="inline-banner inline-banner--danger" role="alert">
          <AppIcon name="error" size="sm" />
          <div class="inline-banner__body">{{ error }}</div>
          <div class="inline-banner__actions">
            <el-button size="small" @click="emit('retry')">重试</el-button>
          </div>
        </div>
      </div>

      <div class="auth-detail__head">
        <div class="auth-detail__copy">
          <p class="auth-detail__eyebrow">{{ snapshot.supplierName }} / {{ snapshot.sourceName }}</p>
          <h3 class="auth-detail__name">
            <span class="mono">{{ shortId }}</span>
            <span class="auth-detail__fullid mono">{{ snapshot.snapshotId }}</span>
          </h3>
        </div>
        <span class="badge badge--success">
          <AppIcon name="checkCircle" size="xs" />
          校验通过
        </span>
      </div>

      <div class="auth-metrics auth-metrics--detail">
        <div
          v-for="metric in metrics"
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

      <section class="auth-detail__section" aria-label="快照信息">
        <h3 class="auth-detail__section-title">快照信息</h3>
        <dl class="auth-facts auth-facts--detail">
          <div class="auth-fact">
            <dt>接收时间</dt>
            <dd>{{ formatDateTime(snapshot.receivedAt) }}</dd>
          </div>
          <div class="auth-fact">
            <dt>来源时间</dt>
            <dd>{{ formatDateTime(snapshot.generatedAt) }}</dd>
          </div>
          <div class="auth-fact">
            <dt>应用版本</dt>
            <dd>v{{ snapshot.appVersion }}</dd>
          </div>
          <div class="auth-fact">
            <dt>Schema 版本</dt>
            <dd>v{{ snapshot.schemaVersion }}</dd>
          </div>
          <div class="auth-fact">
            <dt>上报间隔</dt>
            <dd>{{ formatInterval(snapshot.uploadIntervalMinutes) }}</dd>
          </div>
          <div class="auth-fact">
            <dt>主库大小</dt>
            <dd>{{ formatBytes(snapshot.mainBytes) }}</dd>
          </div>
          <div class="auth-fact">
            <dt>归档</dt>
            <dd>{{ snapshot.archiveCount }} 个 · {{ formatBytes(snapshot.archiveBytes) }}</dd>
          </div>
          <div class="auth-fact">
            <dt>数据源 ID</dt>
            <dd class="numeric">{{ snapshot.sourceId }}</dd>
          </div>
          <div class="auth-fact auth-fact--wide">
            <dt>主库 SHA-256</dt>
            <dd class="mono auth-sha">{{ snapshot.sha256 }}</dd>
          </div>
        </dl>
      </section>

      <section class="auth-detail__section" aria-label="归档清单">
        <div class="auth-detail__section-head">
          <h3 class="auth-detail__section-title">归档清单</h3>
          <span class="toolbar-note">{{ snapshot.archiveCount }} 个 · {{ formatBytes(snapshot.archiveBytes) }}</span>
        </div>
        <p v-if="!snapshot.archives.length" class="empty-inline">无归档文件</p>
        <div v-else class="auth-table-wrap">
          <table class="auth-table auth-table--archives">
            <thead>
              <tr>
                <th scope="col">文件</th>
                <th scope="col">行数</th>
                <th scope="col">大小</th>
                <th scope="col">SHA-256</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="archive in snapshot.archives" :key="archive.sha256">
                <td class="mono auth-archive-file">{{ archive.file }}</td>
                <td class="numeric auth-table__nowrap">{{ formatNumber(archive.rows) }}</td>
                <td class="auth-table__nowrap">{{ formatBytes(archive.bytes) }}</td>
                <td class="mono auth-archive-sha">{{ archive.sha256 }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
      <el-button
        type="primary"
        :loading="downloading"
        :disabled="downloadDisabled || downloading"
        @click="requestDownload"
      >
        <AppIcon v-if="!downloading" name="download" size="sm" />
        {{ downloading ? '下载中' : '下载完整包' }}
      </el-button>
    </template>
  </AppDialog>
</template>
