# 运维、配置、密钥与部署

> 最终用户启动/部署步骤见 [deploy/DEPLOYMENT.md](../deploy/DEPLOYMENT.md)。本文件偏重配置项语义与运维注意事项。

## 1. 运行要求与启动

- 源码构建/运行需要 Node.js ≥ 22.5（使用内置 `node:sqlite`，可能出现 ExperimentalWarning，属预期）与 Yarn 1.22；独立发行包不要求目标机器安装 Node.js 或 Yarn。
- 同一份代码有三种运行方式（入口均为 `server/main.ts`）：

```bash
# 开发：先构建前端，再以 tsx watch 启动服务端（前端改动需重新 build:web）
yarn install
yarn dev

# 源码构建运行：dist/server/main.js + dist/public；从仓库根目录执行
yarn build                      # typecheck + build:web + build:server
yarn start                      # = node --experimental-sqlite dist/server/main.js

# 独立发行包（当前操作系统）：Node SEA 单文件 + public/ + deploy/ + DEPLOYMENT.md + config.example.json
yarn package:standalone         # 输出 release/CasdonService/；脚本内部先执行 yarn build
```

- 源码运行时，默认配置、`data/`、`public/` 相对运行目录（`cwd`）；独立可执行文件（Node SEA）下，默认 `config.json`、`data/`、`public/` 均相对**程序本体所在目录**，与服务工作目录无关，适合注册为系统服务。配置文件里显式写出的相对路径仍相对配置文件所在目录。
- 独立发行包包含 `CasdonService(.exe)`、`public/`、`deploy/`、包根 `DEPLOYMENT.md` 与 `config.example.json`，不包含源码、`node_modules/`、`data/`、`keys/`、`config.json`。发版工作流在归档前校验 `release/CasdonService/DEPLOYMENT.md` 存在且不少于 1,000 字节（见 §9）。
- 独立发行包必须在目标操作系统上分别构建（CI 三平台矩阵）；不能直接在 Windows 上交叉生成 Linux/macOS 包。
- 默认监听 `0.0.0.0:8090`；端口被占用或落在 Windows 保留区间时，从请求端口开始顺序上探，并在启动日志打印最终端口与本机可访问地址。脚本不要硬编码最终端口，读取启动日志/配置。
- 本服务只提供 HTTP；域名与 TLS 由上级节点负责。部署时给出一个本地端口给 IT 映射/反代即可，例如内网 `8090`。

## 2. 配置

配置来源优先级：**命令行 > 环境变量（`CASDON_*`）> JSON 配置文件 > 内置默认值**。默认读取运行目录（`runtimeDir`）下的 `config.json`；`--config <path>` 可显式指定，显式指定但不存在/格式错误会拒绝启动。

运行目录（下称 `runtimeDir`）：源码运行时为 `cwd`；独立可执行文件（Node SEA）下为程序本体所在目录。相对路径规则：

- 未显式指定 `--config` 时读取 `<runtimeDir>/config.json`（不存在则忽略）；显式 `--config` 相对 `cwd` 解析，文件必须存在。
- `dataDir`、`publicDir` 来自配置文件时相对**配置文件所在目录**解析；来自 CLI/环境变量时相对 `cwd` 解析；
- `modules.<id>` 内的相对路径（如 `modules.profiles.privateKeyPath`）也相对配置文件所在目录解析；
- 未设置时，`dataDir` 默认为 `<runtimeDir>/data`；`publicDir` 在 SEA 下默认为 `<runtimeDir>/public`，源码运行时默认为 `<runtimeDir>/dist/public`。

示例见 [config.example.json](../config.example.json)；其中 `"publicDir": "./public"` 面向独立发行包。把示例复制到仓库根目录用于 `yarn start` 时，需把 `publicDir` 改为 `"./dist/public"`（或删除该字段，走源码默认值）。管理员密码没有可用默认值：未配置或仍是示例占位符（`replace-with-a-strong-password` 等）时拒绝启动。

### 2.1 关键配置项

| CLI | 环境变量 | 配置文件 | 说明 |
|---|---|---|---|
| `--host` | `CASDON_HOST` | `host` | 监听地址，默认 `0.0.0.0` |
| `--port` | `CASDON_PORT` | `port` | 默认 `8090` |
| `--admin-user` | `CASDON_ADMIN_USER` | `adminUser` | 默认 `admin` |
| `--admin-password` | `CASDON_ADMIN_PASSWORD` | `adminPassword` | **必填**，管理员登录密码，生产使用强密码 |
| `--operation-password` | `CASDON_OPERATION_PASSWORD` | `operationPassword` | **必填**，新增/编辑/删除机型的二级操作密码；必须与登录密码不同 |
| `--data-dir` | `CASDON_DATA_DIR` | `dataDir` | 数据/备份目录，默认 `<runtimeDir>/data` |
| `--public-dir` | `CASDON_PUBLIC_DIR` | `publicDir` | 前端静态资源；SEA 默认 `<runtimeDir>/public`，源码运行默认 `<runtimeDir>/dist/public` |
| `--app-name` | `CASDON_NAME` | `appName` | 启动日志中的系统名 |
| `--timezone` | `CASDON_TIMEZONE` | `timezone` | IANA 时区（如 `Asia/Shanghai`）；空值跟随系统；存储一律 UTC |
| `--debug`（布尔） | `CASDON_DEBUG` | `debug` | 开启 Fastify 访问日志，默认关闭 |
| `--cookie-secure`（布尔） | `CASDON_COOKIE_SECURE` | `cookieSecure` | 是否允许 `Secure`，默认 `true`；仅当请求为 HTTPS（含反代 `X-Forwarded-Proto: https`）时生效，HTTP 下自动省略 |
| — | — | `modules.profiles.privateKeyPath` | **必填**，机型规则签名私钥（PEM，RSA）路径；缺失/非法则启动失败 |
| — | — | `modules["auth-data"].maxUploadBytes` / `maxExtractedBytes` | 可选正整数；数据上报压缩请求体/解压总量上限，默认 512 MiB / 1 GiB |
| — | — | `modules["auth-data"].snapshotServiceUrl` | 可选；数据管理页右上角“打开快照服务”的链接（如 `http://127.0.0.1:8080`）。空串/未配置隐藏按钮；非空须为绝对 http/https 地址，不能含空白、用户名/密码、query 或 hash；修改后重启生效 |
| — | — | `modules["device-remarks"].pullToken` | 可选；设备备注拉取令牌。空串/未配置时禁用设备端拉取（管理页仍可用，拉取返回 503）；非空须为 24–256 个字符且不含空白，否则启动失败。与 MacToAuthCode 的 `deviceRemarksPull.token` 保持一致；修改后重启生效 |

`cookieSecure` 说明：默认 `true`。服务端只在请求确认经 HTTPS（直接 TLS 或反代传入 `X-Forwarded-Proto: https`）时给会话 Cookie 加 `Secure`；直接 HTTP 访问会自动省略 `Secure`，因此不会出现“登录成功但后续请求 401、被跳回登录页”。设为 `false` 会始终不带 `Secure`（HTTPS 下不建议）。如果 HTTPS 由反向代理终止，请让代理传递 `X-Forwarded-Proto: https`，以确保 Cookie 带 `Secure`。

`operationPassword` 说明：二级操作密码只用于机型规则的新增/编辑/删除；没有默认值、不能与 `adminPassword` 相同，缺失/占位符/与登录密码相同都会拒绝启动。它不用于登录，后台登录后修改机型时在弹窗内输入，不会被保存或记住。

## 3. 管理员与会话

- 单管理员账号，用户名/密码只来自启动配置，不存数据库，也没有改密页面；改密需修改配置并重启。
- 会话 Cookie `casdon_session`：HttpOnly、SameSite=Strict、Path=/、8 小时；签名密钥是进程级随机值，**重启服务后旧会话全部失效**（重新登录即可，属预期）。
- 二级操作密码 `operationPassword` 独立于登录密码，由服务端用恒定时间比较校验；新增、编辑、删除机型都必须携带，校验失败不改数据、不递增版本。修改该密码需改配置并重启。
- 后台登录页不提供“记住密码”；公共设备注意浏览器自动填充。

## 4. 数据与备份

- 文件：`<dataDir>/casdon-service.db` 及 `-wal`/`-shm`（WAL 是数据库的一部分，不能只复制主文件而漏 WAL）。
- 授权码数据：`<dataDir>/auth-data/snapshots/<数据源ID>/<snapshotId>.db`（主库快照）、`<dataDir>/auth-data/archives/<数据源ID>/<sha256>.db`（月度归档资产）、`<dataDir>/auth-data/tmp/`（上传临时目录，启动时清理）。这些文件包含授权码、设备绑定与操作日志，按敏感数据保护，不能放入静态目录；备份或迁移 `data/` 时必须整体包含 `auth-data/`。
- `<dataDir>/backups/`：每次有待应用迁移时自动生成 `pre-migration-<UTC时间戳>.db`（SQLite `VACUUM INTO` 一致性备份）；迁移失败会回滚对应事务并保留备份。
- 数据内容：`profile_drafts`（内部工作副本：下一版本号与当前规则内容，不对外暴露）、`profile_releases`（每次保存生效的不可变签名包与载荷）、`auth_data_sources`（数据源与令牌哈希/前缀）、`auth_data_snapshots`（快照元数据/摘要/归档清单）、`auth_data_archives`（归档资产元数据）、`device_remarks`（全局 PID→产品备注与创建/更新时间）、`module_migrations`（迁移台账）。`pullToken` 只在配置文件中，不写入数据库。
- 备份建议：发布/升级前或定期备份整个 `data/`（停服后复制最稳妥）；签名私钥另行受控备份，**不要**与可公开访问的内容放在一起。
- 恢复：先停服；用备份整体替换 `<dataDir>/casdon-service.db`（包含 `-wal`/`-shm` 一并处理，或先删除旧的 WAL/SHM）；启动后检查迁移台账；数据不要手工删除/改写。
- 规则版本本身在数据库里，迁移不会清空；新增模块/迁移必须只追加版本。

## 5. 签名密钥与自动签名

### 5.1 首次准备

机型规则与 casdon_link 修复包共用同一套 RSA 密钥（当前 `keyId=b4f58297`）：直接复用修复包签名密钥对，服务端 `keys/profiles-private.pem` 对应 casdon_link 仓库的 `keys/package-signing-private.pem`，`keys/profiles-public.pem` 对应 `keys/package-signing-public.pem`，不要另行生成第二套规则密钥。

1. 在装有 Node.js ≥ 22.5 的开发机或受控环境，在源码仓库生成密钥对（独立发行包不含 Node.js 与密钥生成脚本）：
   `node tools/generate-keypair.mjs --out-dir <安全目录>`
   仅在尚未建立统一密钥对或整体轮换时执行，生成 `profiles-private.pem`（私钥）、`profiles-public.pem`（公钥）并打印 `keyId`；如已存在修复包密钥对，直接跳过此步并复制两端密钥。
2. 把**私钥**放到服务器的受控目录（例如 `<部署目录>/keys/profiles-private.pem`），在 `config.json` 配置
   `"modules": { "profiles": { "privateKeyPath": "./keys/profiles-private.pem" } }`。
   限制该文件与目录的访问权限（仅运行服务的账号可读）；不要把 `keys/`、`*.pem` 提交到 Git。
3. 把公钥内置到 casdon_link App（统一使用 `keys/package-signing-public.pem`，构建时同步进 APK，或先用于 `tools/verify-bundle.mjs` 离线核对）；启动服务后页面“签名密钥”显示的 keyId 应与统一密钥一致（当前 `b4f58297`）。
4. `keys/`、`*.pem`、`data/`、`config*.json` 已在 `.gitignore` 中；永远不要把私钥或真实业务规则提交到仓库/放进公开共享位置。

> 安全说明：当前按需求由服务端自动签名，因此私钥保存在服务器上，服务进程或服务器被入侵即可能以该密钥签发规则。请限制文件权限、保护管理员密码、避免把 `keys/` 目录暴露给静态服务/Web 服务器，并把私钥纳入受控备份。App 端仍只信任内置公钥并在验签失败时回退缓存/内置规则。

### 5.2 维护规则（保存即生效）

1. 后台进入 `casdon_link` → “机型规则”，列表中点击“编辑”或“新增机型”。
2. 在弹窗表单中修改规则、输入二级操作密码并点击“保存并生效”。服务端校验操作密码并全量校验规则，不合法会列出错误且不保存；操作密码错误不会改动数据或版本。
3. 保存成功后服务端自动生成新版本并用私钥签名，页面版本号递增；casdon_link 下次拉取即可获得新规则。
4. 删除机型同样需要输入二级操作密码确认，保存即生效；内容未变化时不会产生新版本。

无需下载载荷、手动签名、上传签名包或填写发布备注；`tools/verify-bundle.mjs` 仅用于离线核对。

### 5.3 密钥轮换

当前服务只加载**一把**私钥，casdon_link 只内置一把统一公钥（机型规则与修复包共用，`package-signing-public.pem`）。轮换流程是：生成新密钥对 → 同步更新服务端 `keys/profiles-private.pem`、`keys/profiles-public.pem` 与 casdon_link 的修复包/规则统一公钥并发布新版 App → 再替换服务端私钥文件并重启。仅替换服务端私钥会让仍内置旧公钥的 App 拒绝新包（App 会保留旧缓存/内置规则，不会执行未验签内容）；若只更新规则公钥而不更新修复包公钥，会破坏“一套密钥”的约定。

## 6. 网络暴露与安全边界

- 上级节点负责域名与 TLS；本服务只监听 HTTP。除管理员后台外，无需鉴权的设备接口只有 `/api/device/casdon_link/profiles/v1/latest`（内容是签名包，可公开读取）与 `/healthz`；授权码数据上报端 `/api/device/auth_code/auth_data/v1/{archives,snapshots}` 使用数据源 Bearer 令牌，不需要也不接受管理员会话，必须在反向代理层开放上传统计大小与超时，并强制 HTTPS。
- 授权码设备备注拉取端 `GET /api/device/auth_code/device_remarks/v1/remarks` 使用 `modules["device-remarks"].pullToken`（配置令牌）作为 Bearer 鉴权；未配置令牌时 503，缺失/错误令牌 401，服务端只保存配置对象中的令牌并用常量时间比较摘要。令牌只在配置文件与 MacToAuthCode 的 `deviceRemarksPull.token` 中出现，不通过管理接口返回、不写入 URL/日志/数据库；经反代公网访问时同样强制 HTTPS，并只开放所需设备路由。设备备注管理端 `/api/admin/auth_code/device_remarks/v1/*` 仍使用管理员会话 Cookie。
- 数据源令牌只在创建/轮换响应的 `token` 字段返回一次，数据库只保存哈希与前缀；不要在 URL、访问日志或文档中记录明文。停用数据源或轮换令牌会立即使旧令牌失效。
- 按当前约定不做 WAF/限流/IP 白名单等额外防护，服务面向内部人员使用；仍建议只把端口交给上级节点，不要额外开放数据库文件、密钥目录或运维接口。
- 管理员密码是进入后台的唯一边界：务必使用强密码，不写入仓库；`cookieSecure` 在 HTTPS 下保持 `true`，并确保反代传递 `X-Forwarded-Proto: https`。
- 远程调用方对规则的信任来自签名与内置公钥，不来自传输层；不要在服务端增加跳过签名或未签名下发的开关。
- 日志默认只记录错误与启动信息；调试模式才会输出访问日志，开启时注意不要在公共环境长期打开。
- 上报端对上传包/归档执行大小限制、路径安全、哈希、`quick_check`、schema/核心表与归档引用校验；归档按“数据源 + sha256”去重。不要通过调大全局 2 MB JSON bodyLimit 来支持上传；大小上限使用 `modules["auth-data"]` 的两个可选字段。

## 7. 升级与故障排查

升级：

1. 停服并备份 `data/`、`keys/` 与当前 `config.json`（密钥备份受控保管）。
2. 独立发行包：解压新版本，替换程序本体、`public/`、`deploy/`、`DEPLOYMENT.md`；保留原有的 `data/`、`keys/`、`config.json`，如新示例增加配置字段则按说明补充。
3. 源码部署：更新代码（独立仓库，不修改 MacToAuthCode）；`yarn install` → `yarn build`。
4. 启动服务；启动时自动执行模块迁移（先备份再迁移，已应用迁移 checksum 校验）。查看启动日志确认无迁移错误。
5. 访问 `/healthz`、登录后台、确认规则版本与签名密钥。
6. 如需回退版本：停服、换回旧程序/代码与对应数据备份（若新增迁移已应用，旧程序可能因未知迁移版本拒绝启动，此时必须同时恢复迁移前备份）。用备份替换数据库时需一并处理旧 `-wal`/`-shm`。

常见问题：

| 现象 | 排查 |
|---|---|
| HTTP 登录后点“机型规则”又跳回登录页 | v0.3.0 及以前在 HTTP 下仍无条件下发 `Secure` Cookie，浏览器不会回传；升级到 v0.3.1+（按请求协议自动决定），或临时把旧版配置/环境变量改为 `cookieSecure: false` / `CASDON_COOKIE_SECURE=false` 并重启 |
| 启动报“缺少 modules.profiles.privateKeyPath” | 配置里未填私钥路径，或路径相对配置文件目录不存在/不是 RSA 私钥 |
| 保存/删除提示“请输入操作密码”或“操作密码错误” | 输入配置中的 `operationPassword`（不是管理员登录密码）；忘记密码需修改 `config.json`/环境变量后重启服务 |
| 保存机型报“机型规则校验未通过” | 按表单上方的错误列表修正（缺识别条件、路径非绝对、正则无捕获组、缺少模板占位符、命令为空等） |
| 保存机型报 404 | 该机型已被删除或 id 不存在；刷新列表后重试 |
| 保存后版本没有变化 | 内容与当前生效版本完全一致，服务端不产生新版本（正常） |
| `GET /latest` 返回 404“暂无机型规则发布” | 还没有保存过任何机型规则；新增并保存第一个机型后即可 |
| 设备已联网但仍是旧规则 | 旧版 casdon_link 只读内置规则，需安装带拉取/验签能力的新版本；或 App 验签失败回退缓存 |
| 验签失败/keyId 不一致 | 确认服务器私钥与 App 内置公钥成对；检查是否替换过密钥但 App 未更新 |
| 设备备注拉取接口返回 503“设备备注拉取未启用” | 在 Casdon 配置文件 `modules["device-remarks"].pullToken` 设置 24–256 字符且不含空白的随机令牌并重启；后台管理页维护列表不需要该令牌 |
| 设备备注拉取接口返回 401“拉取令牌缺失或无效” | 确认 MacToAuthCode 配置的 `deviceRemarksPull.token` 与 Casdon 的 `pullToken` 完全一致，且请求头为 `Authorization: Bearer <token>`；轮换令牌后要同步修改 Mac 配置并重启 |

## 8. 服务自启动模板

- Windows：见 [deploy/windows/install-service.ps1](../deploy/windows/install-service.ps1)。面向独立发行包：用系统自带 `sc.exe` 注册 `CasdonService.exe`，默认读取程序本体旁的 `config.json`，通过 `-AdminPassword`/`-OperationPassword` 等参数把凭据与端口写入服务启动命令行（限制主机管理员权限）。
- Linux：见 [deploy/linux/casdon-service.service](../deploy/linux/casdon-service.service) 与 [deploy/linux/casdon-service.env.example](../deploy/linux/casdon-service.env.example)。模板假设独立发行包位于 `/opt/casdon_service`、以专用账号 `casdon` 运行，`ExecStart` 直接启动 `CasdonService`，并用 `/etc/casdon-service.env` 覆盖密码等配置。

修改启动命令、环境变量或配置项时，两份模板、`config.example.json`、本文件与 `deploy/DEPLOYMENT.md` 要同步更新。

## 9. 独立发行与 GitHub Actions 打包

### 9.1 `package:standalone`（Node SEA）

`yarn package:standalone` 必须在目标操作系统执行，脚本为 `tools/build-standalone.mjs`：

构建使用 Node 22（工作流取最新 22.x；本次本地验证使用 22.20.0）。

1. 重新执行 `yarn build`（类型检查 + Vite 构建 + tsc 构建）；
2. 用 esbuild 将 `server/main.ts` 打成单个 CJS bundle（外置 `node:sqlite` 与 `node:sea`）；
3. 生成 Node SEA blob，复制当前 Node 可执行文件并用 `postject` 注入 blob，生成 `CasdonService.exe`（Windows）或 `CasdonService`（Linux/macOS，非 Windows 会设置可执行权限）；
4. 复制 `dist/public/` → `public/`、`deploy/`，并把 `config.example.json` 与 `deploy/DEPLOYMENT.md` 放到包根目录。

输出目录为 `release/CasdonService/`，包内容见 §1 的说明。`build/` 与 `release/` 已被 `.gitignore` 忽略，不提交。Windows 注入后可能提示签名损坏/缺失，这是未签名的内部发行包预期现象。

### 9.2 GitHub Actions 工作流

- 工作流：`.github/workflows/build-on-tag.yml`；触发条件为推送任意 tag（`on.push.tags: ["*"]`），权限 `contents: write`。
- 构建矩阵：`windows-2025`（`windows-x64`，zip）、`ubuntu-latest`（`linux-x64`，tar.gz）、`macos-15-intel`（`macos-x64`，tar.gz）。macOS 固定使用 Intel runner 产出 x64 包，避免 arm64 runner 排队；Apple Silicon 通过 Rosetta 2 运行。
- 每个平台执行：`yarn install --frozen-lockfile` → `yarn test` → `yarn package:standalone` → 校验 `release/CasdonService/DEPLOYMENT.md` 存在且 ≥ 1,000 字节 → 归档 → 上传 workflow artifact。资产名为 `CasdonService-<tag>-<artifact>.(zip|tar.gz)`。
- `release` job 下载三个平台的 artifact，用 `gh release create` 或 `gh release upload --clobber` 创建/更新对应 tag 的 GitHub Release 并附带全部资产。
- 标签约定：版本号唯一来源为 `package.json#version`（当前 `0.5.0`），发布时使用对应 tag（如 `v0.5.0`）。工作流本身不校验 tag 与版本号一致，发版前需人工核对；修改版本后需重新构建 Web，页脚版本号来自构建时注入的 `__APP_VERSION__`。
- 工作流只在推送 tag 时执行，普通分支提交不会自动打包或发布；需要重跑时，从该 tag 对应的 Actions 运行记录中重跑。
