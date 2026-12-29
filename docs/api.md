# 接口与签名包

> 当前版本 `0.3.1`，模块 `profiles` v1，统一位于 casdon_link 应用命名空间下。

## 1. 通用约定

- 响应信封（除设备端签名包下载外）：成功 `{ "success": true, "data": ... }`；失败 `{ "success": false, "message": "...", "errors"?: string[] }`。HTTP 状态码同时反映错误类别（400 参数/校验/缺少操作密码、401 未登录、403 操作密码错误、404 不存在、500 服务器错误）。
- 管理端鉴权：`POST /api/admin/login` 成功后设置 Cookie `casdon_session`（HttpOnly、SameSite=Strict、Path=/、8 小时有效；生产默认带 Secure，HTTP 本地调试可在配置里关闭）。除登录外所有 `/api/admin/*` 需要有效 Cookie；未登录返回 401。未知管理路径：未登录 401，已登录 404 `{success:false,message:'接口不存在'}`。
- 时间：数据库与 API 的时间戳为 UTC 文本 `YYYY-MM-DD HH:MM:SS`；展示时区由 `GET /api/admin/time` 下发（前端统一经 `web/utils/time.ts` 转换）。
- 请求体：JSON；全局上限 2 MB。
- 命名空间：管理端 `/api/admin/casdon_link/<module>/v1`；设备端 `/api/device/casdon_link/<module>/v1`。管理页路由 `/casdon_link/<section>`。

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
  "keyId": "12743116",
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

`tools/generate-keypair.mjs` 用于生成密钥对；私钥配置到服务端 `modules.profiles.privateKeyPath`，公钥内置到 casdon_link 用于验签。

### 4.2 casdon_link 接入状态

- 客户端接入尚未实现（截至服务 `0.2.0`）。需要在 casdon_link 内新增配置服务地址、签名包验签、缓存/回退与设置页检查入口；当前版本（3.5.0）仍只读取内置 `profiles.json`。
- 建议把服务地址做成 release 内置的稳定 HTTPS 域名（debug 可覆盖），不要把私钥或真实规则写入客户端仓库。
- App 侧现有 `PackageCrypto` 已验证 `SHA256withRSA` 与 keyId 规则，可直接复用该思路；规则解析继续使用 `DeviceProfileParser`。
