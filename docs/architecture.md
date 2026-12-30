# 系统架构

> 适用版本：`0.5.0`。与源码/测试冲突时以源码与测试为准。

## 1. 系统边界

- **单进程、单端口**：管理后台 SPA、`/api/admin/*`、设备接口与 `/healthz` 共用同一个 Fastify 5 监听端口（默认 `8090`，占用或被系统保留时顺序上探）。
- **模块化单体**：所有业务模块运行在同一个进程内，按 API 路径区分；模块拥有独立的路由、迁移、service/repository、配置段与页面入口。需要拆成独立进程时，保留对外路径即可在网关/反代层分流。
- **应用命名空间**：casdon_link 应用使用 `/casdon_link/<section>`、`/api/admin|device/casdon_link/<module>/v1`；授权码应用使用 `/auth_code/<section>`、`/api/admin|device/auth_code/<module>/v1`。当前页面为 `/casdon_link/profiles`（机型规则）、`/auth_code/auth_data`（数据管理）与 `/auth_code/device_remarks`（设备备注）。
- **持久化**：Node 内置 `node:sqlite`（`DatabaseSync`），默认 `<dataDir>/casdon-service.db`；WAL、外键、30 秒 busy timeout；单实例假设（与 MacToAuthCode 相同）。
- **单管理员**：只有配置里的一个管理员账号；没有账号管理、角色或权限管理接口。会话令牌由进程级随机密钥签名，服务重启后旧 Cookie 失效。机型规则的新增/编辑/删除还需输入独立的**二级操作密码**（`operationPassword`），与登录密码不同，用于防止误修改。
- **安全边界**：这是内部服务。上级节点负责公网域名与 TLS，本服务只提供 HTTP 监听端口；服务自身不做 WAF/限流/IP 白名单。机型规则保存时由**服务端持有的私钥**自动签名（`modules.profiles.privateKeyPath`），App 内置公钥验签；当前机型规则与 casdon_link 修复包共用同一套 RSA 密钥（keyId `b4f58297`），App 统一使用 `package-signing-public.pem` 验签。私钥文件必须权限受控、不得提交仓库。
- **与 MacToAuthCode 的关系**：独立仓库、独立进程、独立数据；不共享数据库、账号或代码。casdon_link 同时访问授权平台（发码）与本服务（取规则）；MacToAuthCode 通过版本化快照包契约向本服务的 `auth_code/auth_data` 上报数据，再从本服务下载完整包做本地镜像查看；MacToAuthCode 也使用配置的拉取令牌从本服务 `auth_code/device_remarks` 拉取全局产品备注，作为优先于本地备注的云端来源。

```text
管理员浏览器 ──HTTP(S)──▶ 管理后台 SPA + /api/admin/casdon_link/*（会话鉴权）
服务端保存规则 ──签名私钥──▶ 自动生成签名包并立即可用
casdon_link App ────────▶ GET /api/device/casdon_link/profiles/v1/latest（公开读取，包内自带签名）
MacToAuthCode ──Bearer 数据源令牌──▶ 归档资产 + 主库快照上传（/api/device/auth_code/auth_data/v1/*）
管理员浏览器 ──会话 Cookie──▶ /api/admin/auth_code/auth_data/v1/* 清单/摘要/完整包下载
管理员浏览器 ──会话 Cookie──▶ /api/admin/auth_code/device_remarks/v1/* 设备备注 CRUD
MacToAuthCode ──Bearer 配置令牌──▶ GET /api/device/auth_code/device_remarks/v1/remarks（全量产品备注）
```

## 2. 模块化框架

`server/core/module.ts` 定义模块契约：

```ts
interface CasdonModule {
  id: string
  migrations?: ModuleMigration[]              // { version, name, sql }[]，版本从 1 递增
  register(app, ctx): void | Promise<void>    // 注册路由；ctx = { config, database }
}
```

启动顺序（`server/app.ts`）：

1. 加载配置（`server/config.ts`）。
2. 打开 SQLite，调用 `runModuleMigrations(database, MODULES)`：校验已应用迁移的 checksum、拒绝未知版本、有 pending 时先 `VACUUM INTO` 备份到 `<dataDir>/backups/`，再逐个事务应用。
3. 注册 `@fastify/cookie`、`/healthz`、登录/退出、全局 `/api/admin/*` 会话 preHandler、`/api/admin/session` 与 `/api/admin/time`。
4. 按 `server/modules/index.ts` 汇总的清单依次调用 `module.register(app, ctx)`（casdon_link 应用的模块集中在 `server/modules/casdon_link/index.ts`）；模块注册自己的路由前缀。
5. 注册统一错误处理与静态后台：存在 `publicDir` 时 `/api/` 之外未匹配的 GET 返回 `index.html`，其余返回 404 JSON。

约束：

- 模块之间不直接互相 import；跨模块能力通过公共契约传递。
- 模块配置在 `config.modules.<id>`，由模块自己校验；路径类配置相对配置文件目录解析。
- 应用命名空间与版本前缀：`/api/admin/casdon_link/<module>/v1`、`/api/device/casdon_link/<module>/v1`；同一模块的不兼容接口用 `v2`，不修改旧版本语义。
- 管理页路由：`/` 为后台首页（无框全屏动态视觉空白页，登录后默认入口）；业务页面在 `/casdon_link/<section>`（当前 `/casdon_link/profiles`；旧 `/profiles` 重定向保留）。
- 迁移版本按模块独立计数（`module_migrations` 主键 `(module, version)`），不是全局版本链。

### 已安装模块

| 模块 | 管理端 | 设备端 | 说明 |
|---|---|---|---|
| `profiles` | `/api/admin/casdon_link/profiles/v1/*` | `GET /api/device/casdon_link/profiles/v1/latest` | 机型规则列表与交互式编辑；保存即校验、自动签名、立即生效；设备拉取最新签名包 |
| `auth-data` | `/api/admin/auth_code/auth_data/v1/*` | `POST /api/device/auth_code/auth_data/v1/{archives,snapshots}` | 供应商数据源与令牌、归档资产、主库快照、摘要与完整离线包下载；上报端 Bearer 鉴权，管理端 Cookie 鉴权 |
| `device-remarks` | `/api/admin/auth_code/device_remarks/v1/*` | `GET /api/device/auth_code/device_remarks/v1/remarks` | 全局 PID→产品备注列表的增删改查；设备端 Bearer 配置令牌全量只读拉取（含内容版本），供 MacToAuthCode 云端备注优先使用 |

## 3. profiles 模块数据流

```text
管理页：GET  /api/admin/casdon_link/profiles/v1/profiles
        → { version, keyId, updatedAt, updatedBy, items: DeviceProfile[] }
管理页：表单编辑单条机型并输入二级操作密码 → POST（新增）/ PUT :id（编辑）/ DELETE :id（删除）
服务端：
  读取内部工作副本（Draft，版本 = 已发布 max+1）
  → 在完整规则文档中替换/追加/删除该机型
  → validateProfilesDocument(工作版本) 全量校验（任何错误 → 400 + errors）
  → 内容未变化：直接返回当前状态（不产生新版本）
  → 有变化：用签名私钥生成 envelope（configVersion = 当前工作版本）
  → 事务写入 profile_releases（不可变签名包）+ 工作副本升为下一版本
  → 返回最新状态（version = 当前已发布版本）
App：  GET /api/device/casdon_link/profiles/v1/latest → 校验签名/版本/格式
      → 原子写入本地缓存；失败/断网回退到内置 profiles.json
```

没有草稿/发布/手动签名/上传步骤。`profile_drafts` 仅作为内部工作副本保存下一版本号与当前规则内容，不对外暴露。每次成功保存都会生成一个不可变版本；版本号单调递增（App 端拒绝降级）。

### 3.1 auth-data 模块数据流

```text
MacToAuthCode（常规模式）
  → 归档任务完成后按内容变化上传月度归档（gzip SQLite）      POST /archives
  → 生成主库一致快照 + 清单（archiveSet 固定引用归档版本）  POST /snapshots
Casdon 服务端
  → 数据源令牌鉴权；流式落盘；校验 tar.gz/清单/哈希/quick_check/schema/核心表/归档引用
  → 元数据写入主库 auth_data_sources / auth_data_archives / auth_data_snapshots
  → 主库与归档文件存 <dataDir>/auth-data/，按内容哈希去重
管理页
  → /auth_code/auth_data 查看数据源、最新/历史快照、摘要与校验信息
  → GET /snapshots/:id/download 动态打包 manifest.json + main.db + 清单引用的 archives/*.db
本地 MacToAuthCode（镜像模式）
  → 预览完整包：校验并暂存（旧 schema 只在副本迁移）→ 本地确认
  → 备份当前数据后，在一个事务内替换镜像库数据并替换当前归档目录 → 保留最近 30 次导入历史
```

约束：

- 归档独立上传、按内容版本变化同步；同一归档被追加时其哈希变化，旧快照仍引用旧版本。主库快照和归档清单必须来自同一同步临界区。
- 上报端不使用管理员 Cookie；未知令牌 401、停用数据源 403；令牌明文仅在创建/轮换响应返回一次。
- 快照主库/归档上传与处理走独立 `application/gzip` 流式入口（默认限额 512 MiB 压缩 / 1 GiB 解压，可由可选 `modules["auth-data"]` 配置覆盖），不受全局 2 MB JSON bodyLimit 限制。
- 管理页只展示快照清单、摘要、校验信息和完整包下载，不浏览授权码明细；明细由下载后的本地 MacToAuthCode 镜像查看。
- 数据管理页按供应商分组展示数据源（同供应商忽略大小写归到一组）；“打开快照服务”按钮位于页头右上角，地址通过 `GET /settings` 从 `modules["auth-data"].snapshotServiceUrl` 读取，未配置则隐藏，不再使用输入框或浏览器 localStorage。

### 3.2 device-remarks 模块数据流

```text
Casdon 管理端
  → /auth_code/device_remarks 维护 device_remarks（全局 PID → 产品备注）
  → GET /api/device/auth_code/device_remarks/v1/remarks 校验 Bearer 配置令牌
  → 按 PID 排序后返回全量 {version, items}；version 仅由 PID/备注内容决定
MacToAuthCode
  → 启动后先拉取一次，之后按 deviceRemarksPull.intervalMinutes 周期拉取，也可手动触发
  → 校验响应与数据（2xx、success、version、PID/备注长度与非空、重复、数量/体积上限）
  → 单事务替换 cloud_pid_remarks 并记录同步状态；失败保留旧云端数据
  → effective_pid_remarks 视图按“云端 > 本地 > 空”提供有效备注，本地表保留为兜底
```

约束：

- 设备备注是全局列表，不按供应商或数据源区分；MacToAuthCode 的本地 `pid_metadata` 不直接被云端拉取覆盖，仅在云端没有对应 PID 时作为兜底。
- `modules["device-remarks"].pullToken` 只来自配置文件，不出现在管理接口响应、页面、数据库或日志；未配置时设备端 503，缺失/错误令牌 401。
- 拉取为全量；管理端删除某 PID 后，下一次拉取响应不再包含它，Mac 会撤销该 PID 的云端覆盖。
- Mac 侧拉取的配置解析、同步状态、云端优先读取与迁移（schema v4）由 MacToAuthCode 仓库实现并维护文档；本仓库只提供上述列表与只读接口。

## 4. 目录职责

| 位置 | 职责 |
|---|---|
| `server/main.ts` | 加载配置 → `buildApp` → 监听端口（占用时上探）→ 打印访问地址 |
| `server/app.ts` | 核心装配、会话鉴权、错误/404 处理、模块加载、静态 SPA |
| `server/config.ts` | CLI/环境变量/JSON/默认值解析与校验 |
| `server/core/` | 模块契约、`AuthService`、`HttpError` |
| `server/db/` | `Database` 封装与 `runModuleMigrations` |
| `server/domain/time.ts` | UTC 存储、显示时区与时间戳 |
| `server/modules/index.ts` | 已安装模块总清单（汇总各应用分组） |
| `server/modules/casdon_link/index.ts` | casdon_link 应用的模块清单（后续修复包管理等模块在此登记） |
| `server/modules/casdon_link/profiles/` | 校验 `validation.ts`、签名 `signature.ts`、仓储 `repository.ts`、业务 `service.ts`、路由 `routes.ts`、迁移 `migrations.ts`、装配 `index.ts` |
| `server/modules/auth_code/index.ts` | 授权码应用的模块清单 |
| `server/modules/auth_code/auth_data/` | 数据管理：迁移、校验、只读 SQLite 检查、tar.gz 工具、仓储、数据源/归档/快照业务、路由与装配 |
| `server/modules/auth_code/device_remarks/` | 设备备注：迁移、PID/备注/令牌校验、仓储、增删改查与全量拉取业务、路由与装配 |
| `shared/profiles.ts` | 机型规则类型、列表状态、签名包契约与序列化函数 |
| `shared/auth-data.ts` | auth-data 类型、快照清单/包格式与限额常量 |
| `shared/device-remarks.ts` | 设备备注对象/分页/拉取响应类型、路径、长度与拉取令牌常量 |
| `web/` | Vue 3 管理后台：登录页、布局、全屏动态视觉首页 `views/HomeView.vue` + `composables/useHomeScene.ts`、`views/casdon_link/ProfilesView.vue`、`views/auth_code/AuthDataView.vue`（数据源/快照弹窗）、`views/auth_code/DeviceRemarksView.vue`（设备备注列表）与 `DeviceRemarkDialog.vue`；视图经 `web/api/*` 适配器访问后端；样式集中在 `web/styles/`（数据管理为 `pages-auth-data.css`，设备备注为 `pages-device-remarks.css`） |
| `tools/` | 密钥生成 `generate-keypair.mjs`、签名包离线验签 `verify-bundle.mjs`、独立打包 `build-standalone.mjs` |
| `tests/` | Vitest 单元/接口/迁移/签名/设计约束测试 |
| `deploy/` | 面向独立发行包的服务模板与最终用户部署指引 `DEPLOYMENT.md` |
| `.github/workflows/` | 推送 tag 时三平台构建独立发行包并发布 GitHub Release |
| `data/`、`keys/`、`config*.json` | 运行数据与签名密钥（已忽略，不入 Git） |

## 5. 扩展点与边界

- **新增模块**：新建 `server/modules/<app>/<id>/`（迁移、service、routes、index 导出 `CasdonModule`；casdon_link 的模块放 `server/modules/casdon_link/<id>/`），在对应应用清单（如 `server/modules/casdon_link/index.ts`）登记，由 `server/modules/index.ts` 汇总；如需页面，新增视图（casdon_link 栏目放 `web/views/casdon_link/`）与导航项；需配置则在 `config.example.json` 的 `modules.<id>` 增加示例。后续修复包管理应使用 `/api/admin/casdon_link/<module>/v1`、`/api/device/casdon_link/<module>/v1` 与 `/casdon_link/<section>`。
- **授权码应用**：`auth_code/auth_data` 与 `auth_code/device_remarks` 模块登记在 `server/modules/auth_code/index.ts`；页面分别为 `/auth_code/auth_data`、`/auth_code/device_remarks`，管理端 `/api/admin/auth_code/<module>/v1/*`，设备端分别为上报 `/api/device/auth_code/auth_data/v1/*` 与拉取 `/api/device/auth_code/device_remarks/v1/remarks`。快照包格式、归档引用与下载包规则见 [api.md](api.md) §5，设备备注接口见 §6；后续授权码模块沿用 `auth_code` 命名空间。
- **新增管理接口**：放在模块路由中，自动受全局会话鉴权；只加当前路径，不做未登记的兼容别名。
- **数据变化**：只能是模块迁移的新版本；不要修改已应用迁移。
- **大文件分发（如未来的修复包/OTA）**：不要让 Node 进程长期承载大流量静态下载，优先由上级反代/对象存储处理；模块接口仍可保留签名与版本校验。
