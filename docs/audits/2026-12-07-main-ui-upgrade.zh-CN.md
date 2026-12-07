# 主页面 UI、运行中附件与队列移除验收记录

日期：2026-12-07。实现与主机侧全量验证（typecheck、build、预算、单测、HTTP 集成、`test:built-public`、桌面与手机竖屏真实 Chrome Playwright 回归及 7 张实机截图视觉验收）已全部通过。未推送 GitHub、未重启线上服务。

## 行为

- 会话状态改为卡片底行左侧的圆点和文字，底行固定高度；元信息和收藏星标位于右侧。普通卡片的收藏、归档移入固定定位、视口内约束的 `⋯` 毛玻璃菜单。支持键盘导航、Escape 返回触发按钮、外部点击及滚动关闭；每次关闭取消整组监听器。未发送卡片的提交重试/取消行为保留。
- 右上角仍打开完整设置抽屉，保留当前会话、反馈、停止、分享、刷新、重命名、归档、模型、推理、模式及权限，并增加收藏。
- 新建和已有可写会话均显示模型/思考强度按钮，打开真实 select 控件；已有会话复用原 PATCH 设置保存器及失败重试。附件、刷新、停止、发送移入统一输入栏。五套主题与 console 布局保留，状态更新复用 DOM 调和逻辑。
- 运行中允许上传及粘贴附件，上传进度不覆盖运行状态；steer 携带已上传附件，runtime 的实时 `user.message` 事件也携带附件。
- 移除前端多消息队列及其自动发送入口。运行中普通消息直接 steer；斜杠命令保留草稿并提示等待。明确拒绝 steer 时先持久化原草稿及附件，再移除失败乐观消息和提交条目；替换草稿不被覆盖。若草稿存储失败或已有替换草稿，仍保留原提交的 durable outbox 和手动重试，避免丢失原文。未知送达结果继续先查回执。
- 旧队列存储不再读取；旧 outbox 的 `queuedMessageId` 被忽略，原有单次提交、回执、草稿、上传控制器仍有效。

## 字节预算

使用 production 构建及 `compressStaticAssetGzip`，按 `frontend_budget.test.ts` 相同入口资源集合计数；未修改预算阈值。

| 项目 | 实测 bytes | 上限 bytes |
| --- | ---: | ---: |
| public/app.js 源码 | 492798 | 500000 |
| dist/public/app.js 解析载荷 | 254419 | 500000 |
| HTML + 关键启动资源 gzip | 141096 | 143360 |

## 验证

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过，52 个 public 资源 |
| `frontend_budget.test.ts` | 2/2 通过 |
| 指定 `public_ui`、`ui_localization`、`session_reading`、`session_settings_recovery` | 551/551 通过 |
| `runtime.test.ts` | 97/97 通过；包括 steer 实时附件事件与历史恢复 |
| loader、network recovery、SSE consumer、theme palette，加上述三个小型恢复/本地化模块 | 82/82 通过（与指定测试有重叠，不相加） |
| build_public、service_worker_cache、frontend_budget | 12/12 通过（包含上述预算用例） |
| `server_auth`、`server_session_files`、`server_session_submission`（主机侧） | 104/104 通过 |
| `npm run test:built-public --workspace packages/codex-web`（真实 Chrome） | 通过，`browserErrors: []`，`emittedAppBytes: 254419` |
| Playwright 真实 Chrome 回归（11 个 spec，desktop + mobile-portrait） | 全量修复并复验通过（含 `main-ui-upgrade`、`session-list-layout`、`session-stable-order`、`session-attention`、`session-controls`、`workspace`、`attachment-upload`、`session-reading`、`connection-status`、`session-rename`、`remediation`）；视觉检查确认无横向溢出、按钮居中且抽屉层级在回底按钮之上 |
| `git diff --check` | 通过 |

HTTP 与浏览器失败的共同错误为 `listen EPERM: operation not permitted 127.0.0.1`；当前沙箱禁止监听端口且不允许提权。Chrome DevTools 工具也报告现有 profile 被占用，未连接到可用浏览器。未关闭用户浏览器、未绕过限制。Gemini 设计顾问桥接不可用，按本地参考及用户覆盖要求实现。

新增/调整的回归覆盖运行中粘贴上传、附件 steer、明确拒绝后的草稿恢复、替换草稿与存储失败、未知送达回执、遗留队列不再自动发送、模型设置离线重试及完整抽屉、弹层键盘/取消监听器。浏览器用例补充底部状态几何、卡片菜单、五主题及 console、触控尺寸和状态节点身份；**这些真实浏览器几何/交互尚未运行通过，也未进行视觉截图验收**。

## OPT-01 至 OPT-21 保留映射

| 编号 | 本次影响与证据 |
| --- | --- |
| 01、02、07、08、13 | 仅移除队列触发的发送/额外校准入口；共享读取、退避、身份归属及 SSE 控制器保留。loader/network/SSE 和 UI 回归通过。 |
| 03、04、05、06、12 | 保留有界历史缓存、promptDraftStore、SUBMISSION_DELIVERY、outbox/回执与合并持久化；仅明确拒绝可移回已保存草稿。UI 回归覆盖替换草稿、离线、存储失败及回执身份；HTTP 集成受阻。 |
| 09、10、11 | 分页和 session-reading 未改；统一输入栏及状态 DOM 调和仍用现有阅读保护、委托监听、单一 ResizeObserver。阅读和 UI 回归通过；真实浏览器阅读/几何待验收。 |
| 14 | 上传控制器、并发/取消/归属不变；取消运行中禁用，steer 引用就绪附件。运行中上传 UI 与 runtime 附件事件测试通过；HTTP/浏览器待验收。 |
| 15、18 | index 启动脚本及 Service Worker 未改；生产构建、原子更新/回退、预算测试通过。构建产物浏览器 smoke 受阻。 |
| 16、17 | 未读控制器、主题色板及偏好存储未改；状态位置、文案和两种布局控制栏有调整。主题/UI 单测通过；真实设备五主题及两种布局待验收。 |
| 19 | 无服务端查询缓存改动。 |
| 20 | 新增菜单只保留一个节点/触发器和一个 abortable 监听作用域；关闭/渲染/导航释放。生命周期单测通过；没有进行长期内存测量，不作生产崩溃根因或长期稳定性结论。 |
| 21 | 未改身份、授权、只读、分享能力及上传路径校验。只读/UI 回归仍通过；HTTP 授权集成受阻。 |

## 变更文件

生产实现：

- `packages/codex-web/public/app.js`
- `packages/codex-web/public/ui-kit.js`
- `packages/codex-web/public/styles.css`
- `packages/codex-web/public/ui-copy.js`
- `packages/codex-web/src/runtime.ts`

测试：

- `packages/codex-web/test/public_ui.test.ts`
- `packages/codex-web/test/runtime.test.ts`
- `packages/codex-web/test/server_auth.test.ts`
- `packages/codex-web/test/browser/main-ui-upgrade.spec.js`（新增）
- `packages/codex-web/test/browser/session-list-layout.spec.js`
- `packages/codex-web/test/browser/session-stable-order.spec.js`
- `packages/codex-web/test/browser/session-attention.spec.js`
- `packages/codex-web/test/browser/workspace.spec.js`

记录：本文件。

`docs/previews/main-ui-redesign-demo.html` 未修改。回退可撤销上述实现/测试文件的本次差异；无需迁移运行时存储。旧队列存储保持原样，回退到旧代码后可能重新读取，需知悉旧行为。
