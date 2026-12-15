# 文档索引

根据任务选择文档。Agent 可先读本页，再按需打开对应章节和源码。

| 任务                   | 首读文档                          | 相关代码入口                                              |
| ---------------------- | --------------------------------- | --------------------------------------------------------- |
| 了解功能与技术栈       | [README](../README.md)            | `src/web/features/`、`src/worker/`                        |
| 使用应用或本地开发     | [使用与本地开发](usage.md)        | `src/web/`、`src/worker/index.ts`                         |
| 修改前端视觉与交互     | [视觉设计规范](../DESIGN.md)      | `src/web/styles.css`、`src/web/components/`               |
| 修改服务边界或数据流   | [架构与服务边界](architecture.md) | `src/shared/`、`src/worker/services/`                     |
| 修改 HTTP 契约或权限   | [API 与权限](api.md)              | `src/worker/routes/`、`src/shared/api/`                   |
| 修改表结构或迁移       | [数据库与迁移](database.md)       | `src/worker/schema.ts`、`migrations/`                     |
| 修改备份格式或导入行为 | [导入与导出](import-export.md)    | `src/worker/transfer/`、`src/worker/services/transfer.ts` |
| 运行测试或选择验证范围 | [测试指南](testing.md)            | `test/unit/`、`test/worker/`                              |
| 发布或恢复服务         | [部署](deployment.md)             | `.github/workflows/`、`.github/scripts/`                  |

## 文档分工

- `README.md` 介绍项目并提供入口。
- `usage.md` 面向应用使用者和本地开发者。
- `architecture.md` 说明模块边界、数据流和关键设计决策。
- `api.md`、`database.md`、`import-export.md` 分别维护接口、数据库和备份契约。
- `deployment.md` 维护发布、备份与恢复操作。
- `DESIGN.md` 维护视觉、交互和无障碍规范。
- `testing.md` 说明测试层次、常用命令和人工验证场景。
