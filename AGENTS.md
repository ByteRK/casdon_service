# AGENTS.md — Casdon 服务台入口与阅读路由

> 本文件是路由入口，不是完整说明书。先读本页，再按任务打开 `.agents/` 或 `docs/` 的对应文件。

## 0. 30 秒概览

- **产品**：内部使用的模块化服务后台（`casdon_service`）。单进程、单端口、单管理员；管理后台 SPA、`/api/admin/*`、设备接口与 `/healthz` 共用端口。
- **当前模块**：
  - `casdon_link/profiles`（机型规则），面向 casdon_link App。管理后台在 `/casdon_link/profiles`；管理端接口 `/api/admin/casdon_link/profiles/v1/*`；设备端 `GET /api/device/casdon_link/profiles/v1/latest`。
  - `auth_code/auth_data`（授权码数据管理）。管理后台在 `/auth_code/auth_data`；管理端接口 `/api/admin/auth_code/auth_data/v1/*`；MacToAuthCode 上报端 `/api/device/auth_code/auth_data/v1/{archives,snapshots}`（Bearer 数据源令牌）。查看数据源/归档/快照清单、摘要与校验信息，下载完整离线包；不做授权码明细浏览。
  - `auth_code/device_remarks`（设备备注）。管理后台在 `/auth_code/device_remarks`；管理端接口 `/api/admin/auth_code/device_remarks/v1/*`；MacToAuthCode 拉取端 `GET /api/device/auth_code/device_remarks/v1/remarks`（配置令牌 Bearer，全量只读）。维护全局 PID→产品备注列表，供 MacToAuthCode 定时拉取并优先使用。
- **后台首页**：`/` 为登录后的默认入口，当前是不含可见文案与控件的无框全屏动态视觉空白页；后续控件在 `web/views/HomeView.vue` 中扩展。
- **交互方式**：机型规则以“机型列表 + 编辑弹窗表单”维护（新增/编辑/删除），保存即生效；服务端自动校验、递增版本并使用配置的签名私钥签名，无草稿/发布/上传流程。新增/编辑/删除还需输入独立的二级操作密码（`operationPassword`），与管理员登录密码不同。
- **技术栈**：Node.js ≥ 22.5（内置 `node:sqlite`）+ TypeScript + Fastify 5；Vue 3 + Element Plus 2 + Vite；Yarn 1.22（`packageManager` 已锁定，不要用 npm/pnpm）。管理与前端设计规范沿用 MacToAuthCode（Porcelain & Pine、Tokens 集中、本地 FontAwesome 子集、视图不直接 fetch）。
- **定位**：独立仓库，不直接引用 MacToAuthCode 代码或数据库；与 casdon_link 通过签名规则包契约联动，与 MacToAuthCode 通过版本化快照包契约联动。
- **关键安全模型**：服务端持有签名私钥（`modules.profiles.privateKeyPath`），App 内置对应公钥并验签；私钥文件必须有受控权限、不得提交到仓库。`configVersion` 单调递增，App 拒绝降级。casdon_link 3.6.x 已接入云端拉取；机型规则与修复包共用同一套 RSA 密钥（当前 keyId `b4f58297`）。

## 1. 每次改动先守的红线

1. **模块与应用命名空间**：模块代码在 `server/modules/<app>/<id>/`，只通过 `server/core/` 的公共能力交互，不直接引用其他模块的 service/repository。casdon_link 相关的管理端接口统一放在 `/api/admin/casdon_link/<module>/v1`，设备端放在 `/api/device/casdon_link/<module>/v1`，管理页路由在 `/casdon_link/<section>`；授权码数据管理使用 `auth_code/auth_data`，管理端 `/api/admin/auth_code/auth_data/v1/*`、上报端 `/api/device/auth_code/auth_data/v1/*`、页面 `/auth_code/auth_data`；设备备注使用 `auth_code/device_remarks`，管理端 `/api/admin/auth_code/device_remarks/v1/*`、拉取端 `GET /api/device/auth_code/device_remarks/v1/remarks`、页面 `/auth_code/device_remarks`。应用模块分别在 `server/modules/<app>/index.ts` 登记，由 `server/modules/index.ts` 汇总。
2. **迁移不可修改**：已应用的模块迁移不可改 SQL（checksum 校验）；结构变化只能追加版本（v2、v3…）。台账是 `module_migrations(module, version)`，不要改回全局单版本号。迁移前有自动备份到 `<dataDir>/backups/`。
3. **保存即生效语义与二级密码**：机型规则没有手动发布流程。不要在管理页重新引入草稿/下载载荷/上传签名包步骤；每次新增、编辑、删除必须先校验独立的二级操作密码（缺失 400、错误 403，不得回退校验管理员登录密码，不得在失败时改库/递增版本），再经过 `validateProfilesDocument` 全量校验、服务端签名、版本 `maxRelease+1` 并立即对外生效；内容不变不得产生新版本。修改机型 ID 必须被拒绝（保证 App 内引用稳定）。
4. **签名与密钥**：不要跳过签名或让签名包与保存内容不一致；私钥路径 `modules.profiles.privateKeyPath` 缺失/非法必须启动失败，不能降级为未签名下发。`keys/`、`*.pem`、`config*.json` 已忽略，永远不要提交私钥、真实规则（含业务 PID/命令）、数据库或备份。私钥与备份访问权限需受控。
5. **设备端契约**：`GET /api/device/casdon_link/profiles/v1/latest` 返回纯签名包 JSON（不是 `{success,data}`），`ETag` 为 `"payloadSha256"`。App 依赖该格式与 RSA-SHA256 签名，改动必须保持向后兼容；新的载荷能力用 `formatVersion`/`envelopeVersion` 扩展。
6. **数据安全**：测试只用临时目录、临时密钥与合成的示例规则；不要把 casdon_link 的真实 `profiles.json` 写进测试/种子数据。`data/` 不要删除或手工改写。
7. **前端约束**：样式只在 `web/styles/`（Tokens/公共类）；页面与组件禁止 `<style>`、散落色值与静态内联视觉样式；图标只用本地 FontAwesome 7 子集（`AppIcon` + `icons.ts`）；视图禁止直接 `fetch`/拼 `/api/`、禁止 `ElMessage(Box)` 与原生 confirm/alert；弹窗使用 `AppDialog`/`ConfirmDialog`；表单字段使用纵向 flex（`.field-stack`），不要把竖向字段改回 Grid 自动行。**页面文案保持简洁**：只保留必要的标签、占位符、状态、操作提示与校验错误，不堆叠“主标题—副标题—描述”，不写说明段落/营销口号（`PageHeader`/`ContentCard`/`AppDialog`/`ConfirmDialog` 不传 `description`；详见 `.agents/frontend.md`「文案与信息密度」）。
8. **鉴权边界**：仅 `/api/admin/login` 在会话 hook 之前注册；其他 `/api/admin/*` 全部由全局 preHandler 强制校验 Cookie。新增管理路由不要绕过该 hook。未知管理路径：未登录 → 401，已登录 → 404 `{success:false,message:'接口不存在'}`。
9. **文档与验证**：改代码后至少 `yarn typecheck`、`yarn test`、`yarn build`；改签名/接口/迁移必须补齐对应测试。README 只写功能；技术内容写 `docs/`；部署/配置变化同步 `deploy/DEPLOYMENT.md` 与 `docs/operations.md`。改独立打包、服务模板或 `.github/workflows/` 时，须在目标 OS 执行 `yarn package:standalone` 并核对发行包内容与部署指引；发行包根目录必须携带 `deploy/DEPLOYMENT.md`（工作流归档前校验 ≥1,000 字节）。

## 2. 按任务路由

| 你要做什么 | 先读 | 按需继续 |
|---|---|---|
| 第一次接手 / 理解框架与模块加载 | [docs/architecture.md](docs/architecture.md) | `.agents/architecture.md`、`server/app.ts`、`server/core/module.ts` |
| 改机型规则校验、签名、CRUD、设备拉取 | [docs/api.md](docs/api.md)（签名包格式）、`.agents/backend-data.md` | `server/modules/casdon_link/profiles/*`、`tests/profiles-*.test.ts` |
| 改授权码数据管理、上报、归档资产或完整包下载 | [docs/api.md](docs/api.md)「授权码数据管理接口」、`.agents/backend-data.md` | `server/modules/auth_code/auth_data/*`、`tests/auth-data-api.test.ts` |
| 改设备备注管理、拉取接口或 Mac 云端备注源 | [docs/api.md](docs/api.md)「设备备注接口」、`.agents/backend-data.md` | `server/modules/auth_code/device_remarks/*`、`shared/device-remarks.ts`、`tests/device-remarks-*.test.ts` |
| 改数据库/迁移 | `.agents/backend-data.md` | `server/db/migrations.ts`、`server/modules/casdon_link/profiles/migrations.ts`、`tests/migrations.test.ts` |
| 改前端页面/样式/交互 | `.agents/frontend.md` | `web/views/HomeView.vue`、`web/composables/useHomeScene.ts`、`web/views/casdon_link/ProfilesView.vue`、`web/components/ProfileEditorDialog.vue`、`web/styles/pages-home.css`、`web/styles/pages-profiles.css`、`tests/design-system.test.ts` |
| 改配置/端口/时区/部署/密钥流程 | `.agents/configuration.md` | `server/config.ts`、`config.example.json`、`docs/operations.md`、`deploy/DEPLOYMENT.md` |
| 新增一个模块（例如修复包管理） | [docs/development.md](docs/development.md)「新增模块」 | `server/core/module.ts`、`server/modules/casdon_link/profiles/index.ts`、`server/modules/casdon_link/index.ts`、`server/modules/index.ts` |
| 写/跑测试、排查失败 | `.agents/development.md` | `tests/`、`docs/development.md` |
| 对接 Android（casdon_link） | [docs/api.md](docs/api.md)「设备端」「签名包」 | `shared/profiles.ts`、`tools/verify-bundle.mjs`、casdon_link `ProfileStore` |
| 启动服务/配置管理员/密钥/备份/升级 | [deploy/DEPLOYMENT.md](deploy/DEPLOYMENT.md) | [docs/operations.md](docs/operations.md) |
| 独立打包、tag 发版、GitHub Actions 与资产命名 | [.agents/git-release.md](.agents/git-release.md) | [docs/operations.md](docs/operations.md) §9、`.github/workflows/build-on-tag.yml`、`tools/build-standalone.mjs` |

## 3. 最小验证集

```powershell
yarn typecheck
yarn test            # 当前 11 文件 / 69 用例（认证、配置、迁移、校验、签名、profiles API、auth_data API/页面、device_remarks API/页面、设计约束）
yarn build           # typecheck + Vite 前端 + tsc 服务端 → dist/
yarn package:standalone  # 当前系统独立包 → release/CasdonService/（先用临时副本冒烟；详见 .agents/git-release.md）
```

- 改签名包格式/设备接口：除 `yarn test` 外，用真实流程走一遍机型新增/编辑/删除/设备拉取并离线验签（[docs/development.md](docs/development.md)「端到端冒烟」）。
- 仅改文档：检查相对链接与事实一致即可（`node scripts/check-doc-links.mjs`）。

## 4. 目录速查

```text
README.md              产品功能说明（不写架构/命令/接口）
AGENTS.md              本页：AI 路由入口
.agents/               当前开发规则与注意事项（按需读）
server/
  main.ts              配置 → 装配 → 监听端口（占用时自动上探）
  app.ts               核心装配：Cookie/会话、错误信封、健康检查、模块加载、静态 SPA
  config.ts            CLI > 环境变量 > JSON > 默认值
  core/                module 契约、鉴权、HttpError
  db/                  SQLite 封装与模块化迁移
  domain/time.ts       UTC 存储与显示时区
  modules/index.ts     已安装模块总清单（汇总各应用分组）
  modules/casdon_link/index.ts   casdon_link 应用模块清单
  modules/casdon_link/profiles/  机型规则模块（校验/签名/仓储/服务/路由/迁移）
  modules/auth_code/index.ts     授权码应用模块清单
  modules/auth_code/auth_data/   数据管理模块（数据源/令牌、归档、快照、tar.gz、路由/迁移）
  modules/auth_code/device_remarks/ 设备备注模块（备注 CRUD、拉取令牌鉴权、只读拉取接口）
  shared/profiles.ts     前后端共享的规则与签名包契约
  shared/auth-data.ts    授权码数据管理共享类型与快照契约
  shared/device-remarks.ts 设备备注共享类型、路径与长度/令牌常量
web/                   管理后台（Vue 3 + Element Plus）；样式集中在 web/styles/
web/views/HomeView.vue 后台动态视觉空白首页（`/`）
web/views/casdon_link/ casdon_link 应用栏目（机型规则页）
web/views/auth_code/   授权码应用栏目（数据管理页、设备备注页与对应弹窗）
web/components/        公共组件 + ProfileEditorDialog（机型表单弹窗）
tools/                 离线密钥生成、签名包验签、独立打包脚本（build-standalone.mjs）
tests/                 Vitest 测试
docs/                  当前技术文档
deploy/                服务模板与最终部署指引 DEPLOYMENT.md
.github/workflows/    tag 触发的三平台打包与 GitHub Release 工作流
data/                  运行数据与备份（忽略，勿提交）
keys/                  签名密钥（忽略，勿提交）
```

## 5. 文档维护规则

- 功能变化更新 `README.md`；接口/签名格式/数据结构变化更新 `docs/api.md`、`docs/architecture.md` 与 `.agents/backend-data.md`；配置/部署变化同步 `docs/operations.md`、`deploy/DEPLOYMENT.md`、`config.example.json` 与 `.agents/configuration.md`。
- 新增模块时：在对应应用清单登记（`server/modules/casdon_link/index.ts`、`server/modules/auth_code/index.ts`，由 `server/modules/index.ts` 汇总），补该模块的迁移/测试/接口文档，并在 `docs/architecture.md` 的模块表与 `AGENTS.md` 的“当前模块”中登记。casdon_link 修复包管理模块应使用 `repair-packages`（或同类）作为路径段，放在 `/casdon_link/` 命名空间下。
- 不编造测试结果、时间或字段；以源码/测试为准并实际核实。
