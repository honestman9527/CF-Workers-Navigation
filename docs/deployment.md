# 部署指南

环境要求：Node.js `>=24`、pnpm `>=12`、Cloudflare Workers/D1 账户。

## 前置配置与隔离

- 在 `wrangler.jsonc` 中确认 Worker `name`，并将占位 `database_id` 替换为目标 D1 数据库 ID。
- 保留 `AUTH_RATE_LIMITER` 绑定及其 namespace，修改前确认未与其他 Worker 共用。
- 预览或演练请使用独立配置、独立 D1 与 secrets，并通过 `--config` 指定，切勿绑定生产库。

## 手动部署

1. **首次部署创建 D1**（升级跳过），并将返回的 `database_id` 填入 `wrangler.jsonc`：

```bash
pnpm exec wrangler d1 create nav
```

2. **检查与打包验证**：

```bash
pnpm install --frozen-lockfile
pnpm cf:types:check
pnpm check
pnpm build
pnpm exec wrangler deploy --dry-run --config wrangler.jsonc
```

3. **首次部署或轮换时设置 Secrets**：

```bash
pnpm exec wrangler secret put ADMIN_PASSWORD --config wrangler.jsonc
pnpm exec wrangler secret put SESSION_SECRET --config wrangler.jsonc
```

4. **核对目标库并记录恢复点**（先取 Time Travel bookmark，再列迁移，避免提前初始化跟踪表）：

```bash
pnpm exec wrangler whoami
pnpm exec wrangler d1 info DB --config wrangler.jsonc
pnpm exec wrangler d1 time-travel info DB --config wrangler.jsonc --json > recovery-before.json
pnpm exec wrangler d1 migrations list DB --remote --config wrangler.jsonc
```

5. **应用远端迁移并发布**（注意 `pnpm run deploy` 不含迁移）：

```bash
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.jsonc
pnpm exec wrangler deploy --config wrangler.jsonc
```

6. **线上冒烟验证**（检查 `/health` 与未认证 `/api/v1/bookmarks?limit=1`）：

```bash
# PowerShell: $env:SITE_URL = 'https://nav.example'
export SITE_URL=https://nav.example
node .github/scripts/deployment.mjs smoke
```

## 登录会话升级

本次升级需要先应用 `0009_revocable_auth_sessions.sql`，再发布代码。旧版签名 Cookie 会失效，管理员需重新登录。登录统一保留 7 天，关闭浏览器不注销，到期后重新登录。后台设备列表展示尚未到期的会话及浏览器、系统、登录与到期时间，可逐台退出，不表示实时在线状态或地理位置。

从此前支持记住设备的版本更新时，无需新增数据库迁移。已有 JWT 会话和 Cookie 保持原有效期，退出并重新登录后改用固定 7 天。数据库的历史 `persistent` 列保留兼容，新会话固定写入 `true`，不再作为登录选项或设备响应字段。

公开响应的本地缓存最多保留 7 天、120 条且总响应体不超过 8 MiB。登录后的私有响应不写入本地缓存。离线展示要求至少完成一次在线访问和 Service Worker 安装；第一次访问时完全离线无法展示未缓存内容。数据在其他设备修改后，本机公开内存缓存最多延迟 60 秒更新，离线副本要等恢复网络重新读取后更新。

## GitHub Actions 自动部署

- `.github/workflows/ci.yml` 在 push / PR 运行类型检查、`pnpm check`、部署脚本测试、Web 构建与 `wrangler deploy --dry-run`。
- `.github/workflows/deploy.yml` 仅发布 `main` 分支通过 CI 的提交；采用固定并发组防并发覆盖，不会自动创建 D1 数据库。

必需 Actions **Secrets**：

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`
- `ADMIN_PASSWORD`
- `SESSION_SECRET`

可选 Actions **Variables**：

- `NAME`：已有 D1 数据库名（默认 `nav`）
- `D1_DATABASE_ID`：已有 D1 数据库 ID（建议显式配置，须与 `NAME` 同时命中）
- `SITE_URL`：公开站点地址（如 `https://nav.example`），配置后自动执行线上冒烟

流水线按序执行：固定提交校验 → 全量检查与构建 dry-run → 确认唯一目标 D1 → 记录 Time Travel 恢复点与迁移清单 → 执行迁移 → 发布 Worker → 冒烟测试。

## 备份、恢复与回滚

- **离线备份**：在管理后台导出 JSON v2（含私有书签，妥善保管；不含站点设置与 secrets）。因库内含 FTS5 虚拟表，Cloudflare D1 不支持对含虚拟表的库执行完整 `wrangler d1 export`，勿将其作为完整备份方案。
- **代码回滚**（仅回退 Worker 版本，不回退 D1；先确认旧代码兼容当前 schema）：

```bash
pnpm exec wrangler versions list --config wrangler.jsonc
pnpm exec wrangler rollback <WORKER_VERSION_ID> --config wrangler.jsonc
```

- **数据库恢复**（D1 Time Travel 会回退 bookmark 之后的全部写入、schema 与迁移记录；先暂停写入并记录当前 bookmark 与恢复返回的 `previous_bookmark`）：

```bash
pnpm exec wrangler d1 time-travel info DB --config wrangler.jsonc --json > recovery-current.json
pnpm exec wrangler d1 time-travel restore DB --bookmark=<BEFORE_MIGRATION_BOOKMARK> --config wrangler.jsonc
```

恢复后核对迁移状态、书签与分类数量、私有权限与全文搜索，再运行冒烟验证。
