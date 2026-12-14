/**
 * Shared wire types for the Swarm panel. The host must emit exactly this
 * shape and the client must not invent parallel fields.
 * Mirrors CONTRACT.md §3.
 */

export type MemberState = 'active' | 'standing_by' | 'retired' | 'killed'
export type MemberRole = 'coordinator' | 'worker' | 'verifier' | 'monitor'
export type TaskState = 'queued' | 'running' | 'review' | 'waiting' | 'done' | 'blocked'
export type ThreadState = 'moving' | 'waiting' | 'done'
export type SwarmStatus = 'idle' | 'live' | 'done'
export type PostKind = 'brief' | 'post' | 'report' | 'verify' | 'milestone' | 'system' | 'reply'

export interface Post {
  seq: number
  time: number
  author: string
  kind: PostKind
  text: string
  mentions: string[]
  taskId?: string
  threadId?: string
  attachments?: { name: string; path: string }[]
}

export interface Member {
  name: string
  role: MemberRole
  group?: string
  threadId?: string
  taskId?: string
  model?: string
  provider?: string
  state: MemberState
  sessionId?: string
  addedAt: number
  retiredAt?: number
  latestSeq: number
  latestText: string
  seed: number
}

export interface Task {
  id: string
  title: string
  threadId: string
  owner?: string
  state: TaskState
  detail?: string
  done?: number
  total?: number
  updatedAt: number
}

export interface Thread {
  id: string
  title: string
  description?: string
  state: ThreadState
  taskIds: string[]
  updatedAt: number
}

export type EventType =
  | 'swarm.start'
  | 'goal'
  | 'member.add'
  | 'member.retire'
  | 'member.kill'
  | 'task.create'
  | 'task.update'
  | 'thread.create'
  | 'thread.update'
  | 'status'
  | 'post'

export interface Event {
  seq: number
  time: number
  type: EventType
  actor?: string
  postSeq?: number
  taskId?: string
  threadId?: string
  member?: string
  state?: string
}

export interface Stats {
  posts: number
  members: number
  active: number
  standingBy: number
  retired: number
  tasksDone: number
  tasksTotal: number
  threadsOpen: number
  waitingOn: { name: string; count: number }[]
  startedAt: number
}

export interface Snapshot {
  version: 2
  swarmId: string
  title: string
  goal: { title: string; description: string } | null
  status: SwarmStatus
  createdAt: number
  updatedAt: number
  latestSeq: number
  inheritedFrom: { swarmId: string; atSeq: number; atTime: number; posts: number } | null
  posts: Post[]
  members: Member[]
  tasks: Task[]
  threads: Thread[]
  events: Event[]
  stats: Stats
}

export interface TabDef {
  id: 'overview' | 'board' | 'members' | 'graph'
  label: string
  badge?: number
}
