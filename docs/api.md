# API 与契约

## 协议、认证与安全

- **前缀与探针**：业务路由统一在 `/api/v1` 下，未知 API 路径返回 JSON 404；`GET /health` 返回 `{ "ok": true }`。
- **管理员认证**：除公开读取、公开图标代理与登录/登出外均需认证。
  - 浏览器：`HttpOnly; Path=/; SameSite=Lax` Cookie（HTTPS 下为 `__Host-nav_session; Secure`，本地 HTTP 为 `nav_session`），状态变更校验 `Origin` / `Sec-Fetch-Site` 同源 CSRF。
  - 自动化客户端：`Authorization: Bearer <ADMIN_PASSWORD>`。
  - 浏览器登录只需密码，统一创建有效期为 7 天的持久 Cookie（`Max-Age=604800`），关闭浏览器后仍保留登录。服务端 JWT 与 D1 会话从登录时起计时 7 天，到期重新登录，不随访问自动延长。`hono/jwt` 签名会话写入 D1，后台展示浏览器、系统、登录时间与到期时间，并支持逐台撤销。设备列表表示有效登录会话，不代表实时在线或地理位置。Worker isolate 内最多缓存 30 秒校验结果，撤销可能延迟至缓存到期生效。
  - `POST /auth/login` 请求体仅需 `{ "password": "..." }`。旧客户端附带的 `rememberDays` 字段会被忽略，新会话始终为 7 天。
  - `SESSION_SECRET` 签名会话与图标 URL（未设时回退 `ADMIN_PASSWORD`，生产应分开配置）；未配置有效管理员密码时返回 500。
- **限流**：登录与错误 Bearer 共享 `AUTH_RATE_LIMITER`（按站点、IP 与 Cloudflare 位置，每 60 秒最多 10 次失败，超限返回 `429 rate_limited` 与 `Retry-After`）。
- **通用约束**：状态变更需 `Content-Type: application/json`（导入与空请求体除外）；除图标代理外响应头为 `Cache-Control: private, no-store`；仅接受无控制字符的 HTTP/HTTPS URL（≤2048 字符），标题 ≤200 字符，描述 ≤2000 字符。

## 路由总表

以下路径均带 `/api/v1` 前缀：

| 资源 | 路由                                                                                                               | 用途                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| 首屏 | `GET /bootstrap`                                                                                                   | 聚合认证态、公开设置、分类、标签与首屏分组 |
| 书签 | `GET /bookmarks`、`GET /bookmarks/search`                                                                          | 列表筛选、分页与全文搜索                   |
| 书签 | `POST /bookmarks`、`GET /bookmarks/:id`、`PUT /bookmarks/:id`                                                      | 创建、详情与更新                           |
| 书签 | `POST /bookmarks/:id/copy`、`POST /bookmarks/reorder`                                                              | 复制与同分类排序                           |
| 书签 | `POST /bookmarks/:id/archive`、`POST /bookmarks/:id/restore`                                                       | 归档与恢复                                 |
| 书签 | `DELETE /bookmarks/:id`、`DELETE /bookmarks/:id/permanent`                                                         | 移入回收站与永久删除                       |
| 书签 | `GET /bookmarks/metadata`、`GET /bookmarks/favicon`                                                                | 抓取网页元数据与解析图标                   |
| 图标 | `GET /icons/proxy`                                                                                                 | 签名图标代理                               |
| 分类 | `GET /categories`、`POST /categories`、`PUT /categories/:id`、`DELETE /categories/:id`、`POST /categories/reorder` | 分类维护与同层排序                         |
| 标签 | `GET /tags`、`POST /tags`、`PUT /tags/:id`、`DELETE /tags/:id`、`POST /tags/:id/merge`                             | 标签维护与合并                             |
| 认证 | `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`、`GET /auth/sessions`、`DELETE /auth/sessions/:id`         | 登录、登出、会话检查与设备撤销             |
| 管理 | `GET /admin/stats`                                                                                                 | 管理统计                                   |
| 设置 | `GET /settings/public`、`GET /settings`、`PUT /settings`                                                           | 公开/完整设置读写                          |
| 传输 | `GET /transfer/export/prepare`、`GET /transfer/export`、`POST /transfer/import`                                    | 导入导出检查与执行                         |

## 列表与搜索参数

适用于 `GET /bookmarks` 与 `GET /bookmarks/search`：

| 参数           | 说明                                                                  |
| -------------- | --------------------------------------------------------------------- |
| `q`            | 搜索必填（1–100 字符），匹配标题、描述与 URL                          |
| `view`         | `active`（默认）、`archive`、`trash`、`all`；非 `active` 需管理员认证 |
| `category`     | 分类 slug（默认含子分类）；`uncategorized` 表示未分类                 |
| `categoryOnly` | `true`/`1` 时仅查直属书签                                             |
| `tag`          | 标签 slug，可组合筛选；同时存在时优先于 `untagged`                    |
| `untagged`     | `true`/`1` 时仅查无标签书签                                           |
| `limit`        | 每页 1–100，默认 24                                                   |
| `cursor`       | 不透明游标（未传 `offset` 时启用，返回 `items` + `nextCursor`）       |
| `offset`       | 0–100000（启用页码分页，额外返回 `total`，关闭游标）                  |

单分类直属与未分类列表按手工 `sortOrder` 排序，其余列表按创建时间倒序，搜索按相关度排序。`GET /bootstrap` 另接受 `mode`（`site`/`web`），并返回 `X-Nav-Authenticated` 响应头。

## 关键资源约束

- **分类与书签**：分类最多 2 层，内置「常用」不可删或降级；同分类/未分类区内未删除 URL 冲突返回 `409 conflict`；排序单次最多 500 个同父/同分类唯一 ID。
- **网页元数据抓取**：单次最多 8 秒、5 跳重定向、512 KiB 实际读取（声明 >5 MiB 直接拒收），每跳拦截私网/环回/链路本地/云元数据地址；失败降级返回 `partial: true`。
- **公开访问与图标代理**：访客仅可见公开且活动内容，无法通过详情接口访问私有或非活动书签；公开图标支持边缘缓存，上游失败以 404 负缓存 1 小时，私有图标需认证且不入共享缓存，SVG 附加 sandbox CSP。

## 导入导出契约

| 格式                   | 保留字段                                           | 适用场景     |
| ---------------------- | -------------------------------------------------- | ------------ |
| JSON v2                | 分类、权限、书签、标签、排序、归档与回收站状态     | 完整备份迁移 |
| Netscape Bookmark HTML | 分类层级、顺序、标题、URL 及可用图标/添加时间/描述 | 浏览器互通   |

- **请求限制与解析**：`POST /transfer/import` 支持 `format=json|html|auto`，实际读取上限 10 MiB（超限返回 `413 too_large`）。JSON 兼容 v2/v1（旧嵌套树不支持）；写入前校验全部引用与分类循环（非法返回 400 且零写入）。
- **分类合并与权限**：按 `slug` 合并已有分类（不覆盖目标已有层级/权限）；内置「常用」按 `systemKey: "common"` 映射；新建 3+ 层分类自动提升到二级并固化必要的私有权限（`ImportSummary.categoriesFlattened` 计数）。无权限字段的旧备份默认导入为私有。
- **冲突策略**：`skip`（默认）与 `create` 跳过已匹配记录；`update` 更新匹配记录（保留 URL 与添加时间，HTML 更新时保留目标已有标签与归档态）。活动/归档按「目标分类 + 规范化 URL」匹配；回收站按「规范化 URL + 添加时间 + 删除时间」匹配。
- **写入语义**：按批次写入，非整文件原子事务；中途失败可能残留已提交批次，可用 `skip` 重试补齐。导出文件包含私有数据且响应头带 sandbox CSP。

## 错误响应

统一返回 `{ "error": { "code": "...", "message": "..." } }`：

| HTTP | `error.code`       | 含义                             |
| ---- | ------------------ | -------------------------------- |
| 400  | `validation_error` | 参数、游标、签名或导入引用非法   |
| 401  | `unauthorized`     | 未登录或会话/Token 无效          |
| 403  | `forbidden`        | CSRF 校验失败或无权限            |
| 404  | `not_found`        | 资源不存在或不可见               |
| 409  | `conflict`         | URL、分类或标签冲突              |
| 413  | `too_large`        | 导入正文超过 10 MiB              |
| 415  | `validation_error` | 缺少 JSON `Content-Type`         |
| 429  | `rate_limited`     | 触发登录限流（看 `Retry-After`） |
| 500  | `internal_error`   | 服务端异常或管理员密码未配置     |
