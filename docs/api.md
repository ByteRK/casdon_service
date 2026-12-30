# 接口与签名包

> 当前版本 `0.5.0`，包含 `profiles` v1（casdon_link 命名空间）、`auth-data` v1 与 `device-remarks` v1（auth_code 命名空间）。

## 1. 通用约定

- 响应信封（除设备端签名包下载外）：成功 `{ "success": true, "data": ... }`；失败 `{ "success": false, "message": "...", "errors"?: string[] }`。HTTP 状态码同时反映错误类别（400 参数/校验/缺少操作密码、401 未登录、403 操作密码错误、404 不存在、500 服务器错误）。
- 管理端鉴权：`POST /api/admin/login` 成功后设置 Cookie `casdon_session`（HttpOnly、SameSite=Strict、Path=/、8 小时有效；生产默认带 Secure，HTTP 本地调试可在配置里关闭）。除登录外所有 `/api/admin/*` 需要有效 Cookie；未登录返回 401。未知管理路径：未登录 401，已登录 404 `{success:false,message:'接口不存在'}`。
- 时间：profiles 的时间戳为 UTC 文本 `YYYY-MM-DD HH:MM:SS`；auth-data 新接口使用 UTC ISO 8601（如 `2026-12-30T05:35:00.000Z`）。展示时区均由 `GET /api/admin/time` 下发，前端统一经 `web/utils/time.ts` 转换。
- 请求体：JSON 全局上限 2 MB；auth-data 的归档/快照上传使用独立的 `application/gzip` 流式入口与模块限额，不受 2 MB JSON 上限约束。
- 命名空间：casdon_link 为 `/api/admin|device/casdon_link/<module>/v1` 与页面 `/casdon_link/<section>`；授权码数据管理为 `/api/admin|device/auth_code/auth_data/v1` 与页面 `/auth_code/auth_data`。

### 1.1 核心接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | 公开。`{success:true,message:'ok'}` |
| POST | `/api/admin/login` | 请求 `{username,password}`；成功 `data:{username,permissions:['*']}` 并设置 Cookie |
| POST | `/api/admin/logout` | 清除会话 Cookie |
| GET | `/api/admin/session` | 需登录；`data:{username,permissions:['*']}` |
| GET | `/api/admin/time` | 需登录；`data:{timeZone,offsetMinutes,now}` |

## 2. 管理端 profiles 接口

前缀 `/api/admin/casdon_link/profiles/v1`，全部需要登录 Cookie。**保存即校验、自动签名、立即生效，没有草稿/发布/手动签名/上传流程。** 新增、编辑、删除还必须在请求体中携带独立的二级操作密码 `operationPassword`（与管理员登录密码不同）；缺失返回 400 `请输入操作密码`，错误返回 403 `操作密码错误`，均不写库、不产生新版本。

| 方法 | 路径 | 请求 | 说明 / 响应 `data` |
|---|---|---|---|
| GET | `/profiles` | — | `ProfilesState`：`{ version, keyId, updatedAt, updatedBy, items: DeviceProfile[] }`；`version=0` 表示尚未保存过任何规则 |
| POST | `/profiles` | `{ profile: DeviceProfile, operationPassword: string }` | 新增机型；校验操作密码与规则后自动生成新版本并签名。返回最新 `ProfilesState`。 |
| PUT | `/profiles/:id` | `{ profile: DeviceProfile, operationPassword: string }` | 编辑机型；`profile.id` 必须等于路径 `:id`（不允许修改规则 ID）；不存在 → 404。返回最新 `ProfilesState`。 |
| DELETE | `/profiles/:id` | `{ operationPassword: string }` | 删除机型；不存在 → 404。返回最新 `ProfilesState`。 |

- `GET /profiles` 的 `items` 是当前生效规则中的机型数组（按存储顺序）；`version` 是当前签名包版本；`updatedAt`/`updatedBy` 为最近一次保存生效的时间与管理员。
- 每次成功且内容有变化的写操作都会使 `version` 加一；提交与当前内容完全一致时不会产生新版本（返回当前状态）。
- 该校验失败返回 400 且 `errors` 列出全部问题，不写库、不产生新版本；重复规则 ID、修改规则 ID 都会被拒绝。
- 操作密码校验在写操作最前面：缺失 → 400 `请输入操作密码`；与配置 `operationPassword` 不一致（包括误用管理员登录密码）→ 403 `操作密码错误`；失败不会改变规则或版本。
- 管理端不再提供草稿、签名包上传、发布历史或回滚接口；旧路径（如 `/api/admin/profiles/v1/*`）不存在。

### 2.1 机型规则对象（DeviceProfile）

```ts
interface DeviceProfile {
  id: string                 // 创建后不可修改；[A-Za-z0-9_.-]{1,64}
  name: string               // 1-100 字符
  priority?: number          // 整数；多个机型同时命中时高者优先
  match: {
    all: Array<{ path: string; op?: 'EXISTS' | 'REGULAR' | 'EXECUTABLE' }>  // 非空
    none?: Array<{ path: string; op?: 'EXISTS' | 'REGULAR' | 'EXECUTABLE' }>
  }
  license?: {                // 可选；为 null 或不出现表示无授权配置
    pid: string
    networkInterface?: string
    targetPath: string
    contentTemplate: string  // 必须包含 {{pid}}、{{did}}、{{license}}
    read: { pidPattern: string; didPattern: string; licensePattern?: string }
  } | null
  quickActions?: Array<{
    title?: string
    actions: Array<{
      id: string
      label: string
      description?: string
      command?: string
      commands?: string[]
      confirm?: boolean
      danger?: boolean
      output?: boolean
      timeoutSeconds?: number
      continueOnError?: boolean
      reboot?: boolean
    }>
  }>
  // 未知字段保留并随文档下发，供未来版本兼容
}
```

校验规则（与 casdon_link `DeviceProfileParser` 对齐，服务端更严格——任何不合法字段都拒绝保存）：

- 根文档：`formatVersion === 1`、正整数 `configVersion`、`profiles` 数组。`configVersion` 由服务端维护，管理接口不接受客户端指定。
- `id`：trim 后匹配 `[A-Za-z0-9_.-]{1,64}`，全部规则唯一；`name` trim 后 1–100 字符；`priority` 整数。
- 识别条件：`match.all` 非空；每项 `path` 为绝对路径（≤512、无控制字符、不含 `..`）；`op` 仅 `EXISTS|REGULAR|EXECUTABLE`（忽略大小写）。
- 授权配置：`pid` 非空且 ≤100；`networkInterface` 符合 `[A-Za-z0-9_.:-]{1,64}`；`targetPath` 为文件绝对路径（≤512、非 `/`、不以 `/` 结尾、无控制字符、无 `..`）；`contentTemplate` ≤8192 且包含三个占位符；`read.pidPattern`/`didPattern` 必须存在，`licensePattern` 可省略或留空，正则 ≤512、合法且至少 1 个捕获组。
- 快捷操作：分组数组；每个动作 `id` 同规则 id 规则且整个规则内唯一；`label` 1–60；命令来自 `commands` 或单个 `command`，至少一条，每条 trim 后 ≤4096 且不含 NUL；布尔项若出现必须为布尔值；`timeoutSeconds` 若出现必须为整数（App 端限制到 1–600）。

## 3. 设备端接口

### GET `/api/device/casdon_link/profiles/v1/latest`

- 无需 Cookie；内容本身已签名，公开读取不构成权限提升。
- 尚无生效版本：404 `{ success:false, message:'暂无机型规则发布' }`。
- 有生效版本：200，响应体为**纯签名包 JSON**（见 §4，不是 `{success,data}` 信封）。
- 响应头：`ETag: "<payloadSha256>"`、`Cache-Control: no-cache`。
- 请求头 `If-None-Match` 与 ETag 相同（支持 `W/` 前缀与多值）或 `*` 时返回 304 无响应体。
- 版本选择：始终返回 `config_version` 最大的一条；管理端保存成功即生成并生效新版本。
- 旧路径 `/api/device/profiles/v1/latest` 已移除。

## 4. 签名包格式（casdon_link 接入契约）

```json
{
  "format": "casdonlink.profiles",
  "envelopeVersion": 1,
  "configVersion": 1,
  "keyId": "b4f58297",
  "payloadSha256": "<64 位小写十六进制>",
  "payload": "<base64>",
  "signature": "<base64>"
}
```

- `payload` 解码后的字节是规则文档 JSON 文本（UTF-8，保留空白与字段顺序）；其根包含 `formatVersion: 1`、`configVersion`（必须等于 envelope 的 `configVersion`）与 `profiles` 数组。多余的 `configVersion` 对现有 `DeviceProfileParser` 无害（未知字段被忽略）。
- `payloadSha256` = SHA-256(原始 payload 字节)，小写十六进制。
- `keyId` = 公钥 SubjectPublicKeyInfo DER 编码的 SHA-256 前 4 字节，小写十六进制（8 个字符）。
- `signature` = 服务端使用 `modules.profiles.privateKeyPath` 对应私钥对**原始 payload 字节**做的 `SHA256withRSA`（PKCS#1 v1.5）签名，base64 编码。Node：`crypto.sign('sha256', payloadBytes, privateKey)`；Android/Kotlin：`Signature.getInstance("SHA256withRSA")`。
- 校验顺序（App 必须全部通过后才解析/使用规则）：包结构/版本 → `keyId` 匹配内置公钥 → payload base64 可解码 → SHA-256 匹配 → RSA 签名验证 → 解析 payload JSON → `formatVersion` 受支持 → `configVersion` 等于包内值且高于本地已接受版本 → 再交给规则解析。
- 防降级：App 应拒绝 `configVersion <= 当前有效缓存版本` 的包；版本号由服务端单调递增。
- 缓存与回退：验签通过后原子写入本地缓存；网络失败、404、验签失败、格式不支持都保留上一份有效缓存，没有缓存则使用 APK 内置 `assets/profiles.json`。

### 4.1 离线核对（可选）

签名在服务端保存编辑时自动完成，不需要人工签名或上传。`tools/verify-bundle.mjs` 仅用于离线核对已下发/保存的签名包：

```powershell
# 把 GET /api/device/casdon_link/profiles/v1/latest 的响应保存为 bundle.json 后
node tools/verify-bundle.mjs --public-key <公钥> --bundle bundle.json
```

机型规则与 casdon_link 修复包共用同一套 RSA 密钥（当前 `keyId=b4f58297`）：服务端私钥配置到 `modules.profiles.privateKeyPath`（对应仓库 `keys/profiles-private.pem`），公钥直接使用 casdon_link 的 `keys/package-signing-public.pem`（服务端 `keys/profiles-public.pem` 与之保持一致），不要为规则单独再生成第二套密钥。`tools/generate-keypair.mjs` 仅用于首次建立或整体轮换统一密钥。

### 4.2 casdon_link 接入状态

- casdon_link 3.6.x 已接入：启动、进入设备页和设置页“检查更新”会拉取签名包，校验 `keyId`、payload 哈希与 RSA 签名，通过后原子写入本地缓存；无网络、404、验签失败或版本降级保留上一份有效缓存，无缓存回退内置 `profiles.json`。
- 机型规则与修复包共用同一套 RSA 密钥（当前 `keyId=b4f58297`），客户端使用 `package-signing-public.pem` 验签；服务端 `keys/profiles-private.pem` 与 `keys/profiles-public.pem` 应与该套密钥保持一致。不要把私钥或真实规则写入客户端仓库。
- debug 构建可用 `-PprofileBaseUrl=http://<host>:<port>` 覆盖服务地址，release 固定使用内置生产地址；规则解析继续使用 `DeviceProfileParser`。

## 5. 授权码数据管理接口（auth-data）

管理页 `/auth_code/auth_data`；管理端前缀 `/api/admin/auth_code/auth_data/v1`（全部需要管理员 Cookie）；MacToAuthCode 上报端前缀 `/api/device/auth_code/auth_data/v1`（Bearer 数据源令牌，不使用管理员会话）。模块数据与文件存放在 `<dataDir>/auth-data/`，主库只保存元数据。数据管理页右上角的“打开快照服务”入口来自可选配置 `modules["auth-data"].snapshotServiceUrl`（未配置/空串隐藏，不保存在浏览器）。

### 5.1 数据源与管理端接口

数据源对象包含：`id,supplierName,name,enabled,tokenPrefix,createdAt,lastUploadAt,snapshotCount,intervalMinutes,status,latest`。`status` 为 `ok`（正常）、`stale`（最新快照接收时间超过 `2 × uploadIntervalMinutes + 60 分钟`）、`never`（尚无快照）或 `disabled`（数据源停用，优先于其他状态）。

快照对象包含：`id,sourceId,supplierName,sourceName,snapshotId,generatedAt,receivedAt,appVersion,schemaVersion,uploadIntervalMinutes,mainBytes,sha256,archiveCount,archiveBytes,archives[],integrity,summary`；`archives[]` 项为 `file,sha256,bytes,rows`，`summary` 为 `totalCodes,availableCodes,assignedCodes,pidCount,auditCount,importBatchCount`，`integrity` 固定为 `ok`。

| 方法 | 路径 | 请求 | 说明 |
|---|---|---|---|
| GET | `/settings` | — | 返回 `{snapshotServiceUrl}`；值来自 `modules["auth-data"].snapshotServiceUrl`，未配置/空串为 `null`。配置非空时必须是绝对 http/https 地址，不允许空白、用户名/密码、query 或 hash，只保留协议、主机与路径；非法配置会让服务启动失败 |
| GET | `/sources` | — | 返回 `{items: Source[]}`，按供应商、数据源名、ID 排序 |
| POST | `/sources` | `{supplierName,name}` | 新建供应商下的数据源；同名冲突 409；返回 `{source,token}`，**token 仅此一次返回** |
| PUT | `/sources/:id` | `{supplierName?,name?,enabled?}` | 改名或启停数据源；返回 `{source}`，不含 token |
| POST | `/sources/:id/token` | — | 轮换上传令牌（旧令牌立即失效），返回 `{source,token}`，新 token 仅此一次返回 |
| GET | `/snapshots?sourceId=&page=&pageSize=` | — | 分页（默认 1/20，最大 100），按接收时间倒序；返回 `{items,total,page,pageSize}` |
| GET | `/snapshots/:id` | — | 单份快照详情；不存在 404 |
| GET | `/snapshots/:id/download` | — | 动态组装 `.tar.gz` 完整离线包（`manifest.json`、`main.db` 与清单引用的 `archives/*.db`），附件下载 |

### 5.2 上报端接口与包格式

令牌通过 `Authorization: Bearer <token>` 传递，数据库只保存 SHA-256 哈希与前缀；缺失/未知 401，数据源停用 403。

1. `POST /archives`：`Content-Type: application/gzip`，请求体为 gzip 压缩的月度归档 SQLite；请求头 `X-Macauth-Archive-Name: audit-YYYY-MM.db`、`X-Macauth-Archive-Sha256: <解压后数据库的 SHA-256>`。服务端流式落盘、解压、校验 `quick_check`、`audit_logs` 表、哈希与行数，并按“数据源 + 哈希”幂等去重（同哈希不同文件名 409）。响应 `{file,sha256,bytes,rows}`。
2. `POST /snapshots`：`Content-Type: application/gzip`，请求体为 gzip tar 包，**只含** `manifest.json` 与 `main.db`。服务端校验包路径/条目、清单、主库哈希与大小、`quick_check`、`schema_meta.schema_version` 与核心表，并确认清单中每个归档都已在本数据源上传（缺失返回 422 `{success:false,message,errors:[...]}`）。同一数据源相同 `snapshotId` 重试幂等，内容不同返回 409；成功返回 `{id,snapshotId,snapshotSha256,receivedAt}`。

快照包（上传与下载统一清单格式，`format=macauth.snapshot`、`formatVersion=1`）：

```json
{
  "format": "macauth.snapshot",
  "formatVersion": 1,
  "snapshotId": "UUID",
  "generatedAt": "2026-12-30T05:35:00.000Z",
  "appVersion": "2.3.0",
  "schemaVersion": 4,
  "uploadIntervalMinutes": 300,
  "mainDatabase": { "fileName": "main.db", "bytes": 123, "sha256": "64位小写hex" },
  "archiveSet": [
    { "file": "audit-2026-08.db", "bytes": 456, "sha256": "64位小写hex", "rows": 42 }
  ]
}
```

- 主库和归档均由 MacToAuthCode 用 `VACUUM INTO` 生成一致快照；归档单独按内容变化上传，未变化不重复传。快照清单固定引用当时的归档版本；完整下载包动态带上这些归档，Casdon 不把归档重复复制到每份快照。
- MacToAuthCode 当前主库 schema 为 v4（新增云端产品备注表与有效备注视图，用于云端备注优先）；Casdon 只校验 `schema_version` 为正整数且与清单一致，不限制上限。
- 上传大小默认限额：压缩请求体 512 MiB、解压总量 1 GiB，可通过 `config.json` 的可选 `modules["auth-data"].maxUploadBytes` / `maxExtractedBytes` 调优。超限返回 413；错误信封同通用约定。`modules["auth-data"].snapshotServiceUrl` 仅控制页面右上角快照服务入口，不参与上报鉴权。

## 6. 设备备注接口（device-remarks）

设备备注是**全局**的 PID → 产品备注列表（不按供应商或数据源区分），由 Casdon 管理端维护，MacToAuthCode 定时全量拉取并作为“云端备注”优先使用。管理页 `/auth_code/device_remarks`；管理端前缀 `/api/admin/auth_code/device_remarks/v1`（管理员 Cookie）；拉取端前缀 `/api/device/auth_code/device_remarks/v1`（Bearer 配置令牌，不使用管理员会话）。

设备备注对象包含：`id,pid,remark,createdAt,updatedAt`；时间字段为 UTC ISO 8601。`pid` 去首尾空白后非空、不超过 100 个字符，区分大小写且精确唯一；`remark` 去首尾空白后非空、不超过 200 个字符（清空备注请删除该条）。无实际变化的更新不改变 `updatedAt`。

### 6.1 管理端接口

| 方法 | 路径 | 请求 | 说明 |
|---|---|---|---|
| GET | `/remarks?search=&page=&pageSize=` | — | 分页（默认 1/20，最大 100），按 `pid` 忽略大小写排序；`search` 匹配 PID 或备注（LIKE，转义通配符）；返回 `{items,total,page,pageSize}` |
| POST | `/remarks` | `{pid,remark}` | 新增；PID 重复 409；返回 `{remark}` |
| PUT | `/remarks/:id` | `{pid?,remark?}` | 至少提供一个字段；编号非法 400、不存在 404、PID 重复 409；返回 `{remark}` |
| DELETE | `/remarks/:id` | — | 删除；不存在 404；返回 `{id}` |

### 6.2 设备端全量拉取

配置文件可选 `modules["device-remarks"].pullToken`：

- 未配置、`null` 或空白字符串时禁用拉取端（管理端仍可使用）；设备端返回 503 `{success:false,message:"设备备注拉取未启用"}`。
- 非空时必须是字符串，去首尾空白后长度 24–256，且不能包含空白字符；否则服务启动失败。令牌只从 JSON 配置文件读取，无 CLI/环境变量覆盖，也不通过管理接口返回或写入数据库。
- 请求 `GET /api/device/auth_code/device_remarks/v1/remarks`，请求头 `Authorization: Bearer <pullToken>`。缺失、格式错误或不匹配返回 401 `{success:false,message:"拉取令牌缺失或无效"}`；服务端用常量时间比较令牌摘要。

成功响应（`Cache-Control: no-store`）：

```json
{
  "success": true,
  "data": {
    "version": "64位小写sha256hex",
    "items": [
      { "pid": "P1001", "remark": "智能网关产品", "updatedAt": "2026-12-30T10:00:00.000Z" }
    ]
  }
}
```

- `items` 按 `pid` 忽略大小写升序（大小写相同再按精确 PID、数据库 ID）排列，每次返回全量列表。
- `version` 只由内容决定：对 `items.map(({pid, remark}) => [pid, remark])` 做 `JSON.stringify` 后取 UTF-8 SHA-256 十六进制。任何 PID/备注的增删改都会改变 `version`；`updatedAt` 不参与版本。
- 删除一条设备备注后，下一次拉取不再包含该 PID；MacToAuthCode 据此撤销云端覆盖并回退到本地备注或空。
- MacToAuthCode 当前客户端限制单次拉取响应不超过 2 MiB、最多 5000 条备注；超过时其本次拉取失败并保留上一次云端数据，管理列表应保持在这些限制内。
- MacToAuthCode 的拉取配置、定时器、云端优先合并规则与状态接口见 MacToAuthCode 仓库的接口/运维文档；跨仓库约定是：`deviceRemarksPull.url` 指向本节的设备端前缀（去掉尾部 `/`，路径以 `/api/device/auth_code/device_remarks/v1` 结尾），`token` 与本节 `pullToken` 相同，`intervalMinutes` 默认 30。
