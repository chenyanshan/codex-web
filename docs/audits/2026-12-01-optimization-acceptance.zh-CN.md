# Codex Web 本轮优化验收索引

原始日志、截图及协作记录保留在本机 `artifacts/`，未随源码提交；下文“本地文件”路径用于在原工作区核对。

日期：2026-12-01。本轮已完成七批本地改动，最终 1,418 项整项目测试、typecheck、lint、构建及实际生产资源加载检查通过。上述为远端整合前的检查。本机已按用户请求部署并核验新资源，GitHub 发布前整合和检查见[发布记录](2026-12-01-local-release.zh-CN.md)；生产 OOM 根因、原故障页面和长期内存仍未验证。

## 已交付的行为

| 范围 | 结果与记录 |
| --- | --- |
| 红色提示与恢复 | 列表、历史、状态、设置和提交的错误按操作归属处理；已有内容保留，失败资源可单独重试。[第一批](2026-12-01-session-recovery-and-loading.zh-CN.md)、[第五批](2026-12-01-draft-approval-and-partial-recovery.zh-CN.md) |
| 管理控制台 | 延续当前主题，整理五个管理入口、表格字段、筛选、列表详情和表单状态；桌面及窄屏经过 Gemini 评审和实际截图修正。[第二批](2026-12-01-admin-and-history-refinement.zh-CN.md) |
| 会话切换与分页 | 保留现有列表、排序、筛选及重新打开定位最新；不新增最近会话分组、切换器或聊天标签。历史页和目录采用可取回的窗口，目录每个范围最多 90 条摘要。[第二批](2026-12-01-admin-and-history-refinement.zh-CN.md)、[第四批](2026-12-01-directory-window-and-startup.zh-CN.md) |
| 重内容与文件 | 长消息和工作详情分段，文件预览、完整下载与资源释放独立处理；diff 当前代码区在同一夹具中由 4,017 降为 321 个元素，分段保持原文。[第三批](2026-12-01-heavy-content-and-operation-recovery.zh-CN.md)、[第六批](2026-12-01-work-content-paging.zh-CN.md) |
| 草稿、发送与审批 | 保留提交身份和未知结果；不因网络失败自动重复执行。认证过期与存储失败时保护已确认归属的输入，审批结果可在原页面继续确认。[第五批](2026-12-01-draft-approval-and-partial-recovery.zh-CN.md) |
| 冷历史与运行时 | 同会话共享读取，热读直接使用可用投影，冷读最多 2 个活动构建与 4 个等待项；独立取消、有界超时、迟到结果及权限复核均有回归。[第七批](2026-12-01-cold-history-admission.zh-CN.md) |
| 启动资源 | 可选模块按需加载，有序脚本保持启动次序，PWA 完整缓存回退保留。最终首屏 gzip 为 137,467 bytes，低于 143,360 bytes 硬上限；130 KiB 工程目标尚差 4,347 bytes。最终检查清单（本地文件 `artifacts/completion-seventh-2026-12-01/verification.json`） |

## OPT-01 至 OPT-21 核对

以下是代码行为及自动回归的核对结果。测试通过不等于真实设备、生产负载和长期内存已经验证。完整测试日志在最终检查清单中；浏览器专项分别保留在各批记录中，不将重叠批次相加。

| 编号 | 保留方式与对应回归 |
| --- | --- |
| 01 弱网恢复 | 沿用退避和超时，增加资源局部重试；network_recovery、session_loader、恢复浏览器专项 |
| 02 事件接续 | 未替换 SSE 游标和快照协议；sse_consumer、timeline_sync_recovery、事件与生命周期测试 |
| 03 本地缓存 | 保留有界近期快照，标注裁剪正文；timeline_cache、session_history_window、缓存浏览器专项 |
| 04 待发送保存 | 保留完整待确认输入和发送身份；submission_delivery_recovery、队列恢复专项 |
| 05 防重复提交 | 未知结果继续查回执，接受后不自动重发；提交接口、submission_delivery_recovery 和审批回归 |
| 06 草稿 | 按账号/会话保存，补认证过期和配额失败；public_ui、draft-auth-recovery |
| 07 前后台恢复 | 继续合并恢复并保护阅读/输入；network_recovery、前端恢复浏览器专项 |
| 08 分步加载 | 状态、历史分别提交可用结果；部分恢复、共享 loader、热读绕过冷队列回归 |
| 09 历史分页 | 页边界和稳定游标可取回，前后方向独立；session_timeline_page、session_history_window、阅读浏览器专项 |
| 10 阅读位置 | 保护旧页、选择和慢请求期间的新滚动；session_reading、历史/目录/工作详情浏览器专项 |
| 11 局部更新 | revision 与节点复用，工作详情更新保持主消息；public_ui、browser-allocation-regression、work-details |
| 12 合并持久化 | 未变化缓存片段复用，草稿离开时 flush；timeline_cache、草稿与提交恢复回归 |
| 13 异步归属 | loader、分页、操作和冷队列按代次检查；session_loader、设置/提交/重命名专项及 runtime_cold_history |
| 14 附件管理 | 保留上传进度、重试、取消及归属；public_ui、附件历史与 session-file 接口回归 |
| 15 PWA 更新 | 完整壳原子更新和旧完整缓存回退；service_worker_cache、build_public、实际 built-public 离线设置 |
| 16 未读提醒 | 未重写未读协议；session_attention、session_attention_store、server_session_attention |
| 17 响应式偏好 | 保留主题/语言/字号与布局；theme_palette、320/390/768/1440px 的各批真实 Chrome 截图和交互 |
| 18 静态资源 | 压缩、ETag、版本化资源继续有效；static_asset_cache、build_public、实际服务器资源检查 |
| 19 服务端缓存 | 投影、目录和文件缓存保留失效条件；runtime_history_projection、session_list_page、file_version_cache |
| 20 容量治理 | 保留事件/SSE/存储限制，新增内容和冷读边界；event_bus_memory、server_sse_backpressure、storage_governance、work_details_content、runtime_cold_history |
| 21 权限 | 窗口、缓存及迟到请求不绕过授权；server_auth、server_multi_user、session-file、server_timeline_authorization |

## 现场验证与发布前历史记录

06:45 CST 再次只读核查（本地文件 `artifacts/completion-seventh-2026-12-01/running-service.json`），本机 43210 仍交付 `d639f20481c6d69fd763` 旧构建，新启动 bundle 为 404；尚不能确定它就是用户报告故障的实例。此前已询问实际访问地址及 Chrome/Safari/PWA，等待确认。这是发布前的只读快照；之后按用户明确要求完成的本机部署见发布记录。

长期对照已保存第三批前与第六批后的固定源码；第七批未改变 public 文件。宿主压力等级为 2 时，预检在浏览器启动前停止。30 分钟配对样本、实际故障页面的 renderer PID 映射、生产增长期分配栈及保留链尚无结论；下述专用诊断页面的 PID 核验不能替代原故障页面。可复跑材料（本地文件 `artifacts/memory-sixth-2026-12-01/README.md`）

还未验证真实 iOS/Safari/PWA、读屏器及线上单个超大冷历史的传输峰值。官方历史分页接口已做隔离协议探针，产品迁移不在已交付改动之中。以上限制不能由小型 fixture、DOM 数量或首屏 gzip 数据代替。

Gemini 本轮两次评审已完成并保存，随后按用户授权关闭无草稿、未生成中的本轮任务页，保留原讨论页。清理核验（本地文件 `artifacts/completion-seventh-2026-12-01/gemini-cleanup.json`）。清理后的 06:48 预检曾为等级 1，06:49 短测启动检查又回到等级 2，仍未启动压力浏览器；不能将这段波动归因于某个页面或本轮修复。

06:51 CST 的新一次短测已启动，核验了专用页面到 renderer PID 的映射并通过首轮实时正文检查，随后发现测试夹具缺少已读接口而收到 405。夹具已补齐并通过 11 项诊断回归，产品代码不变。06:54 的修后启动预检又因压力等级 2 停止。旧失败样本与新工具版本不能混作一组对照，长期验证仍未完成。诊断修复与证据（本地文件 `artifacts/completion-seventh-2026-12-01/diagnostics-fix.json`）

06:58 CST 使用修后夹具再次启动短测，预检仍为压力等级 2，未启动浏览器。实际故障实例仍未确认，连续第三次收尾核查遇到相同外部条件；本地可独立完成的验证已结束，目标按阻塞处理，未标为完成。补充的临时副本回退核验通过：先逆序撤销两份第七批补丁，再正序应用，6 个源码文件逐字节恢复，项目工作区未变动；这不替代运行中服务或数据库回退验证。剩余验收（本地文件 `artifacts/completion-seventh-2026-12-01/remaining-work.json`） · 回退核验（本地文件 `artifacts/completion-seventh-2026-12-01/rollback-check.json`）
