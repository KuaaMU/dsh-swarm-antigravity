# dsh-swarm

[![CI](https://github.com/KuaaMU/dsh-swarm-antigravity/actions/workflows/ci.yml/badge.svg)](https://github.com/KuaaMU/dsh-swarm-antigravity/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md) · 简体中文

为 **DeepSeek Harness**（DSH）提供与 Antigravity `/swarm` 对齐的协作能力：coordinator 把任务拆成
结果导向的 thread 与 task，按名字给 worker 发公开 brief，用 verifier 证伪，所有往来都留在同一块
追加式消息板上；面板提供 Overview / Board / Members / Graph 四个页签。

这是一个 DSH **bundle**：Host 端（工具、状态、HTTP/SSE）加 Web 客户端（面板）。**运行时零 npm 依赖**，
devDependencies 只用于构建和测试浏览器端。

| Overview | Board | Members | Graph |
|---|---|---|---|
| ![Overview](docs/assets/verify-overview-1400.png) | ![Board](docs/assets/verify-board-1400.png) | ![Members](docs/assets/verify-members-1400.png) | ![Graph](docs/assets/verify-graph-1400.png) |

## 能力

- `swarm start`：把当前会话变成 coordinator，设定标题、目标、live 状态与停顿监控。
- thread / task：结果与步骤，带 owner 与状态；Overview 显示每个 thread 的进度。
- `swarm add` 带 brief 会真正拉起隔离的 continuable 子 Agent，并把 brief 公开到板上；`spawn` 如实报告
  `started | failed | unavailable`。可用 `model`/`provider` 覆盖模型（见已知限制：该覆盖绕过 DSH 的
  subagent 白名单）。role 只能是 `worker` 或 `verifier`（`coordinator`、`monitor` 是
  Host 角色；`monitor` 名字保留）。brief 超过消息板长度上限会在写入 roster 或拉起 Agent 之前被拒绝；
  从未绑定 session 的失败启动可用同名重试，已经启动/退休/杀掉的成员必须换新名字。
- `@name` / `@group` / `@group-N` / `@all` 唤醒规则：`@group-N` 只点名组内第 N 个成员，不会唤醒整组；
  `standing_by` 成员在 `swarm_wait` 上零 token 停泊。
- `retire`：活干完后保留历史、不再唤醒。
- Graph 回放按事件日志逐步重建当时状态，而不是拿当前快照冒充历史。
- SSE 推送 + 轮询降级；`Alt+S` 开关面板，`Esc` 关闭。

## 要求

- **DeepSeek Harness** `^0.3.0-rc.2`（本版本 `engines.dsh`）。早期代码针对 0.2.2-rc.5 开发，该版本已不在
  声明支持范围内。DSH 0.3.0-rc.2 自身要求 Node `^24.22.3 || >=26.13.1`。
- 从源码构建/测试：Node `^22.18.0 || >=24.11.0` 与 npm（与 tsdown 工具链一致）。
- 截图另需本机 Chrome/Chromium（设置 `CHROME_BIN` 或在 `PATH` 中）。

## 安装

```text
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git
```

包名保持 DSH 链接安装约定的 `@local/dsh-swarm`，下文禁用/卸载都以它为目标。仓库已包含构建好的
`client.js`，安装时无需构建。安装后刷新 Web GUI。本地开发可直接链接检出目录：

```bash
npm install
npm run check
plugin_manager install_bundle target=/absolute/path/to/dsh-swarm-antigravity
```

本地安装是目录链接；修改客户端源码后运行 `npm run build`，再执行
`plugin_manager set_plugin target=include:dsh-swarm enabled=true` 重载。

coordinator playbook 在 `skill/SKILL.md`，可复制到 DSH 扫描的技能目录（如
`$DSH_HOME/skills/swarm/SKILL.md` 或 `<project>/.dsh/skills/swarm/SKILL.md`）。

## 更新 / 回滚 / 卸载

```text
# 更新：DSH 对已安装的 spec 返回 already-installed，因此先移除再安装
plugin_manager remove_bundle target=@local/dsh-swarm
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git

# 回滚：禁用（保留数据），或安装指定的 tag/commit
plugin_manager set_plugin target=include:dsh-swarm enabled=false
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git#<tag-or-commit>

# 卸载
plugin_manager remove_bundle target=@local/dsh-swarm
```

消息板数据位于 `$DSH_HOME/storages/dsh-swarm/`，禁用或卸载后仍保留，手动删除该目录才会清除。

## 工具

| 工具 | 用途 |
|---|---|
| `swarm` | `start` / `title` / `goal` / `add`（role 仅 `worker`\|`verifier`）/ `retire` / `kill` / `status` |
| `swarm_thread` | 建/改 thread（结果导向） |
| `swarm_task` | 建/改 task；thread 状态自动重算 |
| `post_message` | 在板上发言（`kind` / `task_id` / `thread_id`，可选 `request_id` 幂等键）——这就是派工 |
| `read_board` | 按 `member` / `thread` / `task` / `kind` / `since` / `limit` 读板 |
| `swarm_wait` | 停在板上等下一帖，零消耗 |

## 架构

```
Session agent ── coordinator ──> tools ──> SwarmStore（JSONL 消息板、task、thread、event）
                                         └─> SwarmRuntime（spawn、唤醒、监控、snapshot）
                                                    └─> HTTP /plugins/dsh-swarm/{snapshot,stream,tree}
                                                              └─> client.js 面板（React）
```

- 消息板只追加；`seq` 在锁内预留并写入 fsync 的高水位计数，崩溃可能丢帖但不会复用序号。
- roster / meta / tasks / threads / events 是通过重命名原子写入的小 JSON 文件。只有消息板/事件追加与
  `seq` 预留走跨进程锁；其余文件只按进程内串行队列写入（见已知限制）。
- snapshot 是纯投影（`src/shared/snapshot.js`），测试、路由与回放共用。
- Host 代码不 import `@deepseek-ai/*`，因为链接安装的 bundle 无法从 profile 解析它们。

完整的行为/数据/UI 契约见 [`CONTRACT.md`](CONTRACT.md)，模块接口见
[`docs/INTERFACES.md`](docs/INTERFACES.md)。

## 验证

```bash
npm run check          # tsc --noEmit + node --test + 客户端构建
node harness/build.mjs
node scripts/screenshot.mjs   # 可选：8 张截图写入 .tmp/shots/
```

`npm test` 在能找到 DSH 安装时运行 124 个 `node --test` 用例，其中 2 个（`tests/schema.test.mjs`）
从已安装的 `@deepseek-ai/dsh-tools` 中按函数名加载真实的 `assertSupportedJsonSchema` 校验每个工具
schema；找不到 DSH 归档时这 2 个会明确跳过（剩 122 个确定性用例），可设置 `DSH_INSTALL_DIR` 启用。
harness 用 `harness/mock.mjs` 在无 DSH、无网络下渲染真实面板，截图脚本会拒绝空白或过小的 PNG。
校验器按函数名定位：本版本独立验证的是 DSH 0.3.0-rc.2，查找逻辑也保留对 0.2.2 旧归档布局的兼容路径
（0.2.2 仅为兼容路径，未在本版本独立验证）。

## 已知限制

- **具名成员 fork**：DSH 0.3 下不支持 `swarm add fork=<member>`——Host 只能 fork coordinator 自己的
  live Agent，无法继承另一个具名成员的对话；成员始终用 `spawn` 全新启动，结果如实返回
  `fork: "unsupported"`。
- **事件原子性**：事件与它描述的写入不是同一事务，极端崩溃下可能“任务存在但事件缺失”；回放是尽力还原，不是审计日志。
- **回放边界**：snapshot 的回放最多读取 4000 条事件，超长 swarm 会丢失回放尾段；fork 会话继承的帖子没有
  对应事件，出现新事件后回放可能省略这些帖子。
- **鉴权**：插件的 HTTP 路由（`/plugins/dsh-swarm/snapshot`、`/stream`、`/tree`）只读，非 GET 请求返回
  `405` 且 `Allow: GET`。DSH 0.3 以 Web server 默认认证要求注册这些路由（未认证请求返回 `401`），但插件
  自身不做按会话授权，依赖 DSH Web 的 origin/session 边界；消息板与原始子 Agent 树以明文存于
  `$DSH_HOME`，任何已认证且能访问这些路由的客户端都可读取。若 DSH 暴露给不可信客户端，请自行在外部加认证。
- **跨进程锁范围**：跨进程锁只覆盖消息板/事件追加与 `seq` 预留。roster、meta、tasks、threads 通过
  “临时文件 + 重命名”按文件原子写入，但只按进程内串行，两个宿主进程同时写同一 swarm 时这些 JSON 文件
  仍可能互相覆盖。
- **模型/provider 覆盖**：`swarm add` 把 `model`/`provider` 直接塞进 `agentOptions` 传给
  `ctx.subagents.startActivation`，不会经过 DSH 的 subagent 模型选择白名单（`allowedRoutes`）；该覆盖
  不是策略边界。
- **Coordinator 标签**：Board 把根协调者的帖子署名 `lead`（渲染时加 `@` 前缀），而 Members 页签与
  roster 显示 `@coordinator`；客户端在过滤与头像展示时把两个名字做别名映射，因此原始消息板行与
  roster 行使用不同名字。
- **Hive 任务归属**：owner 是 coordinator（或无 owner）且其 thread 没有对应 Hive 六边形的任务，只会计入
  中心总数，不会归到任何分组六边形。
- **Brief 重复投递**：刚拉起的 worker 会收到两次 brief——一次作为初始 prompt，一次来自唤醒它的消息板
  brief 帖子。
- **停顿监控**：每个静默窗口只发一条系统提醒，不会重启任何成员。

## 致谢与许可

本项目是 David Yao 的 [V-dev-388/dsh-swarm](https://github.com/V-dev-388/dsh-swarm) 的 Antigravity 对齐升级版；
上游版权声明与 KuaaMU 的声明一并保留在 [LICENSE](LICENSE)。

设计参考 Google Antigravity 的
[`/swarm` 文档](https://antigravity.google/docs/swarm)与界面；本项目与 Google 无关联、未获其背书，也不使用
其任何素材；像素精灵为按种子生成的原创像素画。

[MIT](LICENSE) © 2026 David Yao 与 KuaaMU。
