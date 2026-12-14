# Swarm — plugin detail

Swarm turns one DeepSeek Harness session into a coordinator with a team. The coordinator splits an
outcome into threads and tasks, hands named workers public briefs, and judges what comes back on a
single shared board. The panel shows the same four views Antigravity's `/swarm` uses.

## The loop

1. `swarm start title goal_title goal_description` — names the swarm, fixes the goal, marks it live.
2. `swarm_thread create id title` — outcome-oriented tracks.
3. `swarm_task create id title thread owner state` — the steps inside a track.
4. `swarm add name brief role model group thread` — spawns the worker, publishes the brief.
5. `post_message` / `read_board` / `swarm_wait` — assign by name, read, park.
6. `swarm retire name` — work landed; the member keeps its history and stops waking.

`swarm add` accepts `role` `worker` or `verifier` only (`coordinator`/`monitor` are host roles; the
`monitor` name is reserved). Its brief is checked against the board's post length limit before any
roster row is written or subagent started. If a start never bound a session, adding the same name
again retries the spawn; a member that already started, retired or was killed needs a new name.
DSH 0.3 cannot fork another named member's conversation, so `fork` is not supported: the member
starts fresh with the `spawn` provider and the result reports `fork: "unsupported"`.

## States

| Member | Meaning | Coordinator action |
|---|---|---|
| `active` | inside a turn | it sees posts when it finishes |
| `standing_by` | parked, zero cost | hand it work by name |
| `retired` | work landed | nothing; dimmed in the UI |
| `killed` | gone | add a fresh member |

Tasks: `queued → running → review → done`, plus `waiting`/`blocked`. A thread is `done` when all
its tasks are done, `waiting` when any task waits or is blocked, else `moving`.

## Data

Per swarm, under `$DSH_HOME/storages/dsh-swarm/swarms/<session-id>/`:

| File | Content |
|---|---|
| `board.jsonl` | append-only posts; `seq` reserved under a cross-process lock |
| `counter.json` | fsynced high-water marks for post and event seq |
| `roster.json` | members and their wait handles |
| `meta.json` | title, goal, status, lineage |
| `tasks.json`, `threads.json` | task/thread records |
| `events.jsonl` | every mutation, for replay |

The panel reads one projection: `/plugins/dsh-swarm/snapshot?swarm=<session>` and streams updates
from `/plugins/dsh-swarm/stream` (SSE). `/tree` exposes the raw subagent tree for diagnosis. All
three routes are read-only GET endpoints; any other method gets `405` with `Allow: GET`.

Only `board.jsonl` / `events.jsonl` appends and the `seq` reservation take the cross-process lock;
the other JSON files (`roster.json`, `meta.json`, `tasks.json`, `threads.json`) are written
atomically per file but serialized per process only.

## Graph

The Hive view derives its state from `events[0..step]`, not from the live snapshot, so scrubbing
back to step 40 does not show a member added at step 60. Modes: **Hive** (coordinator hex, group
hexes, message arcs, waiting arrows) and **Mentions** (radial mention graph). Pacing: even steps or
real timestamps.

A task is attributed to its thread's hex, or else to its owner's group hex; a task owned by the
coordinator (or with no owner) whose thread has no hex is counted in the centre total only.

## Limits and honest gaps

- `fork` on `swarm add` is unsupported: DSH 0.3 can only fork the coordinator's live Agent, not a
  named member's conversation, so the member starts fresh and the result reports `fork:
  "unsupported"`.
- Events are not transactional with the mutation they describe (a crash between the two writes can
  leave a task with no event). Replay is therefore best-effort history, not an audit log. Replay
  also reads at most 4000 events per snapshot, and posts inherited from a forked session have no
  matching events, so a long or forked session can lose part of its replay.
- The HTTP routes are read-only GET endpoints, but add no authentication or per-session
  authorization of their own; they rely on DSH's Web origin, session boundary, and DSH 0.3's
  default route authentication. Board data is stored in plaintext under `$DSH_HOME`.
- The stall monitor posts one system alert per quiet window; it never restarts anyone.
- **Cross-process locking** covers only board/event appends and `seq` reservation. Roster, meta,
  tasks and threads are written atomically per file (temp + rename) but serialized per process
  only, so two live host processes writing one swarm can race those JSON files.
- `swarm add`'s `model`/`provider` override is passed straight to `ctx.subagents.startActivation`
  through `agentOptions` and bypasses DSH's subagent model-selection allowlist (`allowedRoutes`); it
  is not a policy boundary.
- The Board attributes the root coordinator's posts to the agent name `lead` (rendered with an
  `@` prefix), while the Members tab and roster show `@coordinator`; the panel aliases the two
  names for filtering and avatars.
- A coordinator-owned or unowned task whose thread has no Hive hex is counted in the centre total
  but not attributed to any group hex.
- A freshly spawned worker receives its brief twice: once as the initial prompt and once through
  the board brief post that wakes it.
