# 前端规则（沿用 MacToAuthCode 设计规范）

完整说明见 [docs/architecture.md](../docs/architecture.md) 与 MacToAuthCode 的 `.agents/frontend.md`（本服务复制了其 Tokens 与通用样式/组件，视觉语言为 Porcelain & Pine）。

## 硬约束

- 样式只在 `web/styles/`：`tokens.css`（唯一原始视觉值）、`base.css`、`components.css`、`element.css`、`fontawesome.css`、`pages-common.css`、`pages-login.css`、`pages-profiles.css`、`pages-auth-data.css`、`pages-device-remarks.css`、`index.css`。
- 页面/组件禁止 `<style>`/`<style scoped>`；禁止散落 hex/rgb/hsl/随意字号；使用 token 或 `color-mix()`；禁止静态内联视觉样式。
- 图标只用本地 FontAwesome 7 子集：`AppIcon` + `web/components/icons.ts`；禁止引入 lucide、@element-plus/icons-vue、heroicons、iconify 等；禁止内联业务 `<svg>`、`fa-*` 写在 `icons.ts` 之外。
- 视图禁止直接 `fetch` / 拼 `/api/` 字符串；统一经 `web/api/*`（`client.ts`、`authApi.ts`、`profilesApi.ts`、`authDataApi.ts`、`deviceRemarksApi.ts`）。401 → `auth:expired` → 清会话 → Toast → `/login?redirect=...`（login/session 探测除外）。
- 视图禁止 `ElMessage`/`ElMessageBox`/原生 `confirm`/`alert`；统一 `useToast` 与 `ConfirmDialog`；错误用 `role="alert"`；按钮/表单控件有可访问名称。
- 弹窗统一 `AppDialog`（`ProfileEditorDialog`/`ConfirmDialog` 都基于它）；不直接写 `el-dialog` 外壳。
- 表单字段纵向：`.field-stack` 为 flex column；不要改回 Grid 自动行；多列 `.form-grid` 必须 `align-items: start`。编辑弹窗内已使用 `.field-stack`/`.form-grid`，新增字段沿用。
- 唯一 `h1`（`PageHeader`）；登录页同样；图标使用 `aria-hidden` 或 `label`；装饰性元素对读屏隐藏。
- 时间展示统一 `web/utils/time.ts`（`formatDateTime`/`formatDate`），时区来自 `/api/admin/time`，不要在模板直接显示后端 UTC 文本。
- 会话/路由：`web/stores/session.ts`、`web/router.ts` 守卫、`web/navigation.ts` 权限项（单管理员 `permissions:['*']`）；登录后跳转只用 `safeInternalPath`（拒绝 `//`、`/\`、登录循环）。

## 当前页面/组件

- `web/views/LoginView.vue`：管理员登录（无“记住密码”），错误 inline，密码可见性切换保持焦点；默认跳转 `/`（显式 redirect 参数仍优先）。
- `web/layouts/AppLayout.vue`：侧栏/移动抽屉、焦点与滚动锁、skip-link、`aria-current`；导航分组 `总览`（首页）、`casdon_link`（机型规则）与 `授权码`（数据管理、设备备注）。
- `web/views/HomeView.vue`：`/` 无框全屏动态视觉空白首页；无可见文案与业务控件，仅保留读屏 `h1` 与 `aria-hidden` 装饰场景。`web/composables/useHomeScene.ts` 用 Canvas 绘制自左向右的淡几何线条（直线、双线、折线）与低饱和小光圈，配色只从 `tokens.css` 的 `--home-line-*` / `--home-halo-*` 变量读取并随深浅色刷新；`web/styles/pages-home.css` 只负责全屏固定画布容器与极淡底色，禁止恢复卡片边框、圆角或阴影。`prefers-reduced-motion` 下降低速度、透明度与光圈数量但**保持可见流动**（不可回调为完全静止）。后续功能控件在此扩展。
- `web/views/casdon_link/ProfilesView.vue`：状态卡片（当前生效版本/机型数量/签名密钥/最近更新）、机型列表（名称/ID/优先级/授权 PID/识别条件摘要/快捷操作数）、编辑/删除按钮、新增机型；保存/删除后直接使用接口返回的最新 `ProfilesState`。
- `web/components/ProfileEditorDialog.vue`：交互式机型表单（基本信息、match.all/none 条件、授权配置与读取正则、快捷操作分组/动作）。快捷操作的分组与动作均以折叠摘要卡片呈现（`aria-expanded`、上移/下移排序按钮，编辑新增项自动展开），二级操作密码输入固定在弹窗底部 footer 操作区，不随正文滚动。编辑时规则 ID 只读；保存按钮“保存并生效”，服务端校验/操作密码错误显示在弹窗 `role=alert` 区域并滚动回顶部。未知字段通过 `extraFields` 保留（动作/分组内的未知子字段不保留）。密码输入不持久化，每次打开弹窗清空。
- `web/components/ConfirmDialog.vue`：删除确认；危险操作 tone=danger；删除弹窗内包含二级操作密码输入，提交时随 DELETE 请求体发送。
- `web/views/auth_code/AuthDataView.vue`：数据管理页；页头右上角“打开快照服务”来自 `authDataApi.settings()`（未配置/空串隐藏），以新标签打开且不直接请求该服务；左侧数据源列表按供应商分组展示（同供应商忽略大小写归类，含状态徽标与组内数量）；右侧最新快照摘要/元信息、历史分页、详情、下载完整包；移动端纵向堆叠。不再有地址输入框或 localStorage 持久化。
- `web/views/auth_code/DataSourceDialog.vue`：新增供应商/数据源、一次性 token 展示与复制、启停、轮换（二次确认）；token 关闭后不在页面保留。
- `web/views/auth_code/SnapshotDetailDialog.vue`：快照详情、归档清单与下载；`authDataModel.ts` 集中纯逻辑（`groupSourcesBySupplier` 供应商归类、状态/时间/字节格式化、分页边界）。
- `web/views/auth_code/DeviceRemarksView.vue`：设备备注清单页；页头刷新/新增，内容卡片内搜索（350ms 防抖）、总数、刷新失败 inline 提示、错误/空/加载态、桌面表格与移动卡片、分页；新增/编辑弹窗与删除确认。新增成功后自动按新 PID 筛选以便定位；删除最后一页最后一条时夹取页码。`deviceRemarksModel.ts` 提供分页纯函数。
- `web/views/auth_code/DeviceRemarkDialog.vue`：新增/编辑设备备注（PID ≤100、备注 ≤200，空值/超长 front-end 校验 + `role=alert`，保存中禁止关闭）；通过 `deviceRemarksApi.create/update` 提交并 emit `saved`。`deviceRemarksApi.ts` 管理列表/新增/更新/删除，设备端拉取令牌不进入浏览器。
- 旧整份 JSON 编辑器/草稿/载荷/上传/发布历史界面已移除，不要恢复。

## 文案与信息密度（硬约束）

- 页面与弹窗采用简洁风格，**只保留必要的标签、占位符、状态、操作提示与校验错误**。减少文字使用，不设置大量“主标题—副标题—描述”式文案。
- 禁止：`PageHeader` / `ContentCard` / `AppDialog` / `ConfirmDialog` 的 `description` 说明块；整段功能说明或操作教程卡片；营销口号；重复解释同一个按钮/字段的长句；统计卡片上的说明性 hint。
- 需要补充约束时，用短标签、短 placeholder 或一句以内的字段 hint（如“至少 1 个捕获组”“与登录密码不同”）；较长的背景、接口与流程说明写入 `docs/`，不要放到页面上。
- 标题只保留必要层级（一个 `h1` + 表单分区标题）；按钮使用短动词或“动词并生效”；状态与报错使用短句（如“加载中”“暂无分组”“保存失败”）。
- 登录页只保留品牌名、版本、字段标签/占位符与登录操作，不写副标题/口号。
- 守卫：`tests/design-system.test.ts` 的“keeps page copy minimal”用例禁止上述组件传 `description`，并检查说明性卡片/hint 不回归。新增页面/弹窗必须遵守，确需例外时先更新本规范与测试。

## 验证

```powershell
yarn typecheck
yarn test            # 11 文件 / 69 用例；含 auth-data-api（17 项）、auth-data-design（15 项）、device-remarks-api（5 项）、device-remarks-design（6 项）与 design-system（5 项）
yarn build
```

- 静态约束：`tests/design-system.test.ts` 检查图标在本地子集、无 `<style>`/内联视觉样式、样式集中且 pages-profiles.css 无硬编码色值、视图无 fetch/`/api/`、ElMessage/原生 confirm、skip-link/aria-current/inert、表单 flex 纵向。
- auth-data 静态约束：`tests/auth-data-design.test.ts` 检查导航/路由、设置接口适配器、页头“打开快照服务”按钮位置/条件显示/安全打开、不再有输入框或 localStorage、一次性 token、供应商分组 helpers/模板、无硬编码色值与禁止的传输/弹窗用法；`pages-auth-data.css` 只能用 tokens/`color-mix()`。
- device-remarks 静态约束：`tests/device-remarks-design.test.ts` 检查“设备备注”导航/路由、API 适配器与 barrel、页面搜索/分页/桌面表格+移动卡片/弹窗/删除确认、表单校验与适配器调用、分页纯函数、无 `description`/直连 API/ElMessage/原生 confirm；`pages-device-remarks.css` 只能用 tokens 且含移动断点。
- 改页面后建议用真实浏览器走一遍登录→默认首页 `/`→`/casdon_link/profiles`→编辑保存→删除确认→刷新深链；本地 HTTP 也必须能走通（会话 Cookie 在 HTTP 下自动不带 Secure）。
