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
