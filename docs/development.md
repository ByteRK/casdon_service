# 开发指南

## 1. 环境与命令

```powershell
cd D:\HelloWorld\Ai\casdon_service
yarn install
yarn dev            # 构建前端后以 tsx watch 启动服务端（需要先准备 config.json 与私钥）
yarn build          # typecheck + build:web + build:server
yarn start          # 运行 dist/server/main.js
yarn package:standalone  # 构建当前系统的独立发行包 → release/CasdonService/
yarn typecheck
yarn test
```

- 配置：本地开发可复制 `config.example.json` 为 `config.json`（已忽略），把 `publicDir` 从 `"./public"` 改为 `"./dist/public"`（或删除该字段），设置 `adminPassword`、独立的 `operationPassword`（均不能用示例占位符且两者必须不同）、`modules.profiles.privateKeyPath` 指向本地私钥；用 `yarn sign:keygen --out-dir keys` 生成测试密钥（`keys/` 已忽略）。`cookieSecure` 可保留默认 `true`（本地 HTTP 会自动省略 Secure），也可显式设 `false`。不要把真实规则/私钥提交。
- 独立打包：`yarn package:standalone` 只构建当前系统，要求目标系统可执行 Node SEA 注入；Linux/macOS 包必须在对应系统或 GitHub Actions 矩阵中构建。打包、发行资产与三平台工作流见 [operations.md](operations.md) §9 和 [.agents/git-release.md](../.agents/git-release.md)。
- 单元测试直接调用 `buildApp(config)`，使用临时目录、临时 SQLite 与测试生成的 RSA 密钥，不触碰 `data/`。

## 2. 测试

当前基线（`yarn test`）：**11 个测试文件 / 69 个用例**：

| 文件 | 覆盖 |
|---|---|
| `tests/auth.test.ts` | 健康检查、未登录 401、登录/会话/时间、按请求协议设置 Secure Cookie（HTTP 可用、HTTPS 反代带 Secure）、未知管理路径 401/404、非法 JSON |
| `tests/config.test.ts` | 配置优先级、相对路径基准、独立可执行文件（SEA）下配置/数据/静态资源路径、占位密码、二级操作密码缺失/与登录密码相同/缺失配置拒绝 |
| `tests/migrations.test.ts` | 模块独立版本、幂等、失败回滚、checksum 篡改/未知版本拒绝、迁移前备份 |
| `tests/profiles-validation.test.ts` | 与 App 解析器对齐的规则校验及错误场景 |
| `tests/profiles-signature.test.ts` | RSA-SHA256 签名/验签、keyId、篡改/错密钥/畸形包 |
| `tests/profiles-api.test.ts` | 机型列表/新增/编辑/删除保存即签名生效、版本递增/内容不变不递增、重复/非法/越权、二级操作密码缺失/错误/误用登录密码拒绝且不改版本、设备拉取/304、签名验证、错误密钥启动失败 |
| `tests/auth-data-api.test.ts` | auth-data 数据源/令牌仅返回一次、启停/轮换、归档上传与去重、快照清单/摘要/幂等/冲突/缺失归档 422、坏包/路径安全/限额、完整离线包下载与资产缺失错误、大文件流式上传、设置接口与 `snapshotServiceUrl` 校验（17 项） |
| `tests/auth-data-design.test.ts` | 授权码导航/路由、API 适配器、页头“打开快照服务”按钮/安全跳转、无输入框与 localStorage、供应商分组 helpers/模板、数据源/快照页面结构与一次性令牌、样式与传输/弹窗约束（15 项） |
| `tests/device-remarks-api.test.ts` | 设备备注管理端 401/CRUD/校验/排序/搜索/分页、PID 重复 409、拉取端 Bearer 鉴权与 503、全量版本算法、删除同步、空列表版本、拉取令牌配置解析与非法配置启动失败（5 项） |
| `tests/device-remarks-design.test.ts` | 授权码“设备备注”导航/路由、API 适配器、页面搜索/分页/弹窗/删除确认结构、表单校验与适配器调用、分页纯函数、样式 tokens 与响应式约束（6 项） |
| `tests/design-system.test.ts` | 本地 FA 图标、样式集中、视图不直接访问 API、可访问性/表单对齐约束、页面文案简洁守卫（5 项） |

断言是行为与安全边界，不要为了让测试通过而弱化断言。

## 3. 新增模块

1. 新建 `server/modules/<app>/<id>/`（casdon_link 放 `casdon_link/<id>/`，授权码放 `auth_code/<id>/`），导出 `CasdonModule`（`migrations` 可选、`register(app, ctx)` 必需）。
2. 路由使用应用命名空间前缀：管理端 `/api/admin/<app>/<module>/v1/*`（自动受会话鉴权），设备端 `/api/device/<app>/<module>/v1/*`（模块自行声明鉴权；profiles 为公开读取+签名，auth-data 上报端为 Bearer 数据源令牌+原始 gzip 流，device-remarks 拉取端为 Bearer 配置令牌+只读 JSON）。
3. 迁移版本从 1 开始、模块内独立递增；不要复用/修改别的模块的版本或表。
4. 配置放 `config.modules.<id>`，在模块 `register` 里校验并解析相对路径（相对 `ctx.config.configDir`）。
5. 在对应应用清单（casdon_link 为 `server/modules/casdon_link/index.ts`）登记，由 `server/modules/index.ts` 汇总；如需页面，新增 `web/views/casdon_link/*`（或对应栏目目录）、`web/api/*Api.ts`、`web/router.ts`（路由 `/casdon_link/<section>`）与 `web/navigation.ts` 项、`web/styles/pages-*.css`。后续修复包管理等栏目沿用 `/casdon_link/` 前缀。
6. 更新 `docs/architecture.md` 模块表、`docs/api.md`、`AGENTS.md` 模块清单与本文件测试说明。auth-data 是现有授权码应用的示例：模块 id `auth-data`、独立迁移/路由、文件资产存 `<dataDir>/auth-data/`、管理页 `/auth_code/auth_data`；device-remarks 是纯 SQLite 列表模块示例：模块 id `device-remarks`、独立迁移/路由、管理端 CRUD + 设备端 Bearer 只读拉取、管理页 `/auth_code/device_remarks`，其数据表与界面见 [.agents/backend-data.md](../.agents/backend-data.md) 与 [.agents/frontend.md](../.agents/frontend.md)。

模块间不直接 import；公共能力放 `server/core/` 或 `shared/`。

## 4. 新增迁移

- 在对应模块的 `migrations` 数组追加 `{ version: 下一个整数, name, sql }`，绝不修改已应用版本的 SQL（checksum 校验会拒绝启动）。
- 只做增量变更（建表、加列、回填）；迁移在事务中执行，失败回滚并在下次启动重试。
- 有待应用迁移时会自动 `VACUUM INTO` 备份到 `<dataDir>/backups/`；测试库/内存库不做文件备份。
- 更新/新增测试覆盖新的结构并运行 `yarn test`。

## 5. 端到端冒烟（交互式编辑 + 自动签名 + 设备拉取）

1. 生成测试密钥：`node tools/generate-keypair.mjs --out-dir .tmp/smoke/keys`。
2. 准备 `.tmp/smoke/config.json`（`cookieSecure` 可保留 `true`（HTTP 自动省略 Secure）或设 `false`，另需 `adminPassword` 与独立的 `operationPassword`、`privateKeyPath: ./keys/profiles-private.pem`、`dataDir: ./data`、`publicDir` 指向 `dist/public` 的绝对路径）。
3. `yarn build` 后启动：`node --experimental-sqlite dist/server/main.js --config .tmp/smoke/config.json`。
4. 登录后台，默认进入动态首页 `/`；从导航进入 `casdon_link` → “机型规则”，通过“新增机型/编辑”表单维护规则，输入二级操作密码并点击“保存并生效”。
5. 不带 Cookie 请求 `GET /api/device/casdon_link/profiles/v1/latest`，检查 `ETag`、304、并用 `tools/verify-bundle.mjs` 验签（把响应保存为文件）。
6. 也可用浏览器自动化（参考开发时的 `.tmp/smoke`，不入库）验证登录默认首页、首页深浅色/移动端、普通与 reduced-motion 下 Canvas 是否持续运动、列表渲染、编辑弹窗、保存后版本递增、删除确认与刷新深链 `/casdon_link/profiles`。

设备备注补充冒烟（可用 `.tmp/` 下隔离脚本，不入库）：

1. 在配置中加入 `modules["device-remarks"].pullToken`（24–256 字符、无空白）；启动后不带 Bearer 请求拉取端应为 401，未配置令牌时为 503。
2. 在后台“授权码 → 设备备注”维护若干 PID/备注，验证搜索、分页、新增、编辑、删除与移动端卡片布局；用 `Authorization: Bearer <pullToken>` 请求 `/api/device/auth_code/device_remarks/v1/remarks`，核对 `items` 排序、`version` 与删除后的变化。
3. 与 MacToAuthCode 联调时，在 Mac 配置 `deviceRemarksPull` 指向本服务；确认 PID 清单页的云端状态条、云端只读标识及本地兜底行为（详见 MacToAuthCode 仓库文档）。

## 6. 代码约定

- ESM + TypeScript strict；相对导入带 `.js` 后缀（NodeNext）。
- 业务规则放 service/domain，SQL 放 repository，路由不拼 SQL。
- 管理端失败统一 `HttpError` → `{success:false,message,errors?}`；成功 `{success:true,data}`。
- 设备端 `/latest` 返回纯签名包（不是信封），保持与 casdon_link 契约兼容。
- 机型规则的保存/删除走 `ProfilesService` 的 CRUD 方法：内容校验 → 自动签名 → 新版本 → 立即生效；不要新开绕过签名的写入口。
- 前端不直接 `fetch`/拼 `/api/`，不写 `<style>`/散落颜色，图标只用本地 FA 子集，弹窗用 `AppDialog`/`ConfirmDialog`；详细见 `.agents/frontend.md`。
- 前端文案保持简洁：只保留必要的标签、占位符、状态、操作提示与校验错误；不写“主标题—副标题—描述”堆叠、说明卡片或营销口号（`PageHeader`/`ContentCard`/`AppDialog`/`ConfirmDialog` 不传 `description`）。详见 `.agents/frontend.md`「文案与信息密度」，由 `tests/design-system.test.ts` 守卫。
