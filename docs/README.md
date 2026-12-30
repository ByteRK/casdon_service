# 技术文档总览

当前版本 `0.5.0`，已安装 casdon_link 的机型规则（profiles）、授权码数据管理（auth-data）与设备备注（device-remarks）三个模块。推荐阅读顺序：

1. [架构](architecture.md) — 单端口模块化框架、模块边界、关键请求链路与目录职责。
2. [接口](api.md) — 核心鉴权接口、profiles 管理接口、设备拉取接口、签名包格式与校验规则，以及 auth-data 数据源/上报/下载接口与 device-remarks 管理/拉取接口。
3. [运维](operations.md) — 配置优先级、密钥与签名流程、部署、备份、升级、独立打包与 GitHub Actions 发布。
4. [开发](development.md) — 本地开发、构建、测试、新增模块/迁移与端到端冒烟。

最终用户部署与启动步骤见 [deploy/DEPLOYMENT.md](../deploy/DEPLOYMENT.md)；示例配置见 [config.example.json](../config.example.json)；AI 阅读入口见 [AGENTS.md](../AGENTS.md)。
