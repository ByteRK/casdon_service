# Casdon 服务台部署指引

本文件随独立发行包一起分发（位于程序本体同目录），面向直接使用发行包的管理员/运维人员，不要求安装 Node.js。源码开发、接口、数据与测试说明见仓库 `docs/`；需要从源码运行时看第 6 节。

## 1. 发行包里有什么

```text
CasdonService.exe（Windows）或 CasdonService（Linux / macOS）   程序本体
public/                管理后台静态页面（必须与程序本体保持相对位置）
deploy/                服务安装示例（Windows 服务脚本、Linux systemd 模板）
DEPLOYMENT.md          本部署指引
config.example.json    配置示例（复制为 config.json 后按需修改）
```

首次启动会在数据目录自动创建 `data/`（数据库、迁移前备份目录；配置了数据管理后会生成 `data/auth-data/` 存放快照与归档文件）。发行包按操作系统/架构分别构建；请下载与目标机器匹配的版本（Windows x64 / Linux x64 / macOS x64）。macOS x64 包可在 Apple Silicon 上通过 Rosetta 2 运行；没有对应平台/架构时需在目标系统按仓库文档重新打包。

独立可执行文件下，未显式指定 `--config` 时读取程序本体旁的 `config.json`；`dataDir`、`publicDir` 以及配置文件中模块的相对路径（如签名私钥）都以**配置文件所在目录**为基准解析，与启动时的工作目录无关。

## 2. 运行要求

- 操作系统：Windows 10/11 或 Windows Server、主流 Linux 发行版、macOS（Intel x64；Apple Silicon 使用 Rosetta 2）；具体以发行包构建平台为准。
- 架构：与发行包标注一致（Windows x64 / Linux x64 / macOS x64）。
- 网络：管理后台、管理接口与设备接口共用同一个 HTTP 端口（默认 `8090`），默认监听 `0.0.0.0`；请只把实际端口开放给上级节点或受控网络。
- 目录权限：运行账号对程序所在目录下的 `data/`（或配置指定的数据目录）可写，对签名私钥可读；不要把私钥放进 `public/`。
- 本程序仅提供 HTTP，不含 HTTPS，设计用于可信局域网。需要跨网访问时，应在上级节点/反向代理层终止 TLS 并限制来源。

## 3. 准备签名私钥

服务端保存机型规则时自动签名，因此必须准备 RSA 私钥；机型规则与 casdon_link 修复包共用同一套 RSA 密钥（当前 `keyId=b4f58297`）：服务端 `keys/profiles-private.pem` 直接使用 casdon_link 仓库的 `keys/package-signing-private.pem`，`keys/profiles-public.pem` 与 `keys/package-signing-public.pem` 保持一致，不要另生成第二套规则密钥。

独立发行包不包含 Node.js 与密钥生成脚本。首次部署时，请在装有 Node.js ≥ 22.5 的开发机或受控环境，在源码仓库执行：

```powershell
node tools/generate-keypair.mjs --out-dir <本地密钥目录>
```

- `profiles-private.pem`：**签名私钥**。复制到服务器的 `<部署目录>/keys/profiles-private.pem`，并限制为仅运行服务的账号可读（Linux 可执行 `chmod 600`）。不要提交到 Git，不要暴露给静态服务或交给无关人员，并纳入受控备份。
- `profiles-public.pem`：**公钥**。与 casdon_link `keys/package-signing-public.pem` 相同（修复包与机型规则共用），也用于 `tools/verify-bundle.mjs` 离线核对；不需要放进服务器的 `public/` 目录。
- 命令会打印 `keyId`（8 位十六进制），应与后台页面显示的“签名密钥”一致。

如果已有成对密钥（通常直接复用修复包密钥对），跳过生成。轮换密钥时，先同步更新服务端密钥与 casdon_link 的统一公钥并发布新版 App，再替换服务端私钥文件并重启；只换服务端密钥会让仍内置旧公钥的 App 拒绝新包。

## 4. 配置

在发行包目录把 `config.example.json` 复制为 `config.json`，至少修改 `adminPassword`、`operationPassword` 与 `modules.profiles.privateKeyPath`：

```json
{
  "appName": "Casdon 服务台",
  "host": "0.0.0.0",
  "port": 8090,
  "adminUser": "admin",
  "adminPassword": "替换为足够强的管理员登录密码",
  "operationPassword": "替换为独立的二级操作密码",
  "dataDir": "./data",
  "publicDir": "./public",
  "cookieSecure": true,
  "debug": false,
  "timezone": "Asia/Shanghai",
  "modules": {
    "profiles": {
      "privateKeyPath": "./keys/profiles-private.pem"
    },
    "auth-data": {
      "snapshotServiceUrl": "",
      "maxUploadBytes": 536870912,
      "maxExtractedBytes": 1073741824
    },
    "device-remarks": {
      "pullToken": ""
    }
  }
}
```

说明：

- `adminPassword`（管理员登录密码）与 `operationPassword`（新增/编辑/删除机型时输入的二级操作密码）都必须改成真实强密码且两者不能相同；为空、仍是示例占位符或两者相同时服务会拒绝启动。管理员账号/密码没有后台改密入口，修改后重启生效。
- 发行包请保留 `"publicDir": "./public"`，并保持 `public/` 与程序本体同级。如果通过 `--config` 把配置放到其他目录，配置中的所有相对路径仍以该配置文件所在目录为基准。
- 配置优先级：**命令行参数 > `CASDON_*` 环境变量 > JSON 配置文件 > 内置默认值**。
- `cookieSecure` 默认 `true`：只有请求经 HTTPS（或反代传递 `X-Forwarded-Proto: https`）时，会话 Cookie 才带 `Secure`；直接通过 HTTP 访问时会自动省略 `Secure`，不需要为登录改配置。如果 HTTPS 由反向代理终止，请让代理传递 `X-Forwarded-Proto: https` 以保留 `Secure`；设为 `false` 会始终不带 `Secure`（HTTPS 下不建议）。
- 时区只影响展示；数据库存 UTC。默认端口 `8090`；被占用会自动向后寻找可用端口并在启动日志打印最终地址，请把日志中的最终端口交给 IT。
- 常用环境变量：`CASDON_HOST`、`CASDON_PORT`、`CASDON_ADMIN_USER`、`CASDON_ADMIN_PASSWORD`、`CASDON_OPERATION_PASSWORD`、`CASDON_DATA_DIR`、`CASDON_PUBLIC_DIR`、`CASDON_COOKIE_SECURE`、`CASDON_TIMEZONE`、`CASDON_DEBUG`、`CASDON_NAME`。
- `modules["auth-data"]` 为可选配置，用于调整 MacToAuthCode 快照/归档上传的压缩与解压大小上限（默认 512 MiB / 1 GiB）；不配置也能使用数据管理页。数据源与上传令牌在后台“授权码 → 数据管理 → 数据源”创建或轮换，不需要写入配置文件。
- `modules["auth-data"].snapshotServiceUrl` 是数据管理页右上角“打开快照服务”的地址，例如 `"http://127.0.0.1:8080"` 或经反代后的 HTTPS 地址；空串/不配置时隐藏该按钮。非空必须是绝对 http/https 地址，不能包含空白、用户名密码、query 或 hash；修改后重启服务。
- `modules["device-remarks"].pullToken` 是设备备注的拉取令牌：不配置或留空时后台“授权码 → 设备备注”仍可维护列表，但 MacToAuthCode 拉取接口返回 503；配置后必须是 24–256 个字符且不含空白的随机字符串（推荐用 `openssl rand -base64 32` 或密码管理器生成），并重启服务。把同一个令牌填入 MacToAuthCode 的 `deviceRemarksPull.token`，拉取地址指向 `https://<本服务地址>/api/device/auth_code/device_remarks/v1`；令牌只放在配置文件和请求头 `Authorization: Bearer` 中，不要写入 URL、工单或截图。
- 若 MacToAuthCode 经公网访问本服务，反代只开放 `/api/device/auth_code/auth_data/v1/*` 上传路由与 `/api/device/auth_code/device_remarks/v1/remarks` 拉取路由，允许足够的请求体大小/超时并强制 HTTPS；上传令牌与设备备注拉取令牌只通过 `Authorization: Bearer` 传递，不放进 URL。管理后台与下载接口仍使用管理员会话 Cookie。

## 5. 启动与验证

Windows（PowerShell，在发行包目录执行）：

```powershell
.\CasdonService.exe
```

Linux / macOS（在发行包目录执行）：

```bash
chmod +x ./CasdonService
./CasdonService
```

- 可用 `--config <路径>` 指定其他配置文件，或用 `--host`、`--port`、`--admin-password`、`--operation-password` 等覆盖配置；完整参数见仓库 `docs/operations.md`。
- 启动成功会打印可访问地址。验证步骤：
  1. `GET http://127.0.0.1:<实际端口>/healthz` 返回 `{"success":true,"message":"ok"}`。
  2. 浏览器打开管理后台并登录，左侧 `casdon_link` 分组下应出现“机型规则”。
  3. 页面“签名密钥”应与生成密钥时打印的 `keyId` 一致。
  4. 新增或编辑机型并保存后，设备端 `GET /api/device/casdon_link/profiles/v1/latest` 才存在生效版本；尚未保存过任何机型时返回 404 属正常。
  5. 左侧“授权码”分组下应出现“数据管理”和“设备备注”；首次使用点击“数据源”创建供应商/数据源，保存一次性上传令牌并配置到 MacToAuthCode。
  6. 配置 `modules["device-remarks"].pullToken` 并重启后，`GET /api/device/auth_code/device_remarks/v1/remarks` 带 `Authorization: Bearer <pullToken>` 应返回 `{success:true,data:{version,items}}`；不带或带错令牌返回 401，未配置令牌时返回 503。
- 当前已安装的 casdon_link 版本仍只读取内置规则，需要发布包含拉取/验签能力的 Android 版本后，在线规则才会在设备上生效。

## 6. 从源码运行（不使用发行包）

需要 Node.js ≥ 22.5 与 Yarn 1.22：

```powershell
yarn install
yarn build
Copy-Item config.example.json config.json
# 编辑 config.json：把 publicDir 改为 "./dist/public"（或删除该字段），填写真实密码与私钥路径
yarn start
```

- `yarn start` 等价于 `node --experimental-sqlite dist/server/main.js`，从仓库根目录执行；`yarn dev` 会先构建前端再以 tsx watch 启动。
- `config.example.json` 的 `"publicDir": "./public"` 面向独立发行包；源码运行必须改为 `"./dist/public"` 或删除后使用默认值。源码模式下默认配置、`data/` 与 `dist/public/` 相对运行目录解析；配置文件中显式写出的相对路径仍相对配置文件所在目录。
- 在目标操作系统上执行 `yarn package:standalone` 可生成 `release/CasdonService/` 独立发行包；该命令会重建 `dist/`，Linux/macOS 不能直接在 Windows 上交叉打包。打包与 GitHub Actions 说明见仓库 `docs/operations.md`。

## 7. 配置自启动服务

### Windows

在发行包中，以管理员身份运行 `deploy\windows\install-service.ps1`：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\install-service.ps1 `
  -Port 8090 -AdminUser admin `
  -AdminPassword "<管理员登录强密码>" -OperationPassword "<独立的二级操作强密码>" `
  -TimeZone Asia/Shanghai
```

- 脚本会用 `sc.exe` 创建自动启动服务 `CasdonService`，并默认使用程序本体旁的 `config.json`（可用 `-ConfigPath` 指定）；启动参数会覆盖配置文件中的端口与密码。`config.json` 仍需包含正确的 `publicDir` 与 `modules.profiles.privateKeyPath`。
- 脚本会把密码写入服务启动命令行；请限制主机管理员权限，不要共享服务配置。
- 若服务未启动或立即退出，检查 `sc.exe query CasdonService`、Windows 事件查看器与服务 `binPath` 路径；发行包请整体保留在同一目录，不要只移动 `.exe`。
- 卸载：管理员 PowerShell 执行 `sc.exe stop CasdonService; sc.exe delete CasdonService`。

### Linux（systemd）

`deploy/linux/` 提供 `casdon-service.service` 与 `casdon-service.env.example`，模板假设发行包安装在 `/opt/casdon_service` 并使用专用账号 `casdon`：

1. 将发行包内容放到 `/opt/casdon_service`，保留 `CasdonService` 的可执行权限；把 `config.json`、`keys/profiles-private.pem` 放在该目录下并设置好配置。
2. 创建运行账号并设置目录权限（账号已存在时跳过第一行）：
   ```bash
   sudo useradd --system --home-dir /opt/casdon_service --shell /usr/sbin/nologin casdon
   sudo chown -R casdon:casdon /opt/casdon_service
   sudo chmod 600 /opt/casdon_service/config.json /opt/casdon_service/keys/profiles-private.pem
   ```
3. 复制环境文件示例并填写真实的两个密码（未填示例占位符会拒绝启动），限制权限为仅 root 可读：
   ```bash
   sudo cp deploy/linux/casdon-service.env.example /etc/casdon-service.env
   sudo nano /etc/casdon-service.env
   sudo chmod 600 /etc/casdon-service.env
   ```
   环境变量优先级高于 `config.json`；未在环境文件中设置的 `CASDON_*` 项沿用配置文件。`CASDON_COOKIE_SECURE` 默认在示例中注释掉，如需强制关闭/开启 Secure 再取消注释。
4. 安装并启动服务：
   ```bash
   sudo cp deploy/linux/casdon-service.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now casdon-service
   sudo systemctl status casdon-service
   sudo journalctl -u casdon-service -f
   ```
5. 模板的 `ExecStart` 为 `/opt/casdon_service/CasdonService --config /opt/casdon_service/config.json --host 0.0.0.0 --port 8090`，`ReadWritePaths` 仅包含 `/opt/casdon_service/data`。如修改了安装目录、端口或数据目录，请同步修改 service 文件后重新 `daemon-reload`。

> 模板仅为起点；不同发行版的用户/权限策略不同，请按实际环境调整。

## 8. 维护机型规则

1. 登录后台，进入 `casdon_link` → “机型规则”。列表显示当前所有机型的名称、规则 ID、优先级、授权 PID、识别条件与快捷操作数量。
2. 点击“新增机型”填写新规则，或点击“编辑”修改某条规则：
   - 基本信息：规则 ID（创建后不可修改）、机型名称、优先级；
   - 识别条件：全部满足/排除条件（设备绝对路径 + EXISTS/REGULAR/EXECUTABLE）；
   - 授权配置：PID、网卡、授权文件路径、内容模板（必须含 `{{pid}}`、`{{did}}`、`{{license}}`）与读取正则；
   - 快捷操作：分组/动作、命令（每行一条）、确认/危险/输出/失败继续/重启等选项。
3. 在表单底部输入**二级操作密码**（`operationPassword`，不是管理员登录密码），点击“保存并生效”。服务端会先校验操作密码；若发现字段不合法，会在弹窗中列出错误且不保存；保存成功后自动生成新版本并签名，列表与版本号立即更新。
4. 删除机型需在确认弹窗中再次确认并输入二级操作密码；删除保存后立即生效。
5. casdon_link 通过 `GET <服务地址>/api/device/casdon_link/profiles/v1/latest` 获取最新签名包；App 验签失败或离线时回退上一份有效缓存/内置规则。

## 9. 数据、备份与升级

- 运行数据：`<dataDir>/casdon-service.db` 及同目录 `-wal`、`-shm`；自动迁移前备份在 `<dataDir>/backups/`；授权码数据管理的快照/归档文件位于 `<dataDir>/auth-data/`。
- 备份：停服后复制整个 `data/` 最稳妥（务必包含 `auth-data/`）；同时备份 `keys/` 与 `config.json`。**不要**只复制主 `.db` 文件而漏掉 WAL。`auth-data/` 内是供应商授权码与操作日志等敏感数据，备份文件按同等保密等级保管。
- 签名私钥另行受控备份；服务器上只有私钥（供服务自动签名），公钥用于 App/离线核对。私钥目录不要放进静态资源目录。
- 独立发行包升级步骤：
  1. 停止服务。
  2. 备份 `data/`、`keys/` 与 `config.json`。
  3. 解压新版本，替换程序本体与 `public/`、`deploy/`、`DEPLOYMENT.md`；**保留** `data/`、`keys/` 与 `config.json`。如果新版本配置示例增加字段，按说明补充。
  4. 启动服务；启动时自动执行模块迁移（先备份再迁移，已有迁移应用前的备份在 `<dataDir>/backups/`）。查看启动日志确认无迁移错误。
  5. 访问 `/healthz`、登录后台、核对机型规则版本与签名密钥。
- 回退：先停服，换回旧程序本体与 `public/` 并恢复对应的 `data/` 备份。替换数据库时一并处理旧的 `-wal`/`-shm`；若恢复前的版本已经执行了不兼容的新迁移，必须使用迁移前备份。恢复前务必确认服务已停止。
- 源码部署的升级同样是备份 → 更新代码 → `yarn install && yarn build` → 重启服务；仓库还提供 `docs/operations.md` 中的备份/恢复注意事项。

## 10. 常见问题

| 现象 | 处理 |
|---|---|
| 打开页面 404 / 白屏 | 确认 `public/` 与程序本体同级、`config.json` 中 `publicDir` 为 `"./public"`；源码运行时则为 `"./dist/public"`。确认访问的是启动日志中的最终端口 |
| 启动提示管理员密码未配置/为示例值 | 修改 `config.json` 的 `adminPassword`，或设置 `CASDON_ADMIN_PASSWORD` / `--admin-password` |
| 启动提示操作密码未配置/为示例值/与登录密码相同 | 在 `config.json` 设置独立的 `operationPassword`，或设置 `CASDON_OPERATION_PASSWORD` / `--operation-password`，必须与管理员登录密码不同 |
| 启动提示缺少 `modules.profiles.privateKeyPath` | 把私钥放到 `keys/` 并确认路径相对 `config.json` 存在、为 RSA 私钥、运行账号可读 |
| HTTP 登录后点“机型规则”又跳回登录页 | 旧版 v0.3.0 在 HTTP 下仍无条件下发 `Secure` Cookie，浏览器不会回传；升级到 v0.3.1+，或临时在旧版 `config.json` 设置 `"cookieSecure": false`（或环境变量 `CASDON_COOKIE_SECURE=false`）并重启 |
| 保存/删除提示“请输入操作密码”或“操作密码错误” | 输入 `operationPassword`（不是管理员登录密码）；忘记时修改配置/环境变量并重启服务 |
| 保存时提示校验未通过 | 按弹窗错误列表修正（识别条件不能为空、路径必须绝对、正则至少一个捕获组、模板占位符、快捷操作至少有命令等） |
| 保存后版本号没变 | 内容与当前生效版本完全一致，不会产生新版本（正常） |
| `/latest` 返回 404 | 尚未保存过任何机型规则；在后台新增并保存第一个机型后即可 |
| 现场仍是旧规则 | 旧版 App 只读内置规则；需要发布新版 casdon_link；也可能是 App 验签失败回退缓存 |
| 验签失败 / keyId 不一致 | 确认服务端私钥与 App 内置公钥成对；若轮换过密钥，需更新 App |
| 端口不是 8090 | 查看启动日志中最终端口；占用时会自动上探，交给 IT 的应为实际端口 |
| 服务无法启动 | 检查服务配置中的程序路径、`config.json` 与私钥路径；Linux 看 `journalctl -u casdon-service`，Windows 看事件查看器 |

## 11. 安全提示

- 服务面向内部使用，未启用 WAF/限流等额外防护；请通过上级节点的 HTTPS 域名访问，并保管好管理员密码。
- 规则包含会在设备上执行的快捷命令。服务端私钥用于自动签名，务必限制 `keys/` 目录与私钥文件权限、不要把私钥提交到仓库或放进公开共享位置；任何情况下都不要提供“跳过签名/未签名下发”的开关。
- 更新 `data/`、`keys/`、`config.json` 与备份文件时遵守最小权限；恢复备份前先停服并确认目标路径。
