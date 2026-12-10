# API 与权限

## 基础规则

业务接口前缀为 `/api/v1`。未版本化的 `/api/*` 不提供业务路由，未知 API 路径返回 JSON 404。`GET /health` 位于版本化 API 之外，返回 `{ "ok": true }`。除可缓存的图标代理接口 `GET /api/v1/icons/proxy` 外，其余 `/api/v1/*` 响应统一设置 `Cache-Control: private, no-store`。

除公开读取、公开签名图标代理和登录/登出外，接口均需管理员认证。Web 在 HTTPS 下签发 `__Host-nav_session` HttpOnly Cookie（`Secure; Path=/; SameSite=Lax`，本地 HTTP 回退为 `nav_session`，同时兼容读取旧版 `nav_session` 并在登出时同步清理两者与发送 `Clear-Site-Data: "cookies"`）；会话最长 30 天。基于 Cookie 的状态变更请求（含登出）执行同源 CSRF 校验（校验 `Sec-Fetch-Site` 与 `Origin`），除 `POST /transfer/import` 及空正文请求外，强制要求 `Content-Type: application/json`（否则返回 `415 validation_error`）。自动化客户端可用 `Authorization: Bearer <ADMIN_PASSWORD>`（认证方案不区分大小写，不受 Cookie CSRF 约束）。`SESSION_SECRET` 用于签名会话与图标代理 URL，若未设置则代码回退使用 `ADMIN_PASSWORD`；部署时应分别设置这两个密钥。若 `ADMIN_PASSWORD` 未配置或为空，登录与 Bearer 校验将拒绝请求并返回 500，不会放行空凭据。

密码登录和错误 Bearer 猜测共享 `AUTH_RATE_LIMITER`：默认每个站点、每个 `CF-Connecting-IP`、每个 Cloudflare 位置 60 秒允许 10 次尝试，超限返回 429、`rate_limited` 与 `Retry-After: 60`；一旦触发超限，对应 IP 在同一位置进入 60 秒锁定期，锁定期内会在密码比对前直接拒绝后续登录与 Bearer 请求，防止耗尽预算后绕过限流。有效 Bearer 请求在未锁定时不占用失败预算。没有 Cloudflare IP 头的本地请求共享 `local` 预算；共享出口的客户端也共享预算。该绑定采用最终一致的位置级计数，不承诺跨位置的精确全局配额。

API 响应包含 `X-Request-Id`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY` 和 `Referrer-Policy: no-referrer`；备份导出下载响应额外设置 `Content-Security-Policy: sandbox` 与 `Cache-Control: private, no-store`。前端页面的 CSP 与资源缓存通过构建生成的静态 `_headers` 单独配置。

普通书签新增、编辑及标签合并、删除的数据库写入以操作为单位原子提交；数据库中途失败不保留该操作的部分变更。所有写入接口的网址字段（书签 `url`/`iconUrl`、搜索引擎 `url`/`iconUrl`、图标代理 `faviconProxyUrl`、背景图 `backgroundImageUrl`）仅接受不含控制字符的 `http:` 或 `https:` 协议并限制长度（最多 2048 字符；书签标题最多 200 字符，描述最多 2000 字符）。非法游标（包括可解码但非对象或字段不合法的 JSON）返回 `400 validation_error`。导入的部分写入语义见[导入与导出](import-export.md#导入)。

共享 TypeScript 客户端在 `createApiClient({ getToken, fetch, baseUrl })` 初始化时配置认证；各方法不再接受 token 参数。Web 使用 Cookie，Bearer 调用者通过 `getToken` 提供凭据，例如 `getBookmarks(options, signal)`、`updateBookmark(id, input)`。HTTP 认证协议与响应保持不变。

## 路由

下表路径均包含 `/api/v1` 前缀。

| 资源 | 方法与路径                                                          | 用途                                   |
| ---- | ------------------------------------------------------------------- | -------------------------------------- |
| 首屏 | `GET /bootstrap`                                                    | 聚合认证态、配置、分类、标签与首屏分组 |
| 书签 | `GET /bookmarks`                                                    | 列表、筛选和分页                       |
| 书签 | `GET /bookmarks/search`                                             | 全文搜索                               |
| 书签 | `POST /bookmarks`                                                   | 新建                                   |
| 书签 | `GET /bookmarks/:id`、`PUT /bookmarks/:id`                          | 读取、更新                             |
| 书签 | `POST /bookmarks/:id/copy`                                          | 复制到指定分类或未分类                 |
| 书签 | `POST /bookmarks/reorder`                                           | 分类内书签排序                         |
| 书签 | `POST /bookmarks/:id/archive`、`POST /bookmarks/:id/restore`        | 归档、恢复                             |
| 书签 | `DELETE /bookmarks/:id`、`DELETE /bookmarks/:id/permanent`          | 软删除、永久删除                       |
| 书签 | `GET /bookmarks/metadata?url=...`、`GET /bookmarks/favicon?url=...` | 获取元数据和图标地址                   |
| 图标 | `GET /icons/proxy`                                                  | 同源签名图标代理与边缘/浏览器缓存      |
| 分类 | `GET /categories`、`POST /categories`                               | 查询、新建                             |
| 分类 | `PUT /categories/:id`、`DELETE /categories/:id`                     | 更新、删除                             |
| 分类 | `POST /categories/reorder`                                          | 同层级分类排序                         |
| 标签 | `GET /tags`、`POST /tags`                                           | 查询、新建                             |
| 标签 | `PUT /tags/:id`、`DELETE /tags/:id`                                 | 更新、删除                             |
| 标签 | `POST /tags/:id/merge`                                              | 合并标签                               |
| 认证 | `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`             | 登录、登出、检查会话                   |
| 管理 | `GET /admin/stats`                                                  | 管理统计                               |
| 设置 | `GET /settings/public`                                              | 公开前台设置                           |
| 设置 | `GET /settings`、`PUT /settings`                                    | 读取、更新完整设置                     |
| 传输 | `GET /transfer/export/prepare`、`GET /transfer/export`              | 检查导出状态、导出备份                 |
| 传输 | `POST /transfer/import`                                             | 导入备份                               |

`POST /transfer/import` 成功返回 `ImportSummary`：`bookmarksCreated`、`bookmarksSkipped`、`bookmarksUpdated`、`categoriesFlattened` 和 `errors`。`categoriesFlattened` 为本次新分类中因超过两层而被提升的数量，不作为错误；完整格式与兼容规则见[导入与导出](import-export.md#导入)。

分类最多两层；新建到二级下、移动到二级下，或把含子分类的一级移入其他一级，均返回 `400 validation_error`，不改变分类。数据库约束检测到并发层级冲突也返回相同错误码。`systemKey = 'common'` 的内置「常用」分类支持改名、修改图标、更改权限、调整顶层排序及新增二级子分类，但禁止删除或移动到其他分类下（服务层与数据库触发器均返回 `400 validation_error`）。

同一网址可在不同分类（含未分类）保留独立副本，但在同一分类或同在未分类下不可重复（新增、改址、跨分类移动或恢复冲突返回 `409 conflict`）。`POST /api/v1/bookmarks/:id/copy` 接受 `{ categoryId: number | null }`，校验活动状态、不同目标分类及目标查重后复制标签并追加到目标分类末尾，返回 `201` 新书签；若源书签因上级私有分类而有效私有，复制到公开分类时自动将副本显式权限固化为 `private`。删除普通分类时，若所含书签与未分类已有网址冲突，冲突书签原子软删除进回收站并保留继承私有保护，其余书签转为未分类。

分类排序一次最多 500 个去重后的 ID，必须全部存在且属于同一父分类；书签排序（`POST /api/v1/bookmarks/reorder`）一次最多 500 个去重后的 ID，必须全部存在、处于使用中且属于同一分类（含同属未分类），按原位置槽位原子重排，输入错误不留下部分排序。分块验证与原子写入的查询预算见[数据库与迁移](database.md#d1-查询预算)。

元数据仅接受不含控制字符的 HTTP/HTTPS URL。抓取超时为 8 秒，手动跟踪最多 5 次重定向并在每一跳拦截 IPv4/IPv6 环回、私网、ULA（`fc00::/7`）、链路本地（`fe80::/10`）、CGNAT（`100.64.0.0/10`）、IPv4 映射/6to4/Teredo 隧道、云元数据主机及 `.localhost`/`.local`/`.internal` 域名；声明正文超过 5 MiB 时直接拒收，实际最多读取前 512 KiB 后解析，以限制内存并隔离远端流错误。页面 `<link>` 图标按类型与尺寸偏好排序挑选（优先高质量 `icon`/`apple-touch-icon`），重定向页面的相对图标与 canonical 地址按最终 URL 解析且仅保留合法 `http:`/`https:` 链接。命中私网保护、重定向超限、远端连接失败、正文中断或超时会返回 `partial: true` 的主机名及可用图标降级结果。

## 公开访问

访客可读取首页聚合首屏（`GET /bootstrap`）、活动书签列表、活动书签全文搜索、可见的活动书签详情、可见分类、可见标签、公开设置，以及带有效 HMAC 签名的公开图标代理（`GET /icons/proxy?scope=public&...`）。`GET /bootstrap` 单次并行返回当前身份 `authed`、`PublicSettings`、可见分类、可见标签与落地方案的 `initialFeeds`（登录态额外携带新建默认权限 `visibilityDefaults`），支持 `category`、`q`、`tag`、`untagged` 与 `mode` 查询参数。书签请求指定 `view=archive`、`view=trash` 或 `view=all` 时需要管理员认证。访客不能通过详情接口读取私有、已归档或已删除的书签。

书签 DTO 与搜索引擎配置返回服务端签名后的 `iconProxyUrl`（内网或非公开主机返回 `null`）。`GET /icons/proxy` 校验 `scope`（`public`/`private`）、`d`（域名）或 `u`（自定义图标地址）、`pv`（代理模板版本摘要）与 `sig`（HMAC 签名）：`scope=public` 启用浏览器 7 天 + 30 天 SWR 与 Cloudflare `caches.default` 缓存；`scope=private` 要求管理员认证且仅返回 `Cache-Control: private, max-age=604800`；上游抓取失败返回 1 小时负缓存 `404`；SVG 响应附加 `Content-Security-Policy: sandbox`。

分类和标签写入、所有书签写入、统计、完整设置、元数据与 favicon 请求、私有图标代理、导入导出均需认证。登录与登出接口本身允许未登录调用。`X-Nav-Authenticated` 响应头标明当前 API 请求是否已认证。

## 书签列表与搜索参数

`GET /bookmarks` 和 `GET /bookmarks/search` 支持以下查询参数：

| 参数           | 当前行为                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `q`            | 搜索接口必填，长度 1–100；按标题、描述、URL 全文搜索                                                         |
| `view`         | `active`、`archive`、`trash` 或 `all`，默认 `active`                                                         |
| `category`     | 分类 slug；包含该分类及全部后代。`uncategorized` 只匹配未归类书签                                            |
| `categoryOnly` | `true`/`1` 仅匹配 `category` 的直属书签；默认或 `false`/`0` 包含后代。无 `category` 时不限制，未分类行为不变 |
| `tag`          | 标签 slug；与其他 API 筛选条件可组合                                                                         |
| `untagged`     | `true`/`1` 只匹配无标签书签，`false`/`0` 关闭筛选                                                            |
| `limit`        | 每页 1–100 条，默认 24                                                                                       |
| `cursor`       | 不透明游标；省略 `offset` 时用于连续翻页                                                                     |
| `offset`       | 非负偏移量（上限 100000）；提供后切换为页码模式并返回 `total`                                                |

单分类直属列表（`category` 且 `categoryOnly=true`）与未分类列表（`category=uncategorized`）按 `sort_order` 与 `id` 正序排列；其余列表按 `created_at` 与 `id` 倒序；搜索按相关度 rank 与 `id` 排序。带 `offset` 的响应包含 `items`、`total`，并将 `nextCursor` 设为 `null`。不带 `offset` 的响应包含 `items` 与 `nextCursor`，不计算总数。

`engine` 仅是前端状态，不作为 API 参数；`GET /bookmarks` 与 `GET /bookmarks/search` 同样不接受 `mode` 参数，仅 `GET /bootstrap` 接受可选 `mode=site|web` 以决定首屏 `initialFeeds` 是否按站内搜索返回。Web URL、筛选优先级、旧地址映射及历史恢复见[使用与本地开发](usage.md#搜索与链接兼容)，分页选择与实现取舍见[架构与服务边界](architecture.md#分页与查询行为)。

## 请求与错误示例

创建书签的 JSON 正文示例（Web 使用会话 cookie，自动化客户端另带 Bearer 认证头）：

```json
{
  "title": "Cloudflare Docs",
  "url": "https://developers.cloudflare.com/",
  "visibility": "private",
  "tags": ["文档"]
}
```

`POST /api/v1/bookmarks` 成功返回 201 和完整书签 DTO。列表可请求 `GET /api/v1/bookmarks?limit=12`，响应中的 `nextCursor` 原样用于下一页：

```json
{ "items": [], "nextCursor": null }
```

错误统一采用以下结构，客户端应按 HTTP 状态和 `error.code` 判断；`error.message` 用于显示：

```json
{ "error": { "code": "unauthorized", "message": "Authentication required" } }
```

| HTTP 状态 | 错误码             | 处理方式                                                           |
| --------- | ------------------ | ------------------------------------------------------------------ |
| 400       | `validation_error` | 修正字段、签名或导入引用后重试                                     |
| 401       | `unauthorized`     | 重新认证                                                           |
| 403       | `forbidden`        | 同源 CSRF 校验拒绝或无权访问目标资源                               |
| 404       | `not_found`        | 刷新列表、检查资源 ID 或目标图标不可用                             |
| 409       | `conflict`         | 处理重复 URL、分类或标签                                           |
| 413       | `too_large`        | 将导入文件缩小至 10 MiB 内                                         |
| 415       | `validation_error` | 状态变更接口需发送 `Content-Type: application/json`                |
| 429       | `rate_limited`     | 等待 `Retry-After` 指定的秒数                                      |
| 500       | `internal_error`   | 检查日志；导入可能已经部分写入，按[传输文档](import-export.md)恢复 |
