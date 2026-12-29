# 架构与代码地图（AI 快速定位）

完整说明见 [docs/architecture.md](../docs/architecture.md)。

## 运行形态

- 单进程、单端口、模块化单体；Node ≥22.5 + TypeScript + Fastify 5 + `node:sqlite`；前端 Vue 3 + Element Plus 2 + Vite 7。
- 启动装配在 `server/app.ts`：数据库/迁移 → Cookie → `/healthz` → 登录/退出 → 管理端 preHandler → session/time → 按 `server/modules/index.ts` 汇总的清单注册模块（casdon_link 应用的模块集中在 `server/modules/casdon_link/index.ts`）→ 错误处理/静态 SPA。
- 模块契约 `server/core/module.ts`：`{ id, migrations?, register(app, ctx) }`；ctx 提供 `{ config, database }`。

## 应用命名空间

- 后台首页 `/`（无框全屏动态视觉空白页）；casdon_link 管理页：`/casdon_link/<section>`（当前 `/casdon_link/profiles`，旧 `/profiles` 重定向）。
- casdon_link 管理端接口：`/api/admin/casdon_link/<module>/v1/*`。
- casdon_link 设备端接口：`/api/device/casdon_link/<module>/v1/*`（当前 `profiles/v1/latest`）。
- 后续修复包管理等 casdon_link 模块沿用同一前缀；不要在其他路径下新建 App 专属接口/页面。

## 目录落点

- 核心：`server/config.ts`、`server/app.ts`、`server/main.ts`、`server/core/*`、`server/db/*`、`server/domain/time.ts`、`server/runtime/network.ts`。
- profiles 模块：`server/modules/casdon_link/profiles/{migrations,validation,signature,repository,service,routes,index}.ts`；共享契约 `shared/profiles.ts`；casdon_link 应用模块总表 `server/modules/casdon_link/index.ts`。
- 前端：`web/views/HomeView.vue`（全屏动态视觉空白首页）与 `web/composables/useHomeScene.ts`（Canvas 几何线条/低饱和光圈场景）、`web/views/casdon_link/ProfilesView.vue`（机型列表/新增/编辑/删除）、`web/components/ProfileEditorDialog.vue`（交互式表单弹窗）、`web/components/AppDialog.vue`/`ConfirmDialog.vue`、`web/views/LoginView.vue`、`web/layouts/AppLayout.vue`、`web/api/{client,authApi,profilesApi}.ts`、`web/styles/pages-home.css`、`web/styles/pages-profiles.css`。
- 工具：`tools/generate-keypair.mjs`、`tools/verify-bundle.mjs`（仅 Node 内置模块）。

## 硬边界

1. 模块间不互相 import；跨模块通过契约/核心能力。
2. 管理页保存即生效：服务端校验后自动签名并生成新版本，没有草稿/发布/上传；服务端持有签名私钥（`modules.profiles.privateKeyPath`），App 内置公钥验签。
3. 核心不感知 profiles 的表；profiles 的 SQL 只在 repository。
4. 不提供跳过签名/未签名下发开关；私钥文件不得提交或暴露给静态服务。
5. 静态/SPA fallback：非 `/api/` GET → `index.html`；未知 API → `{success:false,message:'接口不存在'}`。
