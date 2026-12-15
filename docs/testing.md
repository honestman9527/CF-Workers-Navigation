# 测试指南

项目使用 Vitest 分层验证 shared/Web 逻辑和 Cloudflare Worker 行为。部署脚本另有 Node.js 测试。测试按改动范围选择，合并前建议运行完整的 `pnpm check`。

## 命令

| 命令                                     | 覆盖范围                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm test:unit`                         | `test/unit/` 中的 shared、Web 和纯 Worker 逻辑                           |
| `pnpm test:worker`                       | `test/worker/` 中运行于 Cloudflare Workers 测试环境的 API 与 D1 集成场景 |
| `pnpm test`                              | 依次运行单元测试和 Worker 集成测试                                       |
| `node --test .github/scripts/*.test.mjs` | 部署脚本的提交、D1 目标和恢复保护逻辑                                    |
| `pnpm check`                             | 格式、lint、类型检查和全部测试                                           |

CI 还检查 Wrangler 绑定类型、Web 构建和 Worker dry-run。发布步骤见[部署](deployment.md)。

## 按改动选择验证

| 改动                                       | 建议测试                                          |
| ------------------------------------------ | ------------------------------------------------- |
| `src/shared/` 的导航、设置、标签或主题逻辑 | `pnpm test:unit`，并检查 shared 类型              |
| Web 页面、表单、导航或管理交互             | `pnpm test:unit`；必要时在本地检查桌面和移动布局  |
| Worker 路由、权限、数据库写入或查询        | `pnpm test:worker`                                |
| schema 或迁移                              | 新库初始化、已有库升级及相关 Worker 测试          |
| 导入导出格式或冲突规则                     | 传输规划单元测试与 `test/worker/transfer.test.ts` |
| 发布脚本或工作流                           | 部署脚本测试，并检查 CI dry-run                   |

## 主要场景

- **单元测试**：共享 API 与导航契约、主题/标签逻辑、前端认证、书签编辑、搜索筛选、状态更新、排序、焦点和外观偏好。
- **Worker 集成测试**：认证与限流、CRUD、权限过滤、分页与搜索、分类层级、原子写入、图标/元数据安全、设置、导入导出和观测日志。
- **迁移测试**：Worker 测试初始化迁移；schema 与分类深度场景覆盖数据库结构和既有深层分类升级行为。
- **部署测试**：部署脚本测试覆盖目标选择、恢复点及公开冒烟检查。

代表性测试位于 `test/unit/worker/transfer-plan.test.ts`、`test/unit/web/features/navigation/`、`test/worker/visibility.test.ts`、`test/worker/transfer.test.ts` 和 `.github/scripts/deployment.test.mjs`。

## 发布前人工检查

CI 冒烟测试只验证健康接口和一次公开书签读取。部署后还应检查登录、书签编辑与保存、访客可见范围、静态资源及移动端布局。涉及焦点、主题初始化或动画改动时，使用目标浏览器和辅助技术检查实际行为。

当前仓库没有真实浏览器 E2E 或视觉回归测试。自动化测试不能替代生产发布后的数据和界面核查。
