# Module interfaces (v2)

This document describes the interfaces between the host modules, the panel's client data seam, and
the offline harness fixture. All records use the shapes in [`CONTRACT.md`](../CONTRACT.md) §3.
`src/client/types.ts` is the TypeScript copy of those shapes and the client's source of truth.

## A. Store API (`src/store.js`)

```js
class SwarmStore {
  constructor(root?)                       // root defaults to $DSH_HOME/storages/dsh-swarm
  paths(swarmId): { dir, board, counter, roster, meta, tasks, threads, events }

  // swarm meta
  getSwarm(swarmId): Promise<SwarmMeta | undefined>   // {swarmId,title,goal,status,createdAt,updatedAt,inheritedFrom,seq}
  ensureSwarm(swarmId, title?): Promise<SwarmMeta>
  setTitle(swarmId, title): Promise<SwarmMeta>
  setGoal(swarmId, goal): Promise<SwarmMeta>          // goal = {title, description} | null
  setStatus(swarmId, status): Promise<SwarmMeta>      // 'idle'|'live'|'done'
  setInheritedFrom(swarmId, record): Promise<object>
  listSwarms(): Promise<SwarmMeta[]>                  // newest first
  hasSwarm(swarmId): Promise<boolean>
  mostRecentSwarmId(): Promise<string | undefined>

  // board (v0.1 semantics + extended post fields)
  readBoard(swarmId): Promise<Post[]>
  getPost(swarmId, seq): Promise<Post | undefined>
  findPostByRequestId(swarmId, requestId): Promise<Post | undefined>
  appendPost(swarmId, post): Promise<Post>            // assigns seq under lock
  appendPostOnce(swarmId, post): Promise<{ post: Post, duplicate: boolean }>
                                                      // requestId dedupe + append under one lock
  importPosts(swarmId, posts): Promise<{copied, reason?}>
  readPosts(swarmId, since?, limit?): Promise<{posts, latestSeq, truncated}>

  // roster
  listMembers(swarmId): Promise<Member[]>
  getMember(swarmId, name): Promise<Member | undefined>
  putMember(swarmId, member): Promise<Member>
  updateMember(swarmId, name, change): Promise<Member>

  // waits (unchanged)
  putWait(swarmId, wait); clearWait(swarmId, member); listWaits(swarmId)

  // tasks + threads
  listTasks(swarmId): Promise<Task[]>
  getTask(swarmId, id): Promise<Task | undefined>
  putTask(swarmId, task): Promise<Task>
  listThreads(swarmId): Promise<Thread[]>
  getThread(swarmId, id): Promise<Thread | undefined>
  putThread(swarmId, thread): Promise<Thread>

  // events (append-only)
  appendEvent(swarmId, event): Promise<Event>         // assigns ascending seq
  readEvents(swarmId, since?, limit?): Promise<{events, latestSeq, truncated}>  // default limit 4000
}
```

Storage files per swarm: `board.jsonl`, `counter.json`, `roster.json`, `meta.json`,
`tasks.json`, `threads.json`, `events.jsonl`. Every write in one store instance goes through its
`serial()` chain; the append-only files (`board.jsonl`, `events.jsonl`) and `seq` reservation
additionally take a cross-process lock with token ownership and atomic stale-lock replacement.
The other JSON files are written atomically per file (temp + rename) but are serialized per store
instance only: two live host processes writing the same swarm can race roster/meta/tasks/threads.
Swarm ids are used as directory names only after rejecting `.`, `..`, path separators and NUL;
unreadable or undecodable swarm directories are skipped by `listSwarms`. `readJson` only falls
back on ENOENT and raises explicit corrupt-record errors; the board/event logs only swallow ENOENT.

## B. Runtime API (`src/runtime.js`)

The host entry calls exactly these (read it before changing signatures):

```js
runtime.hasSwarm(swarmId): Promise<boolean>
runtime.mostRecentSwarmId(): Promise<string|undefined>
runtime.snapshot(swarmId): Promise<Snapshot>      // CONTRACT §3, one argument only
runtime.status(swarmId): Promise<object>          // tool-facing roster view (v0.1 shape + v2 fields)
runtime.subscribe(listener): () => void           // listener(swarmId); fires on EVERY mutation
runtime.describeTree(swarmId): Promise<object>    // diagnostic
runtime.startMonitor(): (() => void) | Promise<() => void> | void
runtime.dispose(): void
runtime.onPost(swarmId, listener): () => void     // legacy fallback
```

Tools register through `registerSwarmTools(ctx, runtime)` where `runtime` is this object.
`snapshot()` is a pure projection built by `src/shared/snapshot.js`; `status()`, `listTasks()` and
`listThreads()` normalize malformed stored records rather than returning them raw. `addMember`
validates role/wake mode/brief length before writing a roster row, reports `fork: 'unsupported'`
for a fork target, and allows retrying a name whose start never bound a session. `post()` rejects
attachments/ids outside the configured limits and uses `appendPostOnce` for `requestId`
idempotency. `wait()` registers its post listener before re-checking the board. The stall monitor
keeps per-swarm windows, suppresses alerts while a member is active, and never restarts anyone.

## C. Mock module for the client (`harness/mock.mjs`)

The client must be developable and screenshot-able without a host:

```js
export function makeSnapshot(overrides?: Partial<Snapshot>): Snapshot
export const scenarios: Record<string, Snapshot>   // 'live' | 'early' | 'empty' | 'done'
export function mutate(snapshot): Snapshot         // one deterministic live update
export function validateSnapshot(snapshot): boolean   // shape check; returns true, throws on malformed fixtures
export function deriveMemberState(member): MemberState
export function computeStats(snapshot): Stats
export default scenarios
```

`makeSnapshot()` returns the reference scenario: title
"Sketchnote Omni Animation Prompt Lab", goal "Logical section order and zoom sketchnote
animations", 8 tasks / 4 threads / 5 live members + 5 retired, 75 posts, 75 events, mixed kinds,
one thread done, one waiting on @verifier, one member active, realistic timestamps over ~15 h.
The client imports the mock only from the harness build; the shipped bundle never does.

## D. Client data seam (`src/client/data.ts`)

```ts
export type DataProblem = 'offline' | 'notFound' | 'refused'

export interface PanelData {
  phase: 'loading' | 'ready' | 'error'
  snapshot: Snapshot | null
  error?: string
  live: boolean            // SSE connected and delivering frames
  problem?: DataProblem    // offline | notFound | refused; cleared on the next good frame
  refresh(): void
}
export function useSwarmData(sessionId: string): PanelData
export function fetchSnapshot(sessionId: string): Promise<Snapshot>
export function subscribe(
  sessionId: string,
  onSnapshot: (snapshot: Snapshot) => void,
  onError?: (message: string, problem: DataProblem) => void,
): () => void
```

`POLL_MS` (5000) and `MAX_POLL_FAILURES` (3) are exported for tests. The client validates the v2
shape structurally and never reshapes a snapshot; there is no `degraded` field.

Rules: `GET /plugins/dsh-swarm/snapshot?swarm=<id>` for first paint and polling, then
`EventSource('/plugins/dsh-swarm/stream?swarm=<id>')` for live frames (`event: snapshot` with the
full snapshot; `event: error` on a failed push). On a stream error, fall back to 5 s polling and
keep `live:false`; a successful poll re-opens the stream, and an 8 s watchdog falls back to polling
if a connected stream stays silent. Polling pauses while the page is hidden and resumes on
visibility. `ok:false` is classified: `swarm not found` / `no swarm yet` → `problem: 'notFound'`
(keep polling so the panel follows a later `swarm start`), other host errors or a malformed
snapshot → `'refused'`, network/HTTP failure → `'offline'`. After 3 failed polls show `error` with
a Retry button while keeping the last good snapshot behind the stale banner. Never throw inside
render.
