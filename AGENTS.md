# AGENTS.md

默认中文回复并使用 `pnpm`。按需查阅核心文档：

- [README.md](README.md)：项目概览与本地开发命令
- [docs/architecture.md](docs/architecture.md)：架构边界、数据模型与视觉/安全基线
- [docs/api.md](docs/api.md)：HTTP 路由、认证、权限、导入导出与错误码
- [docs/deployment.md](docs/deployment.md)：发布、D1 迁移、备份与回滚

测试须遵循公共接缝（Public Seam）原则：测试用户或调用方可观测行为，仅在系统边界（HTTP/`fetch`/时间/存储）打桩，不耦合内部 Hook/Store/SQL 字符串/CSS 类名。
