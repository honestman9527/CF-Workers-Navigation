# 使用与本地开发

## 应用使用

首页 `/` 提供书签浏览和搜索。访客可以查看公开内容；管理员登录后可管理书签、分类、标签和站点设置。

### 浏览与搜索

- 分类最多两层。选择一级分类时会显示其直属书签和全部二级分组；选择二级分类可定位对应分组。
- 书签支持卡片和图标两种视图，可在首页顶部或 `Ctrl/Cmd + K` 命令面板中切换。
- 站内搜索可组合关键词、分类和标签条件。网页搜索支持选择搜索引擎、bang 搜索和网址直达。
- `/` 聚焦搜索框。URL 参数 `mode`、`q`、`engine`、`category`、`tag` 和 `untagged` 可分享搜索状态；旧入口 `/launch` 和 `/workspace` 分别转到网页搜索与站内搜索。
- 首页按游标加载书签。加载失败时可在对应区域重试；刷新失败保留已有内容。

搜索 URL、旧链接行为和参数优先级见[搜索与链接兼容](#搜索与链接兼容)。API 查询参数见[API 与权限](api.md#列表与搜索参数)。

### 管理

- 管理入口为 `/admin`，包含概览、书签、分类、标签、设置和导入导出。
- 管理员可从首页添加、编辑、复制和移入回收站；归档、恢复、永久删除及数据整理在后台完成。
- 后台设置可调整主题、配色、视图、背景图及搜索引擎。未保存的外观修改可预览、撤销，或在离开页面时回滚。
- 访客看不到私有内容；私有分类的权限沿分类层级继承。权限规则见[架构与服务边界](architecture.md#权限继承)。

更多交互及视觉细节见[视觉设计规范](../DESIGN.md)。导入规则见[导入与导出](import-export.md)。

## 搜索与链接兼容

首页 URL 使用以下参数：

| 参数       | 用途                                         |
| ---------- | -------------------------------------------- |
| `mode`     | `site` 站内搜索或 `web` 网页搜索，显式值优先 |
| `q`        | 搜索内容                                     |
| `engine`   | 网页搜索引擎                                 |
| `category` | 当前分类 slug，可指向一级或二级分类          |
| `tag`      | 标签 slug，优先于 `untagged`                 |
| `untagged` | `true` 时筛选无标签书签                      |

旧二级分类链接仍可打开。浏览时显示其所属一级分类下的分组并定位对应标题；带搜索条件时结果限定在该二级分类。不存在或不可访问的分类会被清除，并回到可用入口。`/launch` 和 `/workspace` 分别映射到 `mode=web` 和 `mode=site`，仅保留有效参数。

## 本地启动

需要 Node.js `>=24` 和 pnpm `>=12`。

```powershell
pnpm install
Copy-Item .dev.vars.example .dev.vars
```

在 `.dev.vars` 中设置本地专用的 `ADMIN_PASSWORD` 和 `SESSION_SECRET`，再初始化数据库并启动：

```powershell
pnpm db:migrate:local
pnpm dev
```

打开 `http://localhost:8787`。`pnpm dev` 会先构建 Web，再并行启动 Worker 和 Web 监听。若启动时出现短暂 404，停止进程后重跑 `pnpm dev`。

## 常用命令

| 命令                                               | 用途                                     |
| -------------------------------------------------- | ---------------------------------------- |
| `pnpm dev`                                         | 启动本地 Worker 与 Web 构建监听          |
| `pnpm dev:web` / `pnpm dev:worker`                 | 单独启动 Web 构建监听或 Worker           |
| `pnpm build`                                       | 构建 Web 到 `dist/web`                   |
| `pnpm test:unit` / `pnpm test:worker`              | 分别运行单元测试或 Worker 集成测试       |
| `pnpm test` / `pnpm check`                         | 运行测试，或运行完整质量检查             |
| `pnpm cf:typegen` / `pnpm cf:types:check`          | 生成或检查 Worker 绑定声明               |
| `pnpm db:migrate:local` / `pnpm db:migrate:remote` | 应用本地或远程 D1 迁移                   |
| `pnpm run deploy`                                  | 构建 Web 并部署 Worker，不应用数据库迁移 |

验证方式见[测试指南](testing.md)，数据库维护见[数据库与迁移](database.md)，发布流程见[部署](deployment.md)。

## 目录结构

```text
src/
├── worker/       # Hono 路由、D1 服务、Drizzle schema 与备份处理
├── web/          # React 前端
└── shared/       # Web 与 Worker 共用契约
migrations/       # D1 基线与递增迁移
test/
├── unit/         # shared 与 Web 单元测试
└── worker/       # Worker 集成测试
```

项目是单包仓库，Worker API 与 Web 共用部署配置。
