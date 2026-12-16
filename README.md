# CF Workers Navigation

运行在 Cloudflare Workers 与 D1 上的个人书签导航应用。访客可浏览公开内容，管理员登录后可管理书签、分类、标签与站点设置。

## 核心功能

- 两层分类浏览、站内全文搜索、网页搜索（含 bang 与网址直达）与标签筛选
- 管理员增删改、排序、归档/恢复书签，管理分类、标签与外观偏好
- 分类与书签支持公开/私有权限，私有权限沿分类层级继承
- 支持 JSON v2 完整备份与浏览器 Netscape HTML 导入导出

## 技术栈

| 部分     | 技术                                       |
| -------- | ------------------------------------------ |
| 运行存储 | Cloudflare Workers、D1                     |
| 服务端   | Hono、Drizzle ORM、Zod                     |
| 前端     | React、TanStack Router、Tailwind CSS、Vite |
| 跨端契约 | `src/shared`（类型、端点、客户端、纯规则） |

## 本地开发

环境要求：Node.js `>=24`、pnpm `>=12`。

```bash
pnpm install
cp .dev.vars.example .dev.vars   # 修改 ADMIN_PASSWORD 与 SESSION_SECRET
pnpm db:migrate:local
pnpm dev                         # 访问 http://localhost:8787
```

常用命令：

| 命令                    | 说明                                           |
| ----------------------- | ---------------------------------------------- |
| `pnpm dev`              | 构建 Web 并并行启动本地 Worker 与 Web 监听     |
| `pnpm build`            | 构建 Web 到 `dist/web`                         |
| `pnpm db:migrate:local` | 应用本地 D1 迁移（持久化在 `.wrangler/state`） |
| `pnpm test`             | 运行单元测试、Worker 集成测试与部署脚本测试    |
| `pnpm check`            | 格式、lint、类型检查与全部测试                 |
| `pnpm cf:types:check`   | 校验 Wrangler 绑定类型声明                     |

## 文档

- [架构与核心设计](docs/architecture.md)：运行时、目录边界、数据模型、权限与前端基线
- [API 与契约](docs/api.md)：认证、路由、查询参数、导入导出与错误码
- [部署指南](docs/deployment.md)：手动部署、GitHub Actions、D1 迁移、备份与回滚

## 许可证

[MIT License](LICENSE)
