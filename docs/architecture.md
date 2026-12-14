# 架构与服务边界

## 运行时与代码边界

项目由 Cloudflare Worker、D1 和 React Web 组成，Web 构建产物输出到 `dist/web`。`wrangler.jsonc` 将该目录配置为静态资源，并启用单页应用回退；`/api`、`/api/*` 和 `/health` 先进入 Worker，其余静态资源由 Cloudflare 静态资源路由提供。Worker 不再手动回退或读取前端静态文件。

`src/worker/index.ts` 导出 Hono 应用。路由负责 HTTP 参数验证、单次业务调用与响应输出，`src/worker/services/` 与 `src/worker/settings.ts` 负责业务规则、D1 访问及完整跨端 DTO 组装（含默认站点图标推导、公开设置投影与经由窄 `IconProxySigner` 适配器注入签名图标代理地址），`src/worker/transfer/` 负责备份格式。跨端 DTO、端点、API 客户端、首屏导航落点解析（`src/shared/navigation.ts`）、公开设置投影（`src/shared/settings.ts`）、主题推导（`src/shared/theme.ts`）与标签规范化恒等式（`src/shared/tags.ts`）位于 `src/shared/`。Oxlint 限制 shared 反向依赖运行时、Worker/Web 相互依赖、前台依赖 `features/admin`，以及共享书签 Hook（`features/bookmarks/use*.ts`）依赖 `components/ui` 或后台呈现；覆盖相对路径与项目别名。Web 统一使用 `@/*` 路径别名与 `ES2023` 编译目标，按功能组织在 `src/web/features/`（前台 `features/navigation/`、后台 `features/admin/`），前后台共享 `src/web/components/ui` 精简基础组件、`DialogPanel`、`ConfirmDialog`、`BookmarkForm`、`CategoryTreeSelect`（表单选分类、后台分类筛选与 `BookmarkCopyPicker` 共用）、`ThemePaletteControls` 及根布局全局 `Toaster`；书签编辑状态与提交规则提取到 `useBookmarkEditor`，组件与视觉规范见 [DESIGN.md](../DESIGN.md)。

Worker、Web、shared 分别使用独立的 TypeScript 配置，隔离 Cloudflare Worker、浏览器和共享代码的运行时类型。测试统一放在 `test/`，分为 `unit/` 和 `worker/`。

普通书签保存、复制与标签合并、删除的数据库写入以操作为单位原子提交；数据库中途失败不保留该操作的部分变更。书签新增、更新与复制将彼此独立的校验与排序序号查询通过 `Promise.all` 并行执行，减少串行 D1 往返；`createBookmark` 在服务层内部单次轻量读取图标代理与默认可见性配置，完成默认站点图标推导与签名代理地址组装，路由层不再手工编排设置读取或拼装半成品 DTO。标签替换与批量操作在批内通过 `(category_id, url_normalized, deleted_at IS NULL)` 精确锁定新增记录，避免跨分类同 URL 时相互覆盖标签。普通新增、编辑将书签本体、标签创建和关联替换编入同一个 D1 batch，任一 SQL 失败会整体回滚。提交后的网络或响应读取失败仍需通过刷新确认最终状态。

导入继续使用 `withBookmarkTagWrites` 的作用域回调，内部负责跨批缓冲、D1 参数分块和退出收尾；导入在新增和更新阶段各使用一个作用域，保持跨书签批次聚合。该作用域与标签替换不保证原子性，失败与部分写入规则见[导入与导出](import-export.md#导入)。

备份导出由 `src/worker/services/transfer-export.ts` 集中负责预检、分类读取、有界书签读取和两种格式的流协调。读取直接投影为备份字段，不经过交互书签 DTO，也不计算分类计数或有效权限；JSON 与 HTML 继续使用各自现有的格式生成过程。备份导入采用“零 I/O 纯内存规划 + 薄分块执行”架构：`src/worker/transfer/plan.ts`（`planTransferImport`）接收目标库最小快照、解析后的备份数据与冲突策略，零数据库依赖地完成引用与环校验、三层及以上分类拍平、内置「常用」映射、回收站多重集时间戳匹配、旧版置顶合成副本、权限固化与排序序号分配，并输出确定性的分类与书签变更批次及导入摘要；`src/worker/services/transfer.ts` 仅负责按 URL 分块读取最小快照、按 D1 单语句参数上限分块落库、两阶段标签同步与结构化观测日志，格式规则见[导入与导出](import-export.md)。导入按输入 URL 分块读取匹配记录，区分未删除与回收站记录；普通匹配带未删除条件以复用 URL 唯一索引，历史空规范化 URL 单独读取并兼容匹配，不计算交互计数或标签聚合。

Wrangler 配置中的绑定声明生成到 `src/worker/bindings.d.ts`；密钥声明单独维护在 `src/worker/env.d.ts`（可选的 `SESSION_SECRET` 补充在 `src/worker/types.ts`）。生成与一致性检查命令见[使用与本地开发](usage.md#常用命令)。

Web 构建通过前置插件直接编译复用 `src/shared/theme.ts` 的 `src/web/appearance-init.ts` 并注入首屏防闪烁内联脚本，再由后置插件自动生成静态资源 `_headers`：CSP 仅允许本站脚本并设置 `base-uri 'none'`，按最终 HTML 计算内联主题初始化脚本的 SHA-256；自定义图标和背景图片允许 `'self' https: http:`（不再放行 `data:` 图片），动态样式保留内联支持。静态页面禁止嵌入框架，并设置 `nosniff`、`no-referrer`、`Permissions-Policy`、`Cross-Origin-Opener-Policy: same-origin-allow-popups` 与 `Cross-Origin-Resource-Policy: same-origin`；API 响应头契约见 [API 与权限](api.md#基础规则)。带内容哈希的 `/assets/*` 使用一年 `immutable` 浏览器缓存，静态图标（`/favicon.ico`、`/hm-*.svg`、`/icons/*`）使用 7 天 + 30 天 `stale-while-revalidate` 缓存，HTML 继续按平台默认规则重新验证。

## 图标代理与多级缓存

站点与搜索引擎图标通过同源签名接口 `GET /api/v1/icons/proxy` 提供多级缓存，避免每次首屏直连第三方 favicon 服务或绕过私有权限：

- **三级缓存链路**：前端内存有界失败缓存（上限 500 条、10 分钟 TTL，防止失败图标在切页时反复请求）→ 浏览器 `Cache-Control`（公开图标 7 天 `max-age` + 30 天 `stale-while-revalidate`，私有图标 `private, max-age=604800`）→ Cloudflare 边缘 `caches.default`（仅缓存 `scope=public`，命中时不查 D1；`scope=private` 校验管理员身份且绝不写入共享边缘缓存）。
- **无状态 HMAC 签名与自动失效**：`iconProxyUrl` 由书签、聚合启动与设置业务模块通过请求级窄 `IconProxySigner` 适配器（生产为 WebCrypto HMAC-SHA256，测试可注入纯内存确定性实现；模板摘要仅在单次适配器实例内复用，不保留模块级可变缓存）对 `(scope, d/u, pv)` 签名签发，无需查库鉴权；其中 `pv` 为当前 `faviconProxyUrl` 模板摘要，管理员修改图标代理模板后 URL 自动变更、旧缓存自然失效，且服务端 `getPublicSettings` / `bootstrap` 与前端设置缓存更新共用 `src/shared/settings.ts` 的 `toPublicSettings` 单一公开字段投影出口。内网/环回等非公开主机直接返回 `iconProxyUrl: null` 跳过无效代理请求。
- **双模式上游抓取与安全隔离**：带 `u` 的自定义图标优先直连目标地址、失败回退至域名代理模板；域名模式优先请求已配置代理模板、失败回退至 `https://<host>/favicon.ico`。抓取全程执行 IPv4/IPv6 SSRF 校验、512 KiB 体积上限与内容类型白名单校验；SVG 响应附加 `Content-Security-Policy: sandbox`；上游不可用时返回 1 小时负缓存 `404`。首屏首个可见书签分组的图标优先使用 `loading="eager"`（前若干张设置 `fetchPriority="high"`）加速呈现。

分类最多两层，跨端限制定义在 `src/shared/category-rules.ts`；创建与移动先做服务校验，数据库触发器兜底防止并发写入产生第三层。导入先校验原始及合并树的引用和循环，再将新深层分类提升为原一级的二级并保留原私有保护。表结构、索引、触发器与迁移维护规则见[数据库与迁移](database.md)。

## 运行观测

每次 Worker 请求生成内部请求关联 ID。导入、导出和导出预检使用结构化日志记录操作、格式、阶段、累计已完成数量、耗时和结果；各阶段及最终事件沿用同一关联 ID。导入计数在批次写入成功后累积，标签收尾失败不会被记为整个导入成功。导出在源流生成完毕后记录成功，不能据此保证客户端已下载或落盘；取消和流中途失败分别记录结果，响应创建不代表导出完成。

日志只保留计数、固定阶段和错误类型、允许的数据库错误码及原因链；双重失败保留操作和收尾两个角色。全局异常也只记录安全错误元数据，不输出 SQL、参数、原始错误消息、书签字段、备份内容或认证信息。生产延迟与读取成本仍需通过平台观测验证。

## 权限继承

每个分类和书签都有显式 `public` 或 `private` 权限。有效权限按当前分类祖先链计算：书签自身为私有，或所在分类及任一祖先为私有时，书签有效权限为私有。祖先私有不能被后代或书签的显式公开设置覆盖。纯内存有效权限计算与脱离私有路径时的显式私有固化规则统一收敛在 `src/worker/visibility-rules.ts`（由书签复制、分类删除与零 I/O 导入规划器共用）；数据库可见性条件由 `src/worker/visibility.ts` 以显式参数化表别名/列引用构造，消除硬编码裸别名假设，分类列表投影（`categorySelect(false)`）的公开活动书签计数自身即包含完整的分类与祖先公开校验。

新建分类和书签默认遵循设置中的默认权限；全新安装的默认值为公开。数据库字段与升级时的默认值见[数据库与迁移](database.md#数据模型)，导入权限默认值与兼容行为见[导入与导出](import-export.md#导入)。访客看不到私有内容、私有分类和私有内容产生的计数或标签。

移动书签或分类会按新分类路径重新计算有效权限。显式公开的内容如果移出私有分类，可能会对访客公开；将私有分类改为公开也可能公开显式公开的后代内容。显式设为私有的后代仍保持私有；管理界面对移动操作有提示。复制受继承私有保护的书签到公开分类或未分类时，系统自动把副本显式写入为私有。删除分类时，子分类上移到被删分类的父级；与未分类网址冲突的书签原子软删进入回收站，其余转为未分类；两类书签均在删除前固化原先依赖被删私有路径的权限，避免因删除而公开。

## 分页与查询行为

前台分类浏览与站内搜索采用自动全量游标拉取（前端按每批 100 项沿 `nextCursor` 连续拉取直至完成），后台表格采用页码分页以支持精确总数导航。分类浏览各分组使用 `categoryOnly=true` 查询直属书签，默认分类筛选及站内搜索仍覆盖子树；页面加载行为见[使用与本地开发](usage.md#分类浏览与轻管理)，排序及请求/响应契约见 [API 与权限](api.md#书签列表与搜索参数)。

首页默认打开受保护的内置「常用」一级分类（`systemKey === 'common'`），以 `CategoryGroups` 平铺直属与二级分组并支持拖拽排序；若访客无可见分类则优雅降级为未分类列表。前后端统一调用 `src/shared/navigation.ts` 的 `resolveNavigationLanding` 计算站内搜索判定、默认「常用」优先回退、二级分类向可见父级溯源、未知/无权分类回退及无可见分类降级未分类，确保冷启动预取分组集合与客户端挂载范围完全一致。冷启动访问 `/` 时，前端入口通过托管于 Jotai store 的一次性水合通道提前发起聚合接口 `GET /api/v1/bootstrap` 预取（每组最多预取 100 项，默认预取前 6 个分组及当前选中子分类），`useAuth` 结算后按认证身份一次性回填认证态、`PublicSettings`、默认权限缓存与待消费快照，`NavigationPage` 首次挂载通过 `feedCache.hydrateEntries` 批量注水并跳过重复首屏请求（若单组超过 100 项则自动从游标续拉剩余页），挂载提交后立即同步销毁已消费快照；身份切换或会话失效时立即中止在途预取、递增代数并清空未消费快照，不再依赖固定延时清理定时器或散落手动置空。首页仅挂载当前一级的直属与全部二级分组，各组选中所属一级后立即并发全量拉取，其他一级不读取书签；其中第 3 个及以后的分组保留纯 CSS `content-visibility: auto`（`.deferred-group`）优化长列表渲染。未分类与站内搜索同样自动沿游标全量拉取。页面级书签流缓存协调器（`bookmarkFeedCache.ts`）彻底封装内部快照映射与键序列化格式，对外仅按结构化查询范围提供读取协调、批量预取注水（遵循 24 条 LRU 容量淘汰上界）以及面向命令面板的去重近期书签汇总接口（`collectRecentBookmarks`）；切换取消旧请求并阻止迟到响应写入，新增、编辑与复制通过版本失效清除内容缓存并刷新索引。缓存属于当前身份和页面挂载，不持久化；协调器对仍在途的旧读取临时保留已提交补丁，读取结束或取消后销毁，之后的新读取直接采用服务端结果。

在首屏与弹窗加载方面，前后台共用的 `BookmarkForm`、命令面板与分类抽屉均采用按需懒加载：编辑器模块在已登录空闲期（`requestIdleCallback`）及触发按钮悬停/聚焦时静默预加载；`vite.web.config.ts` 通过 `manualChunks` 将 Base UI（`vendor-base-ui`）、React（`vendor-react`）、Router（`vendor-router`）与图标库（`vendor-icons`）拆分为独立稳定的缓存块。

前后台通过 `useBookmarkMutations` 与 `useBookmarkReorder`（均位于受 `oxlint` 零 UI/后台依赖约束的 `src/web/features/bookmarks/use*.ts` 体系）共用书签保存、复制到分类、状态变更及乐观重排协调能力，统一处理重复/并发提交保护、作用域签名切换过期忽略、401 未授权透传、失败精确回滚与关联索引刷新规则。单容器可排序列表 `src/web/lib/sortable.ts`（`useSortableList`）在内部持有键盘拾取期间的未提交预览顺序并对外提供派生展示序列 `orderedItems`，退出取消直接丢弃内部预览草稿而不污染外部缓存或分页状态，对外写入接口收缩为单一原子的 `onCommitOrder` 确认提交回调，同时保留容器级作用域视图过渡（`element.startViewTransition`）、WAAPI FLIP 回退、`prefers-reduced-motion` 抑制与单一 `role="status"` 合并播报。调用者收到已提交的书签变更后，分别执行前台游标缓存更新或后台页码刷新，无需传入任意写入函数或选择是否刷新关联索引。索引刷新以同步失效通知发出，不等待读取完成；保存成功表示写入已提交，后续索引失败由对应资源显示错误和重试。同一书签（或新增提交）仍有请求时，后续写入明确报错，避免把不同操作静默当作重复提交；不同书签可并行写入。保存失败传播给编辑器以保留草稿，其余失败由各自呈现反馈。页面卸载后停止旧内容与索引刷新；完成反馈继续交由呈现处理，前台忽略旧页面提示，后台共享提示可跨管理页面保留。确认对话框和成功文案属于后台呈现，共享写入 module 不依赖 Toast 或任何外观。

页码模式需要额外计数查询；计数只连接筛选必需的表，不做列表投影中的标签聚合，以避免重复处理标签关联。

列表、搜索和导出都先在物化 CTE 中执行权限过滤、排序与分页，再为该页聚合标签和分类，避免先对全部匹配书签展开标签关联。游标模式多取一条以判断后续页面；页码模式的独立计数保留完整筛选条件。该实现限制了关联聚合的数据量，实际 D1 耗时和读取费用仍需按生产数据量观测。

## 页面路由与身份边界

`/` 为统一首页，`mode=site|web` 区分搜索行为，`category` 是当前分类的唯一来源；一级点击展示该一级下的全部分组，不再提供二级切换条；旧二级 slug 在浏览模式展示同级分组并定位对应标题，在站内搜索模式仍限定该二级范围。`useCategoryBrowse` 统一读取 Router location、模式偏好和历史条目标识，仅在内存保存滚动快照，不再维护各一级的独立选择。历史切换恢复 URL 分类与筛选，在缓存内容呈现后恢复滚动；其他路由继续交由 Router 恢复。旧入口映射及搜索范围见[使用与本地开发](usage.md#搜索与链接兼容)。

认证状态切换会重建 RouterProvider 及导航页，卸载原身份的列表、分类、标签与编辑状态，并使全局 API 请求失效。服务端按 `SESSION_SECRET` 在模块内缓存导入后的 HMAC `CryptoKey` 以减少重复密钥导入开销，并独立验证每次请求的权限，认证协议见 [API 与权限](api.md#基础规则)；会话检查失败时的页面恢复行为见[使用与本地开发](usage.md#分类浏览与轻管理)。

公开设置按 Jotai store 合并正在进行的请求；已保存设置会使较早的读取结果失效。公开设置可缓存复用，私有内容不进入 localStorage。明暗主题、预设/自定义主题色、视图密度、壁纸遮罩与模糊度、前后台桌面侧边栏折叠偏好及后台设置页预览草稿统一收敛在 `src/web/features/settings/store.ts` 与 `src/web/hooks/useAppearance.ts` 的 Jotai 状态作用域内：仅根路由布局（`__root.tsx`）挂载唯一 `AppearanceDomSync` 负责系统主题监听、根元素配色变量与前台壁纸同步；设置页草稿激活期间来自侧边栏或命令面板的即时写入会同步协调持久化基准与当前草稿，离开设置页未保存时自动丢弃未提交字段；本地存储受限时全部外观与侧边栏偏好统一回退至会话内存。新建分类/书签的默认访问权限（`useVisibilityDefaults`）同样通过 Jotai 共享缓存并随 `bootstrap` 与后台保存刷新，登出或会话失效时立即清空，避免每次打开新建/编辑弹窗重复请求；重试入口与可见行为见[使用与本地开发](usage.md#产品页面)。
