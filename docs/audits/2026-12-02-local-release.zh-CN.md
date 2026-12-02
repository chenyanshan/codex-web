# Goal、长报告与发送恢复修复发布检查

日期：2026-12-02。按用户要求发布已合并核对的修改，并更新 GitHub `main`。行为范围及 OPT 保留映射见 [阅读修复](2026-12-02-goal-and-message-reading.zh-CN.md) 和 [发送恢复修复](2026-12-02-session-writer-recovery.zh-CN.md)。

## 远端与检查

- 拉取 `origin/main` 后确认基线为 `398b8b7`，与本地一致，无远端合并冲突。
- `npm test`：1,441 项通过，包含 native 89、web 1,347、协议 5；失败和跳过均为 0。
- `npm run typecheck`、`npm run lint`、`npm run build` 全部通过。
- 正式构建的 `test:built-public` 浏览器冒烟通过，无脚本错误；验证生产静态资源、压缩、ETag、懒加载以及离线设置页面。
- 首屏 gzip 为 138,153 字节，低于 143,360 字节。构建共 52 个静态资源，预期前端构建 ID 为 `c78282e60642f2c904f7`。

## 本机切换方式

发布检查时，当前 LaunchAgent 运行的前端构建为 `fcebdb39c3a2d6922beb`。其 app-server 只运行本轮发布会话，没有其他已加载活动任务。

本轮本身依赖待更新的 Web 服务，因此使用独立的单次 LaunchAgent 等待所有已加载线程空闲且没有活动 goal，再调用仓库既有的 detached restart helper，避免在回复完成前中断当前任务。等待有 15 分钟上限；服务进程或构建文件被其他操作替换时终止本次发布，不继续覆盖。

单次任务会核对新进程、构建 ID、全部 52 个静态资源的内容摘要、gzip／ETag／304，以及未登录私有 API 的 401。若旧 app-server 在重启后仍存活，只在再次确认其空闲、进程身份及原端口匹配后清理，避免遗留线程写入占用。

旧构建、发布清单和单次任务位于本机 `~/.codex-web/service-backups/release-20261202-goal-writer/`。生产切换的最终结果由其中 `deployment-state.json` 记录；本记录中的测试通过不代替该结果。没有修改服务配置、登录或用户数据。

源码提交包含修复、回归和审计文档；不包含本机发布任务、生成产物、实际报告、诊断日志，或此前两个历史审计截图的本地修改。详细检查日志位于本地 `artifacts/deployment-2026-12-02/`。

本次不宣称已复现原始刷屏现场、查明 Web 进程替换的原因，或证明浏览器长期内存稳定。
