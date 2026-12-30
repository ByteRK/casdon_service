# Git、版本与独立发行

适用于提交、打包、发版和修改 `.github/workflows/` 时。

- 版本号唯一来源：`package.json#version`（当前 `0.4.0`）。Vite 构建时把版本注入 `__APP_VERSION__`，改版本后必须重新构建 Web；不要手工改 `dist/`。
- 推送**任意 tag** 触发 [`.github/workflows/build-on-tag.yml`](../.github/workflows/build-on-tag.yml)：三个平台并行执行 `yarn install --frozen-lockfile` → `yarn test` → `yarn package:standalone` → 校验 `release/CasdonService/DEPLOYMENT.md` 存在且 ≥1,000 字节 → 归档并上传 workflow artifact；`release` job 创建/更新 GitHub Release 并上传资产。
- 构建矩阵：`windows-2025` 产 `windows-x64` zip，`ubuntu-latest` 产 `linux-x64` tar.gz，`macos-15-intel` 产 `macos-x64` tar.gz（Apple Silicon 通过 Rosetta 2 运行）。macOS 固定 Intel runner，避免 arm64 runner 排队取消；没有特别理由不要改回 `macos-latest`。
- 资产命名：`CasdonService-<tag>-<artifact>.zip|tar.gz`；发行包根目录为 `release/CasdonService/`，包含 `CasdonService(.exe)`、`public/`、`deploy/`、`DEPLOYMENT.md`、`config.example.json`，不含源码、`node_modules/`、`data/`、`keys/`、`config.json`。
- 工作流不校验 tag 与 `package.json` 版本是否一致；发版时人工对齐（当前版本对应 `v0.4.0`）。普通分支提交不会触发打包或发布。
- 本机验证（仅当前 OS）：`yarn package:standalone` → 检查 `release/CasdonService/` 内容与 `DEPLOYMENT.md` 大小 → 复制到 `.tmp/` 临时目录，用打包后的可执行文件启动（`config.json` 放在可执行文件旁，设置临时数据目录/端口/独立密码并生成临时密钥）→ 校验 `/healthz`、静态首页与登录/关键接口，完成后停止进程。不要用真实 `data/`、`keys/` 或 `config.json` 做冒烟，不要在验证中创建系统服务。
- 本地配置示例 `config.example.json` 的 `publicDir` 为 `./public`（独立包）；源码 `yarn start` 需改为 `./dist/public` 或删除。
- 提交卫生：`build/`、`release/`、`dist/`、`data/`、`keys/`、`config*.json`（`config.example.json` 除外）、`.tmp/` 均被忽略，不提交；`.github/`、`tools/build-standalone.mjs`、`deploy/`、文档与测试需要提交。
- 发版前核对：`git status --short` 只含预期改动；`yarn typecheck`、`yarn test`、`yarn build`、`yarn package:standalone` 通过；`deploy/DEPLOYMENT.md` 与 `docs/operations.md` 同步；再打与版本一致的 tag 并推送。
