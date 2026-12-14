/**
 * The swarm tools (CONTRACT §5).
 *
 * This bundle is build-free and links into a profile that cannot resolve
 * `@deepseek-ai/dsh-tools` from disk, so instead of `defineTool` these are plain
 * `ToolDefinition` objects: `parameters` is an already-standard JSON Schema
 * (object root, `required` array) and `output` carries a schema plus a pure
 * renderer. Argument validation happens in `execute`, which is where the
 * registry would otherwise call `defineTool`'s compiled validator.
 *
 * Contract verified against `@deepseek-ai/dsh-tools/src/schema.ts`.
 */

/** Raised for caller mistakes the model can correct. */
export class SwarmError extends Error {
  /**
   * @param {string} code Stable machine-readable code.
   * @param {string} message Model-facing message.
   */
  constructor(code, message) {
    super(message)
    this.name = 'SwarmError'
    this.code = code
  }
}

/** Wrap a JSON Schema as the `output` declaration the registry expects. */
function outputOf(schema) {
  return {
    schema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
}

const POST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['seq', 'author', 'text', 'time', 'kind', 'mentions'],
  properties: {
    seq: { type: 'integer' },
    author: { type: 'string' },
    text: { type: 'string' },
    time: { type: 'integer' },
    kind: { type: 'string' },
    mentions: { type: 'array', items: { type: 'string' } },
    taskId: { type: 'string' },
    threadId: { type: 'string' },
    attachments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'path'],
        properties: { name: { type: 'string' }, path: { type: 'string' } },
      },
    },
    requestId: { type: 'string' },
  },
}

const MEMBER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'role', 'wakeMode', 'state', 'killed', 'lastReadSeq', 'seed'],
  properties: {
    name: { type: 'string' },
    role: { type: 'string', enum: ['coordinator', 'worker', 'verifier', 'monitor'] },
    group: { type: 'string' },
    threadId: { type: 'string' },
    taskId: { type: 'string' },
    wakeMode: { type: 'string', enum: ['mentions', 'anything'] },
    state: {
      type: 'string',
      enum: ['active', 'standing_by', 'retired', 'killed'],
      description:
        'active: running a turn right now; standing_by: parked and free to take work; '
        + 'retired: finished and never woken again; killed: gone for good.',
    },
    model: { type: 'string' },
    provider: { type: 'string' },
    sessionId: { type: 'string' },
    retiredAt: { type: 'integer' },
    killed: { type: 'boolean' },
    lastReadSeq: { type: 'integer' },
    seed: { type: 'integer' },
  },
}

const TASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'threadId', 'state', 'updatedAt'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    threadId: { type: 'string' },
    owner: { type: 'string' },
    state: {
      type: 'string',
      enum: ['queued', 'running', 'review', 'waiting', 'done', 'blocked'],
    },
    detail: { type: 'string' },
    done: { type: 'integer' },
    total: { type: 'integer' },
    updatedAt: { type: 'integer' },
  },
}

const THREAD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'state', 'taskIds', 'updatedAt'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    description: { type: 'string' },
    state: { type: 'string', enum: ['moving', 'waiting', 'done'] },
    taskIds: { type: 'array', items: { type: 'string' } },
    updatedAt: { type: 'integer' },
  },
}

const GOAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'description'],
  properties: { title: { type: 'string' }, description: { type: 'string' } },
}

const SPAWN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['spawn'],
  description:
    'Whether the member\'s subagent actually started. "started" means startActivation resolved; '
    + '"failed" means it threw and "error" carries the real message; "unavailable" means this host '
    + 'exposes no subagent service. "not-requested" means no brief was given. The member is added and '
    + 'briefed on the board in every case — never report a worker as running when spawn is not "started".',
  properties: {
    spawn: { type: 'string', enum: ['started', 'failed', 'unavailable', 'not-requested'] },
    provider: { type: 'string' },
    sessionId: { type: 'string' },
    error: { type: 'string' },
  },
}

const STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['swarmId', 'title', 'status', 'seq', 'members'],
  properties: {
    swarmId: { type: 'string' },
    title: { type: 'string' },
    goal: { oneOf: [GOAL_SCHEMA, { type: 'null' }] },
    status: { type: 'string', enum: ['idle', 'live', 'done'] },
    seq: { type: 'integer' },
    createdAt: { type: 'integer' },
    members: { type: 'array', items: MEMBER_SCHEMA },
    tasks: { type: 'array', items: TASK_SCHEMA },
    threads: { type: 'array', items: THREAD_SCHEMA },
    inheritedFrom: {
      type: 'object',
      additionalProperties: false,
      required: ['swarmId', 'atSeq', 'atTime', 'posts'],
      properties: {
        swarmId: { type: 'string' },
        atSeq: { type: 'integer' },
        atTime: { type: 'integer' },
        posts: { type: 'integer' },
        reason: { type: 'string' },
      },
    },
    briefPost: {
      type: 'object',
      additionalProperties: false,
      required: ['seq', 'woken', 'unresolved', 'undelivered', 'duplicate'],
      description: 'Present only when "add" was given a brief: how that brief\'s post was delivered.',
      properties: {
        seq: { type: 'integer' },
        woken: { type: 'array', items: { type: 'string' } },
        unresolved: { type: 'array', items: { type: 'string' } },
        undelivered: { type: 'array', items: { type: 'string' } },
        duplicate: { type: 'boolean' },
      },
    },
    spawn: SPAWN_SCHEMA,
    fork: {
      type: 'string',
      enum: ['unsupported'],
      description:
        'Present when "add" was given a fork target. This host cannot seed a member from another '
        + 'member\'s conversation, so the member was started fresh and this reports "unsupported".',
    },
    interrupt: { type: 'string', enum: ['sent', 'no-session', 'failed', 'unavailable'] },
    interruptNote: { type: 'string' },
  },
}

const POST_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['seq', 'woken', 'unresolved', 'undelivered', 'duplicate'],
  properties: {
    seq: { type: 'integer' },
    woken: { type: 'array', items: { type: 'string' } },
    unresolved: { type: 'array', items: { type: 'string' } },
    undelivered: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Members that should have woken (named, @group, @all, or wake_mode "anything") but could not be '
        + 'reached: no session binding or delivery failed.',
    },
    duplicate: { type: 'boolean' },
    groups: { type: 'array', items: { type: 'string' } },
  },
}

const BOARD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['posts', 'latestSeq', 'truncated'],
  properties: {
    posts: { type: 'array', items: POST_SCHEMA },
    latestSeq: { type: 'integer' },
    truncated: { type: 'boolean' },
  },
}

const WAIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reason', 'seq'],
  properties: {
    reason: { type: 'string', enum: ['post', 'timeout', 'aborted'] },
    seq: { type: 'integer' },
  },
}

const THREAD_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['thread'],
  properties: { thread: THREAD_SCHEMA },
}

const TASK_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['task'],
  properties: { task: TASK_SCHEMA },
}

/** Build a standard JSON Schema object root from a compact property table. */
function params(properties, required = []) {
  return { type: 'object', additionalProperties: false, required, properties }
}

/** Reject a value that is missing or of the wrong primitive type. */
function requireString(args, name) {
  const value = args[name]
  if (typeof value !== 'string' || value === '') {
    throw new SwarmError('INVALID_ARGS', `'${name}' must be a non-empty string`)
  }
  return value
}

/** Reject a value that is present but not an integer. */
function optionalInteger(args, name, fallback) {
  const value = args[name]
  if (value === undefined) return fallback
  if (!Number.isInteger(value)) throw new SwarmError('INVALID_ARGS', `'${name}' must be an integer`)
  return value
}

/** Reject a value that is present but not a string. */
function optionalString(args, name) {
  const value = args[name]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new SwarmError('INVALID_ARGS', `'${name}' must be a string`)
  return value
}

/** Resolve the calling Agent, or fail with a clear message. */
function callerOf(exec, toolName) {
  if (!exec || exec.agent === undefined) {
    throw new SwarmError('NO_AGENT', `${toolName} requires a calling Agent`)
  }
  return exec.agent
}

/**
 * Inherit a forked parent's board before a tool reads or writes this swarm.
 *
 * Runs on every tool because the coordinator's first call on a fresh fork can
 * be any of them. Never throws: inheritance is an enhancement to the call, not
 * a precondition for it.
 *
 * Takes the runtime OBJECT, not the method: passing `runtime.inheritFromFork`
 * by reference detaches `this`, and the resulting TypeError was swallowed by
 * the catch below — so fork inheritance silently never ran.
 * @param {any} runtime
 * @param {string} swarmId
 */
async function inheritBeforeUse(runtime, swarmId) {
  const inheritFromFork = runtime?.inheritFromFork
  if (typeof inheritFromFork !== 'function') return
  try {
    await inheritFromFork.call(runtime, swarmId)
  } catch (error) {
    console.warn('[dsh-swarm] fork inheritance failed:', error instanceof Error ? error.message : error)
  }
}

/** The shared Antigravity loop, used by every tool description. */
const LOOP = 'The Antigravity loop: swarm start (title + goal) -> swarm_thread/swarm_task to shape the '
  + 'outcomes and steps -> swarm add with a brief for each worker -> one @verifier per 2-4 workers -> '
  + 'retire each member when its work has landed.'

/**
 * Register the swarm tools.
 * @param {any} ctx Cordis context carrying `tools` and `subagents`.
 * @param {any} runtime the SwarmRuntime (see docs/INTERFACES.md §B).
 * @returns {Array<() => void>} one disposer per registered tool
 */
export function registerSwarmTools(ctx, runtime) {
  const disposers = []
  const register = (definition) => {
    disposers.push(ctx.tools.register(definition))
  }
  const selfName = (caller) => ctx.subagents.namesOf(caller).self
  const config = runtime.config ?? {}

  // ── swarm ────────────────────────────────────────────────────────────────
  register({
    name: 'swarm',
    description:
      'Manage this session\'s swarm. A swarm is the set of subagents coordinating on one task through a '
      + 'shared message board; you are the coordinator and you assign work and judge results rather than '
      + 'doing the technical work yourself.\n\n'
      + LOOP + '\n\n'
      + 'start: name the swarm, set the goal and mark it live (this also arms the stall monitor). '
      + 'title / goal: refine them later. add: create a member, and with a "brief" actually START it as an '
      + 'isolated subagent with that brief as its first message — a name alone leaves a worker that has '
      + 'been created but told nothing. A brief must state what it owns, what it must not touch, what it '
      + 'cannot find out for itself, and what "done" looks like. retire: the work has landed; the member '
      + 'keeps its history and is never woken again. kill: gone for good, use only for a member that must '
      + 'stop now. Re-adding the name of a member whose start never bound a session retries the spawn; a '
      + 'member that already started needs a new name. fork is NOT supported on this host: the member starts '
      + 'fresh and the result reports fork: "unsupported". status: read the roster.',
    parameters: params({
      action: {
        type: 'string',
        enum: ['start', 'title', 'goal', 'add', 'retire', 'kill', 'status'],
        description: 'status reads the roster; start opens a swarm; title/goal refine it; add creates (and with a brief, starts) a member; retire stops waking one; kill marks one dead.',
      },
      title: { type: 'string', description: 'Swarm title. Required for "title" (and used by "start").' },
      goal_title: { type: 'string', description: 'One-sentence outcome. Used by "start" and "goal".' },
      goal_description: {
        type: 'string',
        description: 'A paragraph of constraints and what "finished" means. Used by "start" and "goal".',
      },
      stall_ms: {
        type: 'integer',
        description: 'For "start": silence window before the stall monitor alerts. Defaults to 20 minutes.',
      },
      name: { type: 'string', description: 'Member name (/^[a-z][a-z0-9-]{0,31}$/, not "lead"). Required for "add", "retire" and "kill".' },
      brief: {
        type: 'string',
        description:
          'For "add": the worker\'s task. It starts the worker\'s own conversation as its first message and '
          + 'is posted on the board as "@<name> <brief>". Without it the member exists but is told nothing.',
      },
      role: {
        type: 'string',
        enum: ['worker', 'verifier'],
        description: 'For "add". Defaults to worker. Add one verifier per 2-4 workers; verifiers read diffs and run checks and never edit. Coordinator and monitor are host roles, not addable members.',
      },
      group: {
        type: 'string',
        description: 'For "add": group id, e.g. "fix". @fix wakes every member of the group; @fix-1 addresses the first one.',
      },
      thread: { type: 'string', description: 'For "add": thread id this member works in.' },
      task: { type: 'string', description: 'For "add": task id this member owns.' },
      wake_mode: {
        type: 'string',
        enum: ['mentions', 'anything'],
        description: 'For "add": mentions (default, wakes only when named) or anything (wakes for every post).',
      },
      model: { type: 'string', description: 'Model id the member runs on.' },
      provider: { type: 'string', description: 'LLM provider id for the member.' },
      cwd: { type: 'string', description: 'For "add": working directory for the member.' },
      fork: {
        type: 'string',
        description: 'For "add": NOT supported. Names a member whose conversation the new worker would inherit; '
          + 'this host can only fork the coordinator\'s conversation, so the member is started fresh and the '
          + 'result reports fork: "unsupported".',
      },
    }, ['action']),
    output: outputOf(STATUS_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'swarm')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      const action = requireString(args, 'action')
      const roster = async () => {
        const status = await runtime.status(swarmId)
        const tasks = typeof runtime.listTasks === 'function' ? await runtime.listTasks(swarmId) : undefined
        const threads = typeof runtime.listThreads === 'function' ? await runtime.listThreads(swarmId) : undefined
        return { ...status, ...(tasks === undefined ? {} : { tasks }), ...(threads === undefined ? {} : { threads }) }
      }
      switch (action) {
        case 'status':
          return roster()
        case 'start':
          await runtime.start(swarmId, {
            title: optionalString(args, 'title'),
            goalTitle: optionalString(args, 'goal_title'),
            goalDescription: optionalString(args, 'goal_description'),
            stallMs: optionalInteger(args, 'stall_ms', undefined),
            actor: selfName(caller),
          })
          return roster()
        case 'title':
          await runtime.setTitle(swarmId, requireString(args, 'title'))
          return roster()
        case 'goal':
          await runtime.setGoal(swarmId, {
            title: requireString(args, 'goal_title'),
            description: optionalString(args, 'goal_description') ?? '',
          })
          return roster()
        case 'add': {
          const added = await runtime.addMember(swarmId, {
            name: requireString(args, 'name'),
            role: optionalString(args, 'role'),
            wakeMode: optionalString(args, 'wake_mode'),
            provider: optionalString(args, 'provider'),
            model: optionalString(args, 'model'),
            group: optionalString(args, 'group'),
            thread: optionalString(args, 'thread'),
            task: optionalString(args, 'task'),
            cwd: optionalString(args, 'cwd'),
            fork: optionalString(args, 'fork'),
            brief: optionalString(args, 'brief'),
            signal: exec?.signal,
          })
          const status = await roster()
          // The roster is the primary answer; the spawn outcome and the brief's
          // delivery are reported separately so a worker that did not start is
          // visible instead of looking like a successful wake.
          return {
            ...status,
            spawn: added.spawn,
            ...(added.fork === undefined ? {} : { fork: added.fork }),
            ...(added.post === null ? {} : {
              briefPost: {
                seq: added.post.post.seq,
                woken: added.post.woken,
                unresolved: added.post.unresolved,
                undelivered: added.post.undelivered,
                duplicate: added.post.duplicate,
              },
            }),
          }
        }
        case 'retire': {
          await runtime.retireMember(swarmId, requireString(args, 'name'))
          return roster()
        }
        case 'kill': {
          const killed = await runtime.killMember(swarmId, requireString(args, 'name'))
          return {
            ...await roster(),
            interrupt: killed.interrupt,
            ...(killed.interrupt === 'sent'
              ? {}
              : {
                interruptNote: killed.interrupt === 'no-session'
                  ? 'This member never had a running subagent, so there was nothing to stop.'
                  : killed.interrupt === 'unavailable'
                    ? 'This host exposes no subagent interrupt; the member is marked killed but its subagent was not stopped.'
                    : 'DSH refused the interrupt (no live authority for this tree, or the target already finished). The member is marked killed; a subagent may still be running.',
              }),
          }
        }
        default:
          throw new SwarmError('UNKNOWN_ACTION', `unknown swarm action '${action}'`)
      }
    },
  })

  // ── swarm_thread ─────────────────────────────────────────────────────────
  register({
    name: 'swarm_thread',
    description:
      'Create or update an outcome-oriented thread. Threads are outcomes ("Ship the parser rewrite"); tasks '
      + 'are the steps inside them. Shape the threads BEFORE you staff them, then add members into them — '
      + 'work that is not on a task is work nobody can see, including you.\n\n'
      + 'A thread\'s state is computed, never set: it is done when all its tasks are done, waiting when any '
      + 'task is waiting or blocked, and moving otherwise. Thread ids are slugs.\n\n'
      + LOOP,
    parameters: params({
      action: { type: 'string', enum: ['create', 'update'] },
      id: { type: 'string', description: 'Thread id (slug), e.g. "parser-rewrite".' },
      title: { type: 'string', description: 'Short outcome title. Required for "create".' },
      description: { type: 'string', description: 'One-line description of the outcome.' },
      state: {
        type: 'string',
        enum: ['moving', 'waiting', 'done'],
        description: 'Ignored: thread state is recomputed from its tasks. Accepted for schema compatibility only.',
      },
    }, ['action', 'id']),
    output: outputOf(THREAD_RESULT_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'swarm_thread')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      const action = requireString(args, 'action')
      const id = requireString(args, 'id')
      const actor = selfName(caller)
      if (action === 'create') {
        const thread = await runtime.createThread(swarmId, {
          id,
          title: requireString(args, 'title'),
          description: optionalString(args, 'description'),
          actor,
        })
        return { thread }
      }
      if (action === 'update') {
        const thread = await runtime.updateThread(swarmId, {
          id,
          title: optionalString(args, 'title'),
          description: optionalString(args, 'description'),
          actor,
        })
        return { thread }
      }
      throw new SwarmError('UNKNOWN_ACTION', `unknown swarm_thread action '${action}'`)
    },
  })

  // ── swarm_task ───────────────────────────────────────────────────────────
  register({
    name: 'swarm_task',
    description:
      'Create or update a task inside a thread. A task carries an owner, a state and a short live detail '
      + '("Reading the board"), and it is what the Overview counts as running/done.\n\n'
      + 'States: queued, running, review, waiting, done, blocked. Moving a task to done recomputes its '
      + 'thread, so you never have to close a thread by hand. Give every task an owner — a task with no '
      + 'owner is one nobody is doing.\n\n'
      + LOOP,
    parameters: params({
      action: { type: 'string', enum: ['create', 'update'] },
      id: { type: 'string', description: 'Task id (slug), e.g. "lexer-tests".' },
      title: { type: 'string', description: 'Short imperative title. Required for "create".' },
      thread: { type: 'string', description: 'Owning thread id. Required for "create".' },
      owner: { type: 'string', description: 'Member name responsible for this task.' },
      state: {
        type: 'string',
        enum: ['queued', 'running', 'review', 'waiting', 'done', 'blocked'],
        description: 'Current state. Defaults to queued on create.',
      },
      detail: { type: 'string', description: 'Live one-liner, e.g. "Reading the board".' },
      done: { type: 'integer', description: 'Completed subtask count, for the segmented progress bar.' },
      total: { type: 'integer', description: 'Total subtask count.' },
    }, ['action', 'id']),
    output: outputOf(TASK_RESULT_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'swarm_task')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      const action = requireString(args, 'action')
      const id = requireString(args, 'id')
      const actor = selfName(caller)
      const optional = {
        title: optionalString(args, 'title'),
        thread: optionalString(args, 'thread'),
        owner: optionalString(args, 'owner'),
        state: optionalString(args, 'state'),
        detail: optionalString(args, 'detail'),
        done: optionalInteger(args, 'done', undefined),
        total: optionalInteger(args, 'total', undefined),
        actor,
      }
      if (action === 'create') {
        const task = await runtime.createTask(swarmId, {
          id,
          title: requireString(args, 'title'),
          thread: requireString(args, 'thread'),
          ...optional,
        })
        return { task }
      }
      if (action === 'update') {
        const task = await runtime.updateTask(swarmId, { id, ...optional })
        return { task }
      }
      throw new SwarmError('UNKNOWN_ACTION', `unknown swarm_task action '${action}'`)
    },
  })

  // ── post_message ─────────────────────────────────────────────────────────
  register({
    name: 'post_message',
    description:
      'Post to this swarm\'s shared board. This is how work is assigned: a post that names a member wakes '
      + 'it with the post body. Posts are immutable and ordered by seq.\n\n'
      + 'Addressing: "@name" wakes that member; "@group" wakes every member of the group; "@fix-1" wakes the '
      + 'first member of group fix (or a member literally named fix-1); "@all" wakes every live member. '
      + 'Mentions inside code blocks, inline code and quoted lines are inert. A retired or killed member is '
      + 'never woken.\n\n'
      + 'Refer to earlier posts by number (#4) instead of copying their text. End a finished post with '
      + '[done] and a blocked one with [stall] plus the exact error — a silent stall costs more than a wrong '
      + 'attempt, because nobody knows to reassign it.',
    parameters: params({
      text: {
        type: 'string',
        description: 'Post body. Use @name to wake a member, @group for a group, and @all to wake every live member.',
      },
      kind: {
        type: 'string',
        enum: ['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply'],
        description: 'Defaults to post. Use report/verify for findings, milestone for progress, brief when assigning a task.',
      },
      task_id: { type: 'string', description: 'Task this post is about.' },
      thread_id: { type: 'string', description: 'Thread this post is about.' },
      attachments: {
        type: 'array',
        description: 'Files to record with the post (name + path). The host stores them; the panel may render images.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'path'],
          properties: { name: { type: 'string' }, path: { type: 'string' } },
        },
      },
      request_id: {
        type: 'string',
        description: 'Idempotency key; repeating the same id returns the existing post instead of creating another.',
      },
    }, ['text']),
    output: outputOf(POST_RESULT_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'post_message')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      const result = await runtime.post(swarmId, {
        author: selfName(caller),
        text: requireString(args, 'text'),
        kind: args.kind === undefined ? 'post' : requireString(args, 'kind'),
        taskId: optionalString(args, 'task_id'),
        threadId: optionalString(args, 'thread_id'),
        attachments: (() => {
          if (args.attachments === undefined) return undefined
          if (!Array.isArray(args.attachments)) {
            throw new SwarmError('INVALID_ARGS', 'attachments must be an array of {name, path}')
          }
          return args.attachments
        })(),
        requestId: optionalString(args, 'request_id'),
      })
      return {
        seq: result.post.seq,
        woken: result.woken,
        unresolved: result.unresolved,
        undelivered: result.undelivered,
        duplicate: result.duplicate,
        groups: result.groups ?? [],
      }
    },
  })

  // ── read_board ───────────────────────────────────────────────────────────
  register({
    name: 'read_board',
    description:
      'Read board posts newer than a sequence number, oldest first. Use the returned latestSeq as the next '
      + '"since" value.\n\n'
      + 'Filter with member (author or mentioned), thread, task and kind. Then judge: a member in state '
      + 'standing_by is free capacity you can hand work to; active will only see your post when its turn '
      + 'ends; retired will never wake. Always follow a swarm_wait "post" result with read_board.',
    parameters: params({
      since: { type: 'integer', description: 'Return only posts with a seq greater than this. Defaults to 0.' },
      limit: { type: 'integer', description: 'Maximum posts to return. Defaults to 50.' },
      member: { type: 'string', description: 'Only posts authored by, or mentioning, this member.' },
      thread: { type: 'string', description: 'Only posts about this thread.' },
      task: { type: 'string', description: 'Only posts about this task.' },
      kind: {
        type: 'string',
        enum: ['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply'],
        description: 'Only posts of this kind.',
      },
    }),
    output: outputOf(BOARD_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'read_board')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      return runtime.read(
        swarmId,
        selfName(caller),
        optionalInteger(args, 'since', 0),
        optionalInteger(args, 'limit', 50),
        {
          member: optionalString(args, 'member'),
          thread: optionalString(args, 'thread'),
          task: optionalString(args, 'task'),
          kind: optionalString(args, 'kind'),
        },
      )
    },
  })

  // ── swarm_wait ───────────────────────────────────────────────────────────
  register({
    name: 'swarm_wait',
    description:
      'Park until a board post newer than "since" arrives, or until the timeout expires. Costs nothing '
      + 'while parked: it does not poll. Returns reason "post" with the new seq, or "timeout" when nothing '
      + 'arrived. Always follow a "post" result with read_board. Watch the board instead of polling it: '
      + 'loop read_board -> judge -> assign -> swarm_wait.',
    parameters: params({
      since: {
        type: 'integer',
        description: 'The last seq you have already seen; the wait ends on any post after it.',
      },
      timeout_ms: {
        type: 'integer',
        description: 'How long to wait before returning "timeout". Defaults to the plugin timeout.',
      },
    }, ['since']),
    output: outputOf(WAIT_SCHEMA),
    async execute(args, exec) {
      const caller = callerOf(exec, 'swarm_wait')
      const swarmId = runtime.swarmIdOf(caller)
      await inheritBeforeUse(runtime, swarmId)
      const member = selfName(caller)
      const since = optionalInteger(args, 'since', 0)
      const requested = optionalInteger(args, 'timeout_ms', config.waitTimeoutMs ?? 120000)
      const timeout = Math.min(Math.max(requested, 1000), 600_000)
      return runtime.wait(swarmId, member, since, timeout, exec.signal)
    },
  })

  return disposers
}
