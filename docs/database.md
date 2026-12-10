# 数据库与迁移

## 数据模型

Drizzle 表结构定义位于 `src/worker/schema.ts`。当前 D1 结构由 `migrations/` 中全部迁移依次形成；FTS5 虚拟表与同步触发器定义在迁移 SQL 中，核对数据库行为时需要同时查阅 schema 和迁移。

1. `0000_baseline.sql` 建立书签、标签关联、设置和 FTS5 全文索引。
2. `0001_adorable_apocalypse.sql` 加入分类树及书签分类关联。
3. `0002_lucky_pretty_boy.sql` 加入分类和书签的公开/私有权限字段。
4. `0003_category_depth.sql` 将深层分类提升为原一级下的二级，并安装两层写入约束。
5. `0004_query_indexes.sql` 补充分类直属分页覆盖索引 `bookmarks_category_status_created_idx` 与回收站规范化 URL 部分索引 `bookmarks_url_normalized_deleted_idx`。
6. `0005_bookmark_sort_order.sql` 为 `bookmarks` 新增 `sort_order` 列（按 `category_id` 分组、以 `created_at ASC, id ASC` 为现有记录回填序号），并安装覆盖索引 `bookmarks_category_status_sort_idx`。
7. `0006_common_category_and_scoped_url.sql` 将全局 URL 唯一索引替换为按分类与未分类分别去重的两个部分唯一索引；为 `categories` 新增 `system_key` 列与唯一索引、接管或创建默认置顶的内置「常用」一级分类（`system_key = 'common'`），将原活动置顶书签按有效私有权限保护复制入内置「常用」，并安装防止删除或降级的保护触发器；保留弃用列 `bookmarks.is_pinned` 以兼容滚动发布。
8. `0007_perf_indexes.sql` 移除被复合前缀覆盖的冗余索引 `bookmarks_category_idx`，新增后台全量分页索引 `bookmarks_created_id_idx`、活跃分类可见性排序部分索引 `bookmarks_active_category_vis_sort_idx`、活跃公开列表索引 `bookmarks_active_vis_created_idx` 及分类可见性父子索引 `categories_visibility_parent_idx`。
9. `0008_import_url_index.sql` 新增未删除书签跨分类匹配部分索引 `bookmarks_url_normalized_active_idx`（`(url_normalized) WHERE deleted_at IS NULL`），优化导入时按规范化 URL 批量匹配的索引扫描；同时在 `migrations/meta/` 同步维护最新 Drizzle 快照以保持 `drizzle-kit` 基线一致。

`categories.parent_id` 建立最多两层的树形层级；每个书签最多属于一个分类。书签与标签通过 `bookmark_tags` 多对多关联。删除书签是软删除，永久删除会移除记录；活动、归档和回收站状态由 `archived_at`、`deleted_at` 表示。

数据库中的分类和书签权限字段默认私有，`0002` 迁移也为已有数据采用私有默认值。业务层新建内容使用设置中的默认权限，有效权限按祖先链计算，详见[架构中的权限继承](architecture.md#权限继承)。

## 索引与触发器

规范化 URL 对未删除书签建立按分类作用域的部分唯一索引（`bookmarks_category_url_normalized_idx` 限定 `(category_id, url_normalized) WHERE deleted_at IS NULL AND category_id IS NOT NULL`，`bookmarks_uncategorized_url_normalized_idx` 限定 `(url_normalized) WHERE deleted_at IS NULL AND category_id IS NULL`），允许不同分类及未分类保有相同网址的独立书签副本，同时禁止同分类或未分类内部重复；旧记录进入回收站后可重新添加到对应作用域。`bookmarks.is_pinned` 物理列在 `0006` 阶段继续保留以支持滚动发布期间旧 Worker 读取，业务代码不再读写或暴露。分类、标签与状态查询使用相应的 D1 索引；`0007_perf_indexes.sql` 移除了已被复合索引前缀覆盖的 `bookmarks_category_idx`，并补充了面向活跃公开书签、手工排序与后台全量分页的覆盖/部分索引。

鉴于两层分类约束已由数据库触发器强制维护，书签与分类、标签的权限继承及子树筛选采用非递归两层连接与索引子查询，避免 `WITH RECURSIVE` CTE 带来的重复扫描。

`bookmarks_fts` 使用 FTS5 索引标题、描述和 URL，由数据库触发器随书签增删改同步。表结构变更时需检查相关索引与触发器，不能只修改 Drizzle schema。

`categories_depth_insert` 与 `categories_depth_update` 拒绝非根父级、自引用，以及把含子分类的分类移入其他一级；固定标记 `category_depth_limit` 由 Worker 映射为校验错误。`categories_system_insert`、`categories_system_update` 与 `categories_system_delete` 拒绝内置系统分类（`system_key IS NOT NULL`）被删除、降级为二级或篡改 `system_key`；固定标记 `system_category_protected` 由 Worker 映射为校验错误。Drizzle 不表达这些触发器，schema 保留对应迁移注释。

`0003` 先快照原树的根、深度、有效私有状态和遍历顺序，校验每个节点可从根到达；循环或失效父链会中止迁移。三级及更深节点保留 ID、slug 和书签关联，挂到原根下，按原树顺序追加到原二级之后；失去私有祖先保护的提升节点显式设为私有。原根为私有时继续继承，不额外固化原来公开的节点。完成归整后再安装约束，迁移作为原子批次验证。

## 迁移维护

- 变更表结构时同步修改 schema，并新增递增迁移；可用 `pnpm db:generate` 生成迁移后审查 SQL，确认索引、触发器与现有数据的兼容性。
- 已发布的迁移保持不变；升级按顺序应用尚未执行的 SQL，不通过重置数据库代替升级。
- 生产迁移的检查、恢复点与清单记录顺序遵循[部署流程](deployment.md#手动部署)。
- 发布期间迁移先于新代码上线，旧 Worker 必须能继续使用新 schema。字段改名、删除、类型变化等使用分阶段兼容迁移：先增加字段/结构并兼容两套读写，完成数据回填和新代码部署，确认旧版本退出后再移除旧结构。代码回滚也必须符合此兼容窗口。`0003` 不删除或改名字段，旧 Worker 的合法两层读写继续可用；迁移生效后旧 Worker 创建第三层也会被数据库拒绝，应紧接着发布新 Worker 以提供新的校验反馈和界面。回滚代码不会还原被提升的父链；恢复原层级需要迁移前的恢复点。
- 本地使用 `pnpm db:migrate:local` 应用未执行迁移（脚本按 Wrangler D1 绑定名 `DB` 执行），D1 状态保存在 `.wrangler/state`；验证新库初始化与已有数据库升级路径，并运行覆盖变更的 Worker 集成测试。
- 远程迁移前的备份、目标确认与执行流程见[部署](deployment.md)。`pnpm run deploy` 不会自动应用数据库迁移。

普通书签保存、标签合并与删除使用单个原子 batch；数据库写入失败会回滚该操作的本体、标签与关联变更，包含触发器维护的全文索引。批量导入仍按[传输规则](import-export.md#导入)允许部分写入。

## D1 查询预算

按 [D1 官方限制](https://developers.cloudflare.com/d1/platform/limits/)，每条 SQL 最多 100 个绑定参数、100 KB SQL 文本，最长运行 30 秒；一次 Worker 调用的 D1 查询上限为 Free 50 次、Paid 1000 次。`batch()` 中每条 SQL 仍分别受参数和长度限制，不能用批处理掩盖超限查询。

批量 ID 查询按绑定参数预算分块，为其他条件参数预留位置。分类排序与书签排序最多分别接收 500 个 ID，校验分块完成后均按每 30 条记录一条 `CASE ... WHEN` 语句（≤ 90 参数）在单次 `batch()` 原子写入，避免产生 N 条独立更新或在后续 ID 无效时留下部分排序；书签局部重排保留原分页槽位。导入新分类先按层分组（根分类/依赖已有父级 → 依赖新建根的子分类），每 15 行（90 参数）一次批量 `INSERT ... RETURNING` 写入并直接回填 `parent_id`；导入新书签每 8 行（96 参数）一次批量写入。文件大小限制不等于数据库预算；大批量导入/导出还要控制 SQL 次数与每页关联数据的大小，按账户方案验证可处理的数据规模。

标签替换 module 在内部按最多 100 条书签替换缓冲，标签及关联写入各按 40 行分块，并安全拆分超过容量的单次输入；调用者不负责计算标签 SQL 的参数预算。缓冲跨越书签插入或更新的小批次，避免每个小批次重复删除关联、创建标签和解析标签 ID。共享标签的代表性场景中，25 条新增书签的标签处理最多 4 次查询，100 条更新书签最多 6 次；这些预算不包含书签本体写入与导入预检，也不代表任意标签分布的总调用预算。

列表应先限制有界页，再读取该页标签，避免对全部匹配记录先做关联分组。分页排序与索引同时审查，用代表性数据量的 `EXPLAIN QUERY PLAN` 判断扫描、临时排序和 FTS 路径，再在 D1 观察查询耗时与 `rows_read`；本地 SQLite 的查询计划不能代替线上延迟测量。

备份导出单独投影显式权限和备份字段：分类读取保留排序与层级，但不连接书签计算计数；书签以 300 条游标页先限制记录，再聚合该页标签（JSON 格式）。HTML 导出通过单次分页全量扫描（每页 300 条）并在内存中按 `categoryId` 分桶输出，消除按分类逐个查询的 N+1 问题，确保 60+ 分类导出仍稳定落在 D1 Free 单次调用 50 次查询预算内。读取策略与流协调集中在备份导出 module，交互列表的筛选和有效权限规则独立维护。

导入匹配按最多 90 个规范化 URL 分块读取必要字段；未删除记录与回收站记录分别查询，只处理输入涉及的状态。历史空规范化值使用兼容回退查询；匹配记录保留权限投影，不经过交互 DTO，也不逐条查询旧备份书签。120 条旧备份更新的代表性测试限制读取查询不超过 8 次，并排除计数和标签聚合；该预算不包含书签及标签写入，不代表生产耗时或任意删除历史数量下的读取成本。

## 恢复验证

Time Travel 恢复会同时回退数据、schema 与迁移跟踪，恢复后重新核对 Worker 版本兼容性，不直接假定重新部署即可修复。核对分类层级、书签活动/归档/回收站数量、标签关联、私有祖先权限和全文搜索；修改 FTS 结构时验证虚拟表与全部同步触发器一致。

备份范围、FTS5 导出限制、原库恢复与代码回滚的命令和边界统一见[备份、恢复与回滚](deployment.md#备份恢复与回滚)。
