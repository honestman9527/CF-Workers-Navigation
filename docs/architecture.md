# 架构与核心设计

## 运行时与目录边界

单包仓库，Worker API 与 React SPA 统一部署。Web 构建到 `dist/web` 由 Wrangler 静态资源托管；`/api`、`/api/*` 与 `/health` 进入 Worker，其余路径走 SPA 回退。

| 目录           | 职责                                              |
| -------------- | ------------------------------------------------- |
| `src/shared/`  | 跨端 API 契约、客户端、导航落点、主题与标签纯规则 |
| `src/worker/`  | Hono 路由、业务服务、Drizzle schema 与 D1 访问    |
| `src/web/`     | React 页面、组件与前端功能模块                    |
| `migrations/`  | D1 schema 迁移、部分唯一索引与 FTS5/约束触发器    |
| `test/unit/`   | shared、Web 与零 I/O Worker 纯逻辑单元测试        |
| `test/worker/` | Cloudflare Workers 运行时与 D1 集成测试           |

依赖方向由独立 `tsconfig.*.json` 与 `.oxlintrc.json` 强制约束：`shared` 不依赖 `web`/`worker`；`worker` 不依赖 `web`；`web` 仅经 `shared` 访问 Worker；前台导航模块不依赖后台管理模块；共享书签 Hook 不依赖 UI 组件或后台模块。

## 数据模型与 D1 约定

Drizzle schema 定义在 `src/worker/schema.ts`，完整结构由 `migrations/` 共同维护（FTS5 虚拟表、同步触发器与部分约束仅存在于迁移 SQL）：

- **核心表**：`categories`、`bookmarks`、`tags`、`bookmark_tags`、`settings`。
- **关键约束**：
  - 分类最多两层；内置「常用」由 `system_key = 'common'` 标识，禁止删除或降为子分类。由服务端与 SQLite 触发器双重保护。
  - 书签通过 `archived_at` 归档、`deleted_at` 软删除；URL 唯一性仅约束同一分类（或未分类区）内未删除记录。
  - FTS5 虚拟表索引标题、描述与 URL，由触发器同步。
- **迁移原则**：只新增迁移、不修改已发布迁移；线上先执行向后兼容迁移再发布代码（代码回滚不会撤销迁移）。历史深层分类升级会自动提升至二级并固化必要的私有权限。
- **D1 查询预算**：受单条 SQL 100 绑定参数限制，批量排序（上限 500 ID）与导入均按参数预算分块；列表/搜索/导出先分页再聚合当页标签，避免 N+1。

## 核心业务设计

- **权限继承**：分类与书签均存储显式 `public`/`private`（数据库默认私有，新建遵循站点默认权限）。书签自身或任一祖先分类为 `private` 即视为私有，后代公开设置不可覆盖祖先私有。移动或删除私有祖先分类时，系统会固化受影响子项的私有权限。规则位于 `src/worker/visibility-rules.ts` 与 `src/worker/visibility.ts`。
- **写入原子性**：常规书签增改复制、排序及标签合并/删除按操作走单次 D1 `batch` 原子提交。导入先由 `src/worker/transfer/plan.ts` 完成零 I/O 校验与冲突规划，再分批写入，不是整文件原子事务，失败时可能保留已提交批次；导出由 `src/worker/services/transfer-export.ts` 游标分页流式输出。
- **同源图标代理**：书签与搜索引擎图标经签名接口 `GET /api/v1/icons/proxy` 抓取，签名绑定范围、目标与代理模板版本。公开图标允许浏览器与边缘缓存；私有图标需认证且禁止共享缓存；SVG 响应附加 sandbox CSP；前端对失败图标做有界内存缓存。
- **首屏与分页**：首页默认落点为内置「常用」（无可见分类时落入未分类），由 `src/shared/navigation.ts` 统一解析 URL 与首屏范围，兼容旧入口 `/launch`（`mode=web`）和 `/workspace`（`mode=site`）。前台浏览/搜索用游标分页，每次只取当前页并由用户继续加载；后台表格用 `offset` 页码分页以展示总数。前端公开 GET 合并请求并短暂内存缓存，访客可见数据限量写入 IndexedDB 供离线读取；身份切换隔离缓存，写入后清除读取缓存。Service Worker 缓存应用壳与带哈希静态资源，不缓存 API 或私有数据。

## 前端视觉与安全基线

- **安全头与首屏防闪烁**：构建插件为静态资源生成 `_headers`（CSP、安全头与缓存），API 安全头由 Worker 独立输出；`src/web/index.html` 内联初始化脚本在首屏同步恢复亮暗主题与配色。
- **视觉与无障碍约定**：前后台共享中性 Slate 语义 token（`src/web/styles.css`），基础组件统一复用 `src/web/components/ui`；自定义主题色与壁纸遮罩须保证文本满足 WCAG AA 对比度；保留 `:focus-visible`、完整键盘路径与浮层关闭后焦点恢复；尊重 `prefers-reduced-motion` 与 `prefers-contrast`，现代 CSS/View Transitions 按能力渐进增强。
