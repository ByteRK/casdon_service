# 架构与代码地图（AI 快速定位）

完整说明见 [docs/architecture.md](../docs/architecture.md)。

## 运行形态

- 单进程、单端口、模块化单体；Node ≥22.5 + TypeScript + Fastify 5 + `node:sqlite`；前端 Vue 3 + Element Plus 2 + Vite 7。
- 启动装配在 `server/app.ts`：数据库/迁移 → Cookie → `/healthz` → 登录/退出 → 管理端 preHandler → session/time → 按 `server/modules/index.ts` 汇总的清单注册模块（`casdon_link` 与 `auth_code` 应用分别在各自 `index.ts` 登记）→ 错误处理/静态 SPA。
- 模块契约 `server/core/module.ts`：`{ id, migrations?, register(app, ctx) }`；ctx 提供 `{ config, database }`。

## 应用命名空间

- 后台首页 `/`（无框全屏动态视觉空白页）；casdon_link 管理页：`/casdon_link/<section>`（当前 `/casdon_link/profiles`，旧 `/profiles` 重定向）。
- 授权码管理页：`/auth_code/<section>`（当前 `/auth_code/auth_data` 数据管理、`/auth_code/device_remarks` 设备备注）。
- casdon_link 管理端接口：`/api/admin/casdon_link/<module>/v1/*`。
- casdon_link 设备端接口：`/api/device/casdon_link/<module>/v1/*`（当前 `profiles/v1/latest`）。
- auth_data 管理端：`/api/admin/auth_code/auth_data/v1/*`；MacToAuthCode 上报端：`/api/device/auth_code/auth_data/v1/{archives,snapshots}`（Bearer 数据源令牌，流式 gzip）。
- device_remarks 管理端：`/api/admin/auth_code/device_remarks/v1/*`；MacToAuthCode 拉取端：`GET /api/device/auth_code/device_remarks/v1/remarks`（Bearer 配置令牌，全量只读 JSON）。
- 后续修复包管理等 casdon_link 模块沿用同一前缀；不要在其他路径下新建 App 专属接口/页面。

## 目录落点

- 核心：`server/config.ts`、`server/app.ts`、`server/main.ts`、`server/core/*`、`server/db/*`、`server/domain/time.ts`、`server/runtime/network.ts`。
- profiles 模块：`server/modules/casdon_link/profiles/{migrations,validation,signature,repository,service,routes,index}.ts`；共享契约 `shared/profiles.ts`；casdon_link 应用模块总表 `server/modules/casdon_link/index.ts`。
- auth-data 模块：`server/modules/auth_code/auth_data/{migrations,validation,inspect,tar,repository,service,routes,index}.ts`；共享契约 `shared/auth-data.ts`；应用模块总表 `server/modules/auth_code/index.ts`（模块 id `auth-data`）。
- device-remarks 模块：`server/modules/auth_code/device_remarks/{migrations,validation,repository,service,routes,index}.ts`；共享契约 `shared/device-remarks.ts`；应用模块总表 `server/modules/auth_code/index.ts`（模块 id `device-remarks`）；配置 `modules["device-remarks"].pullToken`。
- 前端：`web/views/HomeView.vue`（全屏动态视觉空白首页）与 `web/composables/useHomeScene.ts`（Canvas 几何线条/低饱和光圈场景）、`web/views/casdon_link/ProfilesView.vue`、`web/views/auth_code/AuthDataView.vue`（按供应商分组的数据源列表/最新快照/历史/下载/页头快照服务入口）、`web/views/auth_code/DeviceRemarksView.vue`（设备备注清单/搜索/分页/增删改弹窗）、`web/views/auth_code/{DataSourceDialog,SnapshotDetailDialog,DeviceRemarkDialog}.vue`、`web/views/auth_code/deviceRemarksModel.ts`、`web/components/ProfileEditorDialog.vue`、`web/components/AppDialog.vue`/`ConfirmDialog.vue`、`web/api/{client,authApi,profilesApi,authDataApi,deviceRemarksApi}.ts`、`web/styles/pages-home.css`、`web/styles/pages-profiles.css`、`web/styles/pages-auth-data.css`、`web/styles/pages-device-remarks.css`。
- 工具：`tools/generate-keypair.mjs`、`tools/verify-bundle.mjs`（仅 Node 内置模块）。

## 硬边界

1. 模块间不互相 import；跨模块通过契约/核心能力。
2. 管理页保存即生效：服务端校验后自动签名并生成新版本，没有草稿/发布/上传；服务端持有签名私钥（`modules.profiles.privateKeyPath`），App 内置公钥验签。规则与修复包共用同一套 RSA 密钥（当前 keyId `b4f58297`），客户端统一使用 `package-signing-public.pem`。
3. 核心不感知 profiles 的表；profiles 的 SQL 只在 repository。
4. 不提供跳过签名/未签名下发开关；私钥文件不得提交或暴露给静态服务。
5. 静态/SPA fallback：非 `/api/` GET → `index.html`；未知 API → `{success:false,message:'接口不存在'}`。
6. auth-data 不直接引用 MacToAuthCode 代码/数据库；仅通过版本化快照包契约交换数据。快照与归档文件存 `<dataDir>/auth-data/`，`data/` 与备份同样敏感，不暴露给静态服务。
7. device-remarks 是独立模块，不引用 auth-data 的 service/repository 或 MacToAuthCode 数据库；设备端只读拉取使用自己的配置令牌，`pullToken` 不进数据库/日志/管理响应。设备备注页面与接口变更需保持拉取响应 `version` 算法与“云端删除即回退”语义。
