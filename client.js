window.__ModuleLoader__.load({
	id: "@local/dsh-swarm",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region \0rolldown/runtime.js
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __esmMin = (fn, res, err) => () => {
			if (err) throw err[0];
			try {
				return fn && (res = fn(fn = 0)), res;
			} catch (e) {
				throw err = [e], e;
			}
		};
		var __exportAll = (all, no_symbols) => {
			let target = {};
			for (var name in all) __defProp(target, name, {
				get: all[name],
				enumerable: true
			});
			if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
			return target;
		};
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toCommonJS = (mod) => __hasOwnProp.call(mod, "module.exports") ? mod["module.exports"] : __copyProps(__defProp({}, "__esModule", { value: true }), mod);
		//#endregion
		let react = require("react");
		//#region src/client/theme.ts
		/**
		* Design tokens + tiny style helpers for the Swarm panel.
		*
		* Derived from the Antigravity Swarm reference screenshots (see CONTRACT.md §6.5).
		* The panel is always dark, independent of the DSH theme, so every surface must
		* be styled from these tokens rather than host CSS variables.
		*/
		const T = {
			bg: "#101216",
			panel: "#14171d",
			card: "#1b1e25",
			card2: "#20242c",
			card3: "#262b34",
			border: "#2b303a",
			borderSoft: "rgba(255,255,255,0.06)",
			text: "#e8eaee",
			muted: "#9aa1ad",
			dim: "#8e95a3",
			green: "#7cc98b",
			greenDim: "rgba(124,201,139,0.18)",
			blue: "#6f9fe0",
			blueDim: "rgba(111,159,224,0.16)",
			yellow: "#d8b45c",
			yellowDim: "rgba(216,180,92,0.16)",
			purple: "#b48ce8",
			red: "#d97a7a",
			radius: 14,
			radiusSm: 10,
			font: "ui-sans-serif, system-ui, -apple-system, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif",
			mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, \"Liberation Mono\", monospace"
		};
		/** Card surface shared by Overview/Members/Board. */
		function card(extra) {
			return {
				background: T.card,
				border: `1px solid ${T.border}`,
				borderRadius: T.radius,
				...extra
			};
		}
		/** Small rounded chip used for member tags and statuses. */
		function chip(extra) {
			return {
				display: "inline-flex",
				alignItems: "center",
				gap: 6,
				padding: "3px 8px",
				borderRadius: 999,
				background: T.card3,
				color: T.muted,
				fontSize: 12,
				lineHeight: "16px",
				whiteSpace: "nowrap",
				...extra
			};
		}
		/** `#4 · Nov 24, 5:54 PM` — deterministic, locale-stable (en-US, short month). */
		function postStamp(seq, time) {
			const d = new Date(time);
			return `#${seq} · ${d.toLocaleDateString("en-US", {
				month: "short",
				day: "numeric"
			})}, ${d.toLocaleTimeString("en-US", {
				hour: "numeric",
				minute: "2-digit"
			})}`;
		}
		/** `8:53 AM` */
		function clock(time) {
			return new Date(time).toLocaleTimeString("en-US", {
				hour: "numeric",
				minute: "2-digit"
			});
		}
		/** Elapsed span like Antigravity's `(+14h 58m)`. */
		function elapsed(from, to) {
			const ms = Math.max(0, to - from);
			const minutes = Math.floor(ms / 6e4);
			const hours = Math.floor(minutes / 60);
			const days = Math.floor(hours / 24);
			if (days > 0) return `+${days}d ${hours % 24}h`;
			if (hours > 0) return `+${hours}h ${minutes % 60}m`;
			if (minutes > 0) return `+${minutes}m`;
			return "+0m";
		}
		/** Short `@name` for tight chips (keeps the start, ellipsizes the rest). */
		function shortName(name, max = 10) {
			return name.length <= max ? name : `${name.slice(0, max - 1)}…`;
		}
		//#endregion
		//#region src/client/data.ts
		/**
		* Client data seam (docs/INTERFACES.md §D, v2 snapshot contract).
		*
		* Two transports, one state machine:
		*
		* 1. `GET /plugins/dsh-swarm/snapshot?swarm=<id>` for the first paint, and as
		*    the poll target whenever the stream is not healthy.
		* 2. `EventSource('/plugins/dsh-swarm/stream?swarm=<id>')` for live frames: the
		*    host sends the full snapshot on connect and on every mutation (debounced),
		*    so the client never has to patch deltas.
		*
		* Failure policy, deliberately boring:
		* - A stream error falls back to 5 s polling with `live: false`. The stream is
		*   kept open (EventSource reconnects on its own); each successful poll
		*   re-opens it so a proxy that killed the connection cannot pin the panel in
		*   polling mode forever.
		* - Three consecutive failed polls put the panel in `error`, which keeps the
		*   last good snapshot on screen behind the stale banner and offers Retry.
		* - The host's `ok:false` is a real answer, not an outage. "swarm not found" /
		*   "no swarm yet" is surfaced as `problem: 'notFound'` and the panel keeps
		*   polling so a fresh session follows `swarm start` without a reload.
		* - A stream that opens but never delivers a frame falls back to polling after
		*   a short watchdog; polling pauses while the page is hidden and resumes on
		*   visibility.
		*
		* Nothing here throws into render: `fetchSnapshot` rejects with a readable
		* message and the hook turns it into state. The hook never returns `undefined`.
		*/
		/** How often the panel re-reads the snapshot while the stream is down. */
		const POLL_MS = 5e3;
		/** How long a connected stream may stay silent before polling takes over. */
		const STREAM_TIMEOUT_MS = 8e3;
		const SNAPSHOT_PATH = "/plugins/dsh-swarm/snapshot";
		const STREAM_PATH = "/plugins/dsh-swarm/stream";
		/** An error the hook can classify without string-matching at the call site. */
		var SwarmDataError = class extends Error {
			problem;
			constructor(message, problem) {
				super(message);
				this.name = "SwarmDataError";
				this.problem = problem;
			}
		};
		/** `?swarm=<id>`, omitted entirely when there is no session id. */
		function query(sessionId) {
			return sessionId ? `?swarm=${encodeURIComponent(sessionId)}` : "";
		}
		/**
		* The v2 host validates its own snapshot (`snapshotProblem` in `index.js`) and
		* refuses to send one missing a collection or the stats block. The client only
		* checks that structural contract before trusting a frame: it never reshapes
		* data or invents counters, because that would hide a host bug behind
		* plausible-looking zeros. `events` is tolerated when absent (it predates the
		* event log, and replay falls back to `posts`), as are optional record fields.
		*/
		function isSnapshot(value) {
			if (!value || typeof value !== "object") return false;
			const candidate = value;
			return Array.isArray(candidate.posts) && Array.isArray(candidate.members) && Array.isArray(candidate.tasks) && Array.isArray(candidate.threads) && (candidate.events === void 0 || Array.isArray(candidate.events)) && !!candidate.stats && typeof candidate.stats === "object" && Array.isArray(candidate.stats.waitingOn);
		}
		/**
		* The host's two "no swarm" messages are answers, not outages:
		* `swarm not found: <id>` (named Session never started one) and
		* `no swarm yet: pass ?swarm=<session id>` (no id given and none stored).
		*/
		function problemForHostError(message) {
			return /swarm not found|no swarm yet/i.test(message) ? "notFound" : "refused";
		}
		/** Read the current snapshot once. Rejects with a message the panel can show. */
		async function fetchSnapshot(sessionId) {
			let response;
			try {
				response = await fetch(`${SNAPSHOT_PATH}${query(sessionId)}`, {
					headers: { accept: "application/json" },
					cache: "no-store"
				});
			} catch (error) {
				throw new SwarmDataError(`cannot reach the swarm host (${messageOf(error)})`, "offline");
			}
			if (!response.ok) throw new SwarmDataError(`snapshot request failed: HTTP ${response.status}`, "offline");
			let body = null;
			try {
				body = await response.json();
			} catch {
				throw new SwarmDataError("snapshot response was not JSON", "refused");
			}
			if (body && body.ok === false) {
				const message = body.error || "the host refused the snapshot";
				throw new SwarmDataError(message, problemForHostError(message));
			}
			const snapshot = body?.snapshot;
			if (!isSnapshot(snapshot)) throw new SwarmDataError("snapshot response had no usable snapshot", "refused");
			return snapshot;
		}
		/**
		* Subscribe to live frames. Returns an unsubscribe function; the caller owns it
		* and must call it on unmount or the EventSource outlives the panel.
		*
		* The host emits `event: snapshot` with `{snapshot}` (and `{ok:false,error}` for
		* a refused snapshot), plus `event: error` with `{error}` when a push fails. A
		* bare `{snapshot}` body is also tolerated. `onError` receives a classification
		* so the hook can tell a dead connection from a host answer.
		*/
		function subscribe(sessionId, onSnapshot, onError) {
			if (typeof EventSource !== "function") {
				onError?.("this browser cannot open an event stream", "offline");
				return () => {};
			}
			let source;
			try {
				source = new EventSource(`${STREAM_PATH}${query(sessionId)}`);
			} catch (error) {
				onError?.(messageOf(error), "offline");
				return () => {};
			}
			const handleSnapshot = (event) => {
				let payload = null;
				try {
					payload = JSON.parse(String(event.data));
				} catch {
					return;
				}
				if (payload && payload.ok === false) {
					const message = payload.error || "the host refused the stream";
					onError?.(message, problemForHostError(message));
					return;
				}
				if (isSnapshot(payload?.snapshot)) onSnapshot(payload.snapshot);
			};
			const handleError = (event) => {
				const data = event.data;
				if (typeof data === "string" && data !== "") try {
					const message = JSON.parse(data)?.error || "the host refused the stream";
					onError?.(message, problemForHostError(message));
					return;
				} catch {}
				onError?.("the live stream disconnected", "offline");
			};
			source.addEventListener("snapshot", handleSnapshot);
			source.addEventListener("error", handleError);
			return () => {
				try {
					source.close();
				} catch {}
			};
		}
		function messageOf(error) {
			if (error instanceof Error) return error.message;
			return String(error ?? "unknown error");
		}
		/**
		* The panel's single data hook.
		*
		* Lifecycle: mount → snapshot → stream; stream trouble → polling fallback;
		* a successful poll re-opens the stream; three failed polls → `error` with a
		* Retry that bumps `attempt` and restarts the whole effect. A session change
		* clears the previous session's snapshot before fetching so one board can never
		* be shown under another Session's header.
		*/
		function useSwarmData(sessionId) {
			const [snapshot, setSnapshot] = (0, react.useState)(null);
			const [phase, setPhase] = (0, react.useState)("loading");
			const [error, setError] = (0, react.useState)(void 0);
			const [live, setLive] = (0, react.useState)(false);
			const [problem, setProblem] = (0, react.useState)(void 0);
			const [attempt, setAttempt] = (0, react.useState)(0);
			const previousSession = (0, react.useRef)(sessionId);
			const refresh = (0, react.useCallback)(() => {
				setError(void 0);
				setProblem(void 0);
				setPhase((current) => current === "error" ? "loading" : current);
				setAttempt((value) => value + 1);
			}, []);
			(0, react.useEffect)(() => {
				if (previousSession.current === sessionId) return;
				previousSession.current = sessionId;
				setSnapshot(null);
				setPhase("loading");
				setError(void 0);
				setLive(false);
				setProblem(void 0);
			}, [sessionId]);
			(0, react.useEffect)(() => {
				let cancelled = false;
				let pollTimer;
				let watchdog;
				let unsubscribe;
				let failures = 0;
				let polling = false;
				let pollingNow = false;
				let streamLive = false;
				let streamDelivered = false;
				let streamNeedsReopen = true;
				const hidden = () => typeof document !== "undefined" && document.hidden;
				const stopPolling = () => {
					polling = false;
					if (pollTimer) {
						clearTimeout(pollTimer);
						pollTimer = void 0;
					}
				};
				const stopWatchdog = () => {
					if (watchdog) {
						clearTimeout(watchdog);
						watchdog = void 0;
					}
				};
				const stopStream = () => {
					stopWatchdog();
					if (unsubscribe) {
						try {
							unsubscribe();
						} catch {}
						unsubscribe = void 0;
					}
					streamLive = false;
				};
				const accept = (next, isLive) => {
					if (cancelled) return;
					setSnapshot(next);
					setPhase("ready");
					setError(void 0);
					setProblem(void 0);
					setLive(isLive);
				};
				const schedule = () => {
					if (cancelled || !polling || pollTimer) return;
					if (hidden()) return;
					pollTimer = setTimeout(() => {
						pollTimer = void 0;
						runPoll();
					}, POLL_MS);
				};
				/** One poll. Schedules the next tick or stops when the panel gives up. */
				const runPoll = async () => {
					if (cancelled || !polling || pollingNow) return;
					pollingNow = true;
					let keepGoing = true;
					try {
						const next = await fetchSnapshot(sessionId);
						if (cancelled) keepGoing = false;
						else if (streamLive) keepGoing = false;
						else {
							failures = 0;
							accept(next, false);
							if (streamNeedsReopen) startStream();
							keepGoing = true;
						}
					} catch (cause) {
						if (cancelled) keepGoing = false;
						else {
							const kind = cause instanceof SwarmDataError ? cause.problem : "offline";
							const message = messageOf(cause);
							if (kind === "notFound") {
								failures = 0;
								setError(message);
								setProblem("notFound");
								setPhase("error");
								setLive(false);
								keepGoing = true;
							} else {
								failures += 1;
								setError(message);
								if (failures >= 3) {
									setProblem(kind);
									setPhase("error");
									setLive(false);
									keepGoing = false;
								}
							}
						}
					} finally {
						pollingNow = false;
					}
					if (cancelled) return;
					if (!keepGoing) {
						stopPolling();
						return;
					}
					schedule();
				};
				const startPolling = () => {
					if (cancelled) return;
					setLive(false);
					if (polling) return;
					polling = true;
					if (!hidden()) runPoll();
				};
				const handleStreamSnapshot = (next) => {
					if (cancelled) return;
					streamLive = true;
					streamDelivered = true;
					streamNeedsReopen = false;
					failures = 0;
					stopPolling();
					stopWatchdog();
					accept(next, true);
				};
				const handleStreamError = () => {
					if (cancelled) return;
					streamLive = false;
					streamNeedsReopen = true;
					stopWatchdog();
					setLive(false);
					startPolling();
				};
				const startStream = () => {
					if (cancelled) return;
					stopStream();
					streamNeedsReopen = false;
					streamLive = false;
					streamDelivered = false;
					unsubscribe = subscribe(sessionId, handleStreamSnapshot, handleStreamError);
					if (cancelled || streamDelivered || streamNeedsReopen) return;
					watchdog = setTimeout(() => {
						watchdog = void 0;
						if (cancelled || streamDelivered || streamLive) return;
						streamNeedsReopen = true;
						setLive(false);
						startPolling();
					}, STREAM_TIMEOUT_MS);
				};
				const onVisibility = () => {
					if (cancelled || hidden()) return;
					if (polling && !pollTimer && !pollingNow) runPoll();
				};
				if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
				(async () => {
					try {
						const next = await fetchSnapshot(sessionId);
						if (cancelled) return;
						accept(next, false);
						startStream();
					} catch (cause) {
						if (cancelled) return;
						const kind = cause instanceof SwarmDataError ? cause.problem : "offline";
						const message = messageOf(cause);
						setError(message);
						if (kind === "notFound") {
							setProblem("notFound");
							setPhase("error");
							setLive(false);
							startPolling();
							return;
						}
						startPolling();
						startStream();
					}
				})();
				return () => {
					cancelled = true;
					stopPolling();
					stopStream();
					if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
				};
			}, [sessionId, attempt]);
			return {
				phase,
				snapshot,
				error,
				live,
				problem,
				refresh
			};
		}
		//#endregion
		//#region src/client/format.ts
		/** Uppercase label Antigravity prints for each member role. */
		function roleLabel(role) {
			switch (role) {
				case "coordinator": return "Coordinator";
				case "verifier": return "Verifier";
				case "monitor": return "Monitor";
				default: return "Worker";
			}
		}
		/** The single status word on a Members row (CONTRACT §6.3). */
		function statusWord(member) {
			switch (member.state) {
				case "active": return "Working";
				case "retired": return "Retired";
				case "killed": return "Gone";
				default: return "Standing by";
			}
		}
		/** Human label for a post kind, used by the funnel filter. */
		function kindLabel(kind) {
			switch (kind) {
				case "brief": return "Brief";
				case "report": return "Report";
				case "verify": return "Verify";
				case "milestone": return "Milestone";
				case "system": return "System";
				case "reply": return "Reply";
				default: return "Post";
			}
		}
		/** `gemini-4-hydrogen-xhigh` → the model column on Members rows. */
		function modelLabel(member) {
			return member.model || member.provider || "—";
		}
		/**
		* Task a member currently owns.
		*
		* Preference order: the task the host attached to the member, then the member's
		* newest unfinished task, then their newest finished one. The last fallback
		* matters on Members rows: a worker whose task just landed still reads as
		* "what this member did" instead of dropping back to the bare role word.
		*/
		function memberTask(snapshot, member) {
			if (member.taskId) {
				const byId = snapshot.tasks.find((task) => task.id === member.taskId);
				if (byId) return byId;
			}
			const alias = member.role === "coordinator" ? coordinatorAuthor(snapshot) : void 0;
			const owned = snapshot.tasks.filter((task) => task.owner === member.name || alias !== void 0 && task.owner === alias);
			if (owned.length === 0) return void 0;
			const unfinished = owned.filter((task) => task.state !== "done").sort((a, b) => b.updatedAt - a.updatedAt);
			if (unfinished.length > 0) return unfinished[0];
			return [...owned].sort((a, b) => b.updatedAt - a.updatedAt)[0];
		}
		/** `done/total` for one thread, computed from its task ids (never from labels). */
		function threadProgress(snapshot, thread) {
			const tasks = thread.taskIds.map((id) => snapshot.tasks.find((task) => task.id === id)).filter((task) => Boolean(task));
			const total = tasks.length;
			return {
				done: tasks.filter((task) => task.state === "done").length,
				total
			};
		}
		/** Tasks belonging to a thread, in thread order. */
		function threadTasks(snapshot, thread) {
			return thread.taskIds.map((id) => snapshot.tasks.find((task) => task.id === id)).filter((task) => Boolean(task));
		}
		/** The state label next to a thread title (`Waiting on @verifier` / `Moving` / `Done`). */
		function threadStateLabel(snapshot, thread) {
			if (thread.state === "done") return "Done";
			if (thread.state === "moving") return "Moving";
			const owner = threadTasks(snapshot, thread).filter((task) => task.state === "waiting" || task.state === "blocked").find((task) => task.owner)?.owner;
			return owner ? `Waiting on @${owner}` : "Waiting";
		}
		/** Sub-state under a task row inside a thread (`Waiting on @verifier`, `In review`). */
		function taskSubState(task) {
			switch (task.state) {
				case "waiting":
				case "blocked": return {
					text: task.owner ? `Waiting on @${task.owner}` : "Waiting",
					tone: "waiting"
				};
				case "review": return {
					text: "In review",
					tone: "review"
				};
				case "running": return {
					text: task.detail || "Running",
					tone: "muted"
				};
				case "done": return {
					text: "Done",
					tone: "muted"
				};
				default: return {
					text: task.detail || "Queued",
					tone: "muted"
				};
			}
		}
		/** Members that belong in the Members tab buckets (no monitor, no coordinator). */
		function rosterMembers(snapshot) {
			return snapshot.members.filter((member) => member.role !== "monitor" && member.role !== "coordinator");
		}
		/** The coordinator row, synthesized when the roster has none (CONTRACT §6.1). */
		function coordinator(snapshot) {
			const explicit = snapshot.members.find((member) => member.role === "coordinator");
			if (explicit) return explicit;
			const latest = snapshot.posts.at(-1);
			return {
				name: latest?.author || "coordinator",
				role: "coordinator",
				state: snapshot.status === "live" ? "active" : "standing_by",
				addedAt: snapshot.createdAt,
				latestSeq: snapshot.latestSeq,
				latestText: latest?.text || "",
				seed: 1
			};
		}
		/**
		* The author name the coordinator's posts and tasks actually carry.
		*
		* The v2 host synthesizes the coordinator member under the fixed name
		* `coordinator` while the root agent writes posts (and can own tasks) under its
		* own name — `lead` in the current runtime. The synthesized row's `latestSeq`
		* points at a real post, which is enough to recover the alias without
		* guessing: if the coordinator has ever posted, its latest post names it.
		* Fixtures that already author as `coordinator` keep that name.
		*/
		function coordinatorAuthor(snapshot) {
			const lead = coordinator(snapshot);
			const posts = snapshot.posts ?? [];
			if (posts.some((post) => post.author === lead.name)) return lead.name;
			if (lead.latestSeq > 0) {
				const latest = posts.find((post) => post.seq === lead.latestSeq);
				if (latest && typeof latest.author === "string" && latest.author !== "") return latest.author;
			}
			return lead.name;
		}
		/**
		* Resolve an author or owner name to its roster row, mapping the coordinator
		* alias recovered by `coordinatorAuthor` to the synthesized coordinator member.
		* Returns undefined for names the roster does not know (a bare `@name`).
		*/
		function memberForName(snapshot, name) {
			if (!name) return void 0;
			const direct = (snapshot.members ?? []).find((member) => member.name === name);
			if (direct) return direct;
			if (name === coordinatorAuthor(snapshot)) return coordinator(snapshot);
		}
		/** The stall-monitor subtitle Antigravity prints under `Coordinator`. */
		const MONITOR_SUBTITLE = "You are this swarm's stall monitor";
		/** `#74` or `#0` — the right-hand stamp tail on Members rows. */
		function seqLabel(seq) {
			return `#${Number.isFinite(seq) ? seq : 0}`;
		}
		const RUN_RE = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|@([a-z][a-z0-9-]{0,31})|(https?:\/\/[^\s<>()]+)/g;
		function runs(text) {
			const out = [];
			let last = 0;
			for (const match of text.matchAll(RUN_RE)) {
				const index = match.index ?? 0;
				if (index > last) out.push({
					type: "text",
					value: text.slice(last, index)
				});
				if (match[1] !== void 0) out.push({
					type: "bold",
					value: match[1]
				});
				else if (match[2] !== void 0) out.push({
					type: "code",
					value: match[2]
				});
				else if (match[3] !== void 0) out.push({
					type: "mention",
					value: match[3]
				});
				else if (match[4] !== void 0) out.push({
					type: "link",
					value: match[4]
				});
				last = index + match[0].length;
			}
			if (last < text.length) out.push({
				type: "text",
				value: text.slice(last)
			});
			return out.length > 0 ? out : [{
				type: "text",
				value: text
			}];
		}
		/** True when a post matches a free-text query (body, author, mentions, seq). */
		function matchesQuery(post, query) {
			const needle = query.trim().toLowerCase().replace(/^@/, "");
			if (!needle) return true;
			if (post.author.toLowerCase().includes(needle)) return true;
			if (post.text.toLowerCase().includes(needle)) return true;
			if (post.mentions.some((name) => name.toLowerCase().includes(needle))) return true;
			return String(post.seq) === needle.replace(/^#/, "");
		}
		/** `2 waiting on @verifier` (CONTRACT §6.1) from `stats.waitingOn`. */
		function waitingSummary(snapshot) {
			const waiting = snapshot.stats.waitingOn.filter((entry) => entry.count > 0);
			if (waiting.length === 0) return null;
			const total = waiting.reduce((sum, entry) => sum + entry.count, 0);
			return {
				text: `${total} waiting on ${waiting.map((entry) => `@${entry.name}`).join(", ")}`,
				count: total
			};
		}
		/**
		* Tasks currently in flight, in the order Antigravity lists them.
		*
		* `waiting`/`blocked` tasks are deliberately excluded: in the reference the
		* Running card holds what someone is actively doing, while a task that is
		* waiting on another member appears only under its thread (with the yellow
		* `Waiting on @name` sub-state). Including them here would show the same task
		* twice and inflate the card's count.
		*/
		function runningTasks(snapshot) {
			const rank = {
				running: 0,
				review: 1,
				queued: 2
			};
			return snapshot.tasks.filter((task) => task.state === "running" || task.state === "review" || task.state === "queued").sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9) || a.updatedAt - b.updatedAt);
		}
		/** Clamp a number into a range. */
		function clamp(value, min, max) {
			return Math.min(max, Math.max(min, value));
		}
		/** Viewport-safe default panel size (CONTRACT §6: 980×860, clamped). */
		function defaultSize() {
			const vw = typeof window === "undefined" ? 1400 : window.innerWidth;
			const vh = typeof window === "undefined" ? 900 : window.innerHeight;
			return {
				width: Math.min(980, Math.round(vw * .96)),
				height: Math.min(860, Math.round(vh * .92))
			};
		}
		//#endregion
		//#region src/client/avatars.tsx
		/**
		* Original pixel mascots for the Swarm panel — 12×12 sprites, no images.
		*
		* Each member gets a deterministic creature derived from `seed` (the host's
		* FNV-1a hash of the name, mirrored by `seedOf`) and `role`:
		*
		*   - 4 silhouettes  (bee, long-ears, antennae, wide)
		*   - 6 palettes     (gold coordinator, purple verifier, teal/green/blue
		*                     workers, grey monitor)
		*   - 1 sleepy variant for retired / killed members (closed eyes, no highlight)
		*
		* Everything is drawn as `<rect>` cells on a 12×12 grid with
		* `shape-rendering="crispEdges"`, so it stays pixel-sharp from 20 px to 96 px
		* and cannot drift with a font or a CSS zoom level. Art is drawn by hand here:
		* no Google artwork, no emoji, no external files.
		*
		* IMPORTANT: this module deliberately uses `React.createElement` instead of
		* JSX. The plugin bundle must `require("react")` and nothing else; the automatic
		* JSX runtime would add a `require("react/jsx-runtime")`, which the build guard
		* (scripts/build.mjs) rejects as an unsupported external.
		*/
		var avatars_exports = /* @__PURE__ */ __exportAll({
			PALETTES: () => PALETTES,
			SILHOUETTES: () => SILHOUETTES,
			SLEEPY_PALETTE: () => SLEEPY_PALETTE,
			avatarFor: () => avatarFor,
			avatarMarkup: () => avatarMarkup,
			avatarSvg: () => avatarSvg,
			paletteFor: () => paletteFor,
			seedOf: () => seedOf,
			spriteCells: () => spriteCells
		});
		/** Stable 32-bit FNV-1a hash of a member name — the same one the host uses. */
		function seedOf(name) {
			let hash = 2166136261;
			for (let index = 0; index < name.length; index += 1) {
				hash ^= name.charCodeAt(index);
				hash = Math.imul(hash, 16777619) >>> 0;
			}
			return hash >>> 0;
		}
		/** Pick the palette for a member. Workers split teal/green/blue by seed. */
		function paletteFor(seed, role) {
			const n = Math.abs(seed | 0);
			switch (role) {
				case "coordinator": return PALETTES.coordinator;
				case "verifier": return PALETTES.verifier;
				case "monitor": return PALETTES.monitor;
				default: {
					const pick = n % 3;
					return pick === 0 ? PALETTES.teal : pick === 1 ? PALETTES.green : PALETTES.blue;
				}
			}
		}
		/**
		* Resolve a template into coloured cells.
		*
		* `sleepy` closes the eyes (the white eye cells become a dark lash line) and
		* drops the lit highlight, which is what makes a retired mascot look asleep
		* rather than merely dimmed. The panel also lowers its opacity to 55%.
		*/
		function spriteCells(seed, role, options = {}) {
			const n = Math.abs(seed | 0);
			const sleepy = options.sleepy === true || options.state === "retired" || options.state === "killed";
			const palette = sleepy ? SLEEPY_PALETTE : paletteFor(n, role);
			const template = SILHOUETTES[n % SILHOUETTES.length];
			const flip = (n >> 3 & 1) === 1;
			const blink = (n >> 5 & 1) === 1;
			const cells = [];
			for (let y = 0; y < template.length; y += 1) {
				const row = template[y];
				for (let x = 0; x < row.length; x += 1) {
					const symbol = row[x];
					if (symbol === ".") continue;
					let color;
					switch (symbol) {
						case "B":
							color = palette.body;
							break;
						case "L":
							color = sleepy ? palette.body : palette.light;
							break;
						case "D":
							color = palette.dark;
							break;
						case "O":
							color = palette.edge;
							break;
						case "A":
							color = palette.edge;
							break;
						case "W":
							color = palette.wing;
							break;
						case "w":
							color = sleepy ? palette.wing : palette.wingLight;
							break;
						case "C":
							color = palette.cheek;
							break;
						case "E":
							color = sleepy ? palette.dark : palette.eye;
							break;
						case "P":
							color = sleepy ? palette.dark : palette.pupil;
							break;
						default: color = palette.body;
					}
					if (blink && !sleepy && y === 6 && (symbol === "E" || symbol === "P")) color = palette.dark;
					const px = flip ? 11 - x : x;
					cells.push({
						x: px,
						y,
						color
					});
				}
			}
			return cells;
		}
		/**
		* The pixel sprite as a React element.
		*
		* Signature per CONTRACT §6.6: `avatarSvg(seed, role, size)`. The optional
		* fourth argument is additive (retired dimming), so every existing call site
		* keeps working.
		*/
		function avatarSvg(seed, role, size, options = {}) {
			const cells = spriteCells(seed, role, options);
			const px = Math.max(8, Math.round(size));
			const label = options.title ?? `${role} avatar`;
			return (0, react.createElement)("svg", {
				width: px,
				height: px,
				viewBox: "0 0 12 12",
				shapeRendering: "crispEdges",
				role: "img",
				"aria-label": label,
				style: {
					...SVG_BASE,
					...options.style
				},
				focusable: "false"
			}, cells.map((cell, index) => (0, react.createElement)("rect", {
				key: index,
				x: cell.x,
				y: cell.y,
				width: 1,
				height: 1,
				fill: cell.color
			})));
		}
		/**
		* The same sprite as a standalone SVG string.
		*
		* Used by contact-sheet tooling and by anything that needs to serialise the
		* art (docs, tests). Kept in sync with `avatarSvg` by construction: both read
		* `spriteCells`.
		*/
		function avatarMarkup(seed, role, size, options = {}) {
			const cells = spriteCells(seed, role, options);
			const px = Math.max(8, Math.round(size));
			const rects = cells.map((cell) => `<rect x="${cell.x}" y="${cell.y}" width="1" height="1" fill="${cell.color}"/>`).join("");
			return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 12 12" shape-rendering="crispEdges" role="img" aria-label="${options.title ?? `${role} avatar`}">${rects}</svg>`;
		}
		/** Convenience for panels: a member-shaped call that also applies the state. */
		function avatarFor(member, size, options = {}) {
			return avatarSvg(typeof member.seed === "number" && member.seed > 0 ? member.seed : seedOf(member.name), member.role, size, {
				...options,
				state: options.state ?? member.state
			});
		}
		var PALETTES, SLEEPY_PALETTE, SILHOUETTES, SVG_BASE;
		var init_avatars = __esmMin((() => {
			PALETTES = {
				coordinator: {
					body: "#e8b93c",
					light: "#ffdc7a",
					dark: "#b57d1c",
					edge: "#5e3f0e",
					wing: "#c3c9d6",
					wingLight: "#eef2fa",
					eye: "#fbfdff",
					pupil: "#2b2210",
					cheek: "#e88a5a"
				},
				verifier: {
					body: "#8b5fd0",
					light: "#c8a4f4",
					dark: "#5c3a9e",
					edge: "#2a1c4d",
					wing: "#c3c9d6",
					wingLight: "#eef2fa",
					eye: "#fbfdff",
					pupil: "#1d1530",
					cheek: "#d98ac8"
				},
				teal: {
					body: "#3fbfa8",
					light: "#93e8d8",
					dark: "#1f7f74",
					edge: "#0f3b36",
					wing: "#c3c9d6",
					wingLight: "#eef2fa",
					eye: "#fbfdff",
					pupil: "#0d2a27",
					cheek: "#e8a0b8"
				},
				green: {
					body: "#6cc45a",
					light: "#aef09a",
					dark: "#3a8a33",
					edge: "#1a3a17",
					wing: "#c3c9d6",
					wingLight: "#eef2fa",
					eye: "#fbfdff",
					pupil: "#14260f",
					cheek: "#e8a0b8"
				},
				blue: {
					body: "#4f8fe8",
					light: "#9cc6ff",
					dark: "#2a5ea8",
					edge: "#142a4a",
					wing: "#c3c9d6",
					wingLight: "#eef2fa",
					eye: "#fbfdff",
					pupil: "#0e1c33",
					cheek: "#e8a0b8"
				},
				monitor: {
					body: "#8b93a1",
					light: "#c3cad6",
					dark: "#5c6472",
					edge: "#242830",
					wing: "#b3b9c4",
					wingLight: "#e2e6ee",
					eye: "#f2f5fa",
					pupil: "#1b1f26",
					cheek: "#a8a0a8"
				}
			};
			SLEEPY_PALETTE = {
				body: "#565b64",
				light: "#6d737d",
				dark: "#3e434b",
				edge: "#23272e",
				wing: "#4a4f58",
				wingLight: "#5a606a",
				eye: "#6b7280",
				pupil: "#2b2f36",
				cheek: "#4a4f58"
			};
			SILHOUETTES = [
				[
					"............",
					".....WWW....",
					"....WWWWw...",
					"....WWWW....",
					"..OOOOOOOO..",
					".OLLLLLLLLO.",
					".OLEELLLLDO.",
					".OLEPELLLDD.",
					".OLLLLLLLDD.",
					".OLCLLBBBDD.",
					"..OLLBBBDD..",
					"...OO..OO..."
				],
				[
					"............",
					"...WW..WW...",
					"..WWW..WWW..",
					"..OWW..WWO..",
					"..OOOOOOOO..",
					".OLLLLLLLLO.",
					".OLEELLEEO..",
					".OLEPLLPEO..",
					".OLLLLLLLLO.",
					".OLCLLLLCLO.",
					".OBDDBDDBO..",
					"..OO.OO.O..."
				],
				[
					".A........A.",
					".A........A.",
					".AO......OA.",
					".AOO....OOA.",
					"..OOOOOOOO..",
					".OLLLLLLLLO.",
					".OLEELLEEO..",
					".OLEPLLPEO..",
					".OLLLLLLLLO.",
					".OLCLLLLCLO.",
					".OBBDDDBBO..",
					"..OO..OO...."
				],
				[
					"..A......A..",
					"...A....A...",
					"...OO..OO...",
					"..OOOOOOOO..",
					".OLLLLLLLLO.",
					".OLEELLEEO..",
					".OLEPLLPEO..",
					".OLLLLLLLLO.",
					".OLCLLLLCLO.",
					".OBDLBBLDBO.",
					"..OBBBBBBO..",
					"...OO.OO...."
				]
			];
			SVG_BASE = {
				display: "block",
				shapeRendering: "crispEdges",
				overflow: "visible"
			};
		}));
		//#endregion
		//#region src/client/controls.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* Shared presentation primitives for the Swarm panel.
		*
		* Everything the four tabs repeat — icons, the pixel-avatar frame, chips,
		* segmented progress, the search field, the funnel filter — lives here once so
		* the tabs stay layout-only. Styling is inline from `theme.ts` tokens plus one
		* injected stylesheet for the states inline styles cannot express (`:hover`,
		* `:focus-visible`, scrollbars, line clamping).
		*
		* Avatars are NOT implemented here: `./avatars` is @graph's module
		* (`avatarSvg(seed, role, size)`). If it is absent at build time the bundler
		* leaves a bare `require` that throws, which this file catches and renders as a
		* neutral rounded square — never a second avatar system.
		*/
		const SVG = {
			fill: "none",
			stroke: "currentColor",
			strokeWidth: 1.7,
			strokeLinecap: "round",
			strokeLinejoin: "round"
		};
		function IconSearch({ size = 18, color = T.muted }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("circle", {
				cx: 11,
				cy: 11,
				r: 7
			}), (0, react.createElement)("path", { d: "M16.5 16.5 21 21" }));
		}
		function IconFunnel({ size = 18, color = T.muted }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("path", { d: "M4 5h16l-6 7.5V20l-4-2.2v-5.3L4 5Z" }));
		}
		function IconClose({ size = 18 }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("path", { d: "M6 6l12 12M18 6 6 18" }));
		}
		function IconMaximize({ size = 17, maximized = false }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				"aria-hidden": true,
				...SVG
			}, maximized ? (0, react.createElement)("path", { d: "M9 4v5H4M15 20v-5h5M20 9h-5V4M4 15h5v5" }) : (0, react.createElement)("path", { d: "M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5" }));
		}
		function IconChevron({ size = 16, open = false, color = T.muted }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none",
					transform: open ? "rotate(180deg)" : "none",
					transition: "transform 120ms ease"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("path", { d: "m6 9 6 6 6-6" }));
		}
		function IconChevronRight({ size = 16, color = T.muted }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("path", { d: "m9 6 6 6-6 6" }));
		}
		/** Spinner ring: the "working on it" glyph on Running rows and thread tasks. */
		function Spinner({ size = 18, color = T.blue, spinning = true }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none",
					animation: spinning ? "dsh-swarm-spin 1.1s linear infinite" : "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("circle", {
				cx: 12,
				cy: 12,
				r: 8,
				opacity: .35
			}), (0, react.createElement)("path", { d: "M20 12a8 8 0 0 0-8-8" }));
		}
		/** Completed glyph: a tick inside a soft circle (completed task rows). */
		function IconDone({ size = 18, color = T.green }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("path", { d: "m5 12.5 4.5 4.5L19 7.5" }));
		}
		/** Hollow ring: an open task / a not-yet-started thread task. */
		function IconRing({ size = 18, color = T.yellow }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: {
					color,
					flex: "none"
				},
				"aria-hidden": true,
				...SVG
			}, (0, react.createElement)("circle", {
				cx: 12,
				cy: 12,
				r: 8
			}));
		}
		/** Donut used by the "N of M tasks done" card. */
		function ProgressRing({ size = 20, value = 0 }) {
			const radius = 8;
			const circumference = 2 * Math.PI * radius;
			const clamped = Math.min(1, Math.max(0, value));
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: { flex: "none" },
				"aria-hidden": true
			}, (0, react.createElement)("circle", {
				cx: 12,
				cy: 12,
				r: radius,
				fill: "none",
				stroke: T.border,
				strokeWidth: 2.6
			}), (0, react.createElement)("circle", {
				cx: 12,
				cy: 12,
				r: radius,
				fill: "none",
				stroke: T.green,
				strokeWidth: 2.6,
				strokeLinecap: "round",
				strokeDasharray: `${circumference * clamped} ${circumference}`,
				transform: "rotate(-90 12 12)"
			}));
		}
		/** Small hive glyph for the header seat button (not Google artwork). */
		function HiveGlyph({ size = 13 }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				style: { flex: "none" },
				"aria-hidden": true
			}, ...[
				[12, 5],
				[6, 12],
				[18, 12],
				[12, 19]
			].map(([cx, cy]) => (0, react.createElement)("path", {
				key: `${cx}-${cy}`,
				d: "M12 1.5l4.2 2.4v4.8L12 11.1 7.8 8.7V3.9L12 1.5Z",
				transform: `translate(${cx - 12} ${cy - 6}) scale(0.86)`,
				fill: "currentColor",
				opacity: .9
			})));
		}
		let avatarFn;
		/**
		* Resolve @graph's avatar renderer once.
		*
		* A static `import` would make this package unbuildable until `avatars.tsx`
		* lands; a `require` inside try/catch is inlined by the bundler when the module
		* exists and throws harmlessly when it does not. That keeps the panel and the
		* avatar module independently shippable without a second sprite system.
		*/
		function resolveAvatar() {
			if (avatarFn !== void 0) return avatarFn;
			try {
				const mod = (init_avatars(), __toCommonJS(avatars_exports));
				avatarFn = mod && typeof mod.avatarSvg === "function" ? mod.avatarSvg : null;
			} catch {
				avatarFn = null;
			}
			return avatarFn;
		}
		/**
		* One member sprite in its rounded frame.
		*
		* The frame is ours (a rounded square, like the reference); the pixels come from
		* @graph. Without that module the frame renders an empty neutral tile, which
		* reads as "no artwork yet" rather than as a broken image.
		*/
		function Avatar({ seed, role, size, ring, dimmed, name }) {
			const render = resolveAvatar();
			let sprite = null;
			if (render) try {
				sprite = render(seed, role, size);
			} catch {
				sprite = null;
			}
			return (0, react.createElement)("span", {
				style: {
					position: "relative",
					display: "inline-flex",
					alignItems: "center",
					justifyContent: "center",
					width: size,
					height: size,
					flex: "none",
					borderRadius: Math.round(size * .22),
					background: T.card2,
					border: `1px solid ${T.border}`,
					boxShadow: ring ? `0 0 0 2px ${T.bg}, 0 0 0 3.5px ${ring}` : "none",
					opacity: dimmed ? .55 : 1,
					overflow: "hidden"
				},
				title: name ? `@${name}` : void 0,
				"aria-hidden": true,
				"data-avatar-missing": render ? void 0 : "true"
			}, sprite);
		}
		function Chip({ children, tone, title, onClick }) {
			const colors = {
				review: {
					bg: T.blueDim,
					fg: T.blue
				},
				waiting: {
					bg: T.yellowDim,
					fg: T.yellow
				},
				done: {
					bg: T.greenDim,
					fg: T.green
				},
				muted: {
					bg: T.card3,
					fg: T.muted
				}
			};
			const palette = tone ? colors[tone] : void 0;
			const style = {
				...chip(palette ? {
					background: palette.bg,
					color: palette.fg
				} : {}),
				cursor: onClick ? "pointer" : void 0,
				border: "none",
				font: "inherit",
				fontSize: 12
			};
			if (onClick) return (0, react.createElement)("button", {
				type: "button",
				style,
				title,
				onClick
			}, children);
			return (0, react.createElement)("span", {
				style,
				title
			}, children);
		}
		/** Member chip: pixel avatar + `@name`, as on Running rows. */
		function MemberChip({ name, seed, role, size = 18, onClick }) {
			const style = {
				...chip(),
				gap: 7,
				padding: "3px 9px 3px 3px",
				background: T.card3,
				color: T.text,
				cursor: onClick ? "pointer" : void 0,
				border: "none",
				font: "inherit"
			};
			const content = [(0, react.createElement)(Avatar, {
				seed,
				role,
				size,
				name
			}), (0, react.createElement)("span", { style: {
				fontSize: 12.5,
				color: T.muted
			} }, `@${name}`)];
			if (onClick) return (0, react.createElement)("button", {
				type: "button",
				style,
				title: `@${name}`,
				onClick
			}, ...content);
			return (0, react.createElement)("span", {
				style,
				title: `@${name}`
			}, ...content);
		}
		function Dot({ color, size = 8, pulse = false }) {
			return (0, react.createElement)("span", {
				style: {
					width: size,
					height: size,
					borderRadius: "50%",
					background: color,
					flex: "none",
					boxShadow: `0 0 0 3px ${color}22`,
					animation: pulse ? "dsh-swarm-pulse 1.8s ease-in-out infinite" : "none"
				},
				"aria-hidden": true
			});
		}
		function IconButton$1({ label, onClick, children, active }) {
			return (0, react.createElement)("button", {
				type: "button",
				className: "dsh-swarm-iconbtn",
				title: label,
				"aria-label": label,
				onClick,
				style: {
					display: "inline-flex",
					alignItems: "center",
					justifyContent: "center",
					width: 28,
					height: 28,
					flex: "none",
					borderRadius: 8,
					border: "none",
					background: active ? T.card3 : "transparent",
					color: active ? T.text : T.muted,
					cursor: "pointer",
					padding: 0
				}
			}, children);
		}
		/**
		* Segmented progress: one short bar per task, filled green as tasks complete.
		* Antigravity draws the same shape and prints `done/total` beside it.
		*/
		function SegBar({ done, total, color, width = 13, height = 4 }) {
			const count = Math.max(1, Math.min(total || 1, 10));
			return (0, react.createElement)("span", {
				style: {
					display: "inline-flex",
					gap: 2,
					alignItems: "center",
					flex: "none"
				},
				"aria-hidden": true
			}, ...Array.from({ length: count }, (_, index) => (0, react.createElement)("span", {
				key: index,
				style: {
					width,
					height,
					borderRadius: 2,
					background: index < done ? T.green : color,
					opacity: index < done ? 1 : .75
				}
			})));
		}
		/** Search field shared by Board and Members. */
		function SearchField({ value, onChange, placeholder, children }) {
			return (0, react.createElement)("div", {
				className: "dsh-swarm-search",
				style: {
					display: "flex",
					alignItems: "center",
					gap: 10,
					height: 46,
					padding: "0 14px",
					borderRadius: 12,
					background: T.card,
					border: `1px solid ${T.border}`,
					flex: "none"
				}
			}, (0, react.createElement)(IconSearch, { size: 18 }), (0, react.createElement)("input", {
				className: "dsh-swarm-search-input",
				value,
				onChange: (event) => onChange(event.target.value),
				placeholder,
				"aria-label": placeholder,
				autoComplete: "off",
				spellCheck: false,
				style: {
					flex: 1,
					minWidth: 0,
					background: "transparent",
					border: "none",
					outline: "none",
					color: T.text,
					fontSize: 15,
					fontFamily: T.font
				}
			}), children);
		}
		/** One selectable line in the funnel popover. */
		function FilterRow({ label, active, onClick }) {
			return (0, react.createElement)("button", {
				type: "button",
				className: "dsh-swarm-filter-row",
				onClick,
				"aria-pressed": active,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 8,
					width: "100%",
					padding: "6px 10px",
					border: "none",
					borderRadius: 8,
					background: active ? T.card3 : "transparent",
					color: active ? T.text : T.muted,
					fontSize: 13,
					textAlign: "left",
					cursor: "pointer",
					fontFamily: "inherit",
					overflow: "hidden",
					whiteSpace: "nowrap",
					textOverflow: "ellipsis"
				}
			}, label);
		}
		/**
		* Funnel button + popover: filter the board by member, thread or post kind.
		* The button shows a dot while a filter is active so the board never looks
		* mysteriously short.
		*/
		function FunnelFilter({ filter, onChange, members, threads, kinds }) {
			const [open, setOpen] = (0, react.useState)(false);
			const popoverId = (0, react.useId)();
			const box = (0, react.useRef)(null);
			const button = (0, react.useRef)(null);
			const wasOpen = (0, react.useRef)(false);
			const focusBack = (0, react.useRef)(false);
			const active = Boolean(filter.member || filter.thread || filter.kind);
			(0, react.useEffect)(() => {
				if (!open) {
					if (wasOpen.current) {
						wasOpen.current = false;
						if (focusBack.current) button.current?.focus({ preventScroll: true });
					}
					focusBack.current = false;
					return;
				}
				wasOpen.current = true;
				focusBack.current = true;
				box.current?.querySelector(".dsh-swarm-filter-row")?.focus({ preventScroll: true });
				const onDown = (event) => {
					if (box.current && !box.current.contains(event.target)) {
						focusBack.current = false;
						setOpen(false);
					}
				};
				const onKey = (event) => {
					if (event.key === "Escape") {
						event.stopPropagation();
						event.preventDefault();
						focusBack.current = true;
						setOpen(false);
					}
				};
				document.addEventListener("mousedown", onDown);
				document.addEventListener("keydown", onKey, true);
				return () => {
					document.removeEventListener("mousedown", onDown);
					document.removeEventListener("keydown", onKey, true);
				};
			}, [open]);
			const pick = (patch) => {
				onChange({
					...filter,
					...patch
				});
				setOpen(false);
			};
			return (0, react.createElement)("div", {
				ref: box,
				style: {
					position: "relative",
					flex: "none"
				}
			}, (0, react.createElement)("button", {
				type: "button",
				className: "dsh-swarm-iconbtn",
				ref: button,
				title: active ? "Filters active" : "Filter posts",
				"aria-label": "Filter posts",
				"aria-expanded": open,
				"aria-haspopup": "true",
				"aria-controls": open ? popoverId : void 0,
				onClick: () => setOpen((value) => !value),
				style: {
					position: "relative",
					display: "inline-flex",
					alignItems: "center",
					justifyContent: "center",
					width: 34,
					height: 34,
					borderRadius: 9,
					border: "none",
					background: open || active ? T.card3 : "transparent",
					color: active ? T.text : T.muted,
					cursor: "pointer"
				}
			}, (0, react.createElement)(IconFunnel, { size: 18 }), active ? (0, react.createElement)("span", { style: {
				position: "absolute",
				top: 6,
				right: 6,
				width: 6,
				height: 6,
				borderRadius: "50%",
				background: T.blue
			} }) : null), open ? (0, react.createElement)("div", {
				id: popoverId,
				role: "group",
				"aria-label": "Filter posts",
				style: {
					position: "absolute",
					top: 40,
					right: 0,
					zIndex: 5,
					width: 240,
					maxHeight: 380,
					overflowY: "auto",
					padding: 8,
					borderRadius: 12,
					border: `1px solid ${T.border}`,
					background: T.card,
					boxShadow: "0 16px 40px rgba(0,0,0,0.5)"
				}
			}, (0, react.createElement)("div", { style: {
				fontSize: 11,
				letterSpacing: .8,
				color: T.dim,
				padding: "4px 10px"
			} }, "MEMBER"), (0, react.createElement)(FilterRow, {
				label: "Anyone",
				active: !filter.member,
				onClick: () => pick({ member: void 0 })
			}), ...members.map((name) => (0, react.createElement)(FilterRow, {
				key: `m-${name}`,
				label: `@${name}`,
				active: filter.member === name,
				onClick: () => pick({ member: name })
			})), (0, react.createElement)("div", { style: {
				height: 1,
				background: T.border,
				margin: "6px 4px"
			} }), (0, react.createElement)("div", { style: {
				fontSize: 11,
				letterSpacing: .8,
				color: T.dim,
				padding: "4px 10px"
			} }, "THREAD"), (0, react.createElement)(FilterRow, {
				label: "Any thread",
				active: !filter.thread,
				onClick: () => pick({ thread: void 0 })
			}), ...threads.map((thread) => (0, react.createElement)(FilterRow, {
				key: `t-${thread.id}`,
				label: thread.title,
				active: filter.thread === thread.id,
				onClick: () => pick({ thread: thread.id })
			})), (0, react.createElement)("div", { style: {
				height: 1,
				background: T.border,
				margin: "6px 4px"
			} }), (0, react.createElement)("div", { style: {
				fontSize: 11,
				letterSpacing: .8,
				color: T.dim,
				padding: "4px 10px"
			} }, "KIND"), (0, react.createElement)(FilterRow, {
				label: "Any kind",
				active: !filter.kind,
				onClick: () => pick({ kind: void 0 })
			}), ...kinds.map((kind) => (0, react.createElement)(FilterRow, {
				key: `k-${kind}`,
				label: kindLabel(kind),
				active: filter.kind === kind,
				onClick: () => pick({ kind })
			}))) : null);
		}
		/** Removable filter pill shown above the board when a filter is active. */
		function ActiveFilter({ label, onClear }) {
			return (0, react.createElement)("button", {
				type: "button",
				onClick: onClear,
				title: "Clear filter",
				"aria-label": `Clear filter ${label}`,
				style: {
					display: "inline-flex",
					alignItems: "center",
					gap: 6,
					padding: "3px 8px 3px 10px",
					borderRadius: 999,
					border: `1px solid ${T.border}`,
					background: T.card2,
					color: T.text,
					fontSize: 12,
					cursor: "pointer",
					fontFamily: "inherit"
				}
			}, label, (0, react.createElement)(IconClose, { size: 12 }));
		}
		const STYLE_ID = "dsh-swarm-panel-styles";
		const CSS = `
.dsh-swarm-root, .dsh-swarm-root * { box-sizing: border-box; }
.dsh-swarm-root:focus, .dsh-swarm-root:focus-visible { outline: none; }
.dsh-swarm-root ::-webkit-scrollbar { width: 10px; height: 10px; }
.dsh-swarm-root ::-webkit-scrollbar-track { background: transparent; }
.dsh-swarm-root ::-webkit-scrollbar-thumb { background: #2b303a; border-radius: 999px; border: 3px solid #14171d; }
.dsh-swarm-root ::-webkit-scrollbar-thumb:hover { background: #3a414d; }
.dsh-swarm-root button:focus-visible, .dsh-swarm-root input:focus-visible, .dsh-swarm-root select:focus-visible {
  outline: 2px solid #6f9fe0; outline-offset: 1px;
}
.dsh-swarm-scroll:focus-visible { outline: 2px solid #6f9fe0; outline-offset: -2px; }
.dsh-swarm-search:focus-within { border-color: #6f9fe0 !important; box-shadow: 0 0 0 2px rgba(111,159,224,0.25); }
.dsh-swarm-root input::placeholder { color: #9aa1ad; opacity: 1; }
.dsh-swarm-iconbtn:hover { background: #262b34 !important; color: #e8eaee !important; }
.dsh-swarm-filter-row:hover { background: #262b34 !important; color: #e8eaee !important; }
.dsh-swarm-row { transition: background 90ms ease; }
.dsh-swarm-row:hover { background: rgba(255,255,255,0.028); }
.dsh-swarm-member-row { transition: background 90ms ease; }
.dsh-swarm-member-row:hover { background: rgba(255,255,255,0.03); }
.dsh-swarm-tab { transition: color 90ms ease; }
.dsh-swarm-tab:hover { color: #e8eaee !important; }
.dsh-swarm-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dsh-swarm-clamp-6 { display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
@keyframes dsh-swarm-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes dsh-swarm-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-swarm-root * { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition: none !important; }
}
`;
		/** Inject the panel stylesheet once per document. */
		function usePanelStyles() {
			(0, react.useEffect)(() => {
				if (typeof document === "undefined") return;
				if (document.getElementById(STYLE_ID)) return;
				const node = document.createElement("style");
				node.id = STYLE_ID;
				node.textContent = CSS;
				document.head.appendChild(node);
			}, []);
		}
		//#endregion
		//#region src/client/overview.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* Overview tab (CONTRACT §6.1).
		*
		* Vertical order, exactly like the reference: GOAL card → Running card →
		* progress card → Threads section → The team. Each block is a separate card so
		* the eye can land on the goal, then what is moving, then how far along, then
		* the threads and the roster.
		*/
		const pad = "20px 22px";
		/** Member lookup used by chips; missing members still render as a bare `@name`. */
		function memberOf(snapshot, name) {
			return memberForName(snapshot, name);
		}
		function OwnerChip({ snapshot, name, onClick }) {
			if (!name) return null;
			const member = memberOf(snapshot, name);
			return (0, react.createElement)(MemberChip, {
				name,
				seed: member?.seed ?? 0,
				role: member?.role ?? "worker",
				onClick: onClick ? () => onClick(name) : void 0
			});
		}
		function GoalCard({ snapshot }) {
			const goal = snapshot.goal;
			if (!goal) return null;
			return (0, react.createElement)("section", {
				style: {
					...card(),
					padding: pad,
					flex: "none"
				},
				"data-testid": "overview-goal"
			}, (0, react.createElement)("div", { style: {
				fontSize: 13,
				letterSpacing: 1.4,
				fontWeight: 600,
				color: T.muted,
				marginBottom: 8
			} }, "GOAL"), (0, react.createElement)("div", { style: {
				fontSize: 18,
				fontWeight: 600,
				color: T.text,
				lineHeight: "25px"
			} }, goal.title), goal.description ? (0, react.createElement)("div", { style: {
				marginTop: 6,
				fontSize: 15,
				color: T.muted,
				lineHeight: "21px"
			} }, goal.description) : null);
		}
		function RunningRow({ snapshot, task, onMember }) {
			const detail = task.detail || (task.owner ? memberOf(snapshot, task.owner)?.latestText || "" : "");
			return (0, react.createElement)("div", {
				className: "dsh-swarm-row",
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 4,
					padding: "12px 20px",
					borderTop: `1px solid ${T.border}`
				}
			}, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 10,
				minWidth: 0
			} }, task.state === "review" ? (0, react.createElement)(Spinner, {
				size: 19,
				color: T.blue
			}) : task.state === "running" ? (0, react.createElement)(Spinner, {
				size: 19,
				color: T.blue
			}) : (0, react.createElement)(IconRing, {
				size: 19,
				color: T.yellow
			}), (0, react.createElement)("span", { style: {
				fontSize: 15.5,
				fontWeight: 600,
				color: T.text,
				flex: 1,
				minWidth: 0,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, task.title), task.state === "review" ? (0, react.createElement)(Chip, { tone: "review" }, "In review") : null, (0, react.createElement)(OwnerChip, {
				snapshot,
				name: task.owner,
				onClick: onMember
			})), detail ? (0, react.createElement)("div", { style: {
				paddingLeft: 29,
				fontSize: 14.5,
				color: T.muted,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, detail) : null);
		}
		function RunningCard({ snapshot, onMember }) {
			const tasks = runningTasks(snapshot);
			if (tasks.length === 0) return null;
			return (0, react.createElement)("section", {
				style: {
					...card(),
					flex: "none"
				},
				"data-testid": "overview-running"
			}, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 10,
				padding: "14px 20px 12px"
			} }, (0, react.createElement)(Dot, {
				color: T.blue,
				size: 9,
				pulse: true
			}), (0, react.createElement)("span", { style: {
				fontSize: 17,
				fontWeight: 600,
				color: T.text
			} }, "Running"), (0, react.createElement)("span", { style: {
				fontSize: 15,
				color: T.muted
			} }, String(tasks.length))), ...tasks.map((task) => (0, react.createElement)(RunningRow, {
				key: task.id,
				snapshot,
				task,
				onMember
			})));
		}
		function DoneRow({ snapshot, task, onMember }) {
			const detail = task.detail || (task.owner ? memberOf(snapshot, task.owner)?.latestText || "" : "");
			return (0, react.createElement)("div", {
				className: "dsh-swarm-row",
				style: {
					display: "flex",
					alignItems: "center",
					gap: 10,
					padding: "10px 20px 10px 44px",
					borderTop: `1px solid ${T.border}`
				}
			}, (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)("div", { style: {
				fontSize: 15,
				fontWeight: 600,
				color: T.text,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, task.title), detail ? (0, react.createElement)("div", { style: {
				fontSize: 14,
				color: T.muted,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, detail) : null), (0, react.createElement)(OwnerChip, {
				snapshot,
				name: task.owner,
				onClick: onMember
			}));
		}
		function ProgressCard({ snapshot, onMember }) {
			const [expanded, setExpanded] = (0, react.useState)(false);
			const done = snapshot.tasks.filter((task) => task.state === "done");
			const total = snapshot.stats.tasksTotal || snapshot.tasks.length;
			const doneCount = snapshot.stats.tasksDone || done.length;
			const waiting = waitingSummary(snapshot);
			const openThreads = snapshot.stats.threadsOpen;
			return (0, react.createElement)("section", {
				style: {
					...card(),
					flex: "none"
				},
				"data-testid": "overview-progress"
			}, (0, react.createElement)("button", {
				type: "button",
				onClick: () => setExpanded((value) => !value),
				"aria-expanded": expanded,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 12,
					width: "100%",
					padding: "14px 18px",
					border: "none",
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					font: "inherit",
					textAlign: "left"
				}
			}, (0, react.createElement)(ProgressRing, {
				size: 22,
				value: total > 0 ? doneCount / total : 0
			}), (0, react.createElement)("span", { style: {
				fontSize: 15.5,
				fontWeight: 600,
				color: T.text
			} }, `${doneCount} of ${total} tasks done`), (0, react.createElement)("span", { style: { flex: 1 } }), waiting ? (0, react.createElement)("span", { style: {
				display: "inline-flex",
				alignItems: "center",
				gap: 7,
				fontSize: 14,
				color: T.muted,
				whiteSpace: "nowrap"
			} }, (0, react.createElement)(Dot, {
				color: T.yellow,
				size: 7
			}), waiting.text) : null, (0, react.createElement)("span", { style: {
				fontSize: 14,
				color: T.muted,
				whiteSpace: "nowrap"
			} }, `${openThreads} thread${openThreads === 1 ? "" : "s"} open`), (0, react.createElement)(IconChevron, {
				size: 17,
				open: expanded
			})), expanded && done.length > 0 ? (0, react.createElement)("div", { style: { borderTop: `1px solid ${T.border}` } }, ...done.map((task) => (0, react.createElement)(DoneRow, {
				key: task.id,
				snapshot,
				task,
				onMember
			}))) : null, expanded && done.length === 0 ? (0, react.createElement)("div", { style: {
				padding: "4px 20px 16px",
				fontSize: 14,
				color: T.dim
			} }, "No completed tasks yet.") : null);
		}
		function ThreadTaskRow({ snapshot, task, onMember }) {
			const sub = taskSubState(task).text;
			const tone = task.state === "done" ? T.green : task.state === "review" || task.state === "running" ? T.blue : T.yellow;
			const glyph = task.state === "done" ? (0, react.createElement)(IconDone, {
				size: 18,
				color: T.green
			}) : task.state === "running" || task.state === "review" ? (0, react.createElement)(Spinner, {
				size: 18,
				color: T.blue
			}) : (0, react.createElement)(IconRing, {
				size: 18,
				color: T.yellow
			});
			return (0, react.createElement)("div", {
				className: "dsh-swarm-row",
				style: {
					display: "flex",
					alignItems: "center",
					gap: 10,
					padding: "9px 20px 9px 24px"
				}
			}, glyph, (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)("div", { style: {
				fontSize: 15,
				color: T.text,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, task.title), (0, react.createElement)("div", { style: {
				fontSize: 13.5,
				color: task.state === "done" ? T.green : tone,
				marginTop: 1
			} }, sub)), (0, react.createElement)(OwnerChip, {
				snapshot,
				name: task.owner,
				onClick: onMember
			}));
		}
		function ThreadCard({ snapshot, thread, onMember }) {
			const [open, setOpen] = (0, react.useState)(thread.state !== "done");
			const progress = threadProgress(snapshot, thread);
			const tasks = threadTasks(snapshot, thread);
			const dot = thread.state === "done" ? T.green : thread.state === "moving" ? T.blue : T.yellow;
			const label = threadStateLabel(snapshot, thread);
			const waiting = thread.state === "waiting";
			return (0, react.createElement)("section", {
				style: {
					...card({ border: `1px solid ${waiting ? "rgba(216,180,92,0.32)" : T.border}` }),
					overflow: "hidden",
					flex: "none"
				},
				"data-testid": `thread-${thread.id}`
			}, (0, react.createElement)("button", {
				type: "button",
				onClick: () => setOpen((value) => !value),
				"aria-expanded": open,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 10,
					width: "100%",
					padding: "14px 18px 10px",
					border: "none",
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					font: "inherit",
					textAlign: "left"
				}
			}, (0, react.createElement)(Dot, {
				color: dot,
				size: 8
			}), (0, react.createElement)("span", { style: {
				fontSize: 16,
				fontWeight: 600,
				color: T.text,
				whiteSpace: "nowrap",
				overflow: "hidden",
				textOverflow: "ellipsis"
			} }, thread.title), (0, react.createElement)("span", { style: {
				fontSize: 14.5,
				color: T.muted,
				whiteSpace: "nowrap",
				flex: "none"
			} }, label), (0, react.createElement)("span", { style: { flex: 1 } }), (0, react.createElement)(SegBar, {
				done: progress.done,
				total: progress.total,
				color: thread.state === "done" ? T.green : thread.state === "moving" ? T.blue : T.yellow,
				width: 13,
				height: 4
			}), (0, react.createElement)("span", { style: {
				fontSize: 14,
				color: T.muted,
				minWidth: 30,
				textAlign: "right"
			} }, `${progress.done}/${progress.total}`), (0, react.createElement)(IconChevronRight, { size: 16 })), thread.description ? (0, react.createElement)("div", { style: {
				padding: "0 18px 12px 36px",
				fontSize: 15,
				color: T.muted,
				lineHeight: "21px"
			} }, thread.description) : null, open && tasks.length > 0 ? (0, react.createElement)("div", { style: {
				borderTop: `1px solid ${T.border}`,
				paddingBottom: 6
			} }, ...tasks.map((task) => (0, react.createElement)(ThreadTaskRow, {
				key: task.id,
				snapshot,
				task,
				onMember
			}))) : null, open && tasks.length === 0 ? (0, react.createElement)("div", { style: {
				padding: "0 18px 14px 36px",
				fontSize: 14,
				color: T.dim
			} }, "No tasks in this thread yet.") : null);
		}
		function TeamCard({ snapshot, onMember }) {
			const lead = coordinator(snapshot);
			const roster = rosterMembers(snapshot);
			const activeCount = roster.filter((member) => member.state === "active").length;
			return (0, react.createElement)("section", {
				style: { flex: "none" },
				"data-testid": "overview-team"
			}, (0, react.createElement)("div", { style: {
				fontSize: 16,
				fontWeight: 600,
				color: T.text,
				margin: "6px 2px 10px"
			} }, "The team"), (0, react.createElement)("div", { style: {
				...card({ padding: "18px 20px" }),
				display: "flex",
				alignItems: "center",
				gap: 16
			} }, (0, react.createElement)(Avatar, {
				seed: lead.seed,
				role: "coordinator",
				size: 62,
				name: lead.name
			}), (0, react.createElement)("div", { style: { minWidth: 0 } }, (0, react.createElement)("div", { style: {
				fontSize: 17,
				fontWeight: 600,
				color: T.text
			} }, "Coordinator"), (0, react.createElement)("div", { style: {
				fontSize: 14.5,
				color: T.muted,
				marginTop: 2
			} }, MONITOR_SUBTITLE)), (0, react.createElement)("span", { style: { flex: 1 } }), (0, react.createElement)("span", { style: {
				fontSize: 13,
				color: T.muted,
				whiteSpace: "nowrap"
			} }, `${activeCount} active · ${snapshot.stats.standingBy} standing by`)), (0, react.createElement)("div", { style: {
				display: "flex",
				gap: 14,
				padding: "16px 2px 4px",
				overflowX: "auto",
				overflowY: "hidden"
			} }, (0, react.createElement)("button", {
				type: "button",
				onClick: () => onMember?.(""),
				title: "Show every member on the board",
				style: {
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					gap: 6,
					width: 62,
					flex: "none",
					padding: 0,
					border: "none",
					background: "transparent",
					cursor: "pointer",
					font: "inherit"
				}
			}, (0, react.createElement)("span", { style: {
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				width: 54,
				height: 54,
				borderRadius: 12,
				border: `1px solid ${T.border}`,
				background: T.card2,
				color: T.muted,
				fontSize: 13,
				fontWeight: 600
			} }, "All"), (0, react.createElement)("span", { style: {
				fontSize: 12.5,
				color: T.muted,
				maxWidth: 62,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, "All")), ...roster.map((member) => (0, react.createElement)("button", {
				key: member.name,
				type: "button",
				onClick: () => onMember?.(member.name),
				title: `@${member.name} — ${roleLabel(member.role)}`,
				style: {
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					gap: 6,
					width: 62,
					flex: "none",
					padding: 0,
					border: "none",
					background: "transparent",
					cursor: "pointer",
					font: "inherit"
				}
			}, (0, react.createElement)("span", { style: {
				position: "relative",
				display: "inline-flex"
			} }, (0, react.createElement)(Avatar, {
				seed: member.seed,
				role: member.role,
				size: 54,
				ring: member.state === "active" ? T.green : void 0,
				dimmed: member.state === "retired" || member.state === "killed",
				name: member.name
			}), member.state === "active" ? (0, react.createElement)("span", { style: {
				position: "absolute",
				right: 1,
				bottom: 1,
				width: 10,
				height: 10,
				borderRadius: "50%",
				background: T.green,
				border: `2px solid ${T.bg}`
			} }) : null), (0, react.createElement)("span", { style: {
				fontSize: 12.5,
				color: member.state === "retired" ? T.dim : T.muted,
				maxWidth: 62,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, `@${member.name}`)))));
		}
		function OverviewTab({ snapshot, onMember }) {
			const threads = (0, react.useMemo)(() => {
				const rank = {
					waiting: 0,
					moving: 1,
					done: 2
				};
				return [...snapshot.threads].sort((a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3) || a.updatedAt - b.updatedAt);
			}, [snapshot.threads]);
			return (0, react.createElement)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 16,
					padding: "18px 20px 28px"
				},
				"data-testid": "tab-overview"
			}, (0, react.createElement)(GoalCard, { snapshot }), (0, react.createElement)(RunningCard, {
				snapshot,
				onMember
			}), (0, react.createElement)(ProgressCard, {
				snapshot,
				onMember
			}), threads.length > 0 ? (0, react.createElement)("div", { style: {
				display: "flex",
				flexDirection: "column",
				gap: 12
			} }, (0, react.createElement)("div", { style: {
				fontSize: 16,
				fontWeight: 600,
				color: T.text,
				margin: "4px 2px 0"
			} }, "Threads"), ...threads.map((thread) => (0, react.createElement)(ThreadCard, {
				key: thread.id,
				snapshot,
				thread,
				onMember
			}))) : null, (0, react.createElement)(TeamCard, {
				snapshot,
				onMember
			}), threads.length === 0 && snapshot.tasks.length === 0 && snapshot.posts.length === 0 ? (0, react.createElement)("div", { style: {
				...card({ padding: "24px 22px" }),
				color: T.muted,
				fontSize: 14.5
			} }, "This swarm has no threads yet. The coordinator creates them with swarm_thread and swarm_task.") : null);
		}
		//#endregion
		//#region src/client/board.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* Board tab (CONTRACT §6.2).
		*
		* A reverse-chronological log of every post, newest at the bottom, with the
		* two things the coordinator actually needs to read: who was addressed and what
		* was said. Rows collapse to six lines; "Show more" expands in place. The list
		* only auto-scrolls when the reader is already near the bottom, so reading old
		* posts is not interrupted by a new frame.
		*/
		const KINDS = [
			"brief",
			"post",
			"report",
			"verify",
			"milestone",
			"system",
			"reply"
		];
		/** Inline styling for one run of post text (code / mention / link / plain). */
		function RunSpan({ run }) {
			if (run.type === "bold") return (0, react.createElement)("strong", { style: {
				fontWeight: 600,
				color: T.text
			} }, run.value);
			if (run.type === "code") return (0, react.createElement)("code", { style: {
				fontFamily: T.mono,
				fontSize: "0.92em",
				padding: "1px 5px",
				borderRadius: 5,
				background: T.card3,
				color: "#cfd6e4"
			} }, run.value);
			if (run.type === "mention") return (0, react.createElement)("span", { style: {
				color: T.blue,
				background: "rgba(111,159,224,0.12)",
				borderRadius: 4,
				padding: "0 2px"
			} }, `@${run.value}`);
			if (run.type === "link") return (0, react.createElement)("span", { style: {
				color: T.blue,
				textDecoration: "underline",
				textDecorationColor: "rgba(111,159,224,0.4)"
			} }, run.value);
			return (0, react.createElement)("span", null, run.value);
		}
		/** Render a body with code/mention/link treatments, preserving line breaks. */
		function Body({ text }) {
			const paragraphs = text.split("\n");
			return (0, react.createElement)("div", { style: {
				fontSize: 15,
				lineHeight: "23px",
				color: "#c9ced8",
				wordBreak: "break-word",
				overflowWrap: "anywhere"
			} }, ...paragraphs.map((line, index) => (0, react.createElement)("div", { key: index }, ...runs(line).map((run, runIndex) => (0, react.createElement)(RunSpan, {
				key: runIndex,
				run
			})))));
		}
		function PostRow({ post, authorRole, authorSeed, expanded, onToggle, onMember }) {
			const role = authorRole;
			const seed = authorSeed;
			const bodyId = (0, react.useId)();
			const body = (0, react.useRef)(null);
			const [collapsible, setCollapsible] = (0, react.useState)(false);
			(0, react.useLayoutEffect)(() => {
				const node = body.current;
				if (!node) return;
				if (expanded) return void 0;
				const measure = () => setCollapsible(node.scrollHeight > node.clientHeight + 2);
				measure();
				if (typeof ResizeObserver === "function") {
					const observer = new ResizeObserver(measure);
					observer.observe(node);
					return () => observer.disconnect();
				}
			}, [post.text, expanded]);
			return (0, react.createElement)("article", {
				className: "dsh-swarm-row",
				style: {
					display: "flex",
					gap: 14,
					padding: "16px 20px",
					borderBottom: `1px solid ${T.borderSoft}`
				},
				"data-testid": `post-${post.seq}`
			}, (0, react.createElement)(Avatar, {
				seed,
				role,
				size: 44,
				name: post.author,
				dimmed: role === "monitor"
			}), (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "baseline",
				gap: 8,
				minWidth: 0
			} }, (0, react.createElement)("button", {
				type: "button",
				onClick: () => onMember(post.author),
				title: `Filter the board to @${post.author}`,
				style: {
					border: "none",
					background: "transparent",
					padding: 0,
					font: "inherit",
					fontSize: 15.5,
					fontWeight: 700,
					color: T.text,
					cursor: "pointer",
					flex: "none"
				}
			}, `@${post.author}`), (post.mentions ?? []).length > 0 ? (0, react.createElement)("span", { style: {
				display: "inline-flex",
				alignItems: "baseline",
				gap: 6,
				fontSize: 15,
				color: T.dim,
				minWidth: 0,
				overflow: "hidden",
				whiteSpace: "nowrap"
			} }, "→", (0, react.createElement)("span", { style: {
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, (post.mentions ?? []).map((name) => `@${name}`).join(" "))) : null, (0, react.createElement)("span", { style: {
				flex: 1,
				minWidth: 8
			} }), (0, react.createElement)("span", { style: {
				fontSize: 13.5,
				color: T.muted,
				whiteSpace: "nowrap",
				flex: "none",
				letterSpacing: .1
			} }, postStamp(post.seq, post.time))), (0, react.createElement)("div", { style: { marginTop: 6 } }, (0, react.createElement)("div", {
				ref: body,
				id: bodyId,
				className: expanded ? void 0 : "dsh-swarm-clamp-6",
				style: { position: "relative" }
			}, (0, react.createElement)(Body, { text: post.text })), collapsible ? (0, react.createElement)("button", {
				type: "button",
				"aria-expanded": expanded,
				"aria-controls": bodyId,
				onClick: () => onToggle(post.seq),
				style: {
					marginTop: 4,
					padding: 0,
					border: "none",
					background: "transparent",
					color: T.muted,
					fontSize: 14,
					cursor: "pointer",
					fontFamily: "inherit"
				}
			}, expanded ? "Show less" : "Show more") : null)));
		}
		/** Compare the fields PostRow actually renders, not object identity: the host
		* sends a fresh snapshot (and fresh record objects) on every SSE frame, so a
		* plain `memo` would re-render every row on every mutation anyway. */
		function samePost(left, right) {
			if (left.seq !== right.seq || left.text !== right.text || left.author !== right.author || left.time !== right.time || left.kind !== right.kind) return false;
			const leftMentions = left.mentions ?? [];
			const rightMentions = right.mentions ?? [];
			if (leftMentions.length !== rightMentions.length) return false;
			for (let index = 0; index < leftMentions.length; index += 1) if (leftMentions[index] !== rightMentions[index]) return false;
			return true;
		}
		function samePostRow(previous, next) {
			return previous.expanded === next.expanded && previous.authorRole === next.authorRole && previous.authorSeed === next.authorSeed && samePost(previous.post, next.post);
		}
		const PostRowMemo = (0, react.memo)(PostRow, samePostRow);
		function BoardTab({ snapshot, memberFilter, onMemberFilter, threadFilter, onThreadFilter }) {
			const [query, setQuery] = (0, react.useState)("");
			const deferredQuery = (0, react.useDeferredValue)(query);
			const [filter, setFilter] = (0, react.useState)({});
			const [expanded, setExpanded] = (0, react.useState)({});
			const scroller = (0, react.useRef)(null);
			const nearBottom = (0, react.useRef)(false);
			const effective = {
				member: memberFilter ?? filter.member,
				thread: threadFilter ?? filter.thread,
				kind: filter.kind
			};
			const coordinatorName = (0, react.useMemo)(() => coordinator(snapshot).name, [snapshot]);
			const coordinatorAlias = (0, react.useMemo)(() => coordinatorAuthor(snapshot), [snapshot]);
			const memberByName = (0, react.useMemo)(() => {
				const map = /* @__PURE__ */ new Map();
				for (const member of snapshot.members) map.set(member.name, member);
				if (coordinatorAlias && !map.has(coordinatorAlias)) map.set(coordinatorAlias, coordinator(snapshot));
				return map;
			}, [snapshot, coordinatorAlias]);
			const posts = (0, react.useMemo)(() => {
				const sorted = [...snapshot.posts].sort((a, b) => a.seq - b.seq);
				const selected = effective.member;
				const coordinatorTargets = /* @__PURE__ */ new Set();
				if (selected && (selected === coordinatorName || selected === coordinatorAlias)) {
					coordinatorTargets.add(coordinatorName);
					if (coordinatorAlias) coordinatorTargets.add(coordinatorAlias);
				}
				return sorted.filter((post) => {
					if (selected) {
						const mentions = post.mentions ?? [];
						const authorMatch = post.author === selected || coordinatorTargets.has(post.author);
						const mentionMatch = mentions.includes(selected) || mentions.some((name) => coordinatorTargets.has(name));
						if (!authorMatch && !mentionMatch) return false;
					}
					if (effective.thread && post.threadId !== effective.thread) return false;
					if (effective.kind && post.kind !== effective.kind) return false;
					return matchesQuery(post, deferredQuery);
				});
			}, [
				snapshot.posts,
				effective.member,
				effective.thread,
				effective.kind,
				deferredQuery,
				coordinatorName,
				coordinatorAlias
			]);
			(0, react.useEffect)(() => {
				const node = scroller.current;
				if (!node) return;
				const update = () => {
					const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
					nearBottom.current = distance < 120;
				};
				update();
				node.addEventListener("scroll", update, { passive: true });
				return () => node.removeEventListener("scroll", update);
			}, []);
			(0, react.useEffect)(() => {
				const node = scroller.current;
				if (!node || !nearBottom.current) return;
				node.scrollTop = node.scrollHeight;
			}, [posts.length, snapshot.latestSeq]);
			const setMember = (0, react.useCallback)((name) => {
				if (onMemberFilter) onMemberFilter(name);
				setFilter((current) => ({
					...current,
					member: void 0
				}));
			}, [onMemberFilter]);
			const setThread = (0, react.useCallback)((id) => {
				if (onThreadFilter) onThreadFilter(id);
				setFilter((current) => ({
					...current,
					thread: void 0
				}));
			}, [onThreadFilter]);
			const toggleExpanded = (0, react.useCallback)((seq) => {
				setExpanded((current) => ({
					...current,
					[seq]: !current[seq]
				}));
			}, []);
			const filtersActive = Boolean(query || effective.member || effective.thread || effective.kind);
			const memberNames = snapshot.members.filter((member) => member.role !== "monitor").map((member) => member.name);
			const threadOptions = snapshot.threads.map((thread) => ({
				id: thread.id,
				title: thread.title
			}));
			const activePills = [];
			if (effective.member) activePills.push({
				label: `@${effective.member}`,
				clear: () => setMember(void 0)
			});
			if (effective.thread) {
				const title = snapshot.threads.find((thread) => thread.id === effective.thread)?.title || effective.thread;
				activePills.push({
					label: title,
					clear: () => setThread(void 0)
				});
			}
			if (effective.kind) activePills.push({
				label: kindLabel(effective.kind),
				clear: () => setFilter((c) => ({
					...c,
					kind: void 0
				}))
			});
			return (0, react.createElement)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					height: "100%",
					minHeight: 0
				},
				"data-testid": "tab-board"
			}, (0, react.createElement)("div", { style: {
				padding: "14px 20px 10px",
				flex: "none"
			} }, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 10
			} }, (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)(SearchField, {
				value: query,
				onChange: setQuery,
				placeholder: "Search"
			})), (0, react.createElement)(FunnelFilter, {
				filter: effective,
				onChange: (next) => {
					if (next.member !== effective.member) setMember(next.member);
					if (next.thread !== effective.thread) setThread(next.thread);
					setFilter((current) => ({
						...current,
						kind: next.kind
					}));
				},
				members: memberNames,
				threads: threadOptions,
				kinds: KINDS
			})), activePills.length > 0 ? (0, react.createElement)("div", { style: {
				display: "flex",
				flexWrap: "wrap",
				gap: 8,
				marginTop: 10
			} }, ...activePills.map((pill) => (0, react.createElement)(ActiveFilter, {
				key: pill.label,
				label: pill.label,
				onClear: pill.clear
			}))) : null), (0, react.createElement)("div", {
				ref: scroller,
				className: "dsh-swarm-scroll",
				tabIndex: 0,
				role: "region",
				"aria-label": "Board posts",
				style: {
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					overflowX: "hidden",
					paddingBottom: 8
				}
			}, posts.length === 0 ? (0, react.createElement)("div", {
				role: "status",
				style: {
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					justifyContent: "center",
					gap: 8,
					height: "100%",
					minHeight: 240,
					padding: "0 32px",
					textAlign: "center"
				}
			}, (0, react.createElement)("div", { style: {
				fontSize: 15,
				color: T.muted
			} }, snapshot.posts.length === 0 ? "No posts yet — the coordinator's brief will appear here." : "No posts match these filters."), filtersActive ? (0, react.createElement)("button", {
				type: "button",
				onClick: () => {
					setQuery("");
					setMember(void 0);
					setThread(void 0);
					setFilter({});
				},
				style: {
					border: "none",
					background: "transparent",
					color: T.blue,
					fontSize: 14,
					cursor: "pointer",
					fontFamily: "inherit"
				}
			}, "Clear filters") : null) : (0, react.createElement)("div", null, ...posts.map((post) => (0, react.createElement)(PostRowMemo, {
				key: post.seq,
				post,
				authorRole: memberByName.get(post.author)?.role ?? "worker",
				authorSeed: memberByName.get(post.author)?.seed ?? 0,
				expanded: Boolean(expanded[post.seq]),
				onToggle: toggleExpanded,
				onMember: setMember
			})))));
		}
		//#endregion
		//#region src/client/members.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* Members tab (CONTRACT §6.3).
		*
		* Coordinator row first (it is not a roster row in the host, so it is
		* synthesized from the snapshot), then three collapsible buckets — ACTIVE,
		* STANDING BY, RETIRED — in that order. Clicking any row opens the Board
		* filtered to that member.
		*
		* The bucket rules come from `stats.ts` (monitors and the coordinator are
		* excluded there), and this file repeats the same filter rather than trusting
		* counts: a snapshot built by an older host must still render correctly.
		*/
		/** Avatar frame size per CONTRACT §6.3 (52 px on member rows). */
		const ROW_AVATAR = 52;
		function MemberRow({ snapshot, member, onClick, dimmed }) {
			const task = memberTask(snapshot, member);
			const status = statusWord(member);
			const active = member.state === "active";
			const slotText = active ? status : task ? task.title : roleLabel(member.role);
			const slotColor = active ? T.blue : T.muted;
			const secondLine = active && task ? task.title : "";
			const body = active && task ? task.detail || member.latestText : member.latestText;
			return (0, react.createElement)("button", {
				type: "button",
				className: "dsh-swarm-member-row",
				onClick: () => onClick(member.name),
				title: `Show @${member.name} on the board`,
				style: {
					display: "flex",
					alignItems: "flex-start",
					gap: 14,
					width: "100%",
					padding: "13px 8px",
					border: "none",
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					font: "inherit",
					textAlign: "left",
					opacity: dimmed ? .55 : 1
				},
				"data-testid": `member-${member.name}`
			}, (0, react.createElement)("span", { style: {
				position: "relative",
				display: "inline-flex",
				flex: "none"
			} }, (0, react.createElement)(Avatar, {
				seed: member.seed,
				role: member.role,
				size: ROW_AVATAR,
				ring: active ? T.green : void 0,
				dimmed: dimmed || member.state === "retired" || member.state === "killed",
				name: member.name
			}), active ? (0, react.createElement)("span", {
				style: {
					position: "absolute",
					right: 1,
					bottom: 1,
					width: 11,
					height: 11,
					borderRadius: "50%",
					background: T.green,
					border: `2px solid ${T.panel}`
				},
				title: "Working now"
			}) : null), (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "baseline",
				gap: 10,
				minWidth: 0
			} }, (0, react.createElement)("span", { style: {
				fontSize: 15.5,
				fontWeight: 600,
				color: T.text,
				whiteSpace: "nowrap"
			} }, `@${member.name}`), (0, react.createElement)("span", { style: {
				fontSize: 14.5,
				color: slotColor,
				flex: 1,
				minWidth: 0,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, slotText), (0, react.createElement)("span", { style: {
				fontSize: 13.5,
				color: T.dim,
				whiteSpace: "nowrap",
				flex: "none"
			} }, `${modelLabel(member)} · ${seqLabel(member.latestSeq)}`)), secondLine ? (0, react.createElement)("div", { style: {
				fontSize: 14.5,
				color: T.muted,
				marginTop: 3,
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap"
			} }, secondLine) : null, body ? (0, react.createElement)("div", {
				className: "dsh-swarm-clamp-2",
				style: {
					fontSize: 14.5,
					color: T.muted,
					marginTop: 3,
					lineHeight: "20px",
					opacity: member.state === "retired" ? .75 : 1
				}
			}, body) : null));
		}
		function CoordinatorRow({ snapshot, onClick }) {
			const lead = coordinator(snapshot);
			const author = coordinatorAuthor(snapshot);
			let latest;
			for (let index = snapshot.posts.length - 1; index >= 0; index -= 1) {
				const post = snapshot.posts[index];
				if (post && post.author === author) {
					latest = post;
					break;
				}
			}
			const text = latest?.text || lead.latestText;
			return (0, react.createElement)("button", {
				type: "button",
				className: "dsh-swarm-member-row",
				onClick: () => onClick(lead.name),
				title: "Show the coordinator on the board",
				style: {
					display: "flex",
					alignItems: "flex-start",
					gap: 14,
					width: "100%",
					padding: "6px 8px 16px",
					border: "none",
					borderBottom: `1px solid ${T.border}`,
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					font: "inherit",
					textAlign: "left"
				},
				"data-testid": "member-coordinator"
			}, (0, react.createElement)(Avatar, {
				seed: lead.seed,
				role: "coordinator",
				size: ROW_AVATAR,
				name: lead.name
			}), (0, react.createElement)("div", { style: {
				flex: 1,
				minWidth: 0
			} }, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "baseline",
				gap: 10,
				minWidth: 0
			} }, (0, react.createElement)("span", { style: {
				fontSize: 15.5,
				fontWeight: 600,
				color: T.text
			} }, `@${lead.name}`), (0, react.createElement)("span", { style: {
				fontSize: 14.5,
				color: T.muted,
				flex: 1,
				minWidth: 0
			} }, "Coordinator"), (0, react.createElement)("span", { style: {
				fontSize: 13.5,
				color: T.dim,
				whiteSpace: "nowrap",
				flex: "none"
			} }, `${modelLabel(lead)} · ${seqLabel(latest?.seq ?? lead.latestSeq)}`)), (0, react.createElement)("div", { style: {
				fontSize: 13.5,
				color: T.dim,
				marginTop: 2
			} }, MONITOR_SUBTITLE), text ? (0, react.createElement)("div", {
				className: "dsh-swarm-clamp-2",
				style: {
					fontSize: 14.5,
					color: T.muted,
					marginTop: 4,
					lineHeight: "20px"
				}
			}, text) : null));
		}
		function Group({ title, count, children, collapsed, onToggle, divider }) {
			return (0, react.createElement)("div", { style: { marginTop: divider ? 10 : 18 } }, (0, react.createElement)("button", {
				type: "button",
				onClick: onToggle,
				"aria-expanded": !collapsed,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 8,
					width: "100%",
					padding: "8px 8px",
					border: "none",
					borderTop: divider ? `1px solid ${T.border}` : "none",
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					font: "inherit",
					textAlign: "left"
				}
			}, (0, react.createElement)("span", { style: {
				fontSize: 13,
				letterSpacing: 1.1,
				fontWeight: 600,
				color: T.muted,
				flex: "none"
			} }, title), (0, react.createElement)("span", { style: {
				fontSize: 13,
				color: T.dim,
				flex: 1
			} }, String(count)), collapsed ? (0, react.createElement)(IconChevron, {
				size: 16,
				open: false
			}) : null), collapsed ? null : children);
		}
		function MembersTab({ snapshot, onMember }) {
			const [query, setQuery] = (0, react.useState)("");
			const [collapsed, setCollapsed] = (0, react.useState)({ retired: true });
			const roster = (0, react.useMemo)(() => rosterMembers(snapshot), [snapshot.members]);
			const filtered = (0, react.useMemo)(() => {
				const needle = query.trim().toLowerCase().replace(/^@/, "");
				if (!needle) return roster;
				return roster.filter((member) => {
					if (member.name.toLowerCase().includes(needle)) return true;
					if (member.latestText.toLowerCase().includes(needle)) return true;
					if (roleLabel(member.role).toLowerCase().includes(needle)) return true;
					const task = memberTask(snapshot, member);
					return Boolean(task && task.title.toLowerCase().includes(needle));
				});
			}, [
				roster,
				query,
				snapshot
			]);
			const active = filtered.filter((member) => member.state === "active");
			const standing = filtered.filter((member) => member.state === "standing_by");
			const retired = filtered.filter((member) => member.state === "retired" || member.state === "killed");
			const lead = coordinator(snapshot);
			const alias = coordinatorAuthor(snapshot);
			const leadNeedle = query.trim().toLowerCase().replace(/^@/, "");
			const showCoordinator = !query.trim() || lead.name.toLowerCase().includes(leadNeedle) || alias.toLowerCase().includes(leadNeedle) || "coordinator".includes(query.trim().toLowerCase());
			const toggle = (key) => setCollapsed((current) => ({
				...current,
				[key]: !current[key]
			}));
			return (0, react.createElement)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					height: "100%",
					minHeight: 0
				},
				"data-testid": "tab-members"
			}, (0, react.createElement)("div", { style: {
				padding: "14px 20px 8px",
				flex: "none"
			} }, (0, react.createElement)(SearchField, {
				value: query,
				onChange: setQuery,
				placeholder: "Search members"
			})), (0, react.createElement)("div", {
				className: "dsh-swarm-scroll",
				tabIndex: 0,
				role: "region",
				"aria-label": "Members",
				style: {
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					overflowX: "hidden",
					padding: "8px 20px 24px"
				}
			}, showCoordinator ? (0, react.createElement)(CoordinatorRow, {
				snapshot,
				onClick: onMember
			}) : null, active.length > 0 ? (0, react.createElement)(Group, {
				title: "ACTIVE",
				count: active.length,
				collapsed: Boolean(collapsed.active),
				onToggle: () => toggle("active")
			}, ...active.map((member) => (0, react.createElement)(MemberRow, {
				key: member.name,
				snapshot,
				member,
				onClick: onMember
			}))) : null, standing.length > 0 ? (0, react.createElement)(Group, {
				title: "STANDING BY",
				count: standing.length,
				collapsed: Boolean(collapsed.standing),
				onToggle: () => toggle("standing")
			}, ...standing.map((member) => (0, react.createElement)(MemberRow, {
				key: member.name,
				snapshot,
				member,
				onClick: onMember
			}))) : null, retired.length > 0 ? (0, react.createElement)(Group, {
				title: "RETIRED",
				count: retired.length,
				collapsed: Boolean(collapsed.retired),
				onToggle: () => toggle("retired"),
				divider: true
			}, ...retired.map((member) => (0, react.createElement)(MemberRow, {
				key: member.name,
				snapshot,
				member,
				onClick: onMember,
				dimmed: true
			}))) : null, active.length === 0 && standing.length === 0 && retired.length === 0 ? (0, react.createElement)("div", { style: {
				...card({ padding: "22px 20px" }),
				color: T.muted,
				fontSize: 14.5,
				marginTop: 14
			} }, query.trim() ? "No members match that search." : "No workers yet — the coordinator has not added any.") : null, snapshot.members.some((member) => member.role === "monitor") ? (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				marginTop: 18,
				padding: "10px 12px",
				borderRadius: 10,
				border: `1px solid ${T.border}`,
				color: T.dim,
				fontSize: 13
			} }, (0, react.createElement)(Dot, {
				color: T.purple,
				size: 7
			}), "The stall monitor is host bookkeeping, not a member — it is shown on the coordinator card.") : null));
		}
		//#endregion
		//#region src/client/geometry.ts
		init_avatars();
		/** Flat-top hexagon: vertices at 0°, 60°, …, 300°. */
		const HEX_ANGLE = Math.PI / 3;
		/** sqrt(3)/2 — the apothem factor that sets the minimum non-overlap distance. */
		const APOTHEM = Math.sqrt(3) / 2;
		const MAX_GROUPS = 6;
		/** How much larger the coordinator hex is than a ring hex. */
		const CENTRE_SCALE = 1.2;
		/** Extra separation between hexes so borders never touch (1 = tangent). */
		const GAP = 1.03;
		/**
		* Ring slot offsets in units of `(centreR + groupR)`, in visual reading order.
		* Four groups is the reference layout (the four diagonals); five and six add
		* the top and then the bottom slot.
		*/
		const RING_ORDER = {
			1: [[0, -.866]],
			2: [[-.75, -.433], [.75, -.433]],
			3: [
				[-.75, -.433],
				[.75, -.433],
				[-.75, .433]
			],
			4: [
				[-.75, -.433],
				[.75, -.433],
				[-.75, .433],
				[.75, .433]
			],
			5: [
				[-.75, -.433],
				[.75, -.433],
				[0, -.866],
				[-.75, .433],
				[.75, .433]
			],
			6: [
				[-.75, -.433],
				[.75, -.433],
				[0, -.866],
				[-.75, .433],
				[.75, .433],
				[0, .866]
			]
		};
		/**
		* Horizontal "belt" offsets, in units of (centreR + groupR), for wide-and-short
		* canvases (the 980x720 panel gives the graph a ~300 px tall band). The ring
		* above is near-square, so in a 3:1 box it either overflows vertically or
		* shrinks until its labels collide. A belt spends the width instead: hexes sit
		* left and right of the coordinator at the same height, which is the only
		* arrangement that keeps them large in a letterbox.
		*
		* Same-row spacing of 1.0 unit is safe because two flat-top hexes of radius r
		* are disjoint when their centres are more than APOTHEM * (r1 + r2) = 0.866
		* units apart, and 1.0 > 0.866.
		*/
		const BELT_ORDER = {
			1: [[1, 0]],
			2: [[-1, 0], [1, 0]],
			3: [
				[-1, -.5],
				[1, .5],
				[2, .5]
			],
			4: [
				[-1, -.5],
				[1, -.5],
				[-2, .5],
				[2, .5]
			],
			5: [
				[-1, -.5],
				[1, -.5],
				[-2, .5],
				[2, .5],
				[3, 0]
			],
			6: [
				[-1, -.5],
				[1, -.5],
				[-2, .5],
				[2, .5],
				[-3, 0],
				[3, 0]
			]
		};
		const round2 = (n) => Math.round(n * 100) / 100;
		/** Vertices of a flat-top hexagon centred at (cx, cy) with radius r. */
		function hexPoints(cx, cy, r) {
			const out = [];
			for (let i = 0; i < 6; i += 1) {
				const a = i * HEX_ANGLE;
				out.push(`${round2(cx + r * Math.cos(a))},${round2(cy + r * Math.sin(a))}`);
			}
			return out.join(" ");
		}
		/**
		* Curved arc between two points, used for "message just sent" edges.
		*
		* `curve` is the perpendicular bow as a fraction of the distance, so the
		* visual curvature is scale-free: a small hive curves like a large one. Returns
		* a quadratic `d` attribute. Never a straight line.
		*/
		function arcPath(from, to, curve = .16) {
			const c = arcControl(from, to, curve);
			return `M ${round2(from.x)} ${round2(from.y)} Q ${round2(c.x)} ${round2(c.y)} ${round2(to.x)} ${round2(to.y)}`;
		}
		/** Control point of the arc (exposed so arcs and dots agree exactly). */
		function arcControl(from, to, curve = .16) {
			const dx = to.x - from.x;
			const dy = to.y - from.y;
			const dist = Math.hypot(dx, dy);
			if (dist < .001) return { ...from };
			const bow = curve * dist;
			return {
				x: (from.x + to.x) / 2 + -dy / dist * bow,
				y: (from.y + to.y) / 2 + dx / dist * bow
			};
		}
		/** Point on the arc at t∈[0,1] (quadratic Bézier), for the little node dot. */
		function arcPointAt(from, to, curve = .16, t = .5) {
			const c = arcControl(from, to, curve);
			const u = 1 - t;
			return {
				x: u * u * from.x + 2 * u * t * c.x + t * t * to.x,
				y: u * u * from.y + 2 * u * t * c.y + t * t * to.y
			};
		}
		/** Arrowhead polygon at `to`, pointing along the arc's tangent. */
		function arcArrow(from, to, curve = .16) {
			const near = arcPointAt(from, to, curve, .9);
			const dx = to.x - near.x;
			const dy = to.y - near.y;
			const len = Math.hypot(dx, dy) || 1;
			const ux = dx / len;
			const uy = dy / len;
			const size = 7;
			const bx = to.x - ux * size;
			const by = to.y - uy * size;
			const px = -uy * size * .55;
			const py = ux * size * .55;
			return `M ${round2(to.x)} ${round2(to.y)} L ${round2(bx + px)} ${round2(by + py)} L ${round2(bx - px)} ${round2(by - py)} Z`;
		}
		/** A member's group key: explicit group, else their thread, else `__other`. */
		function groupKeyOf(member) {
			if (member.group) return member.group;
			if (member.threadId) return member.threadId;
			return "__other";
		}
		/** `phase2-quality` → `Phase 2 Quality`; used when no thread names the group. */
		function prettifyGroup(id) {
			if (id === "__other") return "Other";
			return id.replace(/[-_]+/g, " ").replace(/([a-z])(\d)/gi, "$1 $2").replace(/\b\w/g, (letter) => letter.toUpperCase());
		}
		/**
		* Assign every non-coordinator member to one group bucket.
		*
		* A member's group is their explicit `group`, else the `threadId` they were
		* added for, else `__other`. Buckets follow the thread list order (the
		* coordinator's own order), then first appearance; the overflow bucket is last.
		* Retired members stay in their own group (dimmed) rather than moving to Other —
		* moving them would rewrite history and make the hive jump during replay.
		*/
		function bucketMembers(members, threads, maxGroups = MAX_GROUPS) {
			const coordinator = members.find((m) => m.role === "coordinator");
			const rest = members.filter((m) => m !== coordinator && m.role !== "monitor");
			const order = [];
			const push = (id) => {
				if (!order.includes(id)) order.push(id);
			};
			for (const t of threads) push(t.id);
			for (const m of rest) push(groupKeyOf(m));
			const buckets = /* @__PURE__ */ new Map();
			for (const id of order) buckets.set(id, []);
			for (const m of rest) {
				const key = groupKeyOf(m);
				const bucket = buckets.get(key);
				if (bucket) bucket.push(m);
				else buckets.set(key, [m]);
			}
			const nonEmpty = order.filter((id) => (buckets.get(id)?.length ?? 0) > 0);
			const room = nonEmpty.length > maxGroups ? maxGroups - 1 : maxGroups;
			const kept = nonEmpty.slice(0, Math.max(1, room));
			const overflow = nonEmpty.slice(Math.max(1, room));
			const result = kept.map((id) => ({
				id,
				title: id,
				members: buckets.get(id) ?? [],
				tasks: [],
				done: 0,
				total: 0
			}));
			const spill = overflow.flatMap((id) => buckets.get(id) ?? []);
			if (spill.length > 0) {
				const other = result.find((b) => b.id === "__other");
				if (other) other.members.push(...spill);
				else result.push({
					id: "__other",
					title: "Other",
					members: spill,
					tasks: [],
					done: 0,
					total: 0
				});
			}
			return result;
		}
		/**
		* Attach tasks + a human title to each bucket.
		*
		* Tasks belong to a group when their owner is one of its members; a thread's
		* tasks also count when the bucket *is* that thread. That makes the `done/total`
		* under a hex agree with the Overview tab instead of inventing a second notion
		* of progress, and it keeps a thread's progress visible even before its tasks
		* have owners.
		*
		* The title prefers the thread the group *is* (a thread id used as a group id),
		* and otherwise prettifies the group id — the coordinator's own naming
		* (`@zoom`, `@verify`) is the honest caption, whereas borrowing a thread title
		* would label two hexes identically and imply work they do not own.
		*/
		function resolveBuckets(members, threads, tasks, maxGroups = MAX_GROUPS) {
			const buckets = bucketMembers(members, threads, maxGroups);
			const threadTitle = new Map(threads.map((t) => [t.id, t.title]));
			const byOwner = /* @__PURE__ */ new Map();
			for (const bucket of buckets) {
				for (const member of bucket.members) byOwner.set(member.name, bucket);
				bucket.tasks = [];
			}
			const byId = new Map(buckets.map((bucket) => [bucket.id, bucket]));
			for (const task of tasks) {
				const target = byId.get(task.threadId) ?? (task.owner ? byOwner.get(task.owner) : void 0);
				if (target) target.tasks.push(task);
			}
			for (const bucket of buckets) {
				bucket.total = bucket.tasks.length;
				bucket.done = bucket.tasks.filter((task) => task.state === "done").length;
			}
			for (const bucket of buckets) {
				if (bucket.id === "__other") {
					bucket.title = "Other";
					continue;
				}
				bucket.title = threadTitle.get(bucket.id) ?? prettifyGroup(bucket.id);
			}
			return buckets;
		}
		/**
		* Half-width of a flat-top hexagon of radius `r` at vertical offset `dy`.
		*
		* The hex has vertices at 0°, 60°, … so its top and bottom are flat edges and
		* its widest point is the middle. Content placed near the top/bottom must be
		* narrower than content at the centre — that is exactly what was violated by
		* the old fixed 2×2 sprite grid, whose lower row of names ran outside the
		* tapering edge.
		*/
		function hexHalfWidth(r, dy) {
			const h = r * Math.sqrt(3) / 2;
			if (Math.abs(dy) >= h) return 0;
			return r - Math.abs(dy) / Math.sqrt(3);
		}
		/**
		* Advance width of one character, in em, for the panel's sans stack.
		*
		* A per-character table instead of a flat average: real strings average
		* 0.53–0.60 em, so a single constant either under-shot (the old 0.56 let the
		* last glyph cross the slope) or needlessly shrank every title. The values are
		* rounded-up DejaVu Sans advances, so the estimate errs a couple of percent
		* wide — the safe direction for a containment check.
		*/
		function glyphEm(ch) {
			if (ch === " ") return .32;
			if ("iljltfrI.,:;!|'`".includes(ch)) return .34;
			if ("mwMW".includes(ch)) return .95;
			if (ch >= "A" && ch <= "Z") return .74;
			if (ch >= "0" && ch <= "9") return .64;
			if (ch === "-" || ch === "_") return .36;
			if (ch === "&") return .72;
			if (ch === "…") return 1;
			return .62;
		}
		/**
		* Width of `text` at `fontSize`, in px, using the same per-glyph estimate the
		* wrapper and the renderer use to decide whether a line fits. Exported so the
		* label truncation in `graph.tsx` truncates to the same budget the geometry
		* guarantees.
		*/
		function textWidth(text, fontSize) {
			let em = 0;
			for (const ch of text) em += glyphEm(ch);
			return em * fontSize;
		}
		/**
		* How far the browser's text box reaches above / below its baseline, in em.
		*
		* SVG text boxes are the *layout* box, not the ink box: at 9–13 px the box is
		* ~1.5 em tall (≈1.15 em above the baseline, ≈0.35 em below). Fitting only the
		* baseline width is what let the top of a title cross the upper hex edge.
		*/
		const TEXT_ASCENT = 1.15;
		const TEXT_DESCENT = .35;
		/** Keep captions this far inside the polygon so the stroke never clips them. */
		const TEXT_MARGIN = 2;
		/**
		* Widest line the hex can hold for a caption line with its baseline at
		* `-0.6 r`, accounting for the part of the text box that rises into the
		* hexagon's narrow top.
		*/
		function captionInner(r, fontSize) {
			return (hexHalfWidth(r, -r * .6 - fontSize * TEXT_ASCENT) - TEXT_MARGIN) * 2;
		}
		/**
		* Wrap a group title into at most two lines that fit inside the hex.
		*
		* Rather than a greedy fill (which produced `Prompt` / `Optimization Tracks`
		* — the second line wider than the first and spilling out of the hex), this
		* tries every split point and picks the one that minimises the widest line.
		* If even the best split cannot fit, the second line is ellipsized at the
		* budget, so a caption can never exceed the polygon.
		*/
		function wrapTitle(title, r, fontSize) {
			const text = String(title ?? "").trim();
			if (!text) return [];
			const inner = captionInner(r, fontSize);
			const fits = (line) => textWidth(line, fontSize) <= inner;
			if (fits(text)) return [text];
			const words = text.split(/\s+/).filter(Boolean);
			const candidates = [];
			for (let i = 1; i < words.length; i += 1) {
				const left = words.slice(0, i).join(" ");
				const right = words.slice(i).join(" ");
				const leftWidth = textWidth(left, fontSize);
				candidates.push({
					left,
					right,
					leftWidth,
					width: Math.max(leftWidth, textWidth(right, fontSize))
				});
			}
			if (candidates.length === 0) return [ellipsize(text, inner, fontSize)];
			const narrowest = Math.min(...candidates.map((candidate) => candidate.width));
			const chosen = candidates.filter((candidate) => candidate.width <= narrowest * 1.02).reduce((a, b) => b.leftWidth > a.leftWidth ? b : a);
			if (chosen.width <= inner) return [chosen.left, chosen.right];
			return [ellipsize(chosen.left, inner, fontSize), ellipsize(chosen.right, inner, fontSize)];
		}
		/** Longest prefix of `text` that fits `inner`, with a trailing ellipsis. */
		function ellipsize(text, inner, fontSize) {
			if (textWidth(text, fontSize) <= inner) return text;
			let cut = text.length;
			while (cut > 1 && textWidth(`${text.slice(0, cut - 1)}…`, fontSize) > inner) cut -= 1;
			return `${text.slice(0, Math.max(1, cut - 1))}…`;
		}
		/**
		* Compute the caption block for a hex centred at (cx, cy) with radius r.
		*
		* The font auto-shrinks: a long thread title ("Prompt Optimization Tracks") is
		* rendered at the largest size at which its balanced two-line wrap still fits
		* inside the hex, instead of being ellipsized at a fixed size. The reference
		* does the same — its long titles are visibly smaller than its short ones — and
		* an ellipsized caption is a real information loss for the user.
		*/
		function hexCaption(title, cy, r) {
			const maxSize = Math.max(12, Math.min(17, Math.round(r * .13)));
			const minSize = 9;
			let titleSize = maxSize;
			let lines = [];
			for (let size = maxSize; size >= minSize; size -= 1) {
				const wrapped = wrapTitle(title, r, size);
				const inner = captionInner(r, size);
				if (Math.max(...wrapped.map((line) => textWidth(line, size)), 0) <= inner && !wrapped.some((line) => line.endsWith("…"))) {
					titleSize = size;
					lines = wrapped;
					break;
				}
				if (size === minSize) {
					titleSize = minSize;
					lines = wrapped;
				}
			}
			const countSize = Math.max(11, Math.min(15, Math.round(r * .1)));
			const titleY = cy - r * .6;
			const countY = titleY + lines.length * (titleSize + 2) + 3;
			return {
				lines,
				titleSize,
				countSize,
				titleY,
				countY,
				blockBottom: countY + 4
			};
		}
		/** Smallest sprite worth drawing inside a hex; below this a name is unreadable. */
		const SPRITE_MIN = 12;
		/** Maximum sprites before the rest become a `+N` counter. */
		const SPRITE_MAX = 4;
		/** Interior padding from the polygon: the 1.4 px stroke must never clip content. */
		const SPRITE_MARGIN = 3;
		/** Vertical gap between two sprite rows. */
		const SPRITE_ROW_GAP = 4;
		/** Gap between a sprite's bottom edge and its name's baseline. */
		const LABEL_PAD = 2;
		/** A 4-character ellipsized name still needs this much room; else the row fails. */
		const MIN_LABEL_ROOM = 23.599999999999998;
		/** `+N` counter font size and its line box height. */
		const COUNTER_SIZE = 10;
		const COUNTER_LINE = 15;
		/** Half-width the `+N` counter needs (half of "+9" plus a little air). */
		const COUNTER_MIN_HALF = 12;
		/** Label font size for a sprite of `size` px. */
		function labelSizeFor(size) {
			return Math.max(9, Math.min(13, Math.round(size * .36)));
		}
		/** Height of one row: the sprite plus the full box of its name. */
		function rowHeightFor(size, labelSize) {
			return size + LABEL_PAD + 1.5 * labelSize;
		}
		/**
		* Sprite arrangements to try, most reference-like first.
		*
		* A 3-member hex is normally two on top and one centred below; a single row of
		* three is only a fallback because it squeezes every name. Three rows are the
		* last resort and usually lose on height, which is exactly why the old code's
		* fixed `rows = 2` silently overflowed instead of trying a shape that fits.
		*/
		function rowPatterns(n) {
			if (n <= 0) return [[]];
			if (n === 1) return [[1]];
			if (n === 2) return [[2], [1, 1]];
			if (n === 3) return [
				[2, 1],
				[3],
				[
					1,
					1,
					1
				]
			];
			return [
				[2, 2],
				[3, 1],
				[4],
				[
					2,
					1,
					1
				],
				[
					1,
					1,
					1,
					1
				]
			];
		}
		/**
		* Try to place `visible` sprites in `bandTop..bandBottom` at the largest size
		* that keeps every sprite rect AND every name rect inside the polygon.
		*
		* A sprite is a square: its farthest point from the row centre in x is the
		* half-diagonal's x projection, `size / 2`, and that corner sits at the row's
		* top or bottom edge — the same y that is farthest from the hex centre. So
		* testing `|dx| + size / 2 <= hexHalfWidth(r, worstDy)` bounds the corner, not
		* just the centre line.
		*
		* The old code checked only the row's centre against `hexHalfWidth`, so a row
		* near the bottom edge was accepted even though the hexagon tapers to zero
		* half-width there and the name's box (which reaches well above and below its
		* baseline) crossed the sloped edge. This test uses the row's *worst* y — the
		* sprite top, the sprite bottom, the name's top and the name's bottom — so the
		* whole row must fit at the narrowest point it occupies.
		*/
		function fitRows(members, visible, cx, cy, r, maxSize, bandTop, bandBottom) {
			const hasCounter = members.length - visible > 0;
			const band = bandBottom - bandTop;
			if (band <= 0) return null;
			for (const pattern of rowPatterns(visible)) for (let size = maxSize; size >= SPRITE_MIN; size -= 1) {
				const labelSize = labelSizeFor(size);
				const rowHeight = rowHeightFor(size, labelSize);
				const labelOffset = size / 2 + LABEL_PAD + TEXT_ASCENT * labelSize;
				const rows = pattern.length;
				const rowsHeight = rows * rowHeight + Math.max(0, rows - 1) * SPRITE_ROW_GAP;
				const counterGap = hasCounter && rows > 0 ? SPRITE_ROW_GAP : 0;
				const blockHeight = rowsHeight + (hasCounter ? counterGap + COUNTER_LINE : 0);
				if (blockHeight > band) continue;
				const blockTop = bandTop + (band - blockHeight) / 2;
				const slots = [];
				let index = 0;
				let ok = true;
				for (let row = 0; row < rows && ok; row += 1) {
					const count = pattern[row];
					const rowCentre = blockTop + row * (rowHeight + SPRITE_ROW_GAP) + size / 2;
					const labelY = rowCentre + labelOffset;
					const dyWorst = Math.max(Math.abs(rowCentre - size / 2 - cy), Math.abs(rowCentre + size / 2 - cy), Math.abs(labelY - TEXT_ASCENT * labelSize - cy), Math.abs(labelY + TEXT_DESCENT * labelSize - cy));
					if (dyWorst >= r * APOTHEM - .5) {
						ok = false;
						break;
					}
					const half = hexHalfWidth(r, dyWorst) - SPRITE_MARGIN;
					if (size / 2 > half) {
						ok = false;
						break;
					}
					let step = 0;
					if (count > 1) {
						step = Math.min(size * 1.85, (2 * half - size) / (count - 1));
						if (step < size + 4) {
							ok = false;
							break;
						}
					}
					const dxMax = count > 1 ? (count - 1) / 2 * step : 0;
					const room = count > 1 ? Math.min(step - 6, 2 * (half - dxMax) - 4) : 2 * half - 4;
					if (room < MIN_LABEL_ROOM) {
						ok = false;
						break;
					}
					for (let col = 0; col < count; col += 1) {
						const member = members[index];
						index += 1;
						const dx = count > 1 ? (col - (count - 1) / 2) * step : 0;
						slots.push({
							member,
							x: cx + dx,
							y: rowCentre,
							size,
							labelRoom: room,
							labelY,
							labelSize
						});
					}
				}
				if (!ok) continue;
				let counterY = NaN;
				if (hasCounter) {
					const counterTop = blockTop + rowsHeight + counterGap;
					counterY = counterTop + TEXT_ASCENT * COUNTER_SIZE;
					const dy = Math.max(Math.abs(counterTop - cy), Math.abs(counterTop + COUNTER_LINE - cy));
					if (dy >= r * APOTHEM - .5 || hexHalfWidth(r, dy) - SPRITE_MARGIN < COUNTER_MIN_HALF) continue;
				}
				return {
					slots,
					counterY
				};
			}
			return null;
		}
		/**
		* Place sprites inside a hex so that every sprite *and every name* stays inside
		* the polygon.
		*
		* The block is fitted against the vertical band below the caption and above
		* the bottom edge, and every row is constrained by the actual half-width
		* available at the worst y it occupies (`hexHalfWidth`), including the height
		* of the name's text box. When even a 12 px sprite cannot carry all members,
		* fewer are drawn and `report.overflow` tells the renderer to show `+N`.
		*/
		function placeSprites(members, cx, cy, r, maxSize, captionBottom, report) {
			const visibleMax = Math.min(members.length, SPRITE_MAX);
			if (members.length === 0) {
				if (report) {
					report.overflow = 0;
					report.counterY = NaN;
				}
				return [];
			}
			const hexBottom = cy + r * APOTHEM;
			const bandTop = Math.max(captionBottom, cy - r * .2);
			const bandBottom = hexBottom - SPRITE_MARGIN;
			for (let visible = visibleMax; visible >= 0; visible -= 1) {
				const fit = fitRows(members, visible, cx, cy, r, maxSize, bandTop, bandBottom);
				if (!fit) continue;
				if (report) {
					report.overflow = members.length - fit.slots.length;
					report.counterY = fit.counterY;
				}
				return fit.slots;
			}
			if (report) {
				report.overflow = members.length;
				report.counterY = NaN;
			}
			return [];
		}
		/**
		* Layout the hive: one centre hex for the coordinator and up to six group
		* hexes around it. Guarantees (asserted in the tests):
		*   - every polygon vertex is inside `0..width × 0..height`
		*   - no two hexes overlap
		*   - the centre hex is centred on the box
		*/
		function layoutHive(input) {
			const width = Math.max(320, input.width);
			const height = Math.max(200, input.height);
			const maxGroups = Math.max(1, Math.min(MAX_GROUPS, input.maxGroups ?? MAX_GROUPS));
			const buckets = resolveBuckets(input.members, input.threads, input.tasks, maxGroups);
			const n = Math.max(1, buckets.length);
			const k = GAP * 2.2;
			const padX = 10;
			const padY = 10;
			/** Largest group radius for one offset table, fitting the box's outer extent. */
			const fitFor = (table, cap) => {
				const offsets = table[n] ?? table[6] ?? RING_ORDER[4] ?? [];
				const maxOx = Math.max(0, ...offsets.map(([ox]) => Math.abs(ox)));
				const maxOy = Math.max(0, ...offsets.map(([, oy]) => Math.abs(oy)));
				const halfSpanX = maxOx * k;
				const halfSpanY = maxOy * k;
				const fitW = (width / 2 - padX) / (halfSpanX + 1);
				const fitH = (height / 2 - padY) / (halfSpanY + APOTHEM);
				const fitCentreY = (height / 2 - padY) / (CENTRE_SCALE * APOTHEM);
				const fitCentreX = (width / 2 - padX) / CENTRE_SCALE;
				const groupR = Math.max(26, Math.min(fitW, fitH, fitCentreY, fitCentreX, cap));
				const naturalHalfW = halfSpanX * groupR + groupR;
				const roomHalfW = width / 2 - padX;
				return {
					groupR,
					stretch: Math.max(1, Math.min(1.12, roomHalfW / Math.max(1, naturalHalfW)))
				};
			};
			const ringFit = fitFor(RING_ORDER, 200);
			const beltFit = fitFor(BELT_ORDER, 150);
			const useBelt = beltFit.groupR > ringFit.groupR * 1.02;
			const arrangement = useBelt ? "belt" : "ring";
			const offsets = (useBelt ? BELT_ORDER : RING_ORDER)[n] ?? RING_ORDER[4] ?? [];
			const groupR = useBelt ? beltFit.groupR : ringFit.groupR;
			const stretch = useBelt ? 1 : ringFit.stretch;
			const centreR = groupR * CENTRE_SCALE;
			const ringDist = k * groupR;
			const cx = width / 2;
			const cy = height / 2;
			const spriteSize = Math.max(16, Math.min(52, Math.round(groupR * .34)));
			const centreSpriteSize = Math.max(28, Math.min(64, Math.round(centreR * .5)));
			const groups = buckets.map((bucket, index) => {
				const [ox, oy] = offsets[index % offsets.length];
				const gx = cx + ox * ringDist * stretch;
				const gy = cy + oy * ringDist;
				const tasks = bucket.tasks;
				const done = tasks.filter((t) => t.state === "done").length;
				const total = tasks.length;
				const thread = input.threads.find((t) => t.id === bucket.id);
				let state;
				if (bucket.id === "__other") state = "mixed";
				else if (thread) state = thread.state;
				else if (total > 0 && done === total) state = "done";
				else if (tasks.some((t) => t.state === "waiting" || t.state === "blocked")) state = "waiting";
				else state = "moving";
				const caption = hexCaption(bucket.title, gy, groupR);
				const overflow = {
					overflow: 0,
					counterY: NaN
				};
				const slots = placeSprites(bucket.members, gx, gy, groupR, spriteSize, caption.blockBottom, overflow);
				return {
					id: bucket.id,
					title: bucket.title,
					done,
					total,
					state,
					cx: gx,
					cy: gy,
					r: groupR,
					points: hexPoints(gx, gy, groupR),
					slots,
					complete: total > 0 && done === total,
					overflow: overflow.overflow,
					overflowY: overflow.counterY
				};
			});
			const coordinatorMember = input.members.find((m) => m.role === "coordinator") ?? input.members.find((m) => m.role !== "monitor");
			const coordinator = coordinatorMember ? {
				member: coordinatorMember,
				x: cx,
				y: cy - centreR * .16,
				size: centreSpriteSize,
				labelRoom: centreR * 1.4,
				labelY: 0,
				labelSize: 12
			} : null;
			return {
				width,
				height,
				centre: {
					cx,
					cy,
					r: centreR,
					points: hexPoints(cx, cy, centreR)
				},
				groups,
				coordinator,
				groupRadius: groupR,
				spriteSize,
				centreSpriteSize,
				origin: {
					x: cx,
					y: cy
				},
				arrangement
			};
		}
		//#endregion
		//#region src/client/replay.ts
		/** How long before the cutoff a post still counts as "active". */
		const ACTIVE_WINDOW_MS = 72e4;
		/**
		* How many recent posts contribute arcs.
		*
		* The reference draws four arcs, one per member the coordinator briefed in its
		* last sweep. Three posts was too tight — a couple of un-mentioned posts left
		* the graph with a single arc and the "Message just sent" legend unexplained.
		* Twelve posts over a bounded time window keeps the arcs to the genuinely
		* recent conversation without depending on how chatty the swarm is.
		*/
		const RECENT_WINDOW = 12;
		/** Posts older than this (relative to the step) never draw an arc. */
		const RECENT_WINDOW_MS = 54e5;
		/** Steps for a snapshot: one per board post, falling back to the posts array. */
		function replaySteps(events) {
			const out = [];
			for (const event of events ?? []) {
				if (event.type !== "post" || typeof event.postSeq !== "number") continue;
				out.push({
					step: out.length + 1,
					event,
					postSeq: event.postSeq,
					time: event.time
				});
			}
			return out;
		}
		/**
		* Steps for a whole snapshot.
		*
		* `events` is authoritative. Older hosts (v0.1) wrote no events at all, so a
		* snapshot whose event log has no `post` events still replays: each post becomes
		* a synthetic step, and state is derived from `addedAt`/`updatedAt` timestamps.
		*/
		function stepsOf(snapshot) {
			const steps = replaySteps(snapshot.events);
			if (steps.length > 0) return steps;
			return (snapshot.posts ?? []).map((post, index) => ({
				step: index + 1,
				event: {
					seq: index + 1,
					time: post.time,
					type: "post",
					actor: post.author,
					postSeq: post.seq
				},
				postSeq: post.seq,
				time: post.time
			}));
		}
		/** The live step number (0 when the swarm has no posts yet). */
		function liveStep(snapshot) {
			return stepsOf(snapshot).length;
		}
		/** Clamp a requested step into `[0, total]`. */
		function clampStep(snapshot, step) {
			const total = liveStep(snapshot);
			if (!Number.isFinite(step)) return total;
			return Math.max(0, Math.min(total, Math.round(step)));
		}
		/**
		* Derive the swarm at `step`.
		*
		* Rules (each one is what makes replay historical rather than a re-skin of the
		* live snapshot):
		*   - roster: only members with a `member.add` at or before the cutoff exist;
		*     a member retired later is still active here; one retired earlier is not.
		*   - tasks/threads: state comes from the last `task.*`/`thread.*` event at or
		*     before the cutoff, never from the live record.
		*   - posts: everything up to the step's post seq.
		*   - at the final step the host's own member states are used, because "Live"
		*     means the host's truth, and the derivation is only a reconstruction.
		*/
		function stateAt(snapshot, step) {
			const steps = stepsOf(snapshot);
			const total = steps.length;
			const clamped = Math.max(0, Math.min(total, Math.round(step)));
			const isLive = total > 0 && clamped >= total;
			const current = clamped > 0 ? steps[clamped - 1] ?? null : null;
			const cutoffSeq = isLive ? Number.POSITIVE_INFINITY : current ? current.event.seq : -1;
			const cutoffTime = isLive ? Number.POSITIVE_INFINITY : current ? current.time : -1;
			const startedAt = snapshot.createdAt || (steps[0]?.time ?? 0);
			const posts = (snapshot.posts ?? []).filter((post) => isLive ? true : current ? post.seq <= current.postSeq : false);
			const events = (snapshot.events ?? []).filter((event) => event.seq <= cutoffSeq);
			const lead = coordinator(snapshot);
			const alias = coordinatorAuthor(snapshot);
			const members = deriveMembers(snapshot, events, posts, cutoffTime, isLive, lead, alias);
			const tasks = deriveTasks(snapshot, events, cutoffTime, isLive, alias, lead.name);
			const threads = deriveThreads(snapshot, events, tasks, cutoffTime, isLive);
			const recent = posts.slice(Math.max(0, posts.length - RECENT_WINDOW)).filter((post) => cutoffTime - post.time <= RECENT_WINDOW_MS || isLive);
			const waitingOn = [...new Set(tasks.filter((task) => task.state === "waiting" || task.state === "blocked").map((task) => task.owner).filter((name) => Boolean(name)))];
			const senders = [...new Set(recent.map((post) => post.author))];
			return {
				step: clamped,
				total,
				live: isLive,
				event: current?.event ?? null,
				time: current?.time ?? startedAt,
				startedAt,
				post: current ? posts.find((post) => post.seq === current.postSeq) ?? null : null,
				posts,
				members,
				tasks,
				threads,
				recent,
				waitingOn,
				senders
			};
		}
		function deriveMembers(snapshot, events, posts, cutoffTime, isLive, lead, alias) {
			const base = new Map((snapshot.members ?? []).map((member) => [member.name, member]));
			const derived = /* @__PURE__ */ new Map();
			let sawAdd = false;
			for (const event of events) if (event.type === "member.add" && event.member) {
				sawAdd = true;
				const source = base.get(event.member);
				if (!source) continue;
				derived.set(event.member, {
					...source,
					addedAt: event.time,
					state: "standing_by",
					retiredAt: void 0
				});
			} else if ((event.type === "member.retire" || event.type === "member.kill") && event.member) {
				const member = derived.get(event.member);
				if (!member) continue;
				if (event.type === "member.retire") {
					member.retiredAt = event.time;
					member.state = "retired";
				} else member.state = "killed";
			}
			if (!sawAdd) {
				for (const member of snapshot.members ?? []) if (isLive || member.addedAt <= cutoffTime) derived.set(member.name, { ...member });
			}
			if (!derived.has(lead.name)) {
				const start = events.find((event) => event.type === "swarm.start");
				const source = base.get(lead.name) ?? lead;
				derived.set(lead.name, {
					...source,
					addedAt: source.addedAt || (start?.time ?? snapshot.createdAt) || 0,
					state: "standing_by",
					retiredAt: void 0
				});
			}
			const lastByAuthor = /* @__PURE__ */ new Map();
			for (const post of posts) {
				const author = post.author === alias ? lead.name : post.author;
				lastByAuthor.set(author, post);
			}
			for (const member of derived.values()) {
				const last = lastByAuthor.get(member.name);
				member.latestSeq = last?.seq ?? 0;
				member.latestText = last ? last.text.slice(0, 240) : "";
				if (member.state === "retired" || member.state === "killed") continue;
				if (last && cutoffTime - last.time <= ACTIVE_WINDOW_MS) member.state = "active";
				else member.state = "standing_by";
			}
			if (isLive) for (const member of derived.values()) {
				const source = base.get(member.name);
				if (source) member.state = source.state;
			}
			const order = new Map((snapshot.members ?? []).map((member, index) => [member.name, index]));
			return [...derived.values()].filter((member) => member.role !== "monitor").sort((left, right) => {
				const leftCoord = left.role === "coordinator" ? -1 : 0;
				const rightCoord = right.role === "coordinator" ? -1 : 0;
				if (leftCoord !== rightCoord) return leftCoord - rightCoord;
				return (order.get(left.name) ?? 0) - (order.get(right.name) ?? 0);
			});
		}
		function deriveTasks(snapshot, events, cutoffTime, isLive, alias, coordinatorName) {
			const base = new Map((snapshot.tasks ?? []).map((task) => [task.id, task]));
			const derived = /* @__PURE__ */ new Map();
			let sawTaskEvent = false;
			for (const event of events) {
				if (event.type !== "task.create" && event.type !== "task.update") continue;
				if (!event.taskId) continue;
				sawTaskEvent = true;
				const source = base.get(event.taskId);
				const existing = derived.get(event.taskId);
				if (!source && !existing) continue;
				const record = existing ?? {
					...source,
					state: "queued"
				};
				if (event.state) record.state = event.state;
				record.updatedAt = event.time;
				derived.set(event.taskId, record);
			}
			if (!sawTaskEvent) {
				for (const task of snapshot.tasks ?? []) if (isLive || task.updatedAt <= cutoffTime) derived.set(task.id, { ...task });
			}
			if (isLive) for (const [id, task] of derived) {
				const source = base.get(id);
				if (source) {
					task.state = source.state;
					task.detail = source.detail;
					task.updatedAt = source.updatedAt;
				}
			}
			if (alias && alias !== coordinatorName) {
				for (const task of derived.values()) if (task.owner === alias) task.owner = coordinatorName;
			}
			return [...derived.values()];
		}
		function deriveThreads(snapshot, events, tasks, cutoffTime, isLive) {
			const base = new Map((snapshot.threads ?? []).map((thread) => [thread.id, thread]));
			const derived = /* @__PURE__ */ new Map();
			let sawThreadEvent = false;
			for (const event of events) {
				if (event.type !== "thread.create" && event.type !== "thread.update") continue;
				if (!event.threadId) continue;
				sawThreadEvent = true;
				const source = base.get(event.threadId);
				const existing = derived.get(event.threadId);
				if (!source && !existing) continue;
				const record = existing ?? {
					...source,
					state: "moving"
				};
				if (event.state) record.state = event.state;
				record.updatedAt = event.time;
				derived.set(event.threadId, record);
			}
			if (!sawThreadEvent) {
				for (const thread of snapshot.threads ?? []) if (isLive || thread.updatedAt <= cutoffTime) derived.set(thread.id, { ...thread });
			}
			const alive = new Set(tasks.map((task) => task.id));
			for (const thread of derived.values()) {
				thread.taskIds = (thread.taskIds ?? []).filter((id) => alive.has(id));
				if (isLive) {
					const source = base.get(thread.id);
					if (source) thread.state = source.state;
				}
			}
			return [...derived.values()];
		}
		const EVEN_SPAN_MS = 48e3;
		const REAL_SPAN_MS = 6e4;
		function stepPacing(events, mode = "even") {
			const steps = replaySteps(events);
			const count = steps.length;
			const durations = new Array(count).fill(0);
			if (count === 0) return {
				mode,
				durations,
				total: 0,
				span: 0
			};
			if (mode === "even") {
				const each = Math.round(EVEN_SPAN_MS / count);
				for (let i = 0; i < count; i += 1) durations[i] = each;
				return {
					mode,
					durations,
					total: count,
					span: each * count
				};
			}
			const gaps = [];
			let sum = 0;
			for (let i = 1; i < count; i += 1) {
				const gap = Math.max(0, steps[i].time - steps[i - 1].time);
				gaps.push(gap);
				sum += gap;
			}
			if (sum <= 0) {
				const each = Math.round(REAL_SPAN_MS / count);
				for (let i = 0; i < count; i += 1) durations[i] = each;
				return {
					mode,
					durations,
					total: count,
					span: each * count
				};
			}
			const MIN = 90;
			const MAX = 4e3;
			for (let i = 1; i < count; i += 1) {
				const share = gaps[i - 1] / sum;
				durations[i] = Math.max(MIN, Math.min(MAX, Math.round(share * REAL_SPAN_MS)));
			}
			durations[0] = 0;
			return {
				mode,
				durations,
				total: count,
				span: durations.reduce((acc, value) => acc + value, 0)
			};
		}
		/**
		* `74 of 75 · #74 at 8:53 AM (+14h 58m)`
		*
		* Falls back to `74 of 75` when there is no event yet (empty board), so the
		* transport bar never renders `undefined`.
		*/
		function formatStep(n, total, event, startedAt) {
			if (!event) return `${n} of ${total}`;
			return `${n} of ${total} · ${`${typeof event.postSeq === "number" ? `#${event.postSeq} ` : ""}at ${clock(event.time)}`}${startedAt > 0 ? ` (${elapsed(startedAt, event.time)})` : ""}`;
		}
		/**
		* Aggregate `@mentions` into weighted edges for Mentions mode.
		*
		* Self-mentions are dropped (they are noise, and they would draw a loop), and
		* edges to members that do not exist at the replayed step are dropped too, so
		* the mentions graph obeys the same history rules as the hive.
		*/
		function mentionEdges(posts, members, resolveName = (name) => name) {
			const known = new Set(members.map((member) => member.name));
			const edges = /* @__PURE__ */ new Map();
			for (const post of posts) {
				if (!post.mentions) continue;
				const from = resolveName(post.author);
				if (!known.has(from)) continue;
				for (const rawTarget of post.mentions) {
					const target = resolveName(rawTarget);
					if (target === from || !known.has(target)) continue;
					const key = `${from}→${target}`;
					const edge = edges.get(key) ?? {
						from,
						to: target,
						count: 0,
						kinds: /* @__PURE__ */ new Map()
					};
					edge.count += 1;
					edge.kinds.set(post.kind, (edge.kinds.get(post.kind) ?? 0) + 1);
					edges.set(key, edge);
				}
			}
			return [...edges.values()].map((edge) => {
				let kind = "post";
				let best = -1;
				for (const [candidate, count] of edge.kinds) if (count > best) {
					best = count;
					kind = candidate;
				}
				return {
					from: edge.from,
					to: edge.to,
					count: edge.count,
					kind
				};
			}).sort((left, right) => right.count - left.count || left.from.localeCompare(right.from));
		}
		//#endregion
		//#region src/client/graph.tsx
		/**
		* Graph tab — the Antigravity "Hive" view, its Mentions mode and the replay
		* scrubber.
		*
		* Layout, top to bottom (CONTRACT §6.4):
		*   1. transport bar  — skip-to-start, prev, play/pause, next, slider, Live
		*   2. step line      — `74 of 75 · #74 at 8:53 AM (+14h 58m)`
		*   3. right controls — Hive|Mentions segmented, pacing, speed
		*   4. canvas         — flat-top hex hive, or the radial mentions graph
		*   5. legend         — Tasks done / Message just sent / Waiting on
		*   6. replay card    — the board post at the selected step (only when not live)
		*
		* The component is a pure function of `snapshot` plus its own UI state: every
		* historical value comes from `replay.stateAt`, never from the live snapshot, so
		* scrubbing cannot leak the present into the past.
		*/
		/** Speed multipliers offered by the transport. */
		const SPEEDS = [
			1,
			2,
			4
		];
		/** Minimum canvas height: the hive needs vertical room, but must fit a 720 px panel. */
		const CANVAS_MIN = 200;
		/**
		* Height below which the canvas stops shrinking. On a 980×720 panel a replay
		* card under the graph used to squeeze the canvas to ~200 px, shrinking hexes
		* to the point where member sprites collapsed into `+N` counters and titles
		* became `Seed Pr…`. Below this floor the panel body scrolls instead.
		*/
		const CANVAS_FLOOR = 260;
		function GraphTab(props) {
			const snapshot = props.snapshot;
			const steps = (0, react.useMemo)(() => stepsOf(snapshot), [snapshot]);
			const total = steps.length;
			const live = total;
			const initialStep = props.initialStep == null ? live : Math.max(0, Math.min(live, Math.round(props.initialStep)));
			const [step, setStep] = (0, react.useState)(initialStep);
			const [playing, setPlaying] = (0, react.useState)(false);
			const [mode, setMode] = (0, react.useState)(props.initialMode ?? "hive");
			const [pacing, setPacing] = (0, react.useState)("even");
			const [speed, setSpeed] = (0, react.useState)(1);
			const coordinatorAlias = (0, react.useMemo)(() => coordinatorAuthor(snapshot), [snapshot]);
			const coordinatorName = (0, react.useMemo)(() => snapshot.members.find((member) => member.role === "coordinator")?.name ?? coordinatorAlias, [snapshot, coordinatorAlias]);
			const resolveName = (0, react.useCallback)((name) => name === coordinatorAlias ? coordinatorName : name, [coordinatorAlias, coordinatorName]);
			const wasLive = (0, react.useRef)(initialStep >= live);
			const prevTotal = (0, react.useRef)(total);
			(0, react.useEffect)(() => {
				const previous = prevTotal.current;
				prevTotal.current = total;
				if (total === previous) return;
				if (wasLive.current || step >= previous || total < step) {
					setStep(total);
					wasLive.current = true;
				}
			}, [total, step]);
			const atLive = step >= total;
			const clamped = Math.max(0, Math.min(total, step));
			const derived = (0, react.useMemo)(() => stateAt(snapshot, clamped), [snapshot, clamped]);
			const stepEvents = (0, react.useMemo)(() => steps.map((entry) => entry.event), [steps]);
			const pacingPlan = (0, react.useMemo)(() => stepPacing(stepEvents, pacing), [stepEvents, pacing]);
			(0, react.useEffect)(() => {
				if (!playing || total === 0) return void 0;
				if (step >= total) {
					setPlaying(false);
					return;
				}
				const base = pacingPlan.durations[step] ?? 600;
				const delay = Math.max(60, Math.round(base / speed));
				const timer = setTimeout(() => {
					setStep((current) => {
						const value = current + 1;
						if (value >= total) setPlaying(false);
						return Math.min(total, value);
					});
				}, delay);
				return () => clearTimeout(timer);
			}, [
				playing,
				step,
				total,
				pacingPlan,
				speed
			]);
			const seek = (next) => {
				const value = clampStep(snapshot, next);
				setStep(value);
				wasLive.current = value >= total;
				if (value < total) setPlaying(false);
			};
			const goLive = () => {
				setPlaying(false);
				setStep(total);
				wasLive.current = true;
			};
			const togglePlay = () => {
				if (total === 0) return;
				if (step >= total) {
					setStep(0);
					wasLive.current = false;
					setPlaying(true);
					return;
				}
				setPlaying((value) => !value);
			};
			const stepEvent = derived.event;
			const stepLabel = formatStep(derived.step, total, stepEvent, derived.startedAt);
			return (0, react.createElement)("div", { style: {
				display: "flex",
				flexDirection: "column",
				gap: 0,
				height: "100%",
				overflow: "visible",
				color: T.text
			} }, (0, react.createElement)("div", { style: styles.bar }, (0, react.createElement)(IconButton, {
				label: "Skip to start",
				onClick: () => {
					setPlaying(false);
					seek(0);
				},
				disabled: total === 0,
				icon: "start"
			}), (0, react.createElement)(IconButton, {
				label: "Previous step",
				onClick: () => seek(step - 1),
				disabled: step <= 0,
				icon: "prev"
			}), (0, react.createElement)(IconButton, {
				label: playing ? "Pause" : "Play",
				onClick: togglePlay,
				disabled: total === 0,
				icon: playing ? "pause" : "play",
				primary: true
			}), (0, react.createElement)(IconButton, {
				label: "Next step",
				onClick: () => seek(step + 1),
				disabled: step >= total,
				icon: "next"
			}), (0, react.createElement)("input", {
				type: "range",
				min: 0,
				max: Math.max(1, total),
				step: 1,
				value: Math.min(clamped, Math.max(1, total)),
				"aria-label": "Replay step",
				"aria-valuetext": stepLabel,
				onChange: (event) => seek(Number(event.target.value)),
				style: styles.slider
			}), (0, react.createElement)("button", {
				type: "button",
				onClick: goLive,
				style: {
					...styles.liveLabel,
					color: atLive ? T.green : T.muted,
					cursor: atLive ? "default" : "pointer"
				},
				title: atLive ? "Showing the newest step" : "Jump to the newest step",
				"aria-pressed": atLive
			}, (0, react.createElement)("span", { style: {
				width: 7,
				height: 7,
				borderRadius: 999,
				background: atLive ? T.green : T.dim,
				boxShadow: atLive ? `0 0 6px ${T.green}` : "none",
				display: "inline-block"
			} }), "Live")), (0, react.createElement)("div", { style: styles.stepRow }, (0, react.createElement)("div", {
				style: styles.stepLine,
				title: stepLabel
			}, stepLabel), (0, react.createElement)("div", { style: styles.rightControls }, (0, react.createElement)(Segmented, {
				value: mode,
				options: [{
					id: "hive",
					label: "Hive"
				}, {
					id: "mentions",
					label: "Mentions"
				}],
				onChange: (id) => setMode(id)
			}), (0, react.createElement)(Select, {
				label: "Pacing",
				value: pacing,
				options: [{
					id: "even",
					label: "Even pacing"
				}, {
					id: "real",
					label: "Real time"
				}],
				onChange: (id) => setPacing(id)
			}), (0, react.createElement)(Select, {
				label: "Playback speed",
				value: String(speed),
				options: SPEEDS.map((value) => ({
					id: String(value),
					label: `${value}x`
				})),
				onChange: (id) => setSpeed(Number(id)),
				compact: true
			}))), (0, react.createElement)("div", { style: styles.canvasWrap }, mode === "hive" ? (0, react.createElement)(HiveCanvas, {
				state: derived,
				resolveName
			}) : (0, react.createElement)(MentionsCanvas, {
				state: derived,
				resolveName
			})), (0, react.createElement)("div", { style: styles.legend }, legendItem(T.green, "Tasks done"), legendItem(T.blue, "Message just sent"), legendItem(T.yellow, "Waiting on", true)), !atLive && derived.post ? (0, react.createElement)(ReplayCard, {
				post: derived.post,
				step: derived.step,
				total
			}) : null);
		}
		const styles = {
			bar: {
				display: "flex",
				alignItems: "center",
				gap: 8,
				padding: "12px 2px 6px",
				flex: "0 0 auto"
			},
			slider: {
				flex: "1 1 auto",
				minWidth: 80,
				height: 22,
				accentColor: T.blue,
				cursor: "pointer"
			},
			liveLabel: {
				display: "inline-flex",
				alignItems: "center",
				gap: 6,
				border: "none",
				background: "transparent",
				font: "inherit",
				fontSize: 14,
				padding: "2px 4px",
				flex: "0 0 auto"
			},
			stepRow: {
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: 12,
				flexWrap: "wrap",
				padding: "2px 2px 10px",
				flex: "0 0 auto"
			},
			stepLine: {
				fontSize: 14,
				color: T.muted,
				whiteSpace: "nowrap",
				overflow: "hidden",
				textOverflow: "ellipsis",
				minWidth: 0
			},
			rightControls: {
				display: "flex",
				alignItems: "center",
				gap: 10,
				flexWrap: "wrap",
				justifyContent: "flex-end"
			},
			canvasWrap: {
				flex: "1 1 auto",
				minHeight: CANVAS_FLOOR,
				display: "flex",
				alignItems: "stretch",
				justifyContent: "center",
				position: "relative",
				overflow: "hidden"
			},
			legend: {
				display: "flex",
				alignItems: "center",
				gap: 18,
				flexWrap: "wrap",
				padding: "8px 2px 4px",
				fontSize: 13,
				color: T.muted,
				flex: "0 0 auto"
			}
		};
		function legendItem(color, label, dashed = false) {
			return (0, react.createElement)("span", { style: {
				display: "inline-flex",
				alignItems: "center",
				gap: 8
			} }, (0, react.createElement)("svg", {
				width: 30,
				height: 8,
				viewBox: "0 0 30 8",
				"aria-hidden": "true"
			}, (0, react.createElement)("line", {
				x1: 0,
				y1: 4,
				x2: 30,
				y2: 4,
				stroke: color,
				strokeWidth: 2,
				strokeDasharray: dashed ? "4 3" : void 0,
				strokeLinecap: "round"
			}), dashed ? (0, react.createElement)("path", {
				d: "M23 1 L29 4 L23 7 Z",
				fill: color
			}) : null), label);
		}
		function IconButton({ label, icon, onClick, disabled, primary }) {
			return (0, react.createElement)("button", {
				type: "button",
				title: label,
				"aria-label": label,
				onClick,
				disabled: Boolean(disabled),
				style: {
					display: "inline-flex",
					alignItems: "center",
					justifyContent: "center",
					width: primary ? 34 : 30,
					height: primary ? 34 : 30,
					padding: 0,
					borderRadius: 8,
					border: `1px solid ${primary ? "transparent" : T.border}`,
					background: primary ? T.card3 : "transparent",
					color: disabled ? T.dim : primary ? T.text : T.muted,
					cursor: disabled ? "default" : "pointer",
					opacity: disabled ? .55 : 1,
					flex: "0 0 auto"
				}
			}, (0, react.createElement)("svg", {
				width: 18,
				height: 18,
				viewBox: "0 0 20 20",
				fill: "currentColor",
				stroke: "currentColor",
				strokeWidth: 1.4,
				"aria-hidden": "true"
			}, (0, react.createElement)("path", {
				d: {
					start: "M7 4 L7 16 M17 4 L8.5 10 L17 16 Z",
					prev: "M15 4 L6.5 10 L15 16 Z",
					play: "M7 4 L16 10 L7 16 Z",
					pause: "M7 4 L10 4 L10 16 L7 16 Z M13 4 L16 4 L16 16 L13 16 Z",
					next: "M5 4 L13.5 10 L5 16 Z"
				}[icon],
				fill: primary ? "currentColor" : "currentColor",
				strokeLinejoin: "round"
			})));
		}
		function Segmented(props) {
			return (0, react.createElement)("div", {
				style: {
					display: "inline-flex",
					padding: 3,
					gap: 2,
					background: T.card,
					border: `1px solid ${T.border}`,
					borderRadius: 10
				},
				role: "group",
				"aria-label": props.label ?? "Graph mode"
			}, props.options.map((option) => (0, react.createElement)("button", {
				key: option.id,
				type: "button",
				"aria-pressed": props.value === option.id,
				onClick: () => props.onChange(option.id),
				style: {
					border: "none",
					borderRadius: 8,
					padding: "5px 12px",
					fontSize: 13,
					font: "inherit",
					background: props.value === option.id ? T.card3 : "transparent",
					color: props.value === option.id ? T.text : T.muted,
					cursor: "pointer"
				}
			}, option.label)));
		}
		function Select(props) {
			return (0, react.createElement)("label", {
				style: {
					position: "relative",
					display: "inline-flex",
					alignItems: "center",
					gap: 4,
					fontSize: 13,
					color: T.muted
				},
				title: props.label
			}, (0, react.createElement)("select", {
				"aria-label": props.label,
				value: props.value,
				onChange: (event) => props.onChange(event.target.value),
				style: {
					appearance: "none",
					border: "none",
					background: "transparent",
					color: T.muted,
					font: "inherit",
					fontSize: 13,
					padding: props.compact ? "4px 18px 4px 4px" : "4px 18px 4px 2px",
					cursor: "pointer"
				}
			}, props.options.map((option) => (0, react.createElement)("option", {
				key: option.id,
				value: option.id,
				style: {
					background: T.card,
					color: T.text
				}
			}, option.label))), (0, react.createElement)("svg", {
				width: 12,
				height: 12,
				viewBox: "0 0 12 12",
				style: {
					position: "absolute",
					right: 2,
					pointerEvents: "none"
				},
				"aria-hidden": "true"
			}, (0, react.createElement)("path", {
				d: "M2.5 4.5 L6 8 L9.5 4.5",
				fill: "none",
				stroke: T.muted,
				strokeWidth: 1.4,
				strokeLinecap: "round"
			})));
		}
		/**
		* Measure the canvas so the SVG is drawn at its real pixel size.
		*
		* The hive is laid out in absolute pixels (hexes, sprites, arcs), so it needs a
		* measured box rather than a viewBox scale: a scaled viewBox would blur the
		* pixel sprites. A ResizeObserver keeps it correct through panel resizes and
		* the maximise toggle.
		*/
		function useBox() {
			const [box, setBox] = (0, react.useState)({
				width: 900,
				height: 420
			});
			const nodeRef = (0, react.useRef)(null);
			const measure = (0, react.useCallback)(() => {
				const node = nodeRef.current;
				if (!node) return;
				const rect = node.getBoundingClientRect();
				if (rect.width > 0 && rect.height > 0) setBox((current) => Math.abs(current.width - rect.width) < 1 && Math.abs(current.height - rect.height) < 1 ? current : {
					width: rect.width,
					height: rect.height
				});
			}, []);
			const ref = (0, react.useCallback)((node) => {
				nodeRef.current = node;
				if (node) measure();
			}, [measure]);
			(0, react.useEffect)(() => {
				const node = nodeRef.current;
				if (!node) return void 0;
				const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
				observer?.observe(node);
				window.addEventListener("resize", measure);
				return () => {
					observer?.disconnect();
					window.removeEventListener("resize", measure);
				};
			}, [measure]);
			return {
				ref,
				...box
			};
		}
		function HiveCanvas(props) {
			const { state, resolveName } = props;
			const { ref, width, height } = useBox();
			const layout = (0, react.useMemo)(() => layoutHive({
				threads: state.threads,
				tasks: state.tasks,
				members: state.members,
				width: Math.max(320, width),
				height: Math.max(CANVAS_MIN, height)
			}), [
				state.threads,
				state.tasks,
				state.members,
				width,
				height
			]);
			const arcs = (0, react.useMemo)(() => {
				const slotOf = /* @__PURE__ */ new Map();
				if (layout.coordinator) slotOf.set(layout.coordinator.member.name, {
					x: layout.coordinator.x,
					y: layout.coordinator.y
				});
				for (const group of layout.groups) for (const slot of group.slots) slotOf.set(slot.member.name, {
					x: slot.x,
					y: slot.y
				});
				const out = [];
				const seen = /* @__PURE__ */ new Set();
				for (const post of state.recent) {
					const fromName = resolveName(post.author);
					const from = slotOf.get(fromName) ?? layout.origin;
					const targets = (post.mentions ?? []).map(resolveName).filter((name) => slotOf.has(name));
					for (const target of targets) {
						const key = `${fromName}:${target}`;
						if (seen.has(key)) continue;
						seen.add(key);
						const to = slotOf.get(target);
						out.push({
							key,
							d: arcPath(from, to, .14),
							arrow: arcArrow(from, to, .14),
							dot: arcPointAt(from, to, .14, .18)
						});
					}
				}
				return out;
			}, [
				state.recent,
				layout,
				resolveName
			]);
			const waiting = (0, react.useMemo)(() => {
				const slotOf = /* @__PURE__ */ new Map();
				if (layout.coordinator) slotOf.set(layout.coordinator.member.name, {
					x: layout.coordinator.x,
					y: layout.coordinator.y
				});
				for (const group of layout.groups) for (const slot of group.slots) slotOf.set(slot.member.name, {
					x: slot.x,
					y: slot.y
				});
				const out = [];
				for (const name of state.waitingOn) {
					const target = resolveName(name);
					const to = slotOf.get(target);
					if (!to) continue;
					const from = layout.origin;
					out.push({
						key: target,
						d: arcPath(from, to, -.1),
						arrow: arcArrow(from, to, -.1)
					});
				}
				return out;
			}, [
				state.waitingOn,
				layout,
				resolveName
			]);
			const doneTasks = state.tasks.filter((task) => task.state === "done").length;
			return (0, react.createElement)("div", {
				ref,
				style: {
					position: "relative",
					width: "100%",
					height: "100%",
					minHeight: 0
				}
			}, (0, react.createElement)("svg", {
				width: "100%",
				height: "100%",
				viewBox: `0 0 ${Math.max(320, width)} ${Math.max(CANVAS_MIN, height)}`,
				preserveAspectRatio: "xMidYMid meet",
				role: "img",
				"aria-label": `Hive graph: ${layout.groups.length} groups, ${doneTasks} of ${state.tasks.length} tasks done, ${state.members.length} members`,
				style: {
					display: "block",
					overflow: "visible"
				}
			}, (0, react.createElement)("g", { "aria-hidden": "true" }, ...arcs.map((arc) => (0, react.createElement)("g", { key: arc.key }, (0, react.createElement)("path", {
				d: arc.d,
				fill: "none",
				stroke: T.blue,
				strokeWidth: 1.8,
				strokeLinecap: "round",
				opacity: .9
			}), (0, react.createElement)("circle", {
				cx: arc.dot.x,
				cy: arc.dot.y,
				r: 3,
				fill: T.blue
			})))), ...layout.groups.map((group) => (0, react.createElement)(GroupHex, {
				key: group.id,
				group
			})), (0, react.createElement)(CentreHex, {
				layout,
				state
			}), (0, react.createElement)("g", { "aria-hidden": "true" }, ...waiting.map((arc) => (0, react.createElement)("g", { key: arc.key }, (0, react.createElement)("path", {
				d: arc.d,
				fill: "none",
				stroke: T.yellow,
				strokeWidth: 1.8,
				strokeDasharray: "6 5",
				strokeLinecap: "round",
				opacity: .95
			}), (0, react.createElement)("path", {
				d: arc.arrow,
				fill: T.yellow
			}))))));
		}
		/** One group hex: polygon, title, done/total and its member sprites. */
		function GroupHex(props) {
			const { group } = props;
			const complete = group.complete;
			const stroke = complete ? T.green : T.border;
			const fill = complete ? "rgba(124,201,139,0.10)" : "rgba(32,36,44,0.92)";
			const caption = hexCaption(group.title, group.cy, group.r);
			return (0, react.createElement)("g", null, (0, react.createElement)("title", null, `${group.title} — ${group.done}/${group.total} done`), (0, react.createElement)("polygon", {
				points: group.points,
				fill,
				stroke,
				strokeWidth: complete ? 2 : 1.4,
				strokeLinejoin: "round"
			}), ...caption.lines.map((line, index) => (0, react.createElement)("text", {
				key: `t${index}`,
				x: group.cx,
				y: caption.titleY + index * (caption.titleSize + 2),
				textAnchor: "middle",
				fill: T.text,
				fontSize: caption.titleSize,
				fontWeight: 600,
				fontFamily: T.font
			}, line)), (0, react.createElement)("text", {
				x: group.cx,
				y: caption.countY,
				textAnchor: "middle",
				fill: T.muted,
				fontSize: caption.countSize,
				fontFamily: T.font
			}, `${group.done}/${group.total}`), ...group.slots.map((slot) => (0, react.createElement)(Sprite, {
				key: slot.member.name,
				member: slot.member,
				x: slot.x,
				y: slot.y,
				size: slot.size,
				labelY: slot.labelY,
				labelSize: slot.labelSize,
				labelRoom: slot.labelRoom
			})), (group.overflow ?? 0) > 0 && Number.isFinite(group.overflowY ?? NaN) ? (0, react.createElement)("text", {
				x: group.cx,
				y: group.overflowY,
				textAnchor: "middle",
				fill: T.muted,
				fontSize: 10,
				fontFamily: T.font
			}, `+${group.overflow}`) : null);
		}
		/** The coordinator hex: the biggest sprite plus the two-line caption. */
		function CentreHex(props) {
			const { layout, state } = props;
			const done = state.tasks.filter((task) => task.state === "done").length;
			const total = state.tasks.length;
			const captionSize = Math.max(15, Math.min(20, Math.round(layout.centre.r * .13)));
			const subSize = Math.max(13, Math.min(16, Math.round(layout.centre.r * .105)));
			const sprite = layout.coordinator;
			const coordinator = sprite?.member ?? state.members.find((member) => member.role === "coordinator");
			const caption = coordinator && coordinator.role !== "coordinator" ? `@${shortName(coordinator.name, 12)}` : "Coordinator";
			return (0, react.createElement)("g", null, (0, react.createElement)("title", null, `${caption} — ${done} of ${total} tasks done`), (0, react.createElement)("polygon", {
				points: layout.centre.points,
				fill: "rgba(27,30,37,0.96)",
				stroke: total > 0 && done === total ? T.green : T.border,
				strokeWidth: total > 0 && done === total ? 2 : 1.4,
				strokeLinejoin: "round"
			}), sprite ? (0, react.createElement)(Sprite, {
				member: sprite.member,
				x: sprite.x,
				y: sprite.y,
				size: sprite.size,
				labelY: 0,
				labelSize: 12,
				hideLabel: true
			}) : null, (0, react.createElement)("text", {
				x: layout.centre.cx,
				y: layout.centre.cy + layout.centre.r * .42,
				textAnchor: "middle",
				fill: T.text,
				fontSize: captionSize,
				fontWeight: 600,
				fontFamily: T.font
			}, caption), (0, react.createElement)("text", {
				x: layout.centre.cx,
				y: layout.centre.cy + layout.centre.r * .42 + subSize + 6,
				textAnchor: "middle",
				fill: T.muted,
				fontSize: subSize,
				fontFamily: T.font
			}, `${done} of ${total} done`));
		}
		/** Truncate a name to the pixel room its slot guarantees, with an ellipsis. */
		function fitName(name, room, fontSize) {
			if (textWidth(name, fontSize) <= room) return name;
			let cut = name.length;
			while (cut > 1 && textWidth(`${name.slice(0, cut - 1)}…`, fontSize) > room) cut -= 1;
			return `${name.slice(0, Math.max(1, cut - 1))}…`;
		}
		/** A member sprite plus its name, drawn in SVG user units (1 unit = 1 px). */
		function Sprite(props) {
			const { member, x, y, size } = props;
			const retired = member.state === "retired" || member.state === "killed";
			const half = size / 2;
			const labelSize = props.labelSize ?? Math.max(10, Math.min(13, Math.round(size * .36)));
			const room = props.labelRoom ?? size * 3;
			const name = fitName(member.name, room, labelSize);
			const sprite = spriteFor(member, size, retired);
			const stateLabel = member.state === "killed" ? " (killed)" : retired ? " (retired)" : "";
			return (0, react.createElement)("g", { opacity: retired ? .55 : 1 }, (0, react.createElement)("title", null, `@${member.name}${stateLabel}`), (0, react.createElement)("g", { transform: `translate(${x - half} ${y - half})` }, sprite), props.hideLabel ? null : (0, react.createElement)("text", {
				x,
				y: props.labelY,
				textAnchor: "middle",
				fill: T.muted,
				fontSize: labelSize,
				fontFamily: T.font
			}, name));
		}
		/**
		* The sprite inside the hive SVG.
		*
		* Rather than nesting another `<svg>` per member (which would re-parse the
		* viewBox for every sprite on every replay tick), the cells from `avatars` are
		* emitted as `<rect>`s inside one `<g>` scaled by `size / 12`. That is the same
		* art the Members/Board tabs draw through `avatarSvg`, from one source of truth.
		*/
		function spriteFor(member, size, sleepy) {
			const cells = spriteCells(typeof member.seed === "number" && member.seed > 0 ? member.seed : 0, member.role, { sleepy });
			const scale = size / 12;
			return (0, react.createElement)("g", {
				transform: `scale(${scale})`,
				shapeRendering: "crispEdges"
			}, ...cells.map((cell, index) => (0, react.createElement)("rect", {
				key: index,
				x: cell.x,
				y: cell.y,
				width: 1,
				height: 1,
				fill: cell.color
			})));
		}
		/**
		* Mentions mode: members on a circle, edges weighted by mention count.
		*
		* The coordinator anchors the centre (it authors most mentions); everyone else
		* is placed around it in roster order, which keeps positions stable between
		* steps so the eye can follow a single member through the replay.
		*/
		function MentionsCanvas(props) {
			const { state, resolveName } = props;
			const { ref, width, height } = useBox();
			const edges = (0, react.useMemo)(() => mentionEdges(state.posts, state.members, resolveName), [
				state.posts,
				state.members,
				resolveName
			]);
			const w = Math.max(320, width);
			const hgt = Math.max(CANVAS_MIN, height);
			const cx = w / 2;
			const cy = hgt / 2;
			const sprite0 = Math.max(26, Math.min(44, Math.round(Math.min(w, hgt) * .055)));
			const ring = Math.max(70, Math.min(w / 2 - sprite0 * 2.6, hgt / 2 - sprite0 * 2.2));
			const visible = state.members.filter((member) => member.role !== "monitor");
			const coordinator = visible.find((member) => member.role === "coordinator");
			const others = visible.filter((member) => member !== coordinator);
			const positions = /* @__PURE__ */ new Map();
			if (coordinator) positions.set(coordinator.name, {
				x: cx,
				y: cy
			});
			others.forEach((member, index) => {
				const angle = Math.PI * 2 * index / Math.max(1, others.length) - Math.PI / 2;
				const rx = Math.min(ring * 1.5, w / 2 - sprite0 * 2.4);
				positions.set(member.name, {
					x: cx + Math.cos(angle) * rx,
					y: cy + Math.sin(angle) * ring
				});
			});
			const maxCount = Math.max(1, ...edges.map((edge) => edge.count));
			const sprite = sprite0;
			return (0, react.createElement)("div", {
				ref,
				style: {
					position: "relative",
					width: "100%",
					height: "100%",
					minHeight: 0
				}
			}, (0, react.createElement)("svg", {
				width: "100%",
				height: "100%",
				viewBox: `0 0 ${w} ${hgt}`,
				preserveAspectRatio: "xMidYMid meet",
				role: "img",
				"aria-label": `Mentions graph: ${visible.length} members, ${edges.length} edges`,
				style: {
					display: "block",
					overflow: "visible"
				}
			}, ...edges.map((edge) => {
				const from = positions.get(edge.from);
				const to = positions.get(edge.to);
				if (!from || !to) return null;
				const weight = 1 + edge.count / maxCount * 2.4;
				return (0, react.createElement)("g", { key: `${edge.from}:${edge.to}` }, (0, react.createElement)("title", null, `${edge.from} → ${edge.to} (${edge.count})`), (0, react.createElement)("path", {
					d: arcPath(from, to, .12),
					fill: "none",
					stroke: kindColor(edge.kind),
					strokeWidth: weight,
					strokeLinecap: "round",
					opacity: .55
				}));
			}), ...visible.map((member) => {
				const point = positions.get(member.name);
				if (!point) return null;
				const retired = member.state === "retired" || member.state === "killed";
				return (0, react.createElement)("g", {
					key: member.name,
					opacity: retired ? .55 : 1
				}, (0, react.createElement)("title", null, `@${member.name}${member.state === "killed" ? " (killed)" : retired ? " (retired)" : ""}`), (0, react.createElement)("circle", {
					cx: point.x,
					cy: point.y,
					r: sprite * .72,
					fill: "rgba(32,36,44,0.9)",
					stroke: member.state === "active" ? T.green : T.border,
					strokeWidth: member.state === "active" ? 2 : 1
				}), (0, react.createElement)("g", { transform: `translate(${point.x - sprite / 2} ${point.y - sprite / 2})` }, spriteFor(member, sprite, retired)), (0, react.createElement)("text", {
					x: point.x,
					y: point.y + sprite * .72 + 15,
					textAnchor: "middle",
					fill: T.muted,
					fontSize: 12,
					fontFamily: T.font
				}, shortName(member.name, Math.max(9, Math.floor(ring * 1.5 / 8)))));
			})));
		}
		/** Edge tint by dominant post kind — briefs read blue, verifies purple, etc. */
		function kindColor(kind) {
			switch (kind) {
				case "brief": return T.blue;
				case "verify": return T.purple;
				case "report": return T.green;
				case "milestone": return T.green;
				case "system": return T.yellow;
				default: return T.blue;
			}
		}
		/** The board post at the selected step: author, mentions, time, body. */
		function ReplayCard(props) {
			const { post } = props;
			return (0, react.createElement)("div", { style: {
				flex: "0 0 auto",
				marginTop: 8,
				padding: "14px 16px",
				background: T.card,
				border: `1px solid ${T.border}`,
				borderRadius: T.radius,
				maxHeight: 190,
				overflow: "auto"
			} }, (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "baseline",
				gap: 8,
				marginBottom: 6,
				flexWrap: "wrap"
			} }, (0, react.createElement)("span", { style: {
				fontWeight: 700,
				fontSize: 14,
				color: T.text
			} }, post.author), post.mentions.length > 0 ? (0, react.createElement)("span", { style: {
				color: T.muted,
				fontSize: 13,
				overflow: "hidden",
				textOverflow: "ellipsis"
			} }, "→ ", post.mentions.map((name) => `@${name}`).join(" ")) : null, (0, react.createElement)("span", { style: {
				marginLeft: "auto",
				color: T.dim,
				fontSize: 12,
				whiteSpace: "nowrap"
			} }, clock(post.time))), (0, react.createElement)("div", { style: {
				fontSize: 13.5,
				lineHeight: 1.55,
				color: T.muted,
				whiteSpace: "pre-wrap",
				wordBreak: "break-word"
			} }, post.text));
		}
		//#endregion
		//#region src/client/panel.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* The floating Swarm panel (CONTRACT §6).
		*
		* A dark, resizable window: header (title, live dot, maximise, close), tab bar,
		* one scrolling body per tab. Nothing here fetches data — `useSwarmData` owns
		* that — and nothing here draws a tab's contents; the panel is the frame plus
		* the cross-tab state (active tab, board filters, panel geometry).
		*
		* Geometry lives in `localStorage` as `{x, y, width, height, maximized}`. The
		* default is 980×860 clamped to the viewport (CONTRACT §6), and a saved rect
		* that no longer fits a smaller window is clamped on read rather than thrown
		* away, so a laptop does not inherit a 4K window's coordinates.
		*/
		const GEOMETRY_KEY = "dsh-swarm.panel-geometry";
		const MIN_WIDTH = 640;
		const MIN_HEIGHT = 420;
		/** Default/maximum panel size as a share of the viewport (CONTRACT §6). */
		const MAX_WIDTH_RATIO = .96;
		const MAX_HEIGHT_RATIO = .92;
		/** Viewport-safe default geometry: 980×860, clamped to 96vw / 92vh. */
		function initialGeometry() {
			const size = defaultSize();
			const vw = typeof window === "undefined" ? 1400 : window.innerWidth;
			const vh = typeof window === "undefined" ? 900 : window.innerHeight;
			return {
				x: Math.max(8, Math.round((vw - size.width) / 2)),
				y: Math.max(8, Math.round((vh - size.height) / 2)),
				width: size.width,
				height: size.height,
				maximized: false
			};
		}
		/**
		* Clamp a saved or resized rect fully into the current viewport.
		*
		* The old clamp only guaranteed 120 px of the panel stayed on screen, so a
		* geometry saved on a 4K display reopened as a sliver on a laptop (or after a
		* window resize). Keeping the whole panel visible is the predictable behaviour:
		* it can never be dragged or restored somewhere the user cannot reach it.
		*/
		function fitGeometry(geometry, vw, vh) {
			const maxWidth = Math.max(320, Math.round(vw * MAX_WIDTH_RATIO));
			const maxHeight = Math.max(240, Math.round(vh * MAX_HEIGHT_RATIO));
			const width = clamp(geometry.width, Math.min(MIN_WIDTH, maxWidth), maxWidth);
			const height = clamp(geometry.height, Math.min(MIN_HEIGHT, maxHeight), maxHeight);
			return {
				...geometry,
				width,
				height,
				x: clamp(geometry.x, 0, Math.max(0, vw - width)),
				y: clamp(geometry.y, 0, Math.max(0, vh - height))
			};
		}
		/** Read the saved geometry, clamped into the current viewport. */
		function readGeometry() {
			const fallback = initialGeometry();
			if (typeof window === "undefined") return fallback;
			try {
				const raw = window.localStorage.getItem(GEOMETRY_KEY);
				if (!raw) return fallback;
				const parsed = JSON.parse(raw);
				const width = Number(parsed.width);
				const height = Number(parsed.height);
				const x = Number(parsed.x);
				const y = Number(parsed.y);
				if (!Number.isFinite(width) || !Number.isFinite(height)) return fallback;
				return fitGeometry({
					width: Math.round(width),
					height: Math.round(height),
					x: Number.isFinite(x) ? Math.round(x) : fallback.x,
					y: Number.isFinite(y) ? Math.round(y) : fallback.y,
					maximized: Boolean(parsed.maximized)
				}, window.innerWidth, window.innerHeight);
			} catch {
				return fallback;
			}
		}
		function saveGeometry(geometry) {
			try {
				window.localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry));
			} catch {}
		}
		/** Badge numbers come from `stats`, never recomputed from arrays (CONTRACT §2.10). */
		function tabsFor(snapshot) {
			const stats = snapshot?.stats;
			return [
				{
					id: "overview",
					label: "Overview"
				},
				{
					id: "board",
					label: "Board",
					badge: stats?.posts ?? snapshot?.posts.length
				},
				{
					id: "members",
					label: "Members",
					badge: stats?.members
				},
				{
					id: "graph",
					label: "Graph"
				}
			];
		}
		function Panel({ sessionId = "", onClose, initialFocus = "panel" }) {
			usePanelStyles();
			const data = useSwarmData(sessionId);
			const idBase = (0, react.useId)();
			const tabId = (id) => `${idBase}-tab-${id}`;
			const panelId = `${idBase}-tabpanel`;
			const [tab, setTab] = (0, react.useState)("overview");
			const [geometry, setGeometry] = (0, react.useState)(readGeometry);
			const [memberFilter, setMemberFilter] = (0, react.useState)(void 0);
			const [threadFilter, setThreadFilter] = (0, react.useState)(void 0);
			const drag = (0, react.useRef)(null);
			const panelRef = (0, react.useRef)(null);
			const tabRefs = (0, react.useRef)({
				overview: null,
				board: null,
				members: null,
				graph: null
			});
			const tabs = (0, react.useMemo)(() => tabsFor(data.snapshot), [data.snapshot]);
			const commit = (0, react.useCallback)((next) => {
				setGeometry(next);
				saveGeometry(next);
			}, []);
			(0, react.useEffect)(() => {
				const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
				if (initialFocus === "tab") tabRefs.current[tab]?.focus({ preventScroll: true });
				else panelRef.current?.focus({ preventScroll: true });
				return () => {
					const active = document.activeElement;
					const inside = active instanceof HTMLElement && (panelRef.current?.contains(active) || active.closest("[data-testid=\"swarm-panel\"]") !== null);
					if (previous && previous.isConnected && (inside || active === null || active === document.body)) previous.focus({ preventScroll: true });
				};
			}, []);
			(0, react.useEffect)(() => {
				const onKey = (event) => {
					if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
					event.preventDefault();
					onClose?.();
				};
				document.addEventListener("keydown", onKey);
				return () => document.removeEventListener("keydown", onKey);
			}, [onClose]);
			/** Arrow/Home/End move between the four tabs while focus is in the tablist. */
			const onTabKeyDown = (event) => {
				if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
				const index = tabs.findIndex((entry) => entry.id === tab);
				let nextIndex;
				if (event.key === "Home") nextIndex = 0;
				else if (event.key === "End") nextIndex = tabs.length - 1;
				else nextIndex = (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
				const next = tabs[nextIndex];
				if (!next) return;
				event.preventDefault();
				setTab(next.id);
				tabRefs.current[next.id]?.focus({ preventScroll: true });
			};
			(0, react.useEffect)(() => {
				const onMove = (event) => {
					const active = drag.current;
					if (!active) return;
					const dx = event.clientX - active.startX;
					const dy = event.clientY - active.startY;
					const vw = window.innerWidth;
					const vh = window.innerHeight;
					if (active.mode === "move") setGeometry({
						...active.base,
						x: clamp(active.base.x + dx, 0, Math.max(0, vw - active.base.width)),
						y: clamp(active.base.y + dy, 0, Math.max(0, vh - active.base.height))
					});
					else {
						const maxWidth = Math.max(320, Math.min(Math.round(vw * MAX_WIDTH_RATIO), vw - active.base.x));
						const maxHeight = Math.max(240, Math.min(Math.round(vh * MAX_HEIGHT_RATIO), vh - active.base.y));
						setGeometry({
							...active.base,
							width: clamp(active.base.width + dx, Math.min(MIN_WIDTH, maxWidth), maxWidth),
							height: clamp(active.base.height + dy, Math.min(MIN_HEIGHT, maxHeight), maxHeight)
						});
					}
				};
				const onUp = () => {
					if (!drag.current) return;
					drag.current = null;
					setGeometry((current) => {
						saveGeometry(current);
						return current;
					});
				};
				window.addEventListener("pointermove", onMove);
				window.addEventListener("pointerup", onUp);
				window.addEventListener("pointercancel", onUp);
				window.addEventListener("blur", onUp);
				return () => {
					window.removeEventListener("pointermove", onMove);
					window.removeEventListener("pointerup", onUp);
					window.removeEventListener("pointercancel", onUp);
					window.removeEventListener("blur", onUp);
				};
			}, []);
			(0, react.useEffect)(() => {
				const onResize = () => {
					setGeometry((current) => {
						if (current.maximized) return current;
						const next = fitGeometry(current, window.innerWidth, window.innerHeight);
						if (next.width !== current.width || next.height !== current.height || next.x !== current.x || next.y !== current.y) {
							saveGeometry(next);
							return next;
						}
						return current;
					});
				};
				window.addEventListener("resize", onResize);
				return () => window.removeEventListener("resize", onResize);
			}, []);
			const beginDrag = (mode) => (event) => {
				event.preventDefault();
				drag.current = {
					mode,
					startX: event.clientX,
					startY: event.clientY,
					base: geometry
				};
			};
			const onHeaderPointerDown = (event) => {
				if (geometry.maximized) return;
				const target = event.target;
				if (target && typeof target.closest === "function" && target.closest("button, a, input, select, textarea, [role=\"button\"]")) return;
				beginDrag("move")(event);
			};
			const openMember = (name) => {
				setMemberFilter(name || void 0);
				setThreadFilter(void 0);
				setTab("board");
			};
			const style = geometry.maximized ? {
				position: "fixed",
				left: 0,
				top: 0,
				width: "100vw",
				height: "100vh",
				borderRadius: 0,
				border: "none"
			} : {
				position: "fixed",
				left: geometry.x,
				top: geometry.y,
				width: geometry.width,
				height: geometry.height,
				borderRadius: T.radius,
				border: `1px solid ${T.border}`
			};
			const liveState = data.phase === "error" ? data.problem === "notFound" ? "reconnecting" : "offline" : data.live ? "live" : "reconnecting";
			const liveLabel = liveState === "live" ? "Live" : liveState === "offline" ? "Offline" : "Reconnecting…";
			const liveColor = liveState === "live" ? T.green : liveState === "offline" ? T.red : T.yellow;
			return (0, react.createElement)("section", {
				className: "dsh-swarm-root",
				style: {
					...style,
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					background: T.panel,
					color: T.text,
					colorScheme: "dark",
					boxShadow: "0 28px 90px rgba(0,0,0,0.6), 0 2px 12px rgba(0,0,0,0.4)",
					font: `15px/1.5 ${T.font}`,
					zIndex: 60
				},
				ref: panelRef,
				tabIndex: -1,
				"data-testid": "swarm-panel",
				"aria-label": "Swarm"
			}, (0, react.createElement)("header", {
				onPointerDown: onHeaderPointerDown,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 12,
					flex: "0 0 auto",
					padding: "14px 16px 12px 20px",
					cursor: geometry.maximized ? "default" : "move",
					userSelect: "none",
					touchAction: "none"
				}
			}, (0, react.createElement)("div", { style: {
				display: "flex",
				flexDirection: "column",
				minWidth: 0,
				flex: 1
			} }, (0, react.createElement)("span", {
				style: {
					fontSize: 20,
					fontWeight: 600,
					letterSpacing: .1,
					color: T.text,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap"
				},
				title: data.snapshot?.title || "Swarm"
			}, data.snapshot?.title || "Swarm"), data.snapshot && data.snapshot.status !== "live" ? (0, react.createElement)("span", { style: {
				fontSize: 12.5,
				color: T.dim,
				letterSpacing: .3
			} }, data.snapshot.status === "done" ? "Swarm finished" : "Swarm idle") : null), (0, react.createElement)("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				flex: "none"
			} }, (0, react.createElement)(Dot, {
				color: liveColor,
				size: 8,
				pulse: liveState === "live"
			}), (0, react.createElement)("span", {
				style: {
					fontSize: 13.5,
					color: liveState === "live" ? T.muted : liveColor,
					whiteSpace: "nowrap",
					marginRight: 6
				},
				"data-testid": "live-state"
			}, liveLabel), (0, react.createElement)(IconButton$1, {
				label: geometry.maximized ? "Restore the panel size" : "Maximise the panel",
				onClick: () => commit({
					...geometry,
					maximized: !geometry.maximized
				})
			}, (0, react.createElement)(IconMaximize, {
				size: 17,
				maximized: geometry.maximized
			})), (0, react.createElement)(IconButton$1, {
				label: "Close",
				onClick: () => onClose?.()
			}, (0, react.createElement)(IconClose, { size: 18 })))), (0, react.createElement)("div", {
				role: "tablist",
				"aria-label": "Swarm sections",
				onKeyDown: onTabKeyDown,
				style: {
					display: "flex",
					alignItems: "stretch",
					gap: 26,
					padding: "0 20px",
					borderBottom: `1px solid ${T.border}`,
					flex: "0 0 auto",
					overflowX: "auto",
					overflowY: "hidden"
				}
			}, ...tabs.map((entry) => (0, react.createElement)("button", {
				key: entry.id,
				type: "button",
				role: "tab",
				id: tabId(entry.id),
				"aria-selected": tab === entry.id,
				"aria-controls": panelId,
				tabIndex: tab === entry.id ? 0 : -1,
				className: "dsh-swarm-tab",
				ref: (node) => {
					tabRefs.current[entry.id] = node;
				},
				onClick: () => setTab(entry.id),
				style: {
					appearance: "none",
					border: "none",
					borderBottom: `2px solid ${tab === entry.id ? T.text : "transparent"}`,
					background: "transparent",
					color: tab === entry.id ? T.text : T.muted,
					fontSize: 15,
					padding: "11px 1px 12px",
					cursor: "pointer",
					fontFamily: "inherit",
					whiteSpace: "nowrap",
					flex: "none",
					display: "inline-flex",
					alignItems: "baseline",
					gap: 7
				}
			}, entry.label, entry.badge !== void 0 && entry.badge > 0 ? (0, react.createElement)("span", { style: {
				fontSize: 13.5,
				color: T.dim
			} }, String(entry.badge)) : null))), (0, react.createElement)("div", {
				style: {
					flex: 1,
					minHeight: 0,
					display: "flex",
					flexDirection: "column",
					background: T.panel
				},
				id: panelId,
				role: "tabpanel",
				"aria-labelledby": tabId(tab)
			}, data.phase === "error" && data.snapshot ? (0, react.createElement)("div", {
				style: {
					flex: "none",
					display: "flex",
					alignItems: "center",
					gap: 8,
					padding: "7px 20px",
					background: "rgba(217,122,122,0.10)",
					borderBottom: "1px solid rgba(217,122,122,0.30)",
					color: T.red,
					fontSize: 13
				},
				"data-testid": "stale-banner",
				role: "status"
			}, data.problem === "notFound" ? "Swarm no longer found — showing the last snapshot." : data.problem === "refused" ? "Host rejected the update — showing the last snapshot." : "Host unreachable — showing the last snapshot.", (0, react.createElement)("span", { style: { flex: 1 } }), (0, react.createElement)("button", {
				type: "button",
				onClick: () => data.refresh(),
				style: {
					padding: "2px 10px",
					borderRadius: 7,
					border: `1px solid rgba(217,122,122,0.45)`,
					background: "transparent",
					color: T.red,
					fontSize: 12.5,
					cursor: "pointer",
					fontFamily: "inherit"
				}
			}, "Retry")) : null, (0, react.createElement)("div", {
				className: "dsh-swarm-scroll",
				tabIndex: tab === "board" || tab === "members" ? void 0 : 0,
				style: {
					flex: 1,
					minHeight: 0,
					overflowY: tab === "board" || tab === "members" ? "hidden" : "auto",
					overflowX: "hidden"
				}
			}, renderBody({
				data,
				tab,
				openMember,
				memberFilter,
				threadFilter,
				setMemberFilter,
				setThreadFilter
			}))), geometry.maximized ? null : (0, react.createElement)("div", {
				onPointerDown: beginDrag("resize"),
				title: "Drag to resize",
				"aria-hidden": true,
				style: {
					position: "absolute",
					right: 0,
					bottom: 0,
					width: 18,
					height: 18,
					cursor: "nwse-resize",
					touchAction: "none",
					color: T.muted,
					opacity: .5,
					backgroundImage: "linear-gradient(135deg, transparent 45%, currentColor 45%, currentColor 55%, transparent 55%),linear-gradient(135deg, transparent 70%, currentColor 70%, currentColor 80%, transparent 80%)"
				}
			}));
		}
		/** Tab body dispatch, kept out of the frame markup so both stay readable. */
		function renderBody({ data, tab, openMember, memberFilter, threadFilter, setMemberFilter, setThreadFilter }) {
			if (data.phase === "error" && !data.snapshot) {
				const notFound = data.problem === "notFound";
				const title = notFound ? "No swarm in this session yet" : data.problem === "refused" ? "The host could not load this swarm" : "The swarm host is unreachable";
				const detail = notFound ? "Start one with the swarm start tool (or /swarm). This panel follows it as soon as it exists." : data.error || "No snapshot arrived.";
				return (0, react.createElement)("div", {
					role: "status",
					style: {
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						justifyContent: "center",
						gap: 10,
						height: "100%",
						minHeight: 260,
						padding: "0 32px",
						textAlign: "center"
					}
				}, (0, react.createElement)("div", { style: {
					fontSize: 15.5,
					color: T.text,
					fontWeight: 600
				} }, title), (0, react.createElement)("div", { style: {
					fontSize: 14,
					color: T.muted,
					maxWidth: 520,
					lineHeight: "20px"
				} }, detail), (0, react.createElement)("button", {
					type: "button",
					onClick: () => data.refresh(),
					style: {
						marginTop: 4,
						padding: "7px 16px",
						borderRadius: 9,
						border: `1px solid ${T.border}`,
						background: T.card,
						color: T.text,
						fontSize: 14,
						cursor: "pointer",
						fontFamily: "inherit"
					}
				}, "Retry"));
			}
			if (!data.snapshot) return (0, react.createElement)("div", {
				role: "status",
				style: {
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					height: "100%",
					minHeight: 220,
					color: T.muted,
					fontSize: 14.5
				}
			}, "Loading the swarm…");
			const snapshot = data.snapshot;
			switch (tab) {
				case "board": return (0, react.createElement)(BoardTab, {
					snapshot,
					memberFilter,
					threadFilter,
					onMemberFilter: setMemberFilter,
					onThreadFilter: setThreadFilter
				});
				case "members": return (0, react.createElement)(MembersTab, {
					snapshot,
					onMember: openMember
				});
				case "graph": return (0, react.createElement)(GraphTab, { snapshot });
				default: return (0, react.createElement)(OverviewTab, {
					snapshot,
					onMember: openMember
				});
			}
		}
		//#endregion
		//#region src/client/index.tsx
		/** @jsxRuntime classic */
		/** @jsx h */
		/**
		* Browser half of dsh-swarm: the Antigravity-parity Swarm panel.
		*
		* `window.__ModuleLoader__.load({ id: '@local/dsh-swarm', factory(require){…} })`
		* is generated by the build wrapper (see `tsdown.config.ts`), so this file only
		* exports the plugin object the loader's factory returns.
		*
		* Registration follows the shipped v0.1 client exactly: one seat per open
		* Session in `conversation.session.header.utilities`, id `dsh-swarm.panel`,
		* order 40, label `Swarm`. The seat is a compact header button plus the panel it
		* toggles; Alt+S toggles it from anywhere and Esc closes it.
		*
		* `__preview` exposes `Panel` for the offline harness: the real panel is
		* slot-registered, so a page that has no DSH slot runtime cannot mount it
		* through `ctx` and must be able to reach the component directly.
		*/
		const inject = ["slots"];
		const SEAT_STYLE = {
			display: "inline-flex",
			alignItems: "center",
			gap: 6,
			fontSize: 11.5,
			lineHeight: "18px",
			padding: "3px 9px",
			borderRadius: 7,
			border: "1px solid rgba(128, 128, 128, 0.3)",
			background: "transparent",
			color: "inherit",
			cursor: "pointer",
			fontFamily: "inherit",
			flex: "none"
		};
		/**
		* Header seat: the "Swarm" button and, when open, the panel.
		*
		* Both the button and the keyboard shortcuts live here rather than in `Panel`
		* so the shortcuts still work when the panel is closed — that is the whole
		* point of a global Alt+S.
		*/
		function SwarmSeat(props) {
			const sessionId = props && props.sessionId ? String(props.sessionId) : "";
			const [open, setOpen] = (0, react.useState)(false);
			const keyboardOpen = (0, react.useRef)(false);
			(0, react.useEffect)(() => {
				const onKey = (event) => {
					if ((event.key === "s" || event.key === "S" || event.code === "KeyS") && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat && !event.isComposing) {
						event.preventDefault();
						keyboardOpen.current = true;
						setOpen((value) => !value);
					}
				};
				document.addEventListener("keydown", onKey);
				return () => document.removeEventListener("keydown", onKey);
			}, []);
			return (0, react.createElement)(react.Fragment, null, (0, react.createElement)("button", {
				type: "button",
				style: SEAT_STYLE,
				title: open ? "Hide the swarm panel (Alt+S)" : "Show the swarm panel (Alt+S)",
				"aria-label": "Swarm",
				"aria-expanded": open,
				"data-testid": "swarm-seat",
				onClick: () => {
					keyboardOpen.current = false;
					setOpen((value) => !value);
				}
			}, (0, react.createElement)(HiveGlyph, { size: 12 }), "Swarm"), open ? (0, react.createElement)(Panel, {
				sessionId,
				onClose: () => setOpen(false),
				initialFocus: keyboardOpen.current ? "tab" : "panel"
			}) : null);
		}
		function apply(ctx) {
			ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
				name: "conversation.session.header.utilities",
				id: "dsh-swarm.panel",
				order: 40,
				label: () => "Swarm"
			}, SwarmSeat));
		}
		/** Offline preview seam (harness + `scripts/preview.html`); unread by the GUI. */
		const __preview = {
			Panel,
			SwarmSeat
		};
		//#endregion
		exports.Panel = Panel;
		exports.SwarmSeat = SwarmSeat;
		exports.__preview = __preview;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
