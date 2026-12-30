# 开发与验证

- 命令：`yarn install`、`yarn dev`（build:web + tsx watch）、`yarn build`（typecheck + Vite + tsc）、`yarn start`、`yarn package:standalone`、`yarn typecheck`、`yarn test`。
- 测试基线：9 文件 / 58 用例（见 [docs/development.md](../docs/development.md) 表格）。测试使用临时 keypair/SQLite/目录与合成数据，绝不使用真实 `data/`；不要用放宽断言的方式“修复”失败。auth-data 测试覆盖原始 gzip 流式上传、tar 路径安全、大小限额、归档去重、缺失归档 422、完整离线包下载、设置接口/地址配置校验与内存/临时文件清理。
- 独立打包/部署改动后：`yarn package:standalone` 必须在当前目标系统成功，检查 `release/CasdonService/` 内有 `CasdonService(.exe)`、`public/`、`deploy/`、`config.example.json` 与根目录 `DEPLOYMENT.md`（≥1,000 字节）；用临时目录复制发行包并通过可执行文件完成 `/healthz` 与静态页冒烟，不要触碰真实 `data/` 与 `keys/`。
- 本地源码运行配置：`config.example.json` 的 `publicDir` 面向独立包（`./public`），复制给源码运行时要改成 `./dist/public` 或删除。
- 端到端冒烟（交互式编辑、自动签名）：生成 keypair → 配 config（`cookieSecure` 可保留默认 true（HTTP 自动省略 Secure）或设 false；设置 `adminPassword` 与独立的 `operationPassword`；`modules.profiles.privateKeyPath` 指向私钥）→ 登录 → `GET /api/admin/casdon_link/profiles/v1/profiles` → POST/PUT/DELETE 单条机型（请求体携带正确的 `operationPassword`）→ 每次变化后 `version` 递增并校验 `GET /api/device/casdon_link/profiles/v1/latest`（ETag/304、`tools/verify-bundle.mjs` 验签）。正式路径为 `yarn build` + `node --experimental-sqlite dist/server/main.js --config ...`。
- 浏览器冒烟：HTTP 登录后必须确认 `/api/admin/login` 的 `Set-Cookie` 不含 `Secure`（`cookieSecure: true` 时也如此），且登录后访问 `/casdon_link/profiles` 不会被踢回登录页；登录后默认进入 `/`，检查全屏动态首页无可见控件、无卡片画框、导航“首页”激活，并连续取帧确认 Canvas 几何线条/光圈确实在动（本机 Chrome 可能上报 `prefers-reduced-motion: reduce`，该模式下仍应缓慢流动）；再访问 `/casdon_link/profiles`，检查列表、编辑弹窗（规则 ID 只读、字段回填）、保存后版本递增、删除确认、刷新深链正常。登录前的 `/api/admin/session` 401 是预期探测。
- 新增模块/迁移：见 [docs/development.md](../docs/development.md) §3/§4；与 [architecture.md](architecture.md)、[backend-data.md](backend-data.md) 的边界保持一致。
- 易错点：
  - 应用路径统一带应用命名空间：casdon_link 为 `/casdon_link/` 与 `/api/{admin,device}/casdon_link/<module>/v1`；授权码数据管理为 `/auth_code/auth_data` 与 `/api/{admin,device}/auth_code/auth_data/v1`。旧 `/profiles` 只做前端重定向，旧 `/api/*/profiles/*` 接口不再存在。
  - 不要新增绕过 `ProfilesService` 自动签名/版本校验的写入口；内容未变化不产生新版本；编辑不允许改 id。
  - 新增/编辑/删除机型必须校验二级操作密码（`authorizeOperation`）：缺失 400、错误 403，失败不得改数据或版本；编辑器/删除弹窗各有一个密码输入（不持久化、不写入浏览器存储）。
  - 服务端私钥必须可读且为 RSA，配置项名是 `privateKeyPath`（不是 publicKeyPath）；缺失时 buildApp 启动失败（测试有覆盖）。
  - SQLite 的 `-wal`/`-shm` 属于数据库；备份/复制时不能只拿主文件。
  - Vite 临时文件走 `.tmp/vite`（vite.config.ts 已设置），避免 Windows 权限问题。
