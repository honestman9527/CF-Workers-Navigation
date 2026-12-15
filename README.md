# CF Workers Navigation

CF Workers Navigation 是面向个人使用的书签导航应用，运行于 Cloudflare Workers 和 D1。访客可浏览公开内容，管理员登录后可管理书签、分类、标签和站点设置。

## 功能

- 首页支持两层分类浏览、站内搜索、网页搜索和标签筛选。
- 管理员可创建、编辑、排序、归档及恢复书签，并管理分类和标签。
- 分类与书签支持公开或私有访问权限，分类权限沿层级继承。
- 支持 JSON 完整备份和浏览器书签 HTML 导入导出。
- 支持主题、视图模式和背景偏好设置。

## 技术栈

| 部分       | 技术                                            |
| ---------- | ----------------------------------------------- |
| 运行与存储 | Cloudflare Workers、D1                          |
| API        | Hono、Drizzle ORM、Zod                          |
| Web        | React、TanStack Router、Tailwind CSS、Vite      |
| 跨端契约   | `src/shared` 中的 TypeScript 类型、端点和客户端 |

## 开始

需要 Node.js `>=24` 和 pnpm `>=12`。本地启动、测试和部署说明见[文档索引](docs/index.md)。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
