# 运维、配置、密钥与部署

> 最终用户启动/部署步骤见 [deploy/DEPLOYMENT.md](../deploy/DEPLOYMENT.md)。本文件偏重配置项语义与运维注意事项。

## 1. 运行要求与启动

- Node.js ≥ 22.5（使用内置 `node:sqlite`，可能出现 ExperimentalWarning，属预期）；Yarn 1.22。
- 构建：`yarn install` → `yarn build`（类型检查 + Vite 构建 `dist/public` + tsc 构建 `dist/server`）。
- 启动：`yarn start`，等价于 `node --experimental-sqlite dist/server/main.js`；开发可用 `yarn dev`（先构建前端，再以 tsx watch 启动服务端）。
- 默认监听 `0.0.0.0:8090`；端口被占用或落在 Windows 保留区间时，从请求端口开始顺序上探，并在启动日志打印最终端口与本机可访问地址。脚本不要硬编码最终端口，读取启动日志/配置。
- 本服务只提供 HTTP；域名与 TLS 由上级节点负责。部署时给出一个本地端口给 IT 映射/反代即可，例如内网 `8090`。

## 2. 配置

配置来源优先级：**命令行 > 环境变量（`CASDON_*`）> JSON 配置文件 > 内置默认值**。默认读取运行目录下的 `config.json`；`--config <path>` 可显式指定，显式指定但不存在/格式错误会拒绝启动。

配置文件中相对路径规则：

- `dataDir`、`publicDir` 相对**配置文件所在目录**解析；
- `modules.<id>` 内的相对路径（如 `modules.profiles.privateKeyPath`）也相对配置文件所在目录；
- 未在文件里设置时，`dataDir` 默认 `./data`、`publicDir` 默认 `./dist/public`，均相对运行目录。

示例见 [config.example.json](../config.example.json)。管理员密码没有可用默认值：未配置或仍是示例占位符（`replace-with-a-strong-password` 等）时拒绝启动。

### 2.1 关键配置项

| CLI | 环境变量 | 配置文件 | 说明 |
|---|---|---|---|
| `--host` | `CASDON_HOST` | `host` | 监听地址，默认 `0.0.0.0` |
| `--port` | `CASDON_PORT` | `port` | 默认 `8090` |
| `--admin-user` | `CASDON_ADMIN_USER` | `adminUser` | 默认 `admin` |
| `--admin-password` | `CASDON_ADMIN_PASSWORD` | `adminPassword` | **必填**，管理员登录密码，生产使用强密码 |
| `--operation-password` | `CASDON_OPERATION_PASSWORD` | `operationPassword` | **必填**，新增/编辑/删除机型的二级操作密码；必须与登录密码不同 |
| `--data-dir` | `CASDON_DATA_DIR` | `dataDir` | 数据/备份目录，默认 `./data` |
| `--public-dir` | `CASDON_PUBLIC_DIR` | `publicDir` | 前端静态资源，默认 `./dist/public` |
| `--app-name` | `CASDON_NAME` | `appName` | 启动日志中的系统名 |
| `--timezone` | `CASDON_TIMEZONE` | `timezone` | IANA 时区（如 `Asia/Shanghai`）；空值跟随系统；存储一律 UTC |
| `--debug`（布尔） | `CASDON_DEBUG` | `debug` | 开启 Fastify 访问日志，默认关闭 |
| `--cookie-secure`（布尔） | `CASDON_COOKIE_SECURE` | `cookieSecure` | 会话 Cookie 是否带 `Secure`，默认 `true` |
| — | — | `modules.profiles.privateKeyPath` | **必填**，机型规则签名私钥（PEM，RSA）路径；缺失/非法则启动失败 |

`cookieSecure` 说明：经上级 HTTPS 域名访问时保持 `true`；如果直接通过内网 HTTP 打开后台（例如本地联调、没有反代的内部使用），必须设为 `false`，否则浏览器不会回传会话 Cookie，登录会看起来“无效”。测试环境使用 `false`。

`operationPassword` 说明：二级操作密码只用于机型规则的新增/编辑/删除；没有默认值、不能与 `adminPassword` 相同，缺失/占位符/与登录密码相同都会拒绝启动。它不用于登录，后台登录后修改机型时在弹窗内输入，不会被保存或记住。

## 3. 管理员与会话

- 单管理员账号，用户名/密码只来自启动配置，不存数据库，也没有改密页面；改密需修改配置并重启。
- 会话 Cookie `casdon_session`：HttpOnly、SameSite=Strict、Path=/、8 小时；签名密钥是进程级随机值，**重启服务后旧会话全部失效**（重新登录即可，属预期）。
- 二级操作密码 `operationPassword` 独立于登录密码，由服务端用恒定时间比较校验；新增、编辑、删除机型都必须携带，校验失败不改数据、不递增版本。修改该密码需改配置并重启。
- 后台登录页不提供“记住密码”；公共设备注意浏览器自动填充。

## 4. 数据与备份

- 文件：`<dataDir>/casdon-service.db` 及 `-wal`/`-shm`（WAL 是数据库的一部分，不能只复制主文件而漏 WAL）。
- `<dataDir>/backups/`：每次有待应用迁移时自动生成 `pre-migration-<UTC时间戳>.db`（SQLite `VACUUM INTO` 一致性备份）；迁移失败会回滚对应事务并保留备份。
- 数据内容：`profile_drafts`（内部工作副本：下一版本号与当前规则内容，不对外暴露）、`profile_releases`（每次保存生效的不可变签名包与载荷）、`module_migrations`（迁移台账）。
- 备份建议：发布/升级前或定期备份整个 `data/`（停服后复制最稳妥）；签名私钥另行受控备份，**不要**与可公开访问的内容放在一起。
- 恢复：先停服；用备份整体替换 `<dataDir>/casdon-service.db`（包含 `-wal`/`-shm` 一并处理，或先删除旧的 WAL/SHM）；启动后检查迁移台账；数据不要手工删除/改写。
- 规则版本本身在数据库里，迁移不会清空；新增模块/迁移必须只追加版本。

## 5. 签名密钥与自动签名

### 5.1 首次准备

1. 生成密钥对（可在部署机或受控环境执行）：
   `node tools/generate-keypair.mjs --out-dir <安全目录>`
   生成 `profiles-private.pem`（私钥）、`profiles-public.pem`（公钥），打印 `keyId`。
2. 把**私钥**放到服务器的受控目录（例如 `<部署目录>/keys/profiles-private.pem`），在 `config.json` 配置
   `"modules": { "profiles": { "privateKeyPath": "./keys/profiles-private.pem" } }`。
   限制该文件与目录的访问权限（仅运行服务的账号可读）；不要把 `keys/`、`*.pem` 提交到 Git。
3. 把公钥内置到 casdon_link App（或先用于 `tools/verify-bundle.mjs` 离线核对）；启动服务后页面“签名密钥”显示的 keyId 应与生成时一致。
4. `keys/`、`*.pem`、`data/`、`config*.json` 已在 `.gitignore` 中；永远不要把私钥或真实业务规则提交到仓库/放进公开共享位置。

> 安全说明：当前按需求由服务端自动签名，因此私钥保存在服务器上，服务进程或服务器被入侵即可能以该密钥签发规则。请限制文件权限、保护管理员密码、避免把 `keys/` 目录暴露给静态服务/Web 服务器，并把私钥纳入受控备份。App 端仍只信任内置公钥并在验签失败时回退缓存/内置规则。

### 5.2 维护规则（保存即生效）

1. 后台进入 `casdon_link` → “机型规则”，列表中点击“编辑”或“新增机型”。
2. 在弹窗表单中修改规则、输入二级操作密码并点击“保存并生效”。服务端校验操作密码并全量校验规则，不合法会列出错误且不保存；操作密码错误不会改动数据或版本。
3. 保存成功后服务端自动生成新版本并用私钥签名，页面版本号递增；casdon_link 下次拉取即可获得新规则。
4. 删除机型同样需要输入二级操作密码确认，保存即生效；内容未变化时不会产生新版本。

无需下载载荷、手动签名、上传签名包或填写发布备注；`tools/verify-bundle.mjs` 仅用于离线核对。

### 5.3 密钥轮换

当前服务只加载**一把**私钥；casdon_link 需要内置对应公钥（或后续支持多公钥/按 keyId 选择）。因此轮换流程是：生成新密钥对 → 先发布支持新公钥的 App 版本 → 再替换服务端私钥文件并重启。仅替换服务端私钥会让仍内置旧公钥的 App 拒绝新包（App 会保留旧缓存/内置规则，不会执行未验签内容）。

## 6. 网络暴露与安全边界

- 上级节点负责域名与 TLS；本服务只监听 HTTP。除管理员后台外，公开设备接口只有 `/api/device/casdon_link/profiles/v1/latest`（内容是签名包，可公开读取）。
- 按当前约定不做 WAF/限流/IP 白名单等额外防护，服务面向内部人员使用；仍建议只把端口交给上级节点，不要额外开放数据库文件、密钥目录或运维接口。
- 管理员密码是进入后台的唯一边界：务必使用强密码，不写入仓库；`cookieSecure` 在 HTTPS 下保持 `true`。
- 远程调用方对规则的信任来自签名与内置公钥，不来自传输层；不要在服务端增加跳过签名或未签名下发的开关。
- 日志默认只记录错误与启动信息；调试模式才会输出访问日志，开启时注意不要在公共环境长期打开。

## 7. 升级与故障排查

升级：

1. 备份 `data/`、`keys/` 与当前 `config.json`（密钥备份受控保管）。
2. 更新代码（独立仓库，不修改 MacToAuthCode）；`yarn install` → `yarn build`。
3. 重启服务；启动时自动执行模块迁移（先备份再迁移，已应用迁移 checksum 校验）。查看启动日志确认无迁移错误。
4. 访问 `/healthz`、登录后台、确认规则版本。
5. 如需回退版本：停服、恢复旧代码与对应数据备份（迁移只增表，通常可直接用旧数据；若新增迁移已应用，旧程序可能因未知迁移版本拒绝启动，此时必须同时恢复迁移前备份）。

常见问题：

| 现象 | 排查 |
|---|---|
| 本地 HTTP 登录后马上又要求登录 | `cookieSecure` 为 true 而未经 HTTPS；本地 HTTP 设为 false |
| 启动报“缺少 modules.profiles.privateKeyPath” | 配置里未填私钥路径，或路径相对配置文件目录不存在/不是 RSA 私钥 |
| 保存/删除提示“请输入操作密码”或“操作密码错误” | 输入配置中的 `operationPassword`（不是管理员登录密码）；忘记密码需修改 `config.json`/环境变量后重启服务 |
| 保存机型报“机型规则校验未通过” | 按表单上方的错误列表修正（缺识别条件、路径非绝对、正则无捕获组、缺少模板占位符、命令为空等） |
| 保存机型报 404 | 该机型已被删除或 id 不存在；刷新列表后重试 |
| 保存后版本没有变化 | 内容与当前生效版本完全一致，服务端不产生新版本（正常） |
| `GET /latest` 返回 404“暂无机型规则发布” | 还没有保存过任何机型规则；新增并保存第一个机型后即可 |
| 设备已联网但仍是旧规则 | 旧版 casdon_link 只读内置规则，需安装带拉取/验签能力的新版本；或 App 验签失败回退缓存 |
| 验签失败/keyId 不一致 | 确认服务器私钥与 App 内置公钥成对；检查是否替换过密钥但 App 未更新 |

## 8. 服务自启动模板

- Windows：见 [deploy/windows/install-service.ps1](../deploy/windows/install-service.ps1)（使用系统自带 `sc.exe` 创建自启动服务）。
- Linux：见 [deploy/linux/casdon-service.service](../deploy/linux/casdon-service.service) 与 [deploy/linux/casdon-service.env.example](../deploy/linux/casdon-service.env.example)。

修改启动命令、环境变量或配置项时，两份模板、`config.example.json`、本文件与 `deploy/DEPLOYMENT.md` 要同步更新。
