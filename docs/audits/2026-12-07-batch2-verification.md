# Batch 2：后端流式性能与次级页面修复

日期：2026-12-07。实现留在工作树，未 commit、push 或部署。

Batch 1 的 16 个非共享文件与开始时的快照逐字节一致。共享的 `app.js` 仅增加文件复制上下文、Webhook 重试上下文和审批复制事件委托；`session-loader.js` 仅增加状态快照读取语义。共享测试保留 Batch 1 回归。没有修改主聊天/工作区的布局、颜色、间距、样式或文案。

## 1. Trigger / Ownership / Capacity

| 链路 | 触发、归属和容量 | 刷新、失效与失败 |
| --- | --- | --- |
| SQLite | `append` → `upsertDelta`；首条新消息立即写入，其后同会话/同项仅保留最新正文，250ms 刷新；最多 128 个缓冲会话，缓冲正文按 UTF-16 字节估算受存储预算约束 | 换项、最终消息、用户消息、终态以及正文读取、checkpoint、reconcile、snapshot、close 都刷新。定时写入失败保留待写数据，后续读取/写入/关闭重试并传播错误。只有 generation 元数据检查不触发正文刷新 |
| SQLite 留存 | 固定 SQL 文本缓存 prepared statements；总正文 bytes 增量记账；session 超过 10,000 才淘汰；既有每会话条目和总字节预算不变 | WAL + `synchronous=FULL` + `secure_delete=ON`；新库使用 incremental vacuum，旧库保留 SQLite 可兼容的 vacuum 模式。DB、WAL、SHM 为 0600；删除后 incremental vacuum / WAL truncate；close 清理侧文件 |
| Activity | 每 turn 最多每 250ms 发一次普通快照；health、observation、compaction、plan、工具/agent 状态变化立即发送；最多 200 个 turn 的合并状态 | 同/旧 revision 忽略，保留最新尾部更新；终态、epoch reset、stop 清除定时器；终态 turn 拒绝后续 activity |
| SSE 队列 | 连接所有；保留原 64 条 / 2 MiB 队列边界；相邻同 item 增量合并，同 batch 更新合并，activity 移到最新序列位置 | 不跨消息/代次边界合并；保留完整 delta 和最新 sequence；仍溢出时走原 slow-consumer reset；关闭释放队列/订阅。初始回放期间的 pending 队列同样合并 |
| SSE 鉴权 | 每连接 500ms 成功结果缓存、共享正在进行的校验；每帧同步检查 deadline（包括已知登录会话 expiresAt）和存储 revision | Auth/Identity 写入提交后 revision 同步变化；管理操作、logout/revoke 检查立即失效，share/权限关闭 hooks 保留；旧校验不能恢复已撤权流。没有同步 revision 的自定义存储继续逐帧校验 |
| 次级页面 | 管理页索引仅存在于本次 render；文件渲染缓存只保留当前文件；review 为 WeakMap；设备加载按认证代次限制为一个请求 | Blob URL 在替换/关闭/注销时释放；菜单有关闭行为；保存/复制反馈分别 3s / 2.5s 到期；旧身份回调不更新新身份 |
| 问答/审批 | 问答存储写入前重读、合并当前键；32 条 / 128 KiB，优先回执，不能容纳回执时停止发送；审批仍限制 32 个在途/未确认决定 | 已确认/过期审批优先释放跟踪槽位；未知送达不重发。动态问题与选项作为原文展示。localStorage 合并回归覆盖两个已打开标签交替写入，不声称它提供跨进程事务锁 |

250ms 写入合并不是断电前逐 token 的持久化承诺；已提交事务继续使用 FULL 同步。没有进行真实 Codex、实际手机或长时内存稳定性测量，也不将这些优化归因为生产 renderer 崩溃根因。

## 2. Implemented Changes（路径均位于 packages/codex-web/）

| 文件 | 精确入口 / 改动 |
| --- | --- |
| `src/canonical_timeline.ts` | `CanonicalTimelineStore.prepare`, `upsertDelta`, `flush`, `generation`, `reconcile`, `write`, `trim`, `transaction`, `close`：缓存 SQL，增量容量统计，行解析和 identity 复用，单项合并写入，事务回滚恢复计数，WAL 安全清理 |
| `src/runtime.ts` | `append`, `onTurnActivity`, `clearActivityEmission`, `getTimelineGeneration`, `getTurnEventReplay`, `getTurnEventSnapshot`, `stop`：接入缓冲、activity 合并/终态保护、重用 replay snapshot |
| `src/event_memory.ts` | `retainedEventSize`, `deltaSize`, `coalesceLiveEvent`, `sliceUtf8ByBytes`：WeakMap 大小缓存、合并 delta 增量计算 JSON 字节数（含跨段 surrogate 修正）、安全 UTF-8 截取 |
| `src/event_bus.ts` | `CodexWebEventReplay.snapshot`：允许服务端重用已经构造的快照；现有事件/投影容量控制保留 |
| `src/sse_authorization.ts` | `createStreamAuthorization`：有界鉴权缓存、并发校验合并、同步 revision/deadline 检查与失效竞态保护 |
| `src/auth_store.ts`, `src/identity_store.ts`, `src/hybrid_auth_store.ts` | `authorizationRevision`，前两者的 `writeState`：提交后递增版本，Hybrid 组合版本；不缓存没有版本号的自定义存储 |
| `src/server.ts` | `streamTurnEvents` 内的 `writeChunk`, `writeEvent`, `mergeQueued`, `snapshotControl`, `checkAuthorization`；`presentActiveTurnSnapshot`；`handleRequest`, `handleMultiUserRequest`, `handleAdminManagementRequest`：队列/鉴权/快照复用，以及 status opt-out |
| `public/session-loader.js` | `createLoader.readStatus`：无需快照时发送 `X-Codex-Include-Turn-Snapshot: false`；可复用已经在途的完整请求，反方向不得吞掉审批快照 |
| `public/runtime-settings.js` | `mountRuntimeSettings.schedule`, `render`：UUID/getRandomValues/时间戳后备；说明版本信息在打开页面时加载 |
| `public/admin-editor.js`, `public/admin-data.js` | `createStore.peek` 无副作用查询；`createFacade.load` 用 Set 去重分页，包括同页重复项 |
| `public/admin-ui.js`, `public/admin-ui.css` | `renderUsers`, `renderSessions`, `sortedAdminSessions`, `renderSystemPage`, `renderAdminConsole`, `bindEvents`：不创建未编辑草稿；Map 索引/预解析时间；菜单互斥、Escape/外部点击关闭、固定位置防裁切；flex 高度与父容器适配；告警、设备空态；移除重复本地化和无用 selector 监听 |
| `public/app-settings-view.js` | `renderAppSettingsSections`, `renderSiteTitleSettingsSection`, `bindEvents`：设备加载并发保护、按条件显示退出其他设备、撤销前确认、标题显式 Save 和结果反馈、Webhook Retry 绑定 |
| `public/settings-ui.js`, `public/settings-ui.css` | `createSessionSettingsSaver.show` 的保存反馈 3s 清除；合并 `.app-settings-page` 重复规则 |
| `public/session-file-viewer.js`, `public/session-file-viewer.css` | `completePreview`, `discardFullDownload`, `revokeSessionFileObjectUrl`, `renderSessionFileDocument`, `bindFullDownload`：URL 生命周期、单文件 Markdown/HTML 渲染缓存、header 复制正文/路径；移动表格 80px；合并重复规则 |
| `public/work-details-view.css` | `.work-diff-line` 的 `content-visibility` / intrinsic size；`.work-retained-reader button:disabled` 的光标与对比度 |
| `public/approval-ui.js`, `public/approval-ui.css` | `createController.renderApproval`, `evictResolved`, `resolveApproval`, `reviewValue`, `render`, `actionsFor`：容量修复、review 序列化缓存、保留展开状态、复制按钮、Deny/Cancel danger 样式 |
| `public/user-input-view.js`, `public/user-input-view.css` | `createDelivery.load/save/get/submit`, `createUserInputView.build`：存储重读合并和回执优先、读取失败不覆盖存储、动态文案不翻译、选项描述分离；移动控件 16px |
| `public/webhook-settings.js` | `renderWebhookSettingsSection`, `resetCopied`, `copyWebhookEndpoint`, `copyWebhookKey`, `rotateWebhookKey`：失败 Retry、缺失中文、复制反馈复位/身份保护、删除重复 focus restore |
| `public/app.js` | `SESSION_FILE_UI` / `appSettingsContext` 上下文与 `bindTimelineActionEvents` 现有事件委托：仅连接上述次级功能 |

## 3. OPT-01..OPT-21 Mapping

| OPT | 保留方式与证据 |
| --- | --- |
| 01 / 02 | SSE 合并不截断正文、保留 sequence 和 reset 语义；`server_sse_backpressure`, `event_bus`, `network_recovery`, `sse_consumer` 通过；真实 HTTP 订阅测试受 EPERM 阻止 |
| 03 / 04 | 本地会话缓存和 outbox 路径未替换；Batch 1 文件核对、`timeline_cache`, `public_ui` 回归通过 |
| 05 / 06 | 审批/问答/维护操作身份与未知送达保护；`approval_ui`, `user_input_view` 非 HTTP 用例、`runtime_settings`, `admin_state`, `public_ui` 通过；问答 HTTP 路由端到端用例被阻止 |
| 07 / 08 | 前后台恢复入口未改；loader 独立取消、所有权、分步读取和 snapshot 语义；`session_loader`, `network_recovery`, `public_ui` 通过 |
| 09 / 10 | Canonical generation/排序/分页与阅读位置保留；`canonical_timeline`, `runtime_canonical_timeline`, `session_reading`, `public_ui` 通过 |
| 11 / 12 | 局部渲染与 Batch 1 缓存写入合并保留；新增 SQLite 读取前 flush、单文件渲染缓存和反馈定时器；对应回归通过 |
| 13 | 身份/导航 guard 保留；SSE revision 与异步失效检查、文件旧身份测试、loader 测试通过 |
| 14 | 上传并发/归属代码未改；仅修复文件预览/下载释放；`session_file_viewer` 和既有 `public_ui` 用例通过；未单独完成真实文件 HTTP 测试 |
| 15 / 16 | Boot / Service Worker / 未读提醒的 Batch 1 文件保留；`service_worker_cache`, `session_attention`, build 和 budget 通过；built-browser smoke 被阻止 |
| 17 | 仅次级页面样式；静态/控件单测通过。实际手机、iOS zoom、桌面截图尚未验证 |
| 18 | 原压缩与资源缓存保留；production budget 通过，141,016 bytes；HTTP 编码协商和 built-public 浏览器路径受 EPERM 阻止 |
| 19 | prepared statements、reconcile 解析、文件/审批渲染复用；读取刷新和存储 revision 失效测试通过；不以缓存跳过撤权校验 |
| 20 | SQLite / replay ring / SSE 队列原预算保留；新增缓存/计时器有生命周期；`event_bus_memory`, `storage_governance`, canonical/WAL/URL 回归通过 |
| 21 | 授权和 audience 规则未放宽；Auth/Hybrid/Identity 单测、SSE cache/revision/expiry/race 单测通过；`server_auth`, `server_multi_user`, `server_timeline_authorization` 的 HTTP 验收未通过执行环境，不标记为已验证 |

## 4. Verification Results

最终结果：代码可执行的断言无剩余失败；以下失败均为 `listen EPERM: operation not permitted 127.0.0.1`，不计作通过。不得据此宣布完整集成验收通过。

| 验证 | 结果 |
| --- | --- |
| `npm run typecheck` | exit 0 |
| 指定 focused 命令（下方 A） | 841 tests：687 pass，154 fail（全部端口监听被拒）；0 skipped/cancelled |
| 自动发现补充测试 + Auth/Identity（下方 B） | 147 tests：119 pass，28 fail（全部端口监听被拒）；0 skipped/cancelled |
| 优化保留回归（下方 C） | 82 tests：81 pass，1 fail（设置 PATCH 集成用例监听被拒） |
| `npm run build` | exit 0；52 public assets，1,067,802 bytes 总构建产物（不是 critical-path gzip） |
| `npm run test:built-public --workspace packages/codex-web` | exit 1；服务器监听被拒，浏览器断言尚未执行 |
| `git diff --check` | exit 0 |
| 单独 streaming/backpressure/budget（下方 D） | 16 tests，16 pass，0 fail |
| 首屏 gzip | **141,016 / 143,360 bytes**；余量 **2,344 bytes**；与本轮前 140,752 相比增加 264 bytes |

A：用户指定的完整 focused 命令，原样运行：

```sh
node --conditions=development --import tsx --test packages/codex-web/test/event_bus.test.ts packages/codex-web/test/event_bus_memory.test.ts packages/codex-web/test/server_sse_backpressure.test.ts packages/codex-web/test/server_auth.test.ts packages/codex-web/test/server_multi_user.test.ts packages/codex-web/test/server_timeline_authorization.test.ts packages/codex-web/test/runtime.test.ts packages/codex-web/test/runtime_lifecycle.test.ts packages/codex-web/test/session_loader.test.ts packages/codex-web/test/session_file_viewer.test.ts packages/codex-web/test/frontend_budget.test.ts packages/codex-web/test/public_ui.test.ts
```

B：先查找相关测试，再运行匹配文件及新增鉴权回归：

```sh
node --conditions=development --import tsx --test packages/codex-web/test/*canonical*.test.ts packages/codex-web/test/*admin*.test.ts packages/codex-web/test/*approval*.test.ts packages/codex-web/test/*webhook*.test.ts packages/codex-web/test/*user_input*.test.ts packages/codex-web/test/runtime_settings.test.ts packages/codex-web/test/storage_governance.test.ts packages/codex-web/test/batch2_streaming.test.ts packages/codex-web/test/auth_store.test.ts packages/codex-web/test/hybrid_auth_store.test.ts packages/codex-web/test/identity_store.test.ts
```

C：与本轮相关的 Batch 1 / 恢复 / 设置回归：

```sh
node --conditions=development --import tsx --test packages/codex-web/test/session_settings_recovery.test.ts packages/codex-web/test/runtime_session_settings_writes.test.ts packages/codex-web/test/network_recovery.test.ts packages/codex-web/test/sse_consumer.test.ts packages/codex-web/test/ui_localization.test.ts packages/codex-web/test/service_worker_cache.test.ts packages/codex-web/test/session_reading.test.ts packages/codex-web/test/timeline_cache.test.ts packages/codex-web/test/session_attention.test.ts packages/codex-web/test/markdown_cache.test.ts packages/codex-web/test/work_details_dates.test.ts
```

D：最后一个事件大小计算改动的 focused 回归：

```sh
node --conditions=development --import tsx --test packages/codex-web/test/batch2_streaming.test.ts packages/codex-web/test/server_sse_backpressure.test.ts packages/codex-web/test/frontend_budget.test.ts
```

回归证据包括：1,000 个 delta → 首次写入 1 次、读取时再写入 1 次且版本/正文一致；250ms 定时与 close 刷新；WAL 模式/权限/删除/重开；live 和 initial-replay pending 队列合并；auth 缓存/撤权 revision/异步竞态/deadline；UTF-8 字节截取的 surrogate 安全；非 HTTPS UUID 后备；peek 与分页去重；菜单关闭和边界计算；两标签回执合并与原文选项；审批容量、review 缓存；Webhook retry/复制复位；Blob 回收与 Markdown/HTML memo；保存反馈到期。

现有 SSE overflow 用例仍断言 reset 快照与背压期间到达的消息完整性：因同项连续 delta 现在可合并，增加不同 item 来真实触发原队列上限。原审批容量用例继续验证 32 个在途决定不能被驱逐；旧的“已确认记录阻塞新审批”断言改为 pending，并新增第 33 条可发送的回归。没有抬高预算或移除容量/隔离断言。

浏览器工具创建了空白隔离页，但 resize/evaluate 被工具审批策略拒绝（approval policy = never），未获得截图或真实布局结果；没有绕过限制。实际 HTTP 鉴权撤销/角色变化/分享撤销与 built-public 浏览器冒烟仍需在允许监听本地端口的环境重跑。SQLite 并发外部写入、多设备并发真实 localStorage、长时内存、真实 Codex app-server 与实体手机不在本轮已验证范围内。

## 5. 宿主机集成与真实 Chrome 回归补验（合并前最终结果）

在允许绑定 `127.0.0.1` 的宿主机环境完成上述受限项重跑，并据此捕获和修复了两处真实 Chrome 回归：

1. `public/session-reading.js`：`restore()` 构建 `data-timeline-id` 索引 Map 时改为仅保留首次出现节点（与原 `nodes.find` 语义一致），修复存在重复 `data-timeline-id` 时命中末尾节点导致自动翻窗锚点偏移的问题，并补充单测 `test/session_reading.test.ts`。
2. `public/app.js`：`handleWindowResize()` 在跨桌面/移动端布局断点时立即同步应用（取消延迟 rAF，避免跨断点绘制空帧），并在同模式 rAF 合帧前记录 `resizeFollowLatest`（由用户输入清除），避免 Chrome Scroll Anchoring 触发的被动 `scroll` 丢失“跟随底部”状态。

最终验证结果：

- `npm run typecheck`、`npm run build`（52 assets / 1,067,959 bytes）、`git diff --check`：均通过。
- `app.js` 源码 **499,825 / 500,000 bytes**；关键路径 gzip **141,086 / 143,360 bytes**（余量 **2,274 bytes**）。
- 前端专项（14 文件）**652 / 652 通过**；最终补修后 `frontend_budget` + `session_reading` + `public_ui` **546 / 546 通过**。
- 后端 HTTP / 鉴权 / 多用户 / SSE 背压 / SQLite / 次级页面集成套件（22 文件）**384 / 384 通过**（此前 154+28+1 项端口监听受限用例全部在宿主机通过）。
- `npm run test:built-public --workspace packages/codex-web`（本机 Chrome）：**通过**，`browserErrors: []`，23 项构建资源全部核验。
- 真实 Chrome Playwright（13 份 spec，桌面 + 手机竖屏，158 用例）：首轮 137 通过 / 15 视口跳过 / 6 失败；4 项 `session-reading` 回归修复后重跑 **4 / 4 通过**；剩余 2 项为 `approval-delivery.spec.js:149`（上游提交 `398b8b7` 已将 `"Status awaiting sync"` 统一为 `"Syncing"` 的既有测试预期漂移，本轮未修改该用例）。
- 仍未验证范围：线上 `https://aiops.orvibo.com/` 故障标签实时堆采样、30–60 分钟长时内存前后对照、真实 iOS Safari/PWA 与实体多设备并发。
