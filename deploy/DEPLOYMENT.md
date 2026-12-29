# Casdon 服务台部署指引

本指引面向把 `casdon_service` 部署到本地服务器并交给上级节点（域名/SSL/端口映射）的管理员。当前内置后台首页 `/`（动态视觉空白页）与 casdon_link 的机型规则管理（后台路径 `/casdon_link/profiles`）。

## 1. 运行要求

- Node.js ≥ 22.5（使用内置 `node:sqlite`，启动时出现 ExperimentalWarning 属正常）。
- Yarn 1.x（与 `package.json` 的 `packageManager` 一致）。
- 一个可写的运行目录（下面以 `D:\HelloWorld\Ai\casdon_service` 或 `/opt/casdon_service` 为例）。
- 本服务只监听 HTTP；HTTPS 证书、公网域名由上级节点处理。只需要把本服务端口（默认 `8090`）提供给 IT 做映射/反代。

## 2. 安装与构建

把代码放到运行目录后执行：

```powershell
yarn install
yarn build
```

构建产物：`dist/server/`（服务端）与 `dist/public/`（管理后台静态资源）。后续只需更新代码后重新 `yarn install`、`yarn build` 并重启服务。

## 3. 准备签名密钥

服务端保存编辑时自动签名，因此需要配置签名私钥；casdon_link 内置对应公钥用于验签。

```powershell
node tools/generate-keypair.mjs --out-dir <密钥目录>
```

输出：

- `profiles-private.pem`：**签名私钥**。放到服务器的 `keys/` 目录（仅运行服务的账号可读），并配置到 `config.json` 的 `modules.profiles.privateKeyPath`。不要提交到 Git，不要暴露给静态服务或 Web 服务器，并纳入受控备份。
- `profiles-public.pem`：**公钥**。用于内置到 casdon_link，或 `tools/verify-bundle.mjs` 离线核对。
- 命令会打印 `keyId`（8 位十六进制），应与后台页面显示的“签名密钥”一致。

如果目录里已有密钥文件，工具默认拒绝覆盖；谨慎使用 `--force`。轮换密钥时先发布内置新公钥的 App，再替换服务端私钥。

## 4. 配置

在运行目录把 `config.example.json` 复制为 `config.json`（已被 `.gitignore` 忽略），至少修改：

```json
{
  "host": "0.0.0.0",
  "port": 8090,
  "adminUser": "admin",
  "adminPassword": "替换为足够强的密码",
  "operationPassword": "替换为独立的二级操作密码",
  "dataDir": "./data",
  "publicDir": "./dist/public",
  "cookieSecure": true,
  "timezone": "Asia/Shanghai",
  "modules": {
    "profiles": {
      "privateKeyPath": "./keys/profiles-private.pem"
    }
  }
}
```

说明：

- `adminPassword`（管理员登录密码）与 `operationPassword`（二级操作密码，新增/编辑/删除机型时输入）都必须修改为真实强密码且两者不能相同；为空、仍是示例占位符或两者相同时服务会拒绝启动。管理员账号/密码没有后台改密入口，修改后重启生效。
- 配置中的相对路径（含 `modules.profiles.privateKeyPath`）相对 `config.json` 所在目录解析。
- 通过上级 HTTPS 域名访问后台时保持 `cookieSecure: true`；如果现场直接通过内网 HTTP 访问后台（无 HTTPS），必须改为 `false`，否则登录 Cookie 不会被浏览器回传。
- 时区只影响展示；数据库存 UTC。
- 默认端口 `8090`；如被占用会自动向后寻找可用端口并在启动日志打印最终地址，请把最终端口交给 IT。也可以配置文件中固定端口。

## 5. 启动与验证

前台启动（排查用）：

```powershell
yarn start
```

等价于 `node --experimental-sqlite dist/server/main.js`。启动日志会打印可访问地址。验证：

1. `GET http://127.0.0.1:8090/healthz` 返回 `{"success":true,"message":"ok"}`。
2. 浏览器打开管理后台，登录。
3. 左侧 `casdon_link` 分组下出现“机型规则”；页面“签名密钥”应与生成密钥时打印的 `keyId` 一致。
4. 点击“新增机型”或对已有列表项点击“编辑”，按表单维护配置后点击“保存并生效”；保存成功即自动生成新版本并签名，无需下载载荷或上传签名包。

## 6. 配置自启动服务

### Windows

以管理员身份运行：

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

脚本用 `node.exe` 的绝对路径创建名为 `CasdonService` 的自动启动服务（默认从运行目录读取 `config.json`）。服务运行目录可能是 `C:\Windows\System32`，因此请确保 `config.json` 中显式设置了 `dataDir`、`publicDir` 以及 `modules.profiles.privateKeyPath`（示例配置已如此）。卸载可在管理员 PowerShell 中执行 `sc.exe stop CasdonService; sc.exe delete CasdonService`。

### Linux

按实际路径修改 `deploy/linux/casdon-service.service` 与 `casdon-service.env.example`：

```bash
sudo cp deploy/linux/casdon-service.service /etc/systemd/system/
sudo cp deploy/linux/casdon-service.env.example /etc/casdon-service.env   # 填管理员密码等
sudo systemctl daemon-reload
sudo systemctl enable --now casdon-service
```

## 7. 维护机型规则

1. 登录后台，进入 `casdon_link` → “机型规则”。列表显示当前所有机型的名称、规则 ID、优先级、授权 PID、识别条件与快捷操作数量。
2. 点击“新增机型”填写新规则，或点击“编辑”修改某条规则：
   - 基本信息：规则 ID（创建后不可修改）、机型名称、优先级；
   - 识别条件：全部满足/排除条件（设备绝对路径 + EXISTS/REGULAR/EXECUTABLE）；
   - 授权配置：PID、网卡、授权文件路径、内容模板（必须含 `{{pid}}`、`{{did}}`、`{{license}}`）与读取正则；
   - 快捷操作：分组/动作、命令（每行一条）、确认/危险/输出/失败继续/重启等选项。
3. 在表单底部输入**二级操作密码**（`operationPassword`，不是管理员登录密码），点击“保存并生效”。服务端会先校验操作密码；若发现字段不合法，会在弹窗中列出错误且不保存；保存成功后自动生成新版本并签名，列表与版本号立即更新。
4. 删除机型需在确认弹窗中再次确认并输入二级操作密码；删除保存后立即生效。
5. casdon_link 通过 `GET <服务地址>/api/device/casdon_link/profiles/v1/latest` 获取最新签名包（当前已安装的 App 版本尚未支持拉取，需要发布带验签/缓存能力的新版 App 后生效）；App 验签失败或离线时回退上一份有效缓存/内置规则。

## 8. 数据与备份

- 运行数据：`<dataDir>/casdon-service.db` 及同目录 `-wal`、`-shm`；自动迁移前备份在 `<dataDir>/backups/`。
- 备份：停服后复制整个 `data/` 最稳妥；或先备份再执行升级。**不要**只复制主 `.db` 文件而漏掉 WAL。
- 签名私钥另行受控备份；服务器上只有私钥（供服务自动签名）与可公开给 App 的公钥。私钥目录不要放进静态资源目录。
- 升级：备份 `data/`、`keys/` 与 `config.json` → 更新代码 → `yarn install && yarn build` → 重启服务。启动日志出现迁移失败会中止启动；按日志恢复备份处理。

## 9. 常见问题

| 现象 | 处理 |
|---|---|
| 启动提示管理员密码未配置/为示例值 | 修改 `config.json` 的 `adminPassword`，或设置 `CASDON_ADMIN_PASSWORD` |
| 启动提示操作密码未配置/为示例值/与登录密码相同 | 在 `config.json` 设置独立的 `operationPassword`（或设置 `CASDON_OPERATION_PASSWORD` / `--operation-password`），必须与管理员登录密码不同 |
| 启动提示缺少 `modules.profiles.privateKeyPath` | 把私钥放到 `keys\` 并确认路径相对 `config.json` 存在、为 RSA 私钥、服务账号可读 |
| 本地 HTTP 登录后立刻失效 | `cookieSecure` 改为 `false`（HTTP 无 TLS 时不回传 Secure Cookie） |
| 保存/删除提示“请输入操作密码”或“操作密码错误” | 输入 `operationPassword`（不是管理员登录密码）；忘记时修改配置并重启服务 |
| 保存时提示校验未通过 | 按弹窗错误列表修正（识别条件不能为空、路径必须绝对、正则至少一个捕获组、模板占位符、快捷操作至少有命令等） |
| 保存后版本号没变 | 内容与当前生效版本完全一致，不会产生新版本（正常） |
| `/latest` 返回 404 | 尚未保存过任何机型规则；在后台新增并保存第一个机型后即可 |
| 现场仍是旧规则 | 旧版 App 只读内置规则；需要发布新版 casdon_link；也可能是 App 验签失败回退缓存 |
| 验签失败 / keyId 不一致 | 确认服务端私钥与 App 内置公钥成对；若轮换过密钥，需更新 App |
| 端口不是 8090 | 查看启动日志中最终端口；占用时会自动上探，交给 IT 的应为实际端口 |

## 10. 安全提示

- 服务面向内部使用，未启用 WAF/限流等额外防护；请通过上级节点的 HTTPS 域名访问，并保管好管理员密码。
- 规则包含会在设备上执行的快捷命令。服务端私钥用于自动签名，务必限制 `keys/` 目录与私钥文件权限、不要把私钥提交到仓库或放进公开共享位置；任何情况下都不要提供“跳过签名/未签名下发”的开关。
