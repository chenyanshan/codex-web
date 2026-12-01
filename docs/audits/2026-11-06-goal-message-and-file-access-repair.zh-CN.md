# Goal 消息重复与文件访问提示修复

日期：2026-11-06。基于当前工作区增量修改，保留开始时已有的未提交变更；未部署或推送。

## 消息身份

可复现的触发链：自动 goal 回合先产生助手输出，用户再 steer 追加指令。
实时 user.message 以 clientMessageId 建立身份，历史读取却给该回合第一条
用户消息加上 initial-user，覆盖 clientMessageId 的身份优先级。两条身份不同的
记录在历史合并时同时保留。新增 runtime 回归在修复前观察到 2 条，预期 1 条。

修复：有客户端提交身份的第一条用户消息保留该身份；无此身份的普通首条消息
继续使用 initial-user 与 startTurn 的实时事件衔接。同文的两次独立提交仍保留。

另一个问题是 slash command 的持久化用户记录未携带提交 ID。现在 /help、/goal
查询和 goal 启动路径均将 clientMessageId 经规范化、持久化及 canonical aliases
传到前端，使用现有身份合并流程移除乐观回显，不增加按文字全局去重。

归属仍按 session、turn、client ID 区分；不新增缓存、定时器、读取请求或重试。
未抓取截图原会话的实际提交与事件日志，因此这是匹配截图现象的代码缺陷复现，
不据此断言原会话的任务执行次数。修复不按文字批量重写缺乏关联身份的旧记录。

## 文件输出与访问

采用附件报告建议的目录约定方案，保留 uploads 整体受管命名空间。
在普通回合和 goal 的开发者指引中约定项目 artifacts/ 为生成文件的推荐输出位置，
返回明确 Markdown 链接；已有错误放置的产物可在用户请求时复制到普通目录，保留
原件且不得覆盖不同内容。不增加自动迁移或绕过权限的导出接口。

文件不可用的 UI 改为“无法访问文件，请检查路径和会话权限。”，英文为
“File unavailable. Check the path and session access.”。保留重试与现有布局。
后端继续对缺失、受限路径统一返回 file_not_found，不探测或泄露其他用户文件存在性。
README 补充目录约定和处理已有产物的方法。

## 验证

- npm run typecheck：通过。
- runtime、runtime_canonical_timeline、canonical_timeline、server_session_files、
  timeline_reconciliation、public_ui、ui_localization、session_loader、sse_consumer、
  network_recovery、frontend_budget：首次合计 686 项，685 通过，预算超出 41 字节。
  精简提示后，public_ui/ui_localization/frontend_budget 共 509 项重跑全部通过；
  增补同文独立 steer 断言后的 runtime_canonical_timeline 6 项全部通过。
- 首屏生产 gzip：143,358 bytes，低于 143,360 bytes；未修改预算阈值。
- 手机与桌面 timeline-sync-recovery、markdown-file-links：52 项通过。
  最终提示文本的真实文件 API 浏览器用例另重跑 4 项通过；goal 启动回执含 turnId
  的最终浏览器用例另重跑 2 项通过。
- 浏览器文件用例在磁盘创建 uploads/output.yaml 与 artifacts/output.yaml，
  经真实鉴权 API 验证前者及重试均 404、后者 200 下载内容一致；原件仍存在。
  查看手机中文、桌面英文截图确认提示完整及重试按钮可见。
- 单用户及多用户 API 回归包含 uploads 根文件绝对/相对路径、助手链接候选，
  普通产物下载、本用户附件和跨用户拒绝；现有精确外部链接、符号链接、容量和
  并发清理用例继续通过。
- npm run build --workspace packages/codex-web 和 test:built-public：通过，browserErrors=[]。
- git diff --check：通过。

## 保留映射与范围

- OPT-02/04/05：消息身份与回执关联修复；重放和 outbox 恢复测试保留，不重发任务。
- OPT-09/10/11/13：复用现有历史校准、位置与归属检查；浏览器刷新、旧分页、迟到回执
  和切会话回归通过，不引入全量重绘或新的恢复循环。
- OPT-14/20/21：附件路径、容量、跨用户权限与再次内容鉴权不变；真实 API 回归验证。
- OPT-17/18：现有界面样式与双语提示保留；构建、首屏预算和截图检查通过。
- 其余优化没有改变实现；loader/SSE/recovery 的相关 focused tests 额外回归通过。

没有连接或部署报告中的 Linux 服务，没有用原登录身份验证原项目的两个链接，
也没有复制、修改或操作其中可能含凭据的 YAML。这些线上验收仍未完成。
本地 fixture 浏览器不是用户原故障标签；不声称证明长期内存稳定或原生产故障根因。
回退时仅撤销本次 runtime 身份/输出指引、文件提示及对应文档测试的改动，
不要整体重置本来已有修改的工作区。
