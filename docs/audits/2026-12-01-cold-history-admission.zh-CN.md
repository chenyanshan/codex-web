# 冷历史读取并发与迟到响应

原始日志、截图及协作记录保留在本机 `artifacts/`，未随源码提交；下文“本地文件”路径用于在原工作区核对。

日期：2026-12-01。第七批已完成本地实现和根节点集成检查，未提交、推送、部署或重启服务。接续[第六批工作详情分段](2026-12-01-work-content-paging.zh-CN.md)。

## 已修复的触发链

实际 `CodexWebRuntime` 的合成 provider 夹具复现了六个不同会话同时整读；已有同会话合并没有限制不同会话之间的并发。停机后的迟到结果还可能继续发出 goal 查询。新的准入器将一次冷历史构建限定在两个活动槽内，最多四个 FIFO 等待项，等待上限五秒。槽位覆盖 provider 读取、canonical reconcile、投影冻结和缓存核算，直到实际工作结算才释放。前后复现与专项（本地文件 `artifacts/cold-history-2026-12-01/plan.zh-CN.md`）

热缓存和已缓存历史的增量合并不进入冷读队列，状态请求保持独立。同一运行时世代、同一会话共享读取，每次最多 32 位订阅者。超量或等待超时返回 `503 session_history_busy`，沿用客户端已有退避及手动重试。最后一位等待者退出时立即移除队列项；已开始的 provider 读取继续持有槽位，结果返回时没有订阅者便跳过后续工作。HTTP 断开、失败、epoch 变化、停止及 provider 替换均有独立所有权检查，兼容目录扫描也不会用旧结果继续请求下一页。

新增本地 HTTP 回归还复现了十种迟到响应问题：provider 或附件读取期间注销、管理员降权、项目授权变化、会话 owner/thread 映射改变后，旧实现仍返回 200 及原内容。修复保持全部原有可见性断言，在历史返回及附件处理后复核设备会话、最新身份快照、授权和映射。关闭工作详情权限后仍可获得明确的最终答复，commentary 与对应活动快照不再返回。同一合成输入的修复前失败记录（本地文件 `artifacts/session-timeline-authorization/before-final-fixture.log`）

权限显示范围改变时最多重算一次分页与游标。如果仍连续变化，返回可重试的 `503 session_history_access_changed`；真正的注销和撤权继续返回 401/403/404。根节点增加了“连续变化有界结束，稳定后可重试”的回归，避免将临时视图变化误判成永久无权访问。[授权回归](../../packages/codex-web/test/server_timeline_authorization.test.ts)

## 最终验证

- 根节点整项目 **1,418 项通过**：89 native-api、1,324 codex-web、5 协议测试，0 失败、0 跳过。
- typecheck、lint、生产构建和 diff 检查通过。实际 HTTP 服务交付的生产资源在 Chrome 中加载与按需导入通过，`browserErrors: []`。
- 第七批没有前端源码变化，51 个 public 文件逐一匹配第六批冻结哈希。首屏 gzip **137,467 / 143,360 bytes**，app.js 源码 491,923 bytes。第六批的桌面和手机截图继续适用。
- 合入专项 219 项通过；根节点审查补丁相关 37 项通过。这些组有重叠，不与最终整项目数相加。

最终检查、日志与源码哈希（本地文件 `artifacts/completion-seventh-2026-12-01/verification.json`） · 六个变动文件快照（本地文件 `artifacts/completion-seventh-2026-12-01/seventh-source-files.tar.gz`）

本批主要影响 OPT-01、02、08、09、13、19、20、21。冷读、HTTP 断开、兼容回退、生命周期、canonical 分页、权限、文件和已有投影回归均保留。其他前端、草稿、回执、SSE 消费和 PWA 能力未重写，整项目检查继续覆盖。

## 范围和回退

并发峰值 6→2 来自短合成正文，不能换算为内存节省比例。单份冷历史仍可能从 provider 完整读取；旧详情接口、单回合快照和官方分页的产品迁移另有范围。当前检查没有证明生产 OOM 根因、真实服务延迟或长期 renderer 稳定性。真实 Safari/PWA 和原故障标签仍未验证。

第六批冻结的浏览器对照在宿主压力等级 2 时停止，浏览器启动数为零；第七批没有改变其公共资源。预检和复跑入口（本地文件 `artifacts/memory-sixth-2026-12-01/README.md`）

本批没有数据格式迁移。回退先撤销根节点的 503 审查补丁（本地文件 `artifacts/cold-history-2026-12-01/retry-view-followup.patch`），再撤销准入与授权补丁（本地文件 `artifacts/cold-history-2026-12-01/candidate.patch`），保留第六批及此前工作区修改，不清理用户数据。
