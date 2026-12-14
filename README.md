# dsh-swarm

[![CI](https://github.com/KuaaMU/dsh-swarm-antigravity/actions/workflows/ci.yml/badge.svg)](https://github.com/KuaaMU/dsh-swarm-antigravity/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An Antigravity-parity **`/swarm`** for **DeepSeek Harness** (DSH): a coordinator splits work into
outcome-oriented threads and tasks, staffs named workers with
public briefs, verifies through adversarial verifiers, and keeps every exchange on one append-only
board — with the same four-tab Swarm UI (Overview / Board / Members / Graph) Antigravity ships.

This is a DSH **bundle**: a host half (tools, state, HTTP/SSE) plus a Web client half (the panel).
It has **zero runtime npm dependencies**; the dev toolchain only builds and tests the browser half.

| Overview | Board | Members | Graph |
|---|---|---|---|
| ![Overview](docs/assets/verify-overview-1400.png) | ![Board](docs/assets/verify-board-1400.png) | ![Members](docs/assets/verify-members-1400.png) | ![Graph](docs/assets/verify-graph-1400.png) |

| Replay (Graph scrubbed back in time) |
|---|
| ![Replay](docs/assets/graph-replay.png) |

## What it does

- **`swarm start`** — the session becomes a coordinator: title, goal, live status, stall monitor.
- **Threads and tasks** — outcomes and the steps inside them, each with an owner and a state; the
  Overview tab renders progress per thread, and the Hive graph groups members by thread.
- **`swarm add` with a brief actually spawns the worker** as an isolated continuable subagent on
  your model (or a model/provider you override; see Limitations — that override bypasses DSH's
  subagent allowlist), posts the brief publicly, and reports `spawn: started | failed |
  unavailable` honestly — a worker that did not start is never shown as working. Roles are
  `worker` or `verifier` (`coordinator` and `monitor` are host roles; the `monitor` name is
  reserved). A brief that would exceed the board's post length limit is rejected before any roster
  row is written or subagent started. If a start never bound a session, re-adding the same name
  retries the spawn; a member that already started, retired or was killed needs a new name.
- **`@name` / `@group` / `@group-N` / `@all` wake-ups** — a member wakes only for posts naming it,
  a member of its group, or `@all`; an indexed `@group-N` names exactly one member of that group
  rather than waking the whole group. Idle members park on `swarm_wait` at zero token cost.
- **Retire** — when work lands, a member is retired: kept in history, dimmed in the UI, never woken.
- **Replay** — the Graph tab scrubs the board from step 1 to live, drawing the historically correct
  graph plus the matching board post, using the event log rather than today's state.
- **Live panel** — SSE push with polling fallback; four tabs; pixel-art sprites; resizable dark
  window; `Alt+S` toggle, `Esc` close.

## Requirements

- **DeepSeek Harness** `0.3.0-rc.2` or newer in the `0.3.x` line. This release declares
  `engines.dsh: "^0.3.0-rc.2"`; DSH `0.2.2-rc.5` was the original target of the earlier upstream
  code and is no longer declared. DSH 0.3.0-rc.2 itself requires Node `^24.22.3 || >=26.13.1`.
- To **build or test from source**: Node `^22.18.0 || >=24.11.0` (`engines.node`, matching the
  tsdown toolchain) and npm. No npm runtime dependencies are needed to install or run the bundle.
- For the **git install**, DSH's plugin manager drives pnpm/git; a missing pnpm is reported as
  `pnpm-missing` by DSH.
- Screenshots additionally need a local Chrome/Chromium (`CHROME_BIN` or a binary on `PATH`).

## Install

Install from GitHub through DSH's plugin manager (ask your DSH agent to run it, or run the tool
yourself with the required permission):

```text
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git
```

The package keeps its manifest name `@local/dsh-swarm` (the DSH link-install convention); that
name is the target for disabling and removing it below. The repository ships the prebuilt
`client.js`, so no build step runs on install. After it lands, refresh the Web GUI — the client
bundle is injected at page load. A fresh session with no `swarm start` shows an honest empty
state; nothing is fabricated.

For local development, install the dev toolchain and link the checkout directly:

```bash
npm install
npm run check          # typecheck + tests + client build
plugin_manager install_bundle target=/absolute/path/to/dsh-swarm-antigravity
```

The local install is directory-linked: keep the checkout at that path. After editing client
sources, run `npm run build` (or `node scripts/build.mjs`) and call
`plugin_manager set_plugin target=include:dsh-swarm enabled=true` to recompose and reload the
linked files.

To load the optional coordinator playbook, copy `skill/SKILL.md` into a skills root DSH scans, for
example `$DSH_HOME/skills/swarm/SKILL.md` or `<project>/.dsh/skills/swarm/SKILL.md`.

## Update, rollback, uninstall

**Update** — DSH reports `already-installed` for a spec that is already present, so remove and
reinstall. Board data in `$DSH_HOME/storages/dsh-swarm/` is untouched:

```text
plugin_manager remove_bundle target=@local/dsh-swarm
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git
```

**Rollback** — disable the bundle to stop it while keeping its data, or pin an older commit/tag:

```text
plugin_manager set_plugin target=include:dsh-swarm enabled=false
# or: remove_bundle, then install a specific ref
plugin_manager install_bundle target=git+https://github.com/KuaaMU/dsh-swarm-antigravity.git#<tag-or-commit>
```

For a directory-linked checkout, `git checkout <tag>` in the checkout followed by
`plugin_manager set_plugin target=include:dsh-swarm enabled=true` reloads the older files.

**Uninstall** — `plugin_manager remove_bundle target=@local/dsh-swarm`. Board data lives under
`$DSH_HOME/storages/dsh-swarm/` and survives disable and uninstall; delete that directory to erase
it.

## Tools

| Tool | Purpose |
|---|---|
| `swarm` | `start`, `title`, `goal`, `add` (brief/role/group/thread/task/model/provider/cwd; role `worker`\|`verifier`), `retire`, `kill`, `status` |
| `swarm_thread` | `create`, `update` an outcome |
| `swarm_task` | `create`, `update` a step; thread state recomputes |
| `post_message` | speak on the board (`kind`, `task_id`, `thread_id`, optional `request_id` idempotency key) — this is how work is assigned |
| `read_board` | read with filters (`member`, `thread`, `task`, `kind`, `since`, `limit`) |
| `swarm_wait` | park until the next post; costs nothing while parked |

## Architecture

```
Session agent ── coordinator ──> tools ──> SwarmStore (JSONL board, tasks, threads, events)
                                         └─> SwarmRuntime (spawn, wake, monitor, snapshot)
                                                    └─> HTTP /plugins/dsh-swarm/{snapshot,stream,tree}
                                                              └─> client.js panel (React)
```

- The board is append-only; `seq` is reserved under a lock with a fsynced high-water counter, so a
  crash can lose a post but never reuse a number.
- The roster, meta, tasks, threads and events are small JSON files written atomically by rename.
  Only the board/event appends and `seq` reservation take the cross-process lock; the other files
  use a per-process serial queue only (see Limitations).
- `snapshot` is a pure projection (`src/shared/snapshot.js`) shared by tests, the route and replay.
- Host code imports **no** `@deepseek-ai/*` package, because a link-installed bundle cannot resolve
  them from the profile.

The full behaviour/data/UI contract is [`CONTRACT.md`](CONTRACT.md), and the module interfaces are
[`docs/INTERFACES.md`](docs/INTERFACES.md).

### Layout

```
index.js              host entry: policy, routes, SSE, wiring
src/runtime.js        orchestration: spawn, wake, wait, monitor, snapshot, subscribe
src/store.js          persistence: board/counter/roster/tasks/threads/events
src/shared/           pure snapshot + stats derivation (no fs, no Cordis)
src/tools/index.js    the six tools and their schemas
src/client/           panel: shell, Overview, Board, Members, Graph, sprites
harness/              offline fixture + headless screenshot rig (not shipped)
scripts/              build driver + screenshot runner (not shipped)
tests/                node:test suite (not shipped)
skill/SKILL.md        coordinator playbook
docs/                 plugin detail pages, API interfaces, README screenshots
CONTRACT.md           behaviour, data model, HTTP, tools, UI spec, build and done criteria
```

## Verification

```bash
npm run check          # tsc --noEmit + node --test + client build
node harness/build.mjs # build the offline harness bundle into .tmp/harness/
node scripts/screenshot.mjs   # optional: 8 screenshots into .tmp/shots/ (gitignored)
```

The README screenshots in `docs/assets/` are the 1400px captures; refresh them with
`node harness/build.mjs && node scripts/screenshot.mjs --widths 1400 --out docs/assets`.

`npm test` runs 124 `node --test` tests on a machine with a discoverable DSH install. Two of them
(`tests/schema.test.mjs`) import the real `assertSupportedJsonSchema` validator from the installed
`@deepseek-ai/dsh-tools` and validate every tool schema against the host's JSON-Schema subset; on a
fresh clone or CI where no DSH archive is discoverable they are skipped with a message, leaving 122
deterministic tests. Set `DSH_INSTALL_DIR` to the installed `@deepseek-ai/dsh` package to enable
them. The validator is located by its function name, not a minified export alias: this release was
verified against DSH `0.3.0-rc.2`, and the lookup also has a 0.2.2-compatible path for the older
archive layout (only 0.3.0-rc.2 is independently verified; 0.2.2 remains a compatibility path).

The suite covers seq monotonicity and torn-tail recovery, task/thread recomputation, mention and
group wake rules (including indexed `@group-N` slots), retire semantics, replay historicity, hive
geometry, stats, member-add validation and retry, `fork` reporting, DSH 0.3 interrupt authority,
`request_id` dedupe, read-only HTTP routes, and the host schema subset. The harness renders the
real panel against `harness/mock.mjs` with no DSH and no network;
`scripts/screenshot.mjs` requires Chrome/Chromium and refuses blank or suspiciously small PNGs.

## Limitations and known gaps

- **Named-member fork** — `swarm add fork=<member>` is not supported on DSH 0.3: the host can fork
  only the coordinator's live Agent, not another named member's conversation. The member always
  starts fresh with the `spawn` provider and the result reports `fork: "unsupported"`.
- **Event atomicity** — events are not transactional with the mutation they describe; a crash
  between the two writes can leave a task with no event. Replay is best-effort history, not an
  audit log.
- **Replay edges** — a snapshot's replay reads at most 4000 events, so a very long swarm loses the
  tail of its replay; posts inherited by a forked session have no matching events and can be
  omitted from replay once new events exist.
- **Auth** — the plugin's HTTP routes (`/plugins/dsh-swarm/snapshot`, `/stream`, `/tree`) are
  read-only: non-GET requests get `405` with `Allow: GET`. DSH 0.3 registers them with its web
  server's default authentication requirement (an unauthenticated request gets `401`), but the
  plugin adds no per-session authorization of its own and relies on DSH's Web origin and session
  boundary. Board posts and the raw subagent tree are readable by any authenticated client that can
  reach those routes, and are stored in plaintext under `$DSH_HOME/storages/dsh-swarm/`. Put your
  own authentication in front of DSH if it is exposed to untrusted clients.
- **Cross-process locking** — the cross-process lock covers only board/event appends and `seq`
  reservation. Roster, meta, tasks and threads are written atomically per file (temp + rename) but
  are serialized per process only, so two live host processes writing the same swarm can race
  those JSON files.
- **Model/provider override** — `swarm add` passes `model`/`provider` straight through
  `agentOptions` to `ctx.subagents.startActivation`; it does not consult DSH's subagent
  model-selection allowlist (`allowedRoutes`). The override is not a policy boundary.
- **Coordinator label** — the Board attributes the root coordinator's posts to the agent name
  `lead` (rendered with an `@` prefix), while the Members tab and roster show `@coordinator`; the
  panel aliases the two names for filtering and avatars. Raw board rows and roster rows therefore
  use different names.
- **Hive task attribution** — a task owned by the coordinator (or with no owner) whose thread has no
  Hive hex is counted in the centre total but not attributed to any group hex.
- **Brief delivery** — a freshly spawned worker receives its brief twice: once as the initial
  prompt and once through the board brief post that wakes it.
- **Stall monitor** — posts one system alert per quiet window; it never restarts anyone.
- **Shared state** — one board per DSH session; files are written to `$DSH_HOME`, so backing up or
  moving that directory preserves swarm history.

## Credits

This repository is an Antigravity-parity upgrade of
[V-dev-388/dsh-swarm](https://github.com/V-dev-388/dsh-swarm) by David Yao; the upstream copyright
notice is preserved in [LICENSE](LICENSE) alongside this fork's.

Design reference: Google Antigravity's
[`/swarm` documentation](https://antigravity.google/docs/swarm) and UI (Overview / Board / Members /
Graph, Hive replay). This project is not affiliated with, endorsed by, or sponsored by Google, and
uses no Antigravity assets. The sprites are original pixel art generated from a seed.

## License

[MIT](LICENSE) © 2026 David Yao and KuaaMU.
