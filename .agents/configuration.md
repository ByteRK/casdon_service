# 配置、密钥与运维

完整说明见 [docs/operations.md](../docs/operations.md) 与 [deploy/DEPLOYMENT.md](../deploy/DEPLOYMENT.md)。

- 优先级：CLI > `CASDON_*` 环境变量 > JSON 配置文件 > 默认值；默认读取运行目录（`runtimeDir`：源码为 cwd，SEA 为程序本体目录）下的 `config.json`，`--config <path>` 可指定；显式指定的文件不存在/JSON 非法会拒绝启动。模块内相对路径相对配置文件目录。
- 必填：`adminPassword`（管理员登录密码）、独立的 `operationPassword`（二级操作密码，新增/编辑/删除机型时校验；与登录密码相同会拒绝启动）、`modules.profiles.privateKeyPath`（RSA 私钥，缺失/非法则启动失败）；任一缺失或为示例占位符都会拒绝启动。
- 关键项：`host`（默认 0.0.0.0）、`port`（默认 8090，占用/保留时上探）、`dataDir`、`publicDir`（默认：源码 `runtimeDir/dist/public`；SEA `runtimeDir/public`）、`cookieSecure`（默认 true；仅 HTTPS 请求或反代 `X-Forwarded-Proto: https` 时给 Cookie 加 Secure，HTTP 下自动省略；设 false 强制关闭）、`timezone`、`debug`。
- 环境变量：`CASDON_HOST/PORT/ADMIN_USER/ADMIN_PASSWORD/OPERATION_PASSWORD/DATA_DIR/PUBLIC_DIR/NAME/TIMEZONE/DEBUG/COOKIE_SECURE`；对应 CLI 为 `--operation-password`，文件键为 `operationPassword`。
- 服务端持有签名私钥并自动签名；`keys/`、`*.pem`、`data/`、`config*.json` 已忽略。私钥文件权限仅运行账号可读，不要暴露给静态服务/Web 服务器，不要提交。公钥内置到 App。
- auth-data 无需必填配置；可选 `modules["auth-data"].maxUploadBytes` / `maxExtractedBytes`（正整数，默认 512 MiB / 1 GiB）限制上报压缩体与解压总量。可选 `modules["auth-data"].snapshotServiceUrl` 为数据管理页右上角“打开快照服务”的地址：空值/未配置隐藏按钮；非空必须是绝对 http/https、无空白/query/hash/用户名密码的地址（仅保留协议+主机+路径），修改后重启。上传文件在 `<dataDir>/auth-data/{archives,snapshots,tmp}/`，备份 `data/` 时必须一并覆盖；这些快照/归档包含授权码与操作日志，按敏感数据保护，不要放入静态目录。上报路由位于 `/api/device/auth_code/auth_data/v1/*`，由数据源 Bearer 令牌保护；若经公网反代，必须使用 HTTPS 并只暴露所需路由。
- device-remarks 无需必填配置；可选 `modules["device-remarks"].pullToken` 为设备备注拉取令牌：空值/未配置时管理页仍可用、设备端拉取返回 503；非空必须是 24–256 字符且不含空白的字符串，否则启动失败，修改后重启。令牌只存在配置对象中，不写数据库/日志/响应，管理页不展示；设备端 `GET /api/device/auth_code/device_remarks/v1/remarks` 用 Bearer 常量时间比较鉴权，缺失/错误 401。MacToAuthCode 的 `deviceRemarksPull.token` 必须与它一致；若经公网反代，强制 HTTPS 并只暴露所需路由。
- 密钥轮换：先生成新密钥并发布内置新公钥的 App，再替换服务端私钥文件并重启（当前单公钥）。
- 运行方式：源码 `yarn install` → `yarn build` → `yarn start`；独立发行包 `yarn package:standalone` → `release/CasdonService/`（Node SEA 单文件 + `public/` + `deploy/` + `DEPLOYMENT.md` + `config.example.json`）。独立包必须在目标操作系统构建，不要求目标机安装 Node/Yarn。
- SEA 路径：`loadConfig` 通过 `node:sea` 的 `isSea()` 判断；SEA 下未指定 `--config` 时读取程序本体旁的 `config.json`，默认 `dataDir`、`publicDir` 为程序本体旁的 `data/`、`public/`，与 `cwd` 无关；源码模式仍相对 `cwd`。配置文件里显式写出的相对路径仍相对配置文件所在目录。
- `config.example.json` 的 `"publicDir": "./public"` 面向独立发行包；源码运行复制为 `config.json` 时必须改成 `"./dist/public"` 或删除该字段。
- 部署模板：`deploy/windows/install-service.ps1` 注册 `CasdonService.exe` 并默认读取程序旁 `config.json`，密码由参数写入服务命令行；`deploy/linux/casdon-service.service` 直接启动 `/opt/casdon_service/CasdonService`，使用专用账号 `casdon` 与 `/etc/casdon-service.env`。环境文件里的 `CASDON_*` 覆盖 `config.json`，示例占位密码会导致启动失败。
- 升级先停服并备份 `data/`、`keys/` 与 `config.json`；独立包替换程序本体、`public/`、`deploy/`、`DEPLOYMENT.md`，保留数据/密钥/配置；启动自动迁移（先备份再迁移）。
- 打包/发版：tag 触发 `.github/workflows/build-on-tag.yml`，三平台（Windows x64 / Linux x64 / macOS x64）构建并发布 `CasdonService-<tag>-<artifact>.(zip|tar.gz)` 资产；详见 [git-release.md](git-release.md) 与 [docs/operations.md](../docs/operations.md) §9。
- 模板与配置项变更需同步：`config.example.json`、`deploy/DEPLOYMENT.md`、两份服务模板、`docs/operations.md`、本文件。
