# 部署

## 环境要求

需要 Node.js `>=24`、pnpm `>=12` 和 Cloudflare Workers/D1 账户。本地启动见[使用与本地开发](usage.md#本地启动)，迁移约定见[数据库与迁移](database.md)。

## 部署目标与隔离

`wrangler.jsonc` 的 `name` 是 Worker 名称，D1 通过 `DB` 绑定。发布前必须将占位 `database_id` 替换为目标库 ID。保留登录限流绑定 `AUTH_RATE_LIMITER` 及其 namespace，调整前确认未被其他 Worker 共用。

当前没有独立 staging 环境。预览或演练时使用独立的 Worker、D1 和 secrets 配置，并通过 `--config` 显式指定。预览 Worker 不得绑定生产库。执行远程命令前核对账户、Worker 名称和 D1 名称/ID。

## 手动部署

首次部署先创建数据库并将返回的 ID 写入 `wrangler.jsonc`。升级时跳过创建：

```bash
pnpm exec wrangler d1 create nav
```

从固定提交执行检查和打包：

```bash
pnpm install --frozen-lockfile
pnpm cf:types:check
pnpm check
node --test .github/scripts/*.test.mjs
pnpm build
pnpm exec wrangler deploy --dry-run --config wrangler.jsonc
```

首次部署时交互式设置 secrets，避免将值写入命令历史。仅在需要轮换时对已有部署执行：

```bash
pnpm exec wrangler secret put ADMIN_PASSWORD --config wrangler.jsonc
pnpm exec wrangler secret put SESSION_SECRET --config wrangler.jsonc
```

检查通过后核对账户和目标 D1，并先记录恢复点。`time-travel info` 直接访问远程库，不需要 `--remote`；应在 `migrations list` 前运行，因为 Wrangler 可能在查询迁移清单时初始化迁移跟踪表：

```bash
pnpm exec wrangler whoami
pnpm exec wrangler d1 info DB --config wrangler.jsonc
pnpm exec wrangler d1 time-travel info DB --config wrangler.jsonc --json > recovery-before.json
pnpm exec wrangler d1 migrations list DB --remote --config wrangler.jsonc
```

确认恢复点文件中的 `bookmark` 非空，并记录提交、Worker 版本、账户、数据库 ID 和待执行迁移。然后应用迁移并发布已验证的构建：

```bash
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.jsonc
pnpm exec wrangler deploy --config wrangler.jsonc
```

若要运行线上冒烟测试，先设置站点源地址。PowerShell 使用 `$env:SITE_URL = 'https://nav.example'`，Bash 使用 `export SITE_URL=https://nav.example`，再执行：

```bash
node .github/scripts/deployment.mjs smoke
```

脚本检查 `/health` 和未认证的 `/api/v1/bookmarks?limit=1`，拒绝 HTML 回退、重定向、数据库错误或私有数据。发布后的人工检查项见[测试指南](testing.md#发布前人工检查)。

`pnpm run deploy` 会构建 Web 并部署 Worker，但不会应用迁移。生产流程在迁移前完成构建验证。任何检查失败都应停止发布；兼容规则见[数据库与迁移](database.md#迁移维护)。

## GitHub Actions 部署

`.github/workflows/ci.yml` 在 push 和 pull request 上运行绑定类型检查、`pnpm check`、部署脚本测试、Web 构建和 Worker dry-run。部署工作流仅发布 `main` 上通过 CI 的提交；手动触发也只接受 `main`。部署前会重新验证并核对 checkout 的提交。

推送 `main` 会启动上述自动发布链；本地合并不会触发 Actions。

仓库需要配置以下 Actions secrets：

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`
- `ADMIN_PASSWORD`
- `SESSION_SECRET`

以下 Actions variables 可选：

- `NAME`：已有 D1 数据库名称，默认为 `nav`。
- `D1_DATABASE_ID`：已有 D1 数据库 ID，建议显式配置。设置时必须与 `NAME` 同时命中；不设置时只接受唯一的同名数据库。
- `SITE_URL`：发布后的公开站点源地址，例如 `https://nav.example`，用于健康与实际 D1 读取冒烟验证。

工作流不会自动创建数据库；找不到目标时失败，避免名称填写错误后发布到一个新空库。首次部署应按上文明确创建，再设置 variables。Worker 名称沿用 `wrangler.jsonc`，不受 `NAME` 影响。

生产部署使用固定并发组并禁止取消正在运行的部署。GitHub 仍可能替换尚未开始的待执行任务，不保证 FIFO。仓库分支保护和 Actions 权限负责限制发布来源。

执行顺序为：固定提交、完整检查、构建与 dry-run、确认 D1、记录恢复点和迁移清单、应用迁移、发布、冒烟验证。恢复点或迁移清单记录失败时停止。Summary 记录提交、Worker/D1 标识、恢复点和待执行迁移；临时 secrets 文件会限制权限、结束后清理且不输出秘密值。

未设置 `SITE_URL` 时，Summary 明确标记线上冒烟“待人工验证”，不会声称线上检查通过。设置后冒烟失败会让任务失败，但代码可能已发布、迁移也可能已执行；按下文排查并选择恢复措施，不自动回滚数据。

## 备份、恢复与回滚

迁移前记录的 [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) bookmark 可恢复数据、schema 和迁移跟踪。保留期限以[当前平台限制](https://developers.cloudflare.com/d1/platform/limits/)为准；它不是离线备份。

长期备份可在后台导出 JSON，并验证文件可解析以及记录数量、归档和回收站状态正确。文件包含私有数据，只保存分类和书签，不包含设置、schema、迁移记录或 Worker secrets。恢复到已迁移的独立空库后，检查分类、权限、标签、状态数量和全文搜索，再切换绑定。合并规则见[导入与导出](import-export.md)。

项目包含 FTS5 虚拟表。[D1 不支持导出含虚拟表的数据库](https://developers.cloudflare.com/d1/best-practices/import-export-data/#known-limitations)，因此不能把 `wrangler d1 export` 视为完整备份。不要为日常备份删除生产 FTS 表。离线 SQL 归档方案应在隔离副本中验证表、迁移记录、触发器和 FTS 重建。

迁移失败时先检查执行结果和迁移清单。若迁移兼容旧代码，可保留数据库并重试同一提交。若应用异常但数据正确，确认旧 Worker 与当前 schema 兼容后再回滚代码：

```bash
pnpm exec wrangler versions list --config wrangler.jsonc
pnpm exec wrangler versions view <WORKER_VERSION_ID> --config wrangler.jsonc
pnpm exec wrangler rollback <WORKER_VERSION_ID> --config wrangler.jsonc
```

[Worker 版本回滚](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)不会恢复 D1。Time Travel 会撤销 bookmark 之后的写入，不应作为普通代码故障的默认处理。确需恢复时，先暂停写入和发布，保存当前 bookmark、选择兼容代码并再次核对账户和数据库：

```bash
pnpm exec wrangler d1 time-travel info DB --config wrangler.jsonc --json > recovery-current.json
pnpm exec wrangler d1 time-travel restore DB --bookmark=<BEFORE_MIGRATION_BOOKMARK> --config wrangler.jsonc
```

保存恢复结果中的 `previous_bookmark`，以便必要时撤销恢复。恢复后核对迁移跟踪、数据数量、FTS 搜索和公开权限，运行线上冒烟后再恢复写入。代码回滚和数据库恢复解决不同问题，应按故障选择。

## 静态资源与路由

Web 静态资源托管、SPA 回退和 `_headers` 策略见[架构与服务边界](architecture.md#web-安全与外观)。发布时检查页面加载及 CSP 错误。静态资源 `_headers` 不作用于 Worker API。
