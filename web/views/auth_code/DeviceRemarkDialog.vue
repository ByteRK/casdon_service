<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppDialog from '../../components/AppDialog.vue'
import AppIcon from '../../components/AppIcon.vue'
import { deviceRemarksApi, errorMessage, type DeviceRemark } from '../../api'

const props = defineProps<{
  modelValue: boolean
  remark: DeviceRemark | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: [remark: DeviceRemark]
}>()

const pid = ref('')
const text = ref('')
const pidError = ref('')
const remarkError = ref('')
const saving = ref(false)
const error = ref('')

const isEdit = computed(() => props.remark !== null)
const title = computed(() => (isEdit.value ? '编辑设备备注' : '新增设备备注'))

watch(
  () => props.modelValue,
  (open) => {
    error.value = ''
    pidError.value = ''
    remarkError.value = ''
    if (!open) return
    pid.value = props.remark?.pid ?? ''
    text.value = props.remark?.remark ?? ''
  },
)

watch(pid, () => {
  pidError.value = ''
})

watch(text, () => {
  remarkError.value = ''
})

function close() {
  if (saving.value) return
  emit('update:modelValue', false)
}

async function submit() {
  if (saving.value) return
  const pidValue = pid.value.trim()
  const textValue = text.value.trim()
  pidError.value = !pidValue ? '请输入 PID' : pidValue.length > 100 ? 'PID 长度不能超过 100 个字符' : ''
  remarkError.value = !textValue ? '请输入备注' : textValue.length > 200 ? '备注长度不能超过 200 个字符' : ''
  if (pidError.value || remarkError.value) return

  const editing = props.remark
  if (editing && editing.pid === pidValue && editing.remark === textValue) {
    close()
    return
  }

  saving.value = true
  error.value = ''
  try {
    const result = editing
      ? await deviceRemarksApi.update(editing.id, { pid: pidValue, remark: textValue })
      : await deviceRemarksApi.create({ pid: pidValue, remark: textValue })
    emit('saved', result.remark)
  } catch (err) {
    error.value = errorMessage(err, editing ? '保存失败' : '新增失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    :title="title"
    icon="pids"
    width="520px"
    :loading="saving"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <form id="device-remark-form" class="device-remark-form" novalidate @submit.prevent="submit">
      <div v-if="error" class="inline-banner inline-banner--danger device-remark-form__error" role="alert">
        <AppIcon name="error" size="sm" />
        <div class="inline-banner__body">{{ error }}</div>
      </div>

      <div class="field-stack">
        <label class="field-label" for="device-remark-pid">PID</label>
        <el-input
          id="device-remark-pid"
          v-model="pid"
          maxlength="100"
          placeholder="MacToAuthCode 的 PID"
          autocomplete="off"
          :disabled="saving"
          :aria-invalid="pidError ? 'true' : undefined"
          :aria-describedby="pidError ? 'device-remark-pid-error' : undefined"
        />
        <p v-if="pidError" id="device-remark-pid-error" class="field-error" role="alert">{{ pidError }}</p>
      </div>

      <div class="field-stack">
        <label class="field-label" for="device-remark-text">备注</label>
        <el-input
          id="device-remark-text"
          v-model="text"
          type="textarea"
          :rows="3"
          maxlength="200"
          show-word-limit
          resize="none"
          placeholder="产品备注"
          :disabled="saving"
          :aria-invalid="remarkError ? 'true' : undefined"
          :aria-describedby="remarkError ? 'device-remark-text-error' : undefined"
        />
        <p v-if="remarkError" id="device-remark-text-error" class="field-error" role="alert">{{ remarkError }}</p>
      </div>
    </form>

    <template #footer>
      <el-button :disabled="saving" @click="close">取消</el-button>
      <el-button type="primary" :loading="saving" @click="submit">
        <AppIcon v-if="!saving" name="save" size="sm" />
        {{ isEdit ? '保存' : '新增' }}
      </el-button>
    </template>
  </AppDialog>
</template>
