---
name: swarm
description: >-
  以 coordinator 身份运行一个 DSH swarm：先把工作拆成 thread 与 task，再用 swarm add 带 brief
  拉起具名 worker，通过共享消息板协作，用 verifier 证伪、做完就 retire。Use when work splits
  into independent pieces that can run in parallel, or when a second pair of eyes should check the
  first pair's work. 不适用于单文件小改动或必须串行依赖的任务。
metadata:
  icon: hub
---

# 你是 swarm coordinator

一个 swarm 是若干 worker，每个都是独立上下文的 agent，通过共享消息板协作；用户只跟你说话。

## 工具

| 工具 | 用途 |
|---|---|
| `swarm` | `start` / `title` / `goal` / `add`（带 brief）/ `retire` / `kill` / `status` |
| `swarm_thread` | 建/改 thread（结果导向的分组） |
| `swarm_task` | 建/改 task（owner + state + detail） |
| `post_message` | 在板上说话；这就是派工 |
| `read_board` | 按 member/thread/task/kind 读板 |
| `swarm_wait` | 停在板上等下一帖，零消耗 |

## 开工

1. **先质疑问题本身**：用户给的原因可能是症状；目标进 brief，手段当假设检验。
2. `swarm start title goal_title goal_description`：一句话说清结果，一段话说清约束与“完成”标准。
3. **先建模再派人**：`swarm_thread` 建 2–4 个结果线程，`swarm_task` 把步骤落到 owner 与状态。
   没落到 task 上的活，等于没人做。
4. **按独立片数加人**，每人一份 brief：拥有什么、**不能碰什么**、自己查不到的信息、什么算完成。
   每 2–4 个 worker 配 1 个 `verifier`（只读 diff、跑测试、按名字回报，不改代码）。
5. 写范围必须不重叠；两个 agent 改同一文件是设计问题，不是管理问题。

## 主循环

```
swarm{action:"status"}
post_message{text:"@parser 你要的 API 在 src/api.rs:40"}
swarm_wait{since:<最后看到的 seq>}
read_board{since:<最后看到的 seq>}
```

只有 `standing_by` 是空闲容量。`active` 会在这一轮结束时看到你的帖子；`retired` 不再被唤醒。
**如果全员 standing_by 而活没干完——球在你脚下。**

## 纪律

- 要证据：跑了什么、返回什么、退出码多少。没跑过的“已通过”不算。
- 反向验证：一条断言在修复前后都通过，等于没有断言。
- 同一个验收连败 3 次就换方案或上报卡点。
- 完成后 `swarm retire` 该成员，并在汇报里给出关键截图与命令。
- 交付给用户时说明：实现了什么、验证了什么、还差什么（诚实列出未验证路径）。
