# 后端、数据、迁移与接口规则

完整说明见 [docs/api.md](../docs/api.md)、[docs/architecture.md](../docs/architecture.md)。

## 数据库与迁移

- `server/db/database.ts`：`node:sqlite`，WAL + foreign_keys + busy_timeout；默认 `data/casdon-service.db`。
- `server/db/migrations.ts`：`module_migrations(module, version, name, checksum, applied_at)`；checksum = SHA-256(`module:version:name:sql`)。
- 已应用迁移不可改；未知/超前版本拒绝启动；pending 时先 `VACUUM INTO` 到 `<dataDir>/backups/pre-migration-*.db`，每个迁移独立事务，失败回滚并抛出可读错误。
- profiles 迁移 v1：`profile_drafts`（单行 id=1：config_version、document_json、updated_at、updated_by）与 `profile_releases`（config_version 唯一、envelope_json、payload_json、payload_sha256、key_id、note、profile_count、created_at、created_by）。新变化追加 v2+。
- `profile_drafts` 在新流程中只是**内部工作副本**：保存下一版本号与当前规则内容（`config_version` = 已发布 max+1），不对外暴露；`profile_releases` 保存每次保存生效的不可变签名包。
- auth-data 迁移 v1：`auth_data_sources`（供应商/数据源名、启用状态、令牌哈希与前缀、时间）、`auth_data_archives`（数据源、归档文件名、sha256、字节、行数；`(source_id,sha256)` 唯一）、`auth_data_snapshots`（数据源、snapshot_id、主库 sha256/大小、生成/接收时间、应用/schema 版本、上报周期、manifest/archiveSet/summary JSON；`(source_id,snapshot_id)` 唯一）。快照主库与归档文件存 `<dataDir>/auth-data/`，不入主库。
- device-remarks 迁移 v1：`device_remarks`（`id` 自增、`pid` 精确唯一、`remark` 非空、`created_at`/`updated_at` UTC ISO 8601），索引 `(pid COLLATE NOCASE, pid)`。备注是**全局**列表，不关联供应商/数据源，也不引用 MacToAuthCode 数据库。

## profiles 不变量（保存即生效）

- 工作副本：`ensureWorkingDraft` 无行时从最新 release 派生（版本+1）或初始空文档（v1）；对外 `GET /profiles` 返回 `state()`：`{version: 最新 release 版本或 0, keyId, updatedAt: latest.created_at 或 draft.updated_at, updatedBy, items: 工作副本中的 profiles}`。
- 写操作（`createProfile`/`updateProfile`/`deleteProfile`）经 `mutate`：读取工作副本 → 在完整 profiles 数组上做变更 → `validateProfilesDocument(..., draft.configVersion)` 全量校验（任何错误 400 + errors，不写库）→ 若规范化 JSON 与工作副本完全相同，直接返回当前状态（不递增版本）。
- 二级操作密码（`config.operationPassword`）：每个写操作在进入 `mutate` 前调用 `authorizeOperation`：非字符串/空 → 400 `请输入操作密码`；与配置不一致（含误用管理员登录密码）→ 403 `操作密码错误`；校验失败不读改数据、不递增版本。`verifyOperationPassword` 使用恒定时间比较，不回退校验 `adminPassword`，没有默认值，配置要求与 `adminPassword` 不同。
- 有变化时 `commit`：要求 `draft.configVersion === maxReleaseVersion()+1`；`signProfilesBundleWithKey(payloadBytes, draft.configVersion, 服务端私钥)` 生成 envelope；事务内写入 `profile_releases`（note 空）并把工作副本升为 `configVersion+1`（内容相同、版本号+1）；随后返回最新状态。没有手动发布/上传/离线签名步骤。
- `updateProfile` 先查目标是否存在（不存在 404），再要求请求 `profile.id.trim() === :id`（否则 400 “不能修改机型规则的 id”）；`deleteProfile` 不存在 404。
- 设备端始终返回最大版本签名包；ETag = `"payloadSha256"`，`Cache-Control: no-cache`，支持 If-None-Match/304。无生效版本 → 404 `{success:false,message:'暂无机型规则发布'}`。
- 签名包 JSON 字段固定：`format='casdonlink.profiles'`、`envelopeVersion=1`、`configVersion`、`keyId`（公钥 SPKI DER SHA-256 前 4 字节 hex）、`payloadSha256`、`payload`（base64）、`signature`（RSA-SHA256 over 原始 payload 字节，base64）。签名覆盖原始 payload 字节，不覆盖 envelope 其他字段；payload 根含 `formatVersion`、`configVersion`（与 envelope 一致）与 `profiles`。

## API 约定

- 成功 `{success:true,data}`；失败 `{success:false,message,errors?}`；`HttpError(statusCode,message,errors?)` 由全局错误处理转换。
- 状态码：400 校验/参数/修改 id/缺少字段；401 未登录；404 不存在/未知接口；500 内部错误。
- 写接口请求体：POST/PUT `/profiles` 为 `{ profile, operationPassword }`；DELETE `/profiles/:id` 为 `{ operationPassword }`；缺失密码 400，错误密码 403，均不产生新版本。
- 管理端路径：`/api/admin/casdon_link/profiles/v1/profiles`（GET/POST）与 `/profiles/:id`（PUT/DELETE），全部受全局会话 preHandler 保护。没有旧 `/api/admin/profiles/v1/*` 或 draft/release 路由。
- 未知 `/api/admin/*`：未登录 401，已登录 404。不要加旧别名/兼容回退。
- 设备端：`GET /api/device/casdon_link/profiles/v1/latest`（原 `/api/device/profiles/v1/latest` 已移除）。
- 修改签名包/设备接口 = 修改 App 契约，必须同步 `shared/profiles.ts`、`docs/api.md`、`tools/*`、测试，并考虑 `envelopeVersion`/`formatVersion` 扩展。

## auth-data 模块

- 模块 id `auth-data`，路由前缀见 [architecture.md](architecture.md)。管理端接口使用现有 `/api/admin/*` 会话 hook；上报端独立 Bearer 令牌鉴权（仅存 SHA-256 哈希，明文只在创建/轮换响应返回一次；未知 401、停用源 403）。
- 上报为原始 gzip 流：`POST /archives` 上传单个月度归档，`POST /snapshots` 上传只含 `manifest.json` + `main.db` 的 tar.gz。服务端流式落盘并校验大小、tar 路径安全、清单、哈希、`quick_check`、核心表/字段、`schema_meta` 与清单一致；快照引用的每个归档必须已在本数据源存在（缺失 422，同哈希重名 409）。同一 `(source_id,snapshot_id)` 重试幂等，内容不同 409。
- 快照摘要含授权码总数/可用/已分配/PID 数、主库审计条数与导入批次数；旧库没有 `import_batches` 时为 0。数据源状态：停用优先、无快照 `never`、超过 `2 × uploadIntervalMinutes + 60 分钟` 为 `stale`，否则 `ok`。
- 下载接口动态生成完整 tar.gz（清单 + 主库 + 清单引用的归档），必须通过管理端会话鉴权；下载临时文件用后清理，不能把 `<dataDir>/auth-data/` 放入静态目录。缺少/被篡改的资产不返回半截文件（409/500 JSON）。
- 默认上传限额 512 MiB（压缩）/1 GiB（解压），可由 `modules["auth-data"].maxUploadBytes`、`maxExtractedBytes` 调整（正整数）；不要通过提高全局 2 MB JSON bodyLimit 来支持上传。
- `GET /api/admin/auth_code/auth_data/v1/settings` 返回 `{snapshotServiceUrl}`（仅管理端会话可访问）；值来自 `modules["auth-data"].snapshotServiceUrl`，未配置/空串返回 `null`。非空时必须是绝对 http/https 地址，不允许空白、用户名/密码、query 或 hash，只保留协议、主机与路径；配置非法时启动失败。页面不保存地址到浏览器，也不直接调用该服务。
- 归档独立、按内容变化上传；快照清单固定引用归档版本。测试覆盖见 `tests/auth-data-api.test.ts`（17 项）；数据源与令牌、幂等、缺失归档 422、完整包下载、限额、旧快照摘要等都必须保持。

## device-remarks 模块

- 模块 id `device-remarks`，目录 `server/modules/auth_code/device_remarks/`；管理端 `/api/admin/auth_code/device_remarks/v1/*`（全局 `/api/admin/*` 会话 hook 保护），设备端 `GET /api/device/auth_code/device_remarks/v1/remarks`（配置令牌 Bearer）。共享契约 `shared/device-remarks.ts`。
- 管理端：`GET /remarks?search=&page=&pageSize=`（默认 1/20、最大 100，按 `pid COLLATE NOCASE ASC, pid ASC, id ASC` 排序，`search` 对 PID/备注 LIKE 并转义 `% _ \`）、`POST /remarks`、`PUT /remarks/:id`、`DELETE /remarks/:id`。PID 去空白、非空、≤100、区分大小写精确唯一（重复 409）；备注去空白、非空、≤200（空备注通过删除表达）；无变化 PUT 不刷新 `updated_at`。错误 400/404/409，成功信封同通用约定。
- 拉取端：`modules["device-remarks"].pullToken` 未配置/空白时返回 503（管理端仍可用）；非空必须是 24–256 字符且不含空白，否则启动失败。缺失/格式错误/不匹配的 Bearer 令牌返回 401；只用常量时间比较 SHA-256 摘要，令牌不写日志/响应/数据库。响应 `Cache-Control: no-store`，`data = {version, items:[{pid,remark,updatedAt}]}`；`version` 为 `JSON.stringify(items.map(({pid,remark}) => [pid,remark]))` 的 UTF-8 SHA-256 hex，只随内容变化。每次返回全量；删除后下一次拉取不再包含该 PID。
- 拉取是只读、无分页、无 ETag/增量；MacToAuthCode 每次全量替换自己的云端表。管理页不展示/配置令牌，令牌只在 Casdon `config.json` 与 Mac 配置中。
- 测试覆盖见 `tests/device-remarks-api.test.ts`（5 项：管理端 401/CRUD/校验/排序/搜索/分页、PID 重复 409、拉取 Bearer/503、版本算法/删除/空列表、令牌配置解析与非法配置启动失败）和 `tests/device-remarks-design.test.ts`（6 项：导航/路由、适配器、页面/弹窗/分页、样式约束）。`pullToken` 非法启动失败、401/503、PID 精确唯一、版本只随内容变化等边界不能放宽。

## 测试

`yarn test`：11 文件 / 69 用例；改迁移 → `tests/migrations.test.ts`；改校验/签名/API/操作密码 → `tests/profiles-validation.test.ts`、`tests/profiles-signature.test.ts`、`tests/profiles-api.test.ts`、`tests/config.test.ts`、`tests/auth.test.ts`；改 auth-data → `tests/auth-data-api.test.ts` 与 `tests/auth-data-design.test.ts`；改 device-remarks → `tests/device-remarks-api.test.ts` 与 `tests/device-remarks-design.test.ts`。测试只使用临时目录、合成数据库与示例规则，不使用/不写入真实 `data/`。
