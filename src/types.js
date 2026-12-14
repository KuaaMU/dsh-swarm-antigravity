/**
 * Domain types for one swarm: members, posts, tasks, threads, events and wait
 * handles.
 *
 * Plain JSDoc so the bundle stays build-free: the Host loads these files as
 * ESM directly, with no transpile step. The wire shapes below are CONTRACT.md
 * §3; `src/client/types.ts` is the TypeScript mirror the panel compiles
 * against, and the two must not drift.
 */

/**
 * One swarm, keyed by the coordinator's Session id.
 * @typedef {object} SwarmRecord
 * @property {string} swarmId Coordinator Session id; also the row key.
 * @property {string} title Human title, set by the coordinator.
 * @property {{title: string, description: string} | null} [goal] What the swarm is for.
 * @property {'idle'|'live'|'done'} [status] Lifecycle gate; only `live` arms the stall monitor.
 * @property {number} createdAt Epoch ms when created.
 * @property {number} [updatedAt] Epoch ms of the last meta change.
 * @property {object} [inheritedFrom] Lineage record when this swarm came from a Session fork.
 * @property {number} seq Monotonic post sequence; the next post takes `seq + 1`.
 */

/**
 * One member of a swarm.
 * @typedef {object} MemberRecord
 * @property {string} name Stable member name inside the swarm, e.g. `parser`.
 * @property {'coordinator'|'worker'|'verifier'|'monitor'} [role] Member role.
 * @property {string} [group] Group id, e.g. `fix`; `@fix` wakes every member of it.
 * @property {string} [threadId] Thread this member is currently working.
 * @property {string} [taskId] Task this member is currently working.
 * @property {string} [sessionId] Subagent Session id once activated.
 * @property {'mentions'|'anything'} wakeMode `mentions` wakes only for `@name`/`@group`/`@all`; `anything` wakes for every post.
 * @property {string} [provider] LLM provider the member runs on.
 * @property {string} [model] Model the member runs on.
 * @property {number} addedAt Epoch ms when the member was added.
 * @property {number} [retiredAt] Epoch ms when retired; a retired member is never woken again.
 * @property {number} seed Stable 32-bit avatar seed (hash of the name).
 * @property {number} lastReadSeq Highest seq this member has read.
 * @property {number} lastNotifiedSeq Highest seq already delivered to this member's inbox.
 * @property {boolean} killed Set when the member was killed; kept for history.
 */

/**
 * One immutable post on the shared board.
 * @typedef {object} PostRecord
 * @property {number} seq Per-swarm monotonic sequence, starting at 1.
 * @property {string} author Author member name.
 * @property {string} text Post body.
 * @property {number} time Epoch ms.
 * @property {'brief'|'post'|'report'|'verify'|'milestone'|'system'|'reply'} kind Post kind; `brief` marks a task assignment.
 * @property {string[]} mentions Resolved member names named by this post.
 * @property {string} [taskId] Task this post is about.
 * @property {string} [threadId] Thread this post is about.
 * @property {{name: string, path: string}[]} [attachments] Stored only; the panel may render images.
 * @property {string} [requestId] Caller-minted idempotency key.
 */

/**
 * One unit of work inside a thread.
 * @typedef {object} TaskRecord
 * @property {string} id Slug, unique per swarm.
 * @property {string} title Short imperative title.
 * @property {string} threadId Owning thread id.
 * @property {string} [owner] Member name responsible.
 * @property {'queued'|'running'|'review'|'waiting'|'done'|'blocked'} state Current state.
 * @property {string} [detail] Live one-liner, e.g. `Reading the board`.
 * @property {number} [done] Completed subtask count.
 * @property {number} [total] Total subtask count.
 * @property {number} updatedAt Epoch ms of the last change.
 */

/**
 * One outcome-oriented thread containing tasks.
 * @typedef {object} ThreadRecord
 * @property {string} id Slug, unique per swarm.
 * @property {string} title Short outcome title.
 * @property {string} [description] One-line description.
 * @property {'moving'|'waiting'|'done'} state Recomputed from its tasks on every change.
 * @property {string[]} taskIds Task ids in creation order.
 * @property {number} updatedAt Epoch ms of the last change.
 */

/**
 * One append-only mutation record, for the Graph tab's replay.
 * @typedef {object} EventRecord
 * @property {number} seq Own counter, ascending from 1.
 * @property {number} time Epoch ms.
 * @property {'swarm.start'|'goal'|'member.add'|'member.retire'|'member.kill'|'task.create'|'task.update'|'thread.create'|'thread.update'|'status'|'post'} type What happened.
 * @property {string} [actor] Member name that caused it.
 * @property {number} [postSeq] The post this event records, for type `post`.
 * @property {string} [taskId] Task affected.
 * @property {string} [threadId] Thread affected.
 * @property {string} [member] Member affected.
 * @property {string} [state] State the affected record moved to.
 */

/**
 * A wake-up waiter parked by `swarm_wait`.
 * @typedef {object} WaitHandleRecord
 * @property {string} member Member name that parked.
 * @property {number} since Seq the member had seen when it parked.
 * @property {number} parkedAt Epoch ms when parked.
 */

/**
 * Board page returned by `read_board`.
 * @typedef {object} BoardPage
 * @property {readonly PostRecord[]} posts Posts in ascending seq order.
 * @property {number} latestSeq Highest seq in the swarm after this read.
 * @property {boolean} truncated True when older posts were omitted.
 */

/**
 * How a member was started by `swarm add`.
 * `started` means `startActivation` resolved; `failed` means it threw and the
 * error is reported; `unavailable` means this host has no subagent service to
 * call; `not-requested` means no brief was given so nothing was started. Only
 * `started` and `not-requested` may be reported without an error string.
 * @typedef {'started'|'failed'|'unavailable'|'not-requested'} SpawnOutcome
 */

export {}
