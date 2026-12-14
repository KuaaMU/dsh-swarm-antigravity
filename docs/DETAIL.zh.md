# Swarm 插件说明

Swarm 把一个 DSH 会话变成 coordinator（协调者），由它拆分目标、建线程与任务、给具名 worker
发公开 brief，并在同一块消息板上裁决结果。面板的四个页签与 Antigravity 的 `/swarm` 对齐。

## 循环

1. `swarm start title goal_title goal_description`：命名、立目标、进入 live。
2. `swarm_thread create`：按结果划分线程。
3. `swarm_task create`：线程内的步骤，带 owner 与状态。
4. `swarm add name brief role model group thread`：真正拉起 worker，并把 brief 公开到板上。
5. `post_message` / `read_board` / `swarm_wait`：按名字派活、读板、零成本停泊。
6. `swarm retire name`：活干完就退休，保留历史、不再唤醒。

`swarm add` 的 `role` 只能是 `worker` 或 `verifier`（`coordinator`/`monitor` 是 Host 角色，`monitor`
名字保留）。brief 会先按消息板长度上限校验，超限时不会写入 roster 也不会拉起子 Agent。从未绑定
session 的失败启动可以用同名重试；已经启动、退休或杀掉的成员必须换新名字。DSH 0.3 无法 fork 另一个
具名成员的对话，因此不支持 `fork`：成员总是用 `spawn` 全新启动，结果返回 `fork: "unsupported"`。

## 状态

成员：`active`（在跑）、`standing_by`（停泊，零消耗）、`retired`（已退休）、`killed`（移除）。
任务：`queued → running → review → done`，另有 `waiting`/`blocked`。线程全部任务完成即 `done`，
有等待/阻塞即 `waiting`，否则 `moving`。

## 数据

每个 swarm 保存在 `$DSH_HOME/storages/dsh-swarm/swarms/<session-id>/`：`board.jsonl`（追加式，
seq 在跨进程锁内预留）、`counter.json`（fsync 高水位）、`roster.json`、`meta.json`、
`tasks.json`、`threads.json`、`events.jsonl`（回放用）。

面板读取 `/plugins/dsh-swarm/snapshot?swarm=<session>`，并通过 `/plugins/dsh-swarm/stream`
（SSE）实时推送；`/tree` 输出原始子 Agent 树用于诊断。三个路由都只读，只接受 GET，其他方法返回
`405` 与 `Allow: GET`。

只有 `board.jsonl` / `events.jsonl` 追加与 `seq` 预留走跨进程锁；其余 JSON 文件
（`roster.json`、`meta.json`、`tasks.json`、`threads.json`）按文件原子写入，但只按进程内串行。

## Graph

Hive 视图按 `events[0..step]` 推导当时状态，而不是当前快照，因此回放不会“穿越”。支持 Hive /
Mentions 两种模式、均匀步进与真实时间两种节奏。

任务优先归到其 thread 的六边形，其次归到 owner 所在分组的六边形；owner 是 coordinator（或无 owner）
且 thread 没有对应六边形的任务只计入中心总数。

## 已知边界

- `swarm add fork=...` 不受支持：DSH 0.3 只能 fork coordinator 自己的 live Agent，不能继承具名
  成员的对话；成员全新启动，结果如实返回 `fork: "unsupported"`。
- 事件与它描述的那次写入不是同一事务：极端崩溃下可能出现“任务存在但事件缺失”，回放是尽力还原，
  不是审计日志。回放每个 snapshot 最多读取 4000 条事件；fork 会话继承的帖子没有对应事件，因此超长或
  fork 会话可能丢失部分回放。
- HTTP 路由只读，但自身不做认证或按会话授权，依赖 DSH Web 的 origin、session 边界与 DSH 0.3 的默认
  路由认证；消息板以明文存储在 `$DSH_HOME` 下。
- 停顿监控每段静默只发一条系统提醒，不会重启任何成员。
- **跨进程锁范围**：跨进程锁只覆盖消息板/事件追加与 `seq` 预留；roster、meta、tasks、threads 按文件
  原子写入，但只按进程内串行，两个宿主进程同时写同一 swarm 时这些 JSON 文件可能互相覆盖。
- `swarm add` 的 `model`/`provider` 覆盖通过 `agentOptions` 直接传给
  `ctx.subagents.startActivation`，绕过 DSH 的 subagent 模型选择白名单（`allowedRoutes`），不是策略边界。
- Board 把根协调者的帖子署名 `lead`（渲染时加 `@` 前缀），而 Members 页签与 roster 显示
  `@coordinator`；客户端在过滤与头像展示时把两者做别名映射。
- owner 是 coordinator（或无 owner）且 thread 没有 Hive 六边形的任务只计入中心总数，不归属任何分组六边形。
- 刚拉起的 worker 会收到两次 brief：一次是初始 prompt，一次是唤醒它的消息板 brief 帖子。
