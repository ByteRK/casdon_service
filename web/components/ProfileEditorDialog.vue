<script setup lang="ts">
import { nextTick, reactive, ref, watch } from 'vue'
import type {
  DeviceProfile,
  ProfileFileOperation,
  ProfileLicense,
  ProfileQuickAction,
} from '@shared/profiles'
import AppDialog from './AppDialog.vue'
import AppIcon from './AppIcon.vue'

interface CheckForm {
  path: string
  op: string
}
interface ActionForm {
  key: string
  id: string
  label: string
  description: string
  commandsText: string
  confirm: boolean
  danger: boolean
  output: boolean
  continueOnError: boolean
  reboot: boolean
  timeoutSeconds: number
}
interface GroupForm {
  key: string
  title: string
  actions: ActionForm[]
}
interface LicenseForm {
  pid: string
  networkInterface: string
  targetPath: string
  contentTemplate: string
  pidPattern: string
  didPattern: string
  licensePattern: string
}

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    profile: DeviceProfile | null
    loading?: boolean
    serverErrors?: string[]
  }>(),
  { loading: false, serverErrors: () => [] },
)
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  submit: [payload: { profile: DeviceProfile; operationPassword: string }]
}>()

const operationOptions: Array<{ label: string; value: ProfileFileOperation }> = [
  { label: '存在（EXISTS）', value: 'EXISTS' },
  { label: '普通文件（REGULAR）', value: 'REGULAR' },
  { label: '可执行（EXECUTABLE）', value: 'EXECUTABLE' },
]

const form = reactive({
  id: '',
  name: '',
  priority: 0,
  all: [] as CheckForm[],
  none: [] as CheckForm[],
  hasLicense: false,
  license: blankLicense(),
  groups: [] as GroupForm[],
})
let extraFields: Record<string, unknown> = {}
let formUid = 0
const expandedGroups = reactive(new Set<string>())
const expandedActions = reactive(new Set<string>())
const editorRef = ref<HTMLElement | null>(null)
const operationPassword = ref('')

function nextKey(prefix: 'group' | 'action') {
  formUid += 1
  return `${prefix}-${formUid}`
}

function blankLicense(): LicenseForm {
  return {
    pid: '',
    networkInterface: 'wlan0',
    targetPath: '',
    contentTemplate: '',
    pidPattern: '',
    didPattern: '',
    licensePattern: '',
  }
}

function emptyAction(): ActionForm {
  return {
    key: nextKey('action'),
    id: '',
    label: '',
    description: '',
    commandsText: '',
    confirm: false,
    danger: false,
    output: false,
    continueOnError: false,
    reboot: false,
    timeoutSeconds: 30,
  }
}

function emptyGroup(): GroupForm {
  return { key: nextKey('group'), title: '', actions: [emptyAction()] }
}

function resetForm(profile: DeviceProfile | null) {
  operationPassword.value = ''
  expandedGroups.clear()
  expandedActions.clear()
  const source: Partial<DeviceProfile> = profile ?? {}
  const { id, name, priority, match, license, quickActions, ...rest } = source
  extraFields = { ...rest }
  form.id = id ?? ''
  form.name = name ?? ''
  form.priority = typeof priority === 'number' ? priority : 0
  const all = (match?.all ?? []).map((check) => ({
    path: check.path ?? '',
    op: typeof check.op === 'string' ? check.op.toUpperCase() : 'EXISTS',
  }))
  const none = (match?.none ?? []).map((check) => ({
    path: check.path ?? '',
    op: typeof check.op === 'string' ? check.op.toUpperCase() : 'EXISTS',
  }))
  form.all = all.length ? all : [{ path: '', op: 'EXECUTABLE' }]
  form.none = none
  form.hasLicense = Boolean(license)
  form.license = license
    ? {
        pid: license.pid ?? '',
        networkInterface: license.networkInterface ?? 'wlan0',
        targetPath: license.targetPath ?? '',
        contentTemplate: license.contentTemplate ?? '',
        pidPattern: license.read?.pidPattern ?? '',
        didPattern: license.read?.didPattern ?? '',
        licensePattern: license.read?.licensePattern ?? '',
      }
    : blankLicense()
  form.groups = (quickActions ?? []).map((group) => ({
    key: nextKey('group'),
    title: group.title ?? '',
    actions: (group.actions ?? []).map((action) => ({
      key: nextKey('action'),
      id: action.id ?? '',
      label: action.label ?? '',
      description: action.description ?? '',
      commandsText: action.commands?.length ? action.commands.join('\n') : (action.command ?? ''),
      confirm: action.confirm === true,
      danger: action.danger === true,
      output: action.output === true,
      continueOnError: action.continueOnError === true,
      reboot: action.reboot === true,
      timeoutSeconds: typeof action.timeoutSeconds === 'number' ? action.timeoutSeconds : 30,
    })),
  }))
  scrollEditorToTop()
}

function scrollEditorToTop() {
  nextTick(() => editorRef.value?.scrollTo({ top: 0 }))
}

function reveal(selector: string) {
  nextTick(() => {
    editorRef.value?.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: 'nearest' })
  })
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) resetForm(props.profile)
  },
)
watch(
  () => props.profile,
  (profile) => {
    if (props.modelValue) resetForm(profile)
  },
)
watch(
  () => props.serverErrors,
  (errors) => {
    if (props.modelValue && errors.length) scrollEditorToTop()
  },
)

function addCheck(kind: 'all' | 'none') {
  form[kind].push({ path: '', op: 'EXECUTABLE' })
}

function removeCheck(kind: 'all' | 'none', index: number) {
  form[kind].splice(index, 1)
}

function addGroup() {
  const group = emptyGroup()
  form.groups.push(group)
  expandedGroups.add(group.key)
  for (const action of group.actions) expandedActions.add(action.key)
  reveal(`[data-group-key="${group.key}"]`)
}

function removeGroup(index: number) {
  const [group] = form.groups.splice(index, 1)
  if (!group) return
  expandedGroups.delete(group.key)
  for (const action of group.actions) expandedActions.delete(action.key)
}

function addAction(groupIndex: number) {
  const group = form.groups[groupIndex]
  if (!group) return
  const action = emptyAction()
  group.actions.push(action)
  expandedGroups.add(group.key)
  expandedActions.add(action.key)
  reveal(`[data-action-key="${action.key}"]`)
}

function removeAction(groupIndex: number, actionIndex: number) {
  const group = form.groups[groupIndex]
  if (!group) return
  const [action] = group.actions.splice(actionIndex, 1)
  if (action) expandedActions.delete(action.key)
}

function toggleGroup(key: string) {
  if (expandedGroups.has(key)) expandedGroups.delete(key)
  else expandedGroups.add(key)
}

function toggleAction(key: string) {
  if (expandedActions.has(key)) expandedActions.delete(key)
  else expandedActions.add(key)
}

function moveEntry<T>(list: T[], index: number, offset: number) {
  const target = index + offset
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return
  const [entry] = list.splice(index, 1)
  list.splice(target, 0, entry as T)
}

function moveGroup(index: number, offset: number) {
  moveEntry(form.groups, index, offset)
}

function moveAction(groupIndex: number, actionIndex: number, offset: number) {
  const group = form.groups[groupIndex]
  if (group) moveEntry(group.actions, actionIndex, offset)
}

function groupTitle(group: GroupForm) {
  return group.title.trim() || '未命名分组'
}

function actionTitle(action: ActionForm) {
  return action.label.trim() || action.id.trim() || '未命名动作'
}

function actionBadges(action: ActionForm) {
  const badges: Array<{ label: string; tone: 'danger' | 'warning' | 'neutral' }> = []
  if (action.danger) badges.push({ label: '危险', tone: 'danger' })
  if (action.confirm) badges.push({ label: '需确认', tone: 'warning' })
  if (action.reboot) badges.push({ label: '执行后重启', tone: 'warning' })
  if (action.output) badges.push({ label: '显示输出', tone: 'neutral' })
  if (action.continueOnError) badges.push({ label: '失败后继续', tone: 'neutral' })
  return badges
}

function buildProfile(): DeviceProfile {
  const all = form.all
    .map((check) => ({ path: check.path.trim(), op: check.op }))
    .filter((check) => check.path)
  const none = form.none
    .map((check) => ({ path: check.path.trim(), op: check.op }))
    .filter((check) => check.path)

  const output: Record<string, unknown> = {
    ...extraFields,
    id: form.id.trim(),
    name: form.name.trim(),
    priority: form.priority,
    match: { all, none },
  }
  if (form.hasLicense) {
    const read: { pidPattern: string; didPattern: string; licensePattern?: string } = {
      pidPattern: form.license.pidPattern,
      didPattern: form.license.didPattern,
    }
    if (form.license.licensePattern.trim()) read.licensePattern = form.license.licensePattern
    const license: ProfileLicense = {
      pid: form.license.pid.trim(),
      networkInterface: form.license.networkInterface.trim() || 'wlan0',
      targetPath: form.license.targetPath.trim(),
      contentTemplate: form.license.contentTemplate,
      read,
    }
    output.license = license
  } else {
    delete output.license
  }
  output.quickActions = form.groups.map((group) => ({
    title: group.title.trim(),
    actions: group.actions.map((action): ProfileQuickAction => {
      const commands = action.commandsText
        .split(/\r?\n/)
        .map((command) => command.trim())
        .filter(Boolean)
      const result: ProfileQuickAction = {
        id: action.id.trim(),
        label: action.label.trim(),
        commands,
        timeoutSeconds: action.timeoutSeconds,
      }
      if (action.description.trim()) result.description = action.description.trim()
      if (action.confirm) result.confirm = true
      if (action.danger) result.danger = true
      if (action.output) result.output = true
      if (action.continueOnError) result.continueOnError = true
      if (action.reboot) result.reboot = true
      return result
    }),
  }))
  return output as unknown as DeviceProfile
}

function close() {
  if (props.loading) return
  emit('update:modelValue', false)
}

function submit() {
  emit('submit', { profile: buildProfile(), operationPassword: operationPassword.value })
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    :title="profile ? '编辑机型' : '新增机型'"
    width="920px"
    :loading="loading"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div ref="editorRef" class="profile-editor">
      <div v-if="serverErrors.length" class="inline-banner inline-banner--danger" role="alert">
        <AppIcon name="error" size="sm" />
        <div class="inline-banner__body">
          <div>保存失败</div>
          <ul class="profiles-errors">
            <li v-for="(item, index) in serverErrors" :key="index">{{ item }}</li>
          </ul>
        </div>
      </div>

      <section class="profile-editor__section">
        <h3 class="profile-editor__title">基本信息</h3>
        <div class="form-grid profile-editor__grid">
          <div class="field-stack">
            <label class="field-label" for="profile-editor-id">规则 ID</label>
            <el-input
              id="profile-editor-id"
              v-model="form.id"
              :disabled="!!profile"
              placeholder="如 x100mee"
              autocomplete="off"
            />
          </div>
          <div class="field-stack">
            <label class="field-label" for="profile-editor-name">机型名称</label>
            <el-input id="profile-editor-name" v-model="form.name" placeholder="如 旗舰洗碗机 X100Mee" autocomplete="off" />
          </div>
          <div class="field-stack">
            <label class="field-label" for="profile-editor-priority">优先级</label>
            <el-input-number
              id="profile-editor-priority"
              v-model="form.priority"
              :min="0"
              :max="100000"
              :step="10"
              controls-position="right"
              aria-label="优先级"
            />
          </div>
        </div>
      </section>

      <section class="profile-editor__section">
        <h3 class="profile-editor__title">识别条件</h3>
        <div class="profile-editor__subhead">
          <h4>全部满足</h4>
          <el-button size="small" @click="addCheck('all')">
            <AppIcon name="plus" size="xs" />
            添加条件
          </el-button>
        </div>
        <div class="profile-editor__rows">
          <div v-for="(check, index) in form.all" :key="`all-${index}`" class="profile-condition-row">
            <el-input
              v-model="check.path"
              placeholder="设备绝对路径，如 /userdata/app/xxx"
              aria-label="识别路径"
              autocomplete="off"
            />
            <el-select v-model="check.op" class="profile-condition-op" aria-label="检查方式">
              <el-option v-for="item in operationOptions" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
            <el-button
              text
              type="danger"
              :disabled="form.all.length <= 1"
              aria-label="删除识别条件"
              @click="removeCheck('all', index)"
            >
              <AppIcon name="trash" size="xs" />
            </el-button>
          </div>
        </div>
        <p class="field-hint">至少一条</p>

        <div class="profile-editor__subhead profile-editor__subhead--spaced">
          <h4>排除条件</h4>
          <el-button size="small" @click="addCheck('none')">
            <AppIcon name="plus" size="xs" />
            添加条件
          </el-button>
        </div>
        <div v-if="!form.none.length" class="empty-inline">无</div>
        <div v-else class="profile-editor__rows">
          <div v-for="(check, index) in form.none" :key="`none-${index}`" class="profile-condition-row">
            <el-input
              v-model="check.path"
              placeholder="设备绝对路径，如 /userdata/app/xxx"
              aria-label="排除路径"
              autocomplete="off"
            />
            <el-select v-model="check.op" class="profile-condition-op" aria-label="检查方式">
              <el-option v-for="item in operationOptions" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
            <el-button text type="danger" aria-label="删除排除条件" @click="removeCheck('none', index)">
              <AppIcon name="trash" size="xs" />
            </el-button>
          </div>
        </div>
      </section>

      <section class="profile-editor__section">
        <div class="profile-editor__switch-row">
          <el-switch v-model="form.hasLicense" aria-label="启用授权配置" />
          <div>
            <h3 class="profile-editor__title">授权配置</h3>
          </div>
        </div>
        <template v-if="form.hasLicense">
          <div class="form-grid profile-editor__grid">
            <div class="field-stack">
              <label class="field-label" for="profile-editor-pid">授权 PID</label>
              <el-input id="profile-editor-pid" v-model="form.license.pid" placeholder="如 jS8x0KtQ" autocomplete="off" />
            </div>
            <div class="field-stack">
              <label class="field-label" for="profile-editor-iface">网卡名称</label>
              <el-input id="profile-editor-iface" v-model="form.license.networkInterface" placeholder="wlan0" autocomplete="off" />
            </div>
            <div class="field-stack">
              <label class="field-label" for="profile-editor-target">授权文件路径</label>
              <el-input id="profile-editor-target" v-model="form.license.targetPath" placeholder="/userdata/devices.xml" autocomplete="off" />
            </div>
          </div>
          <div class="field-stack">
            <label class="field-label" for="profile-editor-template">授权文件内容模板</label>
            <el-input
              id="profile-editor-template"
              v-model="form.license.contentTemplate"
              class="is-code-input"
              type="textarea"
              :rows="5"
              spellcheck="false"
              placeholder="{{pid}} {{did}} {{license}}"
            />
          </div>
          <div class="profile-editor__subhead profile-editor__subhead--spaced">
            <h4>读取正则</h4>
          </div>
          <div class="form-grid profile-editor__grid">
            <div class="field-stack">
              <label class="field-label" for="profile-editor-read-pid">PID 正则</label>
              <el-input id="profile-editor-read-pid" v-model="form.license.pidPattern" class="mono-input" placeholder="至少 1 个捕获组" autocomplete="off" />
            </div>
            <div class="field-stack">
              <label class="field-label" for="profile-editor-read-did">DID 正则</label>
              <el-input id="profile-editor-read-did" v-model="form.license.didPattern" class="mono-input" placeholder="至少 1 个捕获组" autocomplete="off" />
            </div>
            <div class="field-stack">
              <label class="field-label" for="profile-editor-read-license">授权码正则（可选）</label>
              <el-input id="profile-editor-read-license" v-model="form.license.licensePattern" class="mono-input" placeholder="留空" autocomplete="off" />
            </div>
          </div>
        </template>
      </section>

      <section class="profile-editor__section">
        <div class="profile-editor__subhead">
          <h3 class="profile-editor__title">快捷操作</h3>
          <el-button size="small" @click="addGroup">
            <AppIcon name="plus" size="xs" />
            添加分组
          </el-button>
        </div>
        <div v-if="!form.groups.length" class="empty-inline">暂无分组</div>
        <div
          v-for="(group, groupIndex) in form.groups"
          :key="group.key"
          class="profile-action-group"
          :data-group-key="group.key"
        >
          <div class="profile-action-group__head">
            <button
              type="button"
              class="profile-action-group__toggle"
              :aria-expanded="expandedGroups.has(group.key)"
              @click="toggleGroup(group.key)"
            >
              <AppIcon :name="expandedGroups.has(group.key) ? 'chevronDown' : 'chevronRight'" size="xs" />
              <span class="profile-action-group__name">{{ groupTitle(group) }}</span>
              <span class="profile-action-group__count">{{ group.actions.length }} 个动作</span>
            </button>
            <div class="profile-action-group__tools">
              <el-button
                text
                size="small"
                :disabled="groupIndex === 0"
                aria-label="上移分组"
                title="上移分组"
                @click="moveGroup(groupIndex, -1)"
              >
                <AppIcon name="arrowUp" size="xs" />
              </el-button>
              <el-button
                text
                size="small"
                :disabled="groupIndex === form.groups.length - 1"
                aria-label="下移分组"
                title="下移分组"
                @click="moveGroup(groupIndex, 1)"
              >
                <AppIcon name="arrowDown" size="xs" />
              </el-button>
              <el-button
                text
                size="small"
                type="danger"
                aria-label="删除分组"
                title="删除分组"
                @click="removeGroup(groupIndex)"
              >
                <AppIcon name="trash" size="xs" />
              </el-button>
            </div>
          </div>
          <div v-if="expandedGroups.has(group.key)" class="profile-action-group__body">
            <div class="field-stack profile-action-group__title">
              <label class="field-label" :for="`profile-group-title-${groupIndex}`">分组标题</label>
              <el-input
                :id="`profile-group-title-${groupIndex}`"
                v-model="group.title"
                placeholder="如 调试操作"
                autocomplete="off"
              />
            </div>
            <div v-if="!group.actions.length" class="empty-inline">暂无动作</div>
            <div
              v-for="(action, actionIndex) in group.actions"
              :key="action.key"
              class="profile-action-card"
              :data-action-key="action.key"
            >
              <div class="profile-action-card__head">
                <button
                  type="button"
                  class="profile-action-card__toggle"
                  :aria-expanded="expandedActions.has(action.key)"
                  @click="toggleAction(action.key)"
                >
                  <AppIcon :name="expandedActions.has(action.key) ? 'chevronDown' : 'chevronRight'" size="xs" />
                  <span class="profile-action-card__name">{{ actionTitle(action) }}</span>
                  <span v-if="action.id.trim()" class="profile-action-card__id mono">{{ action.id.trim() }}</span>
                  <span v-if="actionBadges(action).length" class="profile-action-badges">
                    <span
                      v-for="badge in actionBadges(action)"
                      :key="badge.label"
                      class="profile-action-badge"
                      :class="`profile-action-badge--${badge.tone}`"
                    >
                      {{ badge.label }}
                    </span>
                  </span>
                </button>
                <div class="profile-action-card__tools">
                  <el-button
                    text
                    size="small"
                    :disabled="actionIndex === 0"
                    aria-label="上移动作"
                    title="上移动作"
                    @click="moveAction(groupIndex, actionIndex, -1)"
                  >
                    <AppIcon name="arrowUp" size="xs" />
                  </el-button>
                  <el-button
                    text
                    size="small"
                    :disabled="actionIndex === group.actions.length - 1"
                    aria-label="下移动作"
                    title="下移动作"
                    @click="moveAction(groupIndex, actionIndex, 1)"
                  >
                    <AppIcon name="arrowDown" size="xs" />
                  </el-button>
                  <el-button
                    text
                    size="small"
                    type="danger"
                    aria-label="删除动作"
                    title="删除动作"
                    @click="removeAction(groupIndex, actionIndex)"
                  >
                    <AppIcon name="trash" size="xs" />
                  </el-button>
                </div>
              </div>
              <div v-if="expandedActions.has(action.key)" class="profile-action-card__body">
                <div class="form-grid profile-editor__grid">
                  <div class="field-stack">
                    <label class="field-label" :for="`profile-action-id-${groupIndex}-${actionIndex}`">动作 ID</label>
                    <el-input
                      :id="`profile-action-id-${groupIndex}-${actionIndex}`"
                      v-model="action.id"
                      placeholder="如 stop_app"
                      autocomplete="off"
                    />
                  </div>
                  <div class="field-stack">
                    <label class="field-label" :for="`profile-action-label-${groupIndex}-${actionIndex}`">显示名称</label>
                    <el-input
                      :id="`profile-action-label-${groupIndex}-${actionIndex}`"
                      v-model="action.label"
                      placeholder="如 结束应用"
                      autocomplete="off"
                    />
                  </div>
                  <div class="field-stack">
                    <label class="field-label" :for="`profile-action-timeout-${groupIndex}-${actionIndex}`">超时（秒）</label>
                    <el-input-number
                      v-model="action.timeoutSeconds"
                      :min="1"
                      :max="600"
                      controls-position="right"
                      aria-label="动作超时秒数"
                    />
                  </div>
                </div>
                <div class="field-stack">
                  <label class="field-label" :for="`profile-action-desc-${groupIndex}-${actionIndex}`">说明（可选）</label>
                  <el-input
                    :id="`profile-action-desc-${groupIndex}-${actionIndex}`"
                    v-model="action.description"
                    placeholder="可选"
                    autocomplete="off"
                  />
                </div>
                <div class="field-stack">
                  <label class="field-label" :for="`profile-action-commands-${groupIndex}-${actionIndex}`">命令（每行一条）</label>
                  <el-input
                    :id="`profile-action-commands-${groupIndex}-${actionIndex}`"
                    v-model="action.commandsText"
                    class="is-code-input"
                    type="textarea"
                    :rows="3"
                    spellcheck="false"
                    placeholder="sh /userdata/app/stop.sh"
                  />
                </div>
                <div class="profile-action-checks">
                  <el-checkbox v-model="action.confirm">需确认</el-checkbox>
                  <el-checkbox v-model="action.danger">危险</el-checkbox>
                  <el-checkbox v-model="action.output">显示输出</el-checkbox>
                  <el-checkbox v-model="action.continueOnError">失败后继续</el-checkbox>
                  <el-checkbox v-model="action.reboot">执行后重启</el-checkbox>
                </div>
              </div>
            </div>
            <div>
              <el-button size="small" @click="addAction(groupIndex)">
                <AppIcon name="plus" size="xs" />
                添加动作
              </el-button>
            </div>
          </div>
        </div>
      </section>
    </div>
    <template #footer>
      <div class="profile-editor__footer">
        <div class="field-stack profile-editor__password">
          <label class="field-label" for="profile-editor-operation-password">二级操作密码</label>
          <el-input
            id="profile-editor-operation-password"
            v-model="operationPassword"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="请输入二级操作密码"
            :disabled="loading"
            aria-describedby="profile-editor-operation-hint"
          />
          <p id="profile-editor-operation-hint" class="field-hint">与登录密码不同</p>
        </div>
        <div class="profile-editor__footer-actions">
          <el-button :disabled="loading" @click="close">取消</el-button>
          <el-button type="primary" :loading="loading" @click="submit">保存并生效</el-button>
        </div>
      </div>
    </template>
  </AppDialog>
</template>
