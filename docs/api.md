# API 与权限

## 基础规则

业务 API 前缀为 `/api/v1`。未版本化的 `/api/*` 不提供业务路由；未知 API 路径返回 JSON 404。`GET /health` 返回 `{ "ok": true }`。

除公开读取、公开图标代理和登录/登出外，接口需要管理员认证。浏览器使用 `HttpOnly` Cookie，属性为 `Path=/; SameSite=Lax`；HTTPS 下使用 `__Host-nav_session` 和 `Secure`，本地 HTTP 使用 `nav_session`。服务端兼容旧版 `nav_session`，登出时清除两种 Cookie。状态变更请求通过 `Origin` 和 `Sec-Fetch-Site` 执行同源 CSRF 检查。自动化客户端可使用 `Authorization: Bearer <ADMIN_PASSWORD>`。

会话最长 30 天。`SESSION_SECRET` 用于签名会话和图标代理 URL，未设置时会回退使用 `ADMIN_PASSWORD`；部署时应分别配置。未配置有效管理员密码时，登录和 Bearer 认证返回 500 并拒绝请求。

登录和错误 Bearer 尝试共享 `AUTH_RATE_LIMITER`。每个站点、客户端 IP 和 Cloudflare 位置每 60 秒最多允许 10 次失败尝试；超限后锁定 60 秒并返回 `429 rate_limited` 与 `Retry-After`。这是位置级最终一致限制，不是精确的跨区域全局额度。

状态变更请求通常要求 `Content-Type: application/json`；导入接口和空正文请求例外。除图标代理外，API 响应均为 `Cache-Control: private, no-store`。响应包含请求 ID、内容类型嗅探保护、禁止嵌入框架和 no-referrer 安全头。导出文件使用 sandbox CSP。

输入网址只接受无控制字符的 HTTP/HTTPS URL，长度最多 2048 字符；书签标题最多 200 字符，描述最多 2000 字符。非法游标返回 `400 validation_error`。普通书签保存和标签合并、删除按操作原子提交；导入可部分写入，见[导入与导出](import-export.md#导入)。

## 路由

下表路径均带 `/api/v1` 前缀。

| 资源 | 方法与路径                                                                                                         | 用途                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| 首屏 | `GET /bootstrap`                                                                                                   | 聚合认证态、公开设置、分类、标签和首屏分组 |
| 书签 | `GET /bookmarks`、`GET /bookmarks/search`                                                                          | 列表、筛选、分页和全文搜索                 |
| 书签 | `POST /bookmarks`、`GET /bookmarks/:id`、`PUT /bookmarks/:id`                                                      | 新建、读取和更新                           |
| 书签 | `POST /bookmarks/:id/copy`、`POST /bookmarks/reorder`                                                              | 复制和排序                                 |
| 书签 | `POST /bookmarks/:id/archive`、`POST /bookmarks/:id/restore`                                                       | 归档和恢复                                 |
| 书签 | `DELETE /bookmarks/:id`、`DELETE /bookmarks/:id/permanent`                                                         | 移入回收站和永久删除                       |
| 书签 | `GET /bookmarks/metadata`、`GET /bookmarks/favicon`                                                                | 获取网页元数据和图标                       |
| 图标 | `GET /icons/proxy`                                                                                                 | 签名图标代理                               |
| 分类 | `GET /categories`、`POST /categories`、`PUT /categories/:id`、`DELETE /categories/:id`、`POST /categories/reorder` | 查询、维护和排序                           |
| 标签 | `GET /tags`、`POST /tags`、`PUT /tags/:id`、`DELETE /tags/:id`、`POST /tags/:id/merge`                             | 查询、维护和合并                           |
| 认证 | `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`                                                            | 登录、登出和检查会话                       |
| 管理 | `GET /admin/stats`                                                                                                 | 管理统计                                   |
| 设置 | `GET /settings/public`、`GET /settings`、`PUT /settings`                                                           | 读取公开或完整设置、更新设置               |
| 传输 | `GET /transfer/export/prepare`、`GET /transfer/export`、`POST /transfer/import`                                    | 检查并执行导入导出                         |

导入成功返回 `ImportSummary`，包含新增、跳过、更新数量、提升的分类数和错误数。分类提升数量不是错误。导入契约见[导入与导出](import-export.md)。

## 分类与书签约束

分类最多两层。禁止在二级下创建或移动分类，也禁止把含子分类的一级分类移到其他一级下。内置「常用」分类可编辑和排序，但不能删除或变成子分类。约束同时由服务端和数据库触发器保护。

同一分类内或未分类区内不能存在重复的未删除 URL；不同分类可保存相同 URL。冲突返回 `409 conflict`。复制书签时，若源书签因私有祖先而受保护，目标副本保持私有。

分类与书签排序单次最多 500 个 ID，ID 必须唯一、存在且属于同一父分类或同一书签分类。无效输入不会留下部分排序。查询预算见[数据库与迁移](database.md#d1-查询预算)。

网页元数据抓取最多 8 秒、5 次重定向和 512 KiB 实际读取。每一跳都会拦截环回、私网、链路本地、CGNAT、云元数据和本地域名；声明超过 5 MiB 的响应直接拒收。失败时返回部分主机名与可用图标，并标记 `partial: true`。

## 公开访问

访客可读取首屏、活动且可见的书签、分类、标签、公开设置和有效签名的公开图标。归档、回收站和全部状态视图需要管理员身份。访客不能通过详情接口读取私有或非活动书签。

签名图标 URL 包含访问范围、目标和代理模板版本摘要。公开图标支持浏览器与 Cloudflare 边缘缓存；私有图标要求管理员身份，且不进入共享边缘缓存。上游失败的图标以 404 负缓存一小时；SVG 附加 sandbox CSP。

`GET /bootstrap` 返回当前认证状态、公开设置、可见分类/标签和首屏数据。登录态额外返回新建默认权限。它支持 `category`、`q`、`tag`、`untagged` 和 `mode` 参数。`X-Nav-Authenticated` 响应头表示当前请求是否已认证。

## 列表与搜索参数

`GET /bookmarks` 和 `GET /bookmarks/search` 支持以下参数。

| 参数           | 行为                                                                   |
| -------------- | ---------------------------------------------------------------------- |
| `q`            | 搜索必填，长度 1–100，匹配标题、描述和 URL                             |
| `view`         | `active`、`archive`、`trash` 或 `all`，默认 `active`；非活动视图需认证 |
| `category`     | 分类 slug，默认包含后代；`uncategorized` 表示未分类                    |
| `categoryOnly` | 为 `true`/`1` 时只查直属书签                                           |
| `tag`          | 标签 slug，可与其他筛选组合                                            |
| `untagged`     | 为 `true`/`1` 时仅查无标签书签                                         |
| `limit`        | 每页 1–100 条，默认 24                                                 |
| `cursor`       | 不透明游标；不提供 `offset` 时用于连续翻页                             |
| `offset`       | 0–100000；提供后返回 `total`，并关闭游标分页                           |

单分类直属列表和未分类列表按手工顺序排列；其他列表按创建时间倒序，搜索按相关度排序。游标模式返回 `items` 和 `nextCursor`，不计算总数；页码模式还返回 `total`。

`engine` 是前端状态。列表和搜索 API 不接受 `mode`，只有 `/bootstrap` 接受它来决定首屏内容。网页 URL 和旧入口规则见[使用与本地开发](usage.md#搜索与链接兼容)。

## 错误响应

错误结构如下，客户端应根据 HTTP 状态和 `error.code` 处理。

```json
{ "error": { "code": "unauthorized", "message": "Authentication required" } }
```

| 状态 | 错误码             | 建议处理                       |
| ---- | ------------------ | ------------------------------ |
| 400  | `validation_error` | 修正字段、签名或导入引用       |
| 401  | `unauthorized`     | 重新认证                       |
| 403  | `forbidden`        | 检查 CSRF 或资源权限           |
| 404  | `not_found`        | 刷新列表并确认资源 ID          |
| 409  | `conflict`         | 处理重复 URL、分类或标签       |
| 413  | `too_large`        | 将导入文件缩小到 10 MiB 内     |
| 415  | `validation_error` | 为请求添加 JSON Content-Type   |
| 429  | `rate_limited`     | 等待 `Retry-After` 指定时间    |
| 500  | `internal_error`   | 检查日志；导入可能已有部分写入 |
