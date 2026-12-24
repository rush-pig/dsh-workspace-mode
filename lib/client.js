window.__ModuleLoader__.load({
	id: "dsh-workspace-mode",
	factory: (require) => {
	/**
	 * dsh-workspace-mode browser half —— 设置 → 工作区模式（settings.section）
	 * 以及空白主会话的默认模式自动切换控制器。
	 *
	 * 本文件只是模块体：scripts/build-client.mjs 把它包进 window.__ModuleLoader__
	 * 的 load 包装，产物是单文件 lib/client.js。改完这里必须重新构建，宿主只服务
	 * 构建产物。
	 *
	 * 数据来源（同源、带 cookie）：
	 *   GET  /workspace-mode-api/state   → { ok, enabled, assignments, workspaces, presets, warnings }
	 *   POST /workspace-mode-api/assign  { workspaceId, presetId: string | null } → 同一份 state 文档
	 *
	 * 自动切换只处理「主视图 + 普通来源 + 空白」的会话；每个 sessionId 在本页只
	 * 判断并处理一次（之后用户手动切模式不会被拉回）。设置页保存某个工作区的
	 * 映射成功后，只让该工作区下的会话重新获得一次判断机会。
	 *
	 * 样式只用 --dsw-alias-* 主题变量；注入的 style 标签带 data-plugin-css 去重键，
	 * 不读取也不修改宿主自己的 DOM。
	 */
	var module = { exports: {} };
	var exports = module.exports;
	const React = require("react");
	const e = React.createElement;

	/* --------------------------------------------------------------- 常量 -- */

	const API_PREFIX = "/workspace-mode-api";
	const STATE_PATH = API_PREFIX + "/state";
	const ASSIGN_PATH = API_PREFIX + "/assign";
	const STYLE_KEY = "dsh-workspace-mode/settings";

	const IDLE_SAVE_STATUS = { phase: "idle", workspaceId: "", message: "" };
	const INITIAL_SNAPSHOT = {
		data: null,
		loading: false,
		error: "",
		saving: null,
		saveStatus: IDLE_SAVE_STATUS,
	};

	/* ------------------------------------------------------------- 小工具 -- */

	function messageOf(err) {
		if (err && typeof err.message === "string" && err.message.length > 0) return err.message;
		try {
			return String(err);
		} catch (_) {
			return "未知错误";
		}
	}

	function warn(message, err) {
		try {
			if (err === undefined) console.warn("[workspace-mode] " + message);
			else console.warn("[workspace-mode] " + message, err);
		} catch (_) {
			/* console 不可用时也不能让插件崩掉 */
		}
	}

	/** 吞掉 Promise 的拒绝：调用处全是后台任务，失败只进控制台。 */
	function fireAndForget(promise, label) {
		try {
			if (promise && typeof promise.catch === "function") {
				promise.catch((err) => { warn(label, err); });
			}
		} catch (err) {
			warn(label, err);
		}
	}

	function getService(ctx, name) {
		try {
			if (ctx && typeof ctx.get === "function") return ctx.get(name);
		} catch (err) {
			warn("reading service " + name + " failed", err);
		}
		return undefined;
	}

	/* --------------------------------------------------------------- 样式 -- */

	// 与 dsh-tool-disable 相同的做法：只注入一个带插件专属去重键的 <style>，
	// 规则全部挂在 .wm-* 类名上；不触碰宿主自己的元素或全局变量。
	const css = [
		".wm-root{display:flex;flex-direction:column;gap:12px;min-width:0;padding-bottom:12px;}",
		".wm-head{display:flex;flex-direction:column;gap:4px;min-width:0;}",
		".wm-title{font-size:16px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary);}",
		".wm-desc{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:760px;}",
		".wm-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;min-width:0;}",
		".wm-btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 12px;font-size:13px;cursor:pointer;font-family:inherit;}",
		".wm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}",
		".wm-btn:disabled{opacity:.5;cursor:default;}",
		".wm-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);}",
		".wm-ok{font-size:12px;color:var(--dsw-alias-state-success-primary);}",
		".wm-warn{font-size:12px;line-height:1.45;color:var(--dsw-alias-state-warning-primary,#b45309);}",
		".wm-error{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);}",
		".wm-warn-box{border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary));display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere;}",
		".wm-list{display:flex;flex-direction:column;gap:8px;min-width:0;}",
		".wm-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;min-width:0;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;}",
		".wm-row-set{border-color:var(--dsw-alias-state-business-primary);}",
		".wm-row-main{display:flex;flex-direction:column;gap:2px;flex:1 1 240px;min-width:0;}",
		".wm-row-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;}",
		".wm-row-path{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;}",
		".wm-field{display:flex;flex-direction:column;gap:4px;flex:0 1 240px;min-width:0;}",
		".wm-field-label{font-size:12px;color:var(--dsw-alias-label-secondary);}",
		".wm-select{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 10px;font-size:13px;outline:none;min-width:0;width:100%;box-sizing:border-box;cursor:pointer;font-family:inherit;}",
		".wm-select:focus{border-color:var(--dsw-alias-state-business-primary);}",
		".wm-select:disabled{opacity:.6;cursor:default;}",
		".wm-empty{font-size:13px;line-height:1.6;color:var(--dsw-alias-label-tertiary);padding:10px 2px;}",
		".wm-center{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;padding:18px 0;}",
	].join("\n");

	function injectStyle() {
		if (typeof document === "undefined" || document === null) return;
		try {
			const existing = document.querySelector('style[data-plugin-css="' + STYLE_KEY + '"]');
			if (existing !== null && existing !== undefined) {
				existing.textContent = css;
				return;
			}
			const styleTag = document.createElement("style");
			styleTag.setAttribute("data-plugin-css", STYLE_KEY);
			styleTag.textContent = css;
			const host = document.head || document.documentElement;
			if (host) host.appendChild(styleTag);
		} catch (err) {
			warn("injecting styles failed", err);
		}
	}

	injectStyle();

	/* ----------------------------------------------------------- 共享 store -- */

	/**
	 * 极简可订阅快照：getSnapshot 返回同一个不可变对象，set 时换成新对象并通知。
	 * 面板与控制器共用这一份（模块级）状态；不依赖任何宿主内部 store 包。
	 */
	function createStore(initial) {
		let snapshot = initial;
		const listeners = new Set();
		return {
			getSnapshot() {
				return snapshot;
			},
			subscribe(listener) {
				if (typeof listener !== "function") return () => {};
				listeners.add(listener);
				return () => { listeners.delete(listener); };
			},
			set(patch) {
				snapshot = Object.assign({}, snapshot, patch);
				for (const listener of Array.from(listeners)) {
					try {
						listener();
					} catch (err) {
						warn("a store listener failed", err);
					}
				}
			},
		};
	}

	const workspaceModeStore = createStore(INITIAL_SNAPSHOT);

	/* ------------------------------------------------------- state 归一化 -- */

	/**
	 * 把 Host 的 state 文档摊平成界面只读的结构。任何缺字段、错类型都落成空值，
	 * 渲染期不会因为半个响应而抛错。assignments 用无原型对象，避免 __proto__ 键。
	 */
	function normalizeState(raw) {
		const source = raw && typeof raw === "object" ? raw : {};
		const assignments = Object.create(null);
		if (source.assignments && typeof source.assignments === "object" && !Array.isArray(source.assignments)) {
			for (const key of Object.keys(source.assignments)) {
				const value = source.assignments[key];
				if (key.length > 0 && typeof value === "string" && value.length > 0) assignments[key] = value;
			}
		}
		const workspaces = [];
		if (Array.isArray(source.workspaces)) {
			const seen = new Set();
			for (const item of source.workspaces) {
				if (!item || typeof item !== "object") continue;
				const workspaceId = typeof item.workspaceId === "string" ? item.workspaceId : "";
				if (workspaceId.length === 0 || seen.has(workspaceId)) continue;
				seen.add(workspaceId);
				workspaces.push({
					workspaceId,
					title: typeof item.title === "string" ? item.title : "",
					path: typeof item.path === "string" ? item.path : "",
				});
			}
		}
		const presets = [];
		if (Array.isArray(source.presets)) {
			const seen = new Set();
			for (const item of source.presets) {
				if (!item || typeof item !== "object") continue;
				const id = typeof item.id === "string" ? item.id : "";
				if (id.length === 0 || seen.has(id)) continue;
				seen.add(id);
				const preset = {
					id,
					name: typeof item.name === "string" ? item.name : "",
					description: typeof item.description === "string" ? item.description : "",
					isDefault: item.isDefault === true,
				};
				// broken 存在即视为损坏（哪怕文本为空）；保留它，界面会给出警告且不提供选择。
				if (item.broken !== undefined && item.broken !== null) {
					preset.broken = typeof item.broken === "string" && item.broken.length > 0 ? item.broken : "该模式当前不可用";
				}
				presets.push(preset);
			}
		}
		const warnings = [];
		if (Array.isArray(source.warnings)) {
			for (const text of source.warnings) {
				if (typeof text === "string" && text.length > 0) warnings.push(text);
			}
		}
		return {
			// 自动切换要求 enabled === true；缺失或非布尔值按停用处理。
			enabled: source.enabled === true,
			assignments,
			workspaces,
			presets,
			warnings,
		};
	}

	/** 是否是一份可用的 state 文档（而不是错误响应 / 半截 JSON）。 */
	function isStateDocument(value) {
		return value !== null && typeof value === "object"
			&& value.ok !== false
			&& value.assignments !== null && typeof value.assignments === "object" && !Array.isArray(value.assignments)
			&& Array.isArray(value.workspaces)
			&& Array.isArray(value.presets);
	}

	function errorText(data, fallback) {
		try {
			if (data && typeof data === "object") {
				const error = data.error;
				if (typeof error === "string" && error.length > 0) return error;
				if (error && typeof error === "object" && typeof error.message === "string" && error.message.length > 0) return error.message;
				if (typeof data.message === "string" && data.message.length > 0) return data.message;
			}
		} catch (_) { /* 不是可读的错误结构 */ }
		return fallback;
	}

	/* ----------------------------------------------------------------- API -- */

	/**
	 * 同源 JSON 请求。永远 resolve（失败变成 { ok:false, error, status }），
	 * 网络错误、非 JSON 响应、非 2xx 都只产生一条可显示的消息。
	 */
	async function requestJson(path, method, body) {
		let response;
		try {
			const init = { method, credentials: "same-origin", headers: { accept: "application/json" } };
			if (method !== "GET") {
				init.headers["content-type"] = "application/json";
				init.body = JSON.stringify(body === undefined ? {} : body);
			}
			response = await fetch(path, init);
		} catch (err) {
			return { ok: false, error: "网络请求失败：" + messageOf(err), status: 0 };
		}
		let text = "";
		try {
			text = await response.text();
		} catch (err) {
			text = "";
		}
		let data = null;
		if (typeof text === "string" && text.length > 0) {
			try {
				data = JSON.parse(text);
			} catch (err) {
				data = null;
			}
		}
		if (response.ok !== true) {
			return { ok: false, error: errorText(data, "HTTP " + response.status), status: response.status };
		}
		if (data === null || typeof data !== "object") return { ok: false, error: "响应不是合法 JSON", status: response.status };
		if (data.ok === false) return { ok: false, error: errorText(data, "请求失败"), status: response.status };
		return data;
	}

	let fetchInFlight = null;
	let fetchSeq = 0;

	/**
	 * GET state 并写入 store。不强制时并发调用共用同一个请求；force 为 true
	 * 时一定发起新请求，并让更早的在途响应失效（序号守卫）。永不 reject。
	 * 失败时保留上次成功的数据（若有），只更新 error 字段。
	 */
	function fetchState(force) {
		if (force !== true && fetchInFlight !== null) return fetchInFlight;
		const seq = ++fetchSeq;
		workspaceModeStore.set({ loading: true, error: "" });
		const run = (async () => {
			let raw;
			try {
				raw = await requestJson(STATE_PATH, "GET");
			} catch (err) {
				raw = { ok: false, error: "加载工作区模式失败：" + messageOf(err) };
			}
			if (seq !== fetchSeq) return; // 已被更新的请求（或一次保存）取代
			try {
				if (isStateDocument(raw)) {
					workspaceModeStore.set({ data: normalizeState(raw), loading: false, error: "" });
				} else {
					workspaceModeStore.set({ loading: false, error: errorText(raw, "加载工作区模式失败") });
				}
			} catch (err) {
				if (seq !== fetchSeq) return;
				workspaceModeStore.set({ loading: false, error: "响应结构不可识别：" + messageOf(err) });
			}
		})();
		let tracked = null;
		tracked = run.then(
			() => { if (fetchInFlight === tracked) fetchInFlight = null; },
			(err) => { if (fetchInFlight === tracked) fetchInFlight = null; warn("loading workspace mode state failed", err); },
		);
		fetchInFlight = tracked;
		return tracked;
	}

	/**
	 * POST /assign。成功后用返回的 state 覆盖 store，再让运行时只清除该工作区
	 * 的 handled 标记并 reconcile。同一时刻只允许一次保存（保存期间下拉框禁用）。
	 * 永不 reject；保存状态保存在 store 里，面板卸载/重挂不丢。
	 */
	async function saveAssignment(workspaceId, presetId) {
		if (typeof workspaceId !== "string" || workspaceId.length === 0) return;
		if (workspaceModeStore.getSnapshot().saving !== null) return;
		const normalizedPresetId = presetId === null || presetId === undefined ? null : String(presetId);
		workspaceModeStore.set({
			saving: { workspaceId, presetId: normalizedPresetId },
			saveStatus: { phase: "saving", workspaceId, message: "" },
		});
		let raw = null;
		try {
			raw = await requestJson(ASSIGN_PATH, "POST", { workspaceId, presetId: normalizedPresetId });
		} catch (err) {
			raw = { ok: false, error: messageOf(err) };
		}
		try {
			if (!isStateDocument(raw)) {
				const message = errorText(raw, "保存失败：响应格式异常");
				workspaceModeStore.set({ saving: null, saveStatus: { phase: "error", workspaceId, message } });
				return;
			}
			// 这份 state 比任何更早发出的 GET 都新：让那些在途响应失效，避免它们
			// 晚到后把刚保存的映射覆盖回旧值。
			fetchSeq += 1;
			fetchInFlight = null;
			workspaceModeStore.set({
				data: normalizeState(raw),
				loading: false,
				error: "",
				saving: null,
				saveStatus: raw.persisted === false
					? { phase: "warn", workspaceId, message: "仅当前运行生效，未能写入配置；重启后会丢失。" }
					: { phase: "saved", workspaceId, message: "" },
			});
		} catch (err) {
			warn("handling the assignment save response failed", err);
			try {
				workspaceModeStore.set({
					saving: null,
					saveStatus: { phase: "error", workspaceId, message: "保存结果无法识别：" + messageOf(err) },
				});
			} catch (_) { /* 最后的兜底：不再抛 */ }
			return;
		}
		try {
			notifyAssignmentsChanged(workspaceId);
		} catch (err) {
			warn("notifying the assignment change failed", err);
		}
	}

	/* --------------------------------------------------------- 自动切换控制器 -- */

	let activeRuntime = null;

	function isOrdinaryOrigin(origin) {
		return origin === undefined || origin === null || origin === "";
	}

	/**
	 * 请求 Host 把一个空白会话切到某个 preset。成功返回可能是 { ok, value }，
	 * 失败是 { ok:false, error:{ message } }；两种都只记录，不抛出。
	 */
	async function selectPreset(ctx, sessionId, desired) {
		let namespace = null;
		try {
			const remote = getService(ctx, "remote");
			namespace = remote && remote.agentPresets ? remote.agentPresets : null;
		} catch (err) {
			warn("reading remote.agentPresets failed", err);
			return null;
		}
		if (namespace === null || typeof namespace.select !== "function") {
			warn("remote.agentPresets.select is unavailable; cannot apply preset \"" + desired + "\" to session " + sessionId);
			return null;
		}
		let result;
		try {
			result = await namespace.select(sessionId, desired);
		} catch (err) {
			warn("applying preset \"" + desired + "\" to session " + sessionId + " failed", err);
			return null;
		}
		try {
			if (result && typeof result === "object" && result.ok === false) {
				const message = result.error && typeof result.error === "object" && typeof result.error.message === "string"
					? result.error.message
					: (typeof result.error === "string" ? result.error : "未知错误");
				warn("Host refused preset \"" + desired + "\" for session " + sessionId + ": " + message);
				return null;
			}
			if (result && typeof result === "object" && result.ok === true
				&& (typeof result.value !== "string" || result.value === desired)) return desired;
			// 极少数旧返回可能不带 ok；只把未明确拒绝且返回 id 一致的结果当作成功。
			if (typeof result === "string" && result === desired) return result;
			warn("unexpected preset selection result for session " + sessionId);
		} catch (err) {
			warn("inspecting the preset selection result failed", err);
		}
		return null;
	}

	/**
	 * 一个插件的自动切换运行时。每个 sessionId 在本页最多处理一次（handled）；
	 * 正在 select 的 (sessionId, desired) 记在 pending 里防重复并发。所有监听
	 * 都在 start() 中建立、stop() 中拆除。
	 */
	function createRuntime(ctx) {
		let started = false;
		let disposed = false;
		let stopSessions = null;
		let stopWorkspaces = null;
		let stopReset = null;
		const handled = new Map(); // sessionId → 处理时所在 workspaceId
		// sessionId → 由本插件自动套上（或初次观察时已经等于映射）的模式。
		// 用户在设置页更换某工作区的模式时，只允许把这种旧映射替换成新映射，
		// 不会覆盖用户手动选的另一种模式。
		const autoApplied = new Map();
		// 用户在页面上手动改过的会话（包括改回 Host 默认模式）：本页生命周期内
		// 不再被任何自动映射覆盖。刷新页面后此内存记录清空。
		const manual = new Set();
		// 已经亲眼看到投影等于 autoApplied 的会话；之后投影再变才能断定是手动改动，
		// 避免 select 刚返回、投影尚未到达时误判。
		const confirmedAuto = new Set();
		const pending = new Set(); // JSON.stringify([sessionId, desired])
		const pendingBySession = new Map(); // sessionId → pending key

		function safeReconcile() {
			try {
				reconcile();
			} catch (err) {
				warn("reconcile failed", err);
			}
		}

		async function runSelection(sessionId, desired, key) {
			try {
				const committed = await selectPreset(ctx, sessionId, desired);
				if (committed !== null && !disposed) {
					autoApplied.set(sessionId, committed);
					confirmedAuto.delete(sessionId);
				}
			} catch (err) {
				warn("preset selection task failed for session " + sessionId, err);
			} finally {
				pending.delete(key);
				if (pendingBySession.get(sessionId) === key) pendingBySession.delete(sessionId);
				// 若 select 进行期间 handled 被清掉（设置页保存了新映射），等它落地后
				// 用最新投影再判断一次；否则 handled 还在，立刻返回。
				if (!disposed) safeReconcile();
			}
		}

		function reconcile() {
			if (disposed || !started) return;
			const snap = workspaceModeStore.getSnapshot();
			const data = snap.data;
			if (data === null) return; // state 尚未加载完成：不判断
			if (data.enabled !== true) return;

			const sessions = getService(ctx, "sessions");
			const workspaces = getService(ctx, "workspaces");
			if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== "function") return;
			if (!workspaces || !workspaces.list || typeof workspaces.list.getSnapshot !== "function") return;
			let sessionList;
			let workspaceSnapshot;
			try {
				sessionList = sessions.list.getSnapshot();
			} catch (err) {
				warn("reading the sessions snapshot failed", err);
				return;
			}
			try {
				workspaceSnapshot = workspaces.list.getSnapshot();
			} catch (err) {
				warn("reading the workspaces snapshot failed", err);
				return;
			}
			const byId = sessionList && sessionList.byId && typeof sessionList.byId === "object" ? sessionList.byId : null;
			if (byId === null) return;

			// 主视图里的普通空白会话。origin 为 subagent / side / rewind 等一律忽略。
			let session = null;
			for (const candidate of Object.values(byId)) {
				if (!candidate || candidate.blank !== true) continue;
				if (!isOrdinaryOrigin(candidate.origin)) continue;
				if (((candidate.retainedBy && candidate.retainedBy.mainView) || 0) <= 0) continue;
				session = candidate;
				break;
			}
			if (session === null) return;
			const sessionId = typeof session.id === "string" ? session.id : "";
			if (sessionId.length === 0) return;
			const projection = session.projectionValues;
			const current = projection && typeof projection.agentPreset === "string" ? projection.agentPreset : "";
			if (handled.has(sessionId)) {
				// 已处理过的会话如果模式变了，只可能是用户（或内置流程）手动改的；
				// 我们的 select 在途时投影也会变，所以 pending 期间不做判断。
				const applied = autoApplied.get(sessionId);
				if (!pendingBySession.has(sessionId) && applied !== undefined) {
					if (current === applied) {
						confirmedAuto.add(sessionId);
					} else if (confirmedAuto.has(sessionId)) {
						autoApplied.delete(sessionId);
						confirmedAuto.delete(sessionId);
						manual.add(sessionId);
					}
				}
				return;
			}

			const items = workspaceSnapshot && Array.isArray(workspaceSnapshot.items) ? workspaceSnapshot.items : [];
			let workspace = null;
			for (const item of items) {
				if (!item || !Array.isArray(item.sessionIds)) continue;
				if (item.sessionIds.indexOf(sessionId) !== -1) {
					workspace = item;
					break;
				}
			}
			if (workspace === null) return;
			const workspaceId = typeof workspace.workspaceId === "string" ? workspace.workspaceId : "";
			if (workspaceId.length === 0) return;

			const desired = data.assignments[workspaceId];
			if (typeof desired !== "string" || desired.length === 0) return;
			const preset = data.presets.find((item) => item && item.id === desired);
			if (preset === undefined || preset.broken !== undefined) return;

			// 同一个会话还有 select 在途（设置页刚清过 handled）：等它落地后再判断。
			if (pendingBySession.has(sessionId)) return;

			const defaultPreset = data.presets.find((item) => item && item.isDefault === true);
			const hostDefault = defaultPreset !== undefined && typeof defaultPreset.id === "string" && defaultPreset.id.length > 0
				? defaultPreset.id
				: undefined;

			// 从这里开始，无论成功、被拒还是跳过，这个会话本页都不再自动处理，
			// 这样用户之后手动切换模式不会被拉回映射。
			handled.set(sessionId, workspaceId);
			// 用户在本页手动换过模式（即使换回了默认模式）：尊重选择，也不因
			// 为新映射恰好等于当前模式就丢掉这条手动记录。
			if (manual.has(sessionId)) {
				autoApplied.delete(sessionId);
				confirmedAuto.delete(sessionId);
				return;
			}
			if (current === desired) {
				// 以后改映射时，这类会话可以跟着换到新映射。
				autoApplied.set(sessionId, desired);
				confirmedAuto.add(sessionId);
				return;
			}
			const followsOldMapping = autoApplied.get(sessionId) === current;
			// 非空、非默认、也不是本插件之前套上的旧映射：视为用户/显式流程
			// （Creator 等）的选择，保留并标记 handled。hostDefault 未知时同样保守。
			if (current !== "" && current !== hostDefault && !followsOldMapping) {
				manual.add(sessionId);
				autoApplied.delete(sessionId);
				confirmedAuto.delete(sessionId);
				return;
			}

			const key = JSON.stringify([sessionId, desired]);
			if (pending.has(key)) return;
			pending.add(key);
			pendingBySession.set(sessionId, key);
			fireAndForget(runSelection(sessionId, desired, key), "preset selection for session " + sessionId);
		}

		async function refresh(force) {
			try {
				await fetchState(force === true);
			} catch (err) {
				warn("loading workspace mode state failed", err);
			}
			if (disposed) return;
			safeReconcile();
		}

		function start() {
			if (started) return;
			started = true;
			disposed = false;

			const sessions = getService(ctx, "sessions");
			if (sessions && sessions.list && typeof sessions.list.subscribe === "function") {
				try {
					stopSessions = sessions.list.subscribe(safeReconcile);
				} catch (err) {
					warn("subscribing to sessions.list failed", err);
				}
			} else {
				warn("sessions.list is unavailable; automatic mode switching is limited");
			}
			const workspaces = getService(ctx, "workspaces");
			if (workspaces && workspaces.list && typeof workspaces.list.subscribe === "function") {
				try {
					stopWorkspaces = workspaces.list.subscribe(safeReconcile);
				} catch (err) {
					warn("subscribing to workspaces.list failed", err);
				}
			} else {
				warn("workspaces.list is unavailable; automatic mode switching is limited");
			}
			try {
				if (typeof ctx.on === "function") {
					// 连接恢复只重新 GET state 并 reconcile；不清 handled。
					stopReset = ctx.on("connection/reset", () => {
						fireAndForget(refresh(true), "reloading state after connection reset");
					});
				}
			} catch (err) {
				warn("subscribing to connection/reset failed", err);
			}
			fireAndForget(refresh(), "initial workspace mode state load");
		}

		function stop() {
			if (!started) return;
			started = false;
			disposed = true;
			try {
				if (typeof stopSessions === "function") stopSessions();
			} catch (err) {
				warn("unsubscribing from sessions.list failed", err);
			}
			try {
				if (typeof stopWorkspaces === "function") stopWorkspaces();
			} catch (err) {
				warn("unsubscribing from workspaces.list failed", err);
			}
			try {
				if (typeof stopReset === "function") stopReset();
			} catch (err) {
				warn("unsubscribing from connection/reset failed", err);
			}
			stopSessions = null;
			stopWorkspaces = null;
			stopReset = null;
			pending.clear();
			pendingBySession.clear();
			handled.clear();
			autoApplied.clear();
			manual.clear();
			confirmedAuto.clear();
		}

		/**
		 * 设置页保存成功后调用：只清除当前属于该工作区的会话的 handled 标记，
		 * 其他工作区的会话不动，然后重新 reconcile。
		 */
		function notifyAssignmentsChanged(workspaceId) {
			if (disposed) return;
			if (typeof workspaceId !== "string" || workspaceId.length === 0) return;
			const workspaces = getService(ctx, "workspaces");
			let snapshot = null;
			try {
				snapshot = workspaces && workspaces.list && typeof workspaces.list.getSnapshot === "function"
					? workspaces.list.getSnapshot()
					: null;
			} catch (err) {
				warn("reading the workspaces snapshot failed", err);
			}
			const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
			const workspace = items.find((item) => item && item.workspaceId === workspaceId) || null;
			const sessionIds = workspace && Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [];
			for (const id of sessionIds) handled.delete(id);
			safeReconcile();
		}

		return {
			start,
			stop,
			refresh,
			reconcile: safeReconcile,
			notifyAssignmentsChanged,
		};
	}

	/** 保存成功后调用：让当前运行时只清该工作区的 handled 并重新 reconcile。 */
	function notifyAssignmentsChanged(workspaceId) {
		const runtime = activeRuntime;
		if (runtime === null || runtime === undefined) return;
		try {
			runtime.notifyAssignmentsChanged(workspaceId);
		} catch (err) {
			warn("notifying the assignment change failed", err);
		}
	}

	/** 面板挂载 / 点击刷新：走控制器的 refresh（GET state 后 reconcile，不清 handled）。 */
	function refreshWorkspaceModeState(force) {
		const forced = force === true;
		const runtime = activeRuntime;
		try {
			if (runtime !== null && runtime !== undefined) {
				fireAndForget(runtime.refresh(forced), "refreshing workspace mode state");
				return;
			}
			fireAndForget(fetchState(forced), "refreshing workspace mode state");
		} catch (err) {
			warn("refreshing workspace mode state failed", err);
		}
	}

	/* --------------------------------------------------------------- 面板 -- */

	/** 订阅模块级 store 的 React hook；卸载时退订，旧回调不再 setState。 */
	function useStoreSnapshot(store) {
		const [snapshot, setSnapshot] = React.useState(() => store.getSnapshot());
		React.useEffect(() => {
			let active = true;
			const update = () => {
				if (active) setSnapshot(store.getSnapshot());
			};
			const unsubscribe = store.subscribe(update);
			setSnapshot(store.getSnapshot());
			return () => {
				active = false;
				try {
					unsubscribe();
				} catch (_) { /* 已经退订 */ }
			};
		}, [store]);
		return snapshot;
	}

	function workspaceLabel(workspace) {
		if (typeof workspace.title === "string" && workspace.title.length > 0) return workspace.title;
		if (typeof workspace.path === "string" && workspace.path.length > 0) return workspace.path;
		return workspace.workspaceId;
	}

	// DSH 内置预设的声明不带 name（只发布 id），界面文案由宿主按语言呈现。
	// 这里只做同一套映射，避免下拉框直接显示 standard / chat 这样的内部 id；
	// 自定义预设或自带 name 的声明保留自己的名字。
	const BUILTIN_PRESET_NAMES = {
		standard: "标准模式",
		chat: "聊天模式",
		ptc: "PTC 模式",
		minimal: "极简模式",
		cordis: "创造模式",
	};

	function presetLabel(preset) {
		if (preset === null || preset === undefined) return "";
		if (typeof preset.name === "string" && preset.name.length > 0 && preset.name !== preset.id) return preset.name;
		if (typeof preset.id === "string" && Object.prototype.hasOwnProperty.call(BUILTIN_PRESET_NAMES, preset.id)) {
			return BUILTIN_PRESET_NAMES[preset.id];
		}
		return typeof preset.name === "string" && preset.name.length > 0 ? preset.name : preset.id;
	}

	/** Host warnings + 损坏预设 + 指向不存在/损坏预设的映射，去重后逐行显示。 */
	function collectWarnings(data) {
		const lines = [];
		const seen = new Set();
		const add = (text) => {
			if (typeof text === "string" && text.length > 0 && !seen.has(text)) {
				seen.add(text);
				lines.push(text);
			}
		};
		for (const text of data.warnings) add(text);
		for (const preset of data.presets) {
			if (preset.broken !== undefined) add("模式「" + presetLabel(preset) + "」不可用：" + preset.broken);
		}
		for (const workspace of data.workspaces) {
			const assigned = data.assignments[workspace.workspaceId];
			if (typeof assigned !== "string" || assigned.length === 0) continue;
			const preset = data.presets.find((item) => item.id === assigned);
			const label = workspaceLabel(workspace);
			if (preset === undefined) {
				add("工作区「" + label + "」指定的模式 " + assigned + " 不存在，已忽略。");
			} else if (preset.broken !== undefined) {
				add("工作区「" + label + "」指定的模式「" + presetLabel(preset) + "」当前不可用：" + preset.broken);
			}
		}
		return lines;
	}

	function renderSaveStatus(status) {
		if (!status || status.phase === "idle" || status.phase === undefined) return null;
		if (status.phase === "saving") return e("span", { className: "wm-hint", role: "status" }, "保存中…");
		if (status.phase === "saved") return e("span", { className: "wm-ok", role: "status" }, "已保存");
		if (status.phase === "warn") {
			return e("span", { className: "wm-warn", role: "alert" }, status.message || "仅当前运行生效，重启后会丢失。");
		}
		if (status.phase === "error") {
			return e("span", { className: "wm-error", role: "alert" }, "保存失败：" + (status.message || "未知错误"));
		}
		return null;
	}

	function renderWorkspaceRow(workspace, data, healthyPresets, saving, saveStatus, defaultName) {
		const assigned = data.assignments[workspace.workspaceId];
		const assignedId = typeof assigned === "string" ? assigned : "";
		const assignedPreset = assignedId.length > 0 ? data.presets.find((preset) => preset.id === assignedId) : undefined;
		const assignedBroken = assignedId.length > 0 && (assignedPreset === undefined || assignedPreset.broken !== undefined);
		const pendingForRow = saving !== null && saving.workspaceId === workspace.workspaceId;
		const value = pendingForRow
			? (saving.presetId === null || saving.presetId === undefined ? "" : String(saving.presetId))
			: assignedId;
		const label = workspaceLabel(workspace);
		const rowStatus = saveStatus && saveStatus.workspaceId === workspace.workspaceId ? renderSaveStatus(saveStatus) : null;

		const followLabel = defaultName.length > 0 ? "跟随默认模式（" + defaultName + "）" : "跟随默认模式";
		const options = [e("option", { key: "follow-default", value: "" }, followLabel)];
		if (assignedBroken) {
			// 当前配置指向损坏/不存在的 preset：保留一个不可选的占位项，下拉框
			// 显示真实配置而不是默默变成「跟随默认模式」，警告里另有说明。
			options.push(e("option", { key: "broken-" + assignedId, value: assignedId, disabled: true },
				"不可用：" + (assignedPreset !== undefined ? presetLabel(assignedPreset) : assignedId)));
		}
		for (const preset of healthyPresets) {
			if (assignedBroken && preset.id === assignedId) continue;
			options.push(e("option", { key: "preset-" + preset.id, value: preset.id }, presetLabel(preset)));
		}

		return e("div", { className: assignedId.length > 0 ? "wm-row wm-row-set" : "wm-row", key: workspace.workspaceId },
			e("div", { className: "wm-row-main" },
				e("div", { className: "wm-row-title" }, label),
				workspace.path.length > 0 ? e("div", { className: "wm-row-path", title: workspace.path }, workspace.path) : null),
			e("label", { className: "wm-field" },
				e("span", { className: "wm-field-label" }, "模式"),
				e("select", {
					className: "wm-select",
					value,
					disabled: saving !== null,
					onChange: (event) => {
						const nextValue = event && event.target && typeof event.target.value === "string" ? event.target.value : "";
						const presetId = nextValue === "" ? null : nextValue;
						void saveAssignment(workspace.workspaceId, presetId);
					},
					"aria-label": "工作区「" + label + "」的默认模式",
				}, options),
				rowStatus));
	}

	function WorkspaceModePanel() {
		const snapshot = useStoreSnapshot(workspaceModeStore);
		const data = snapshot.data;
		const saving = snapshot.saving === undefined ? null : snapshot.saving;
		const saveStatus = snapshot.saveStatus || IDLE_SAVE_STATUS;

		// 每次面板挂载都拉一次最新 state（并发 GET 会自动合并），再 reconcile。
		React.useEffect(() => {
			refreshWorkspaceModeState(false);
		}, []);

		const header = e("div", { className: "wm-head", key: "header" },
			e("div", { className: "wm-title" }, "工作区模式"),
			e("div", { className: "wm-desc" },
				"为每个工作区指定默认 Agent 模式：该工作区里尚未开始的空白会话会自动切换。已有内容的会话不会改写；在本页手动切换模式后，以你的选择为准。"));

		if (data === null) {
			if (typeof snapshot.error === "string" && snapshot.error.length > 0) {
				return e("div", { className: "wm-root" },
					header,
					e("div", { className: "wm-empty wm-center" },
						e("div", { className: "wm-error", role: "alert" }, "加载失败：" + snapshot.error),
						e("button", {
							className: "wm-btn",
							type: "button",
							disabled: snapshot.loading,
							onClick: () => { refreshWorkspaceModeState(true); },
						}, snapshot.loading ? "刷新中…" : "重试")));
			}
			return e("div", { className: "wm-root" }, header,
				e("div", { className: "wm-empty wm-center" }, "加载中…"));
		}

		const healthyPresets = data.presets.filter((preset) => preset.broken === undefined);
		const defaultPreset = data.presets.find((preset) => preset.isDefault === true);
		const defaultName = defaultPreset !== undefined ? presetLabel(defaultPreset) : "";
		const assignedCount = data.workspaces.filter((workspace) => {
			const assigned = data.assignments[workspace.workspaceId];
			return typeof assigned === "string" && assigned.length > 0;
		}).length;
		const warnings = collectWarnings(data);
		const savingInFlight = saving !== null;
		const children = [];

		children.push(header);
		children.push(e("div", { className: "wm-bar", key: "bar" },
			e("button", {
				className: "wm-btn",
				type: "button",
				disabled: snapshot.loading || savingInFlight,
				onClick: () => { refreshWorkspaceModeState(true); },
			}, snapshot.loading ? "刷新中…" : "刷新"),
			e("span", { className: "wm-hint" },
				"共 " + data.workspaces.length + " 个工作区 · 已设置 " + assignedCount + " 个 · " + healthyPresets.length + " 个可用模式")));

		if (typeof snapshot.error === "string" && snapshot.error.length > 0) {
			children.push(e("div", { className: "wm-error", role: "alert", key: "load-error" },
				"刷新失败：" + snapshot.error + "（当前显示上次加载的数据）"));
		}
		if (data.enabled !== true) {
			children.push(e("div", { className: "wm-warn-box", role: "status", key: "disabled" },
				"自动切换当前已停用（Host 配置 enabled 为 false）。仍可保存各工作区的默认模式，启用后生效。"));
		}
		if (warnings.length > 0) {
			children.push(e("div", { className: "wm-warn-box", role: "status", key: "warnings" },
				warnings.map((text, index) => e("div", { key: "warning-" + index }, text))));
		}
		if (healthyPresets.length === 0) {
			children.push(e("div", { className: "wm-hint", key: "no-presets" },
				"当前没有可用的 Agent 模式；所有工作区只能跟随默认模式。"));
		}
		if (data.workspaces.length === 0) {
			children.push(e("div", { className: "wm-empty", key: "empty" },
				"还没有工作区。创建或打开工作区后，可在这里为它设置默认模式。"));
		} else {
			children.push(e("div", { className: "wm-list", key: "list" },
				data.workspaces.map((workspace) => renderWorkspaceRow(
					workspace, data, healthyPresets, saving, saveStatus, defaultName))));
		}

		return e("div", { className: "wm-root" }, children);
	}

	/* --------------------------------------------- 新会话创建入口的映射注入 -- */

	// 同一个 Symbol 供 HMR/重载后的新实例识别并接管旧包装。
	const CREATION_HOOKS_KEY = Symbol.for("dsh-workspace-mode.creation-hooks");
	const CREATION_METHODS = ["startSession", "openWorkspace", "connectWorkspace"];

	/** 当前界面是否明确指定了模式（Creator 流程等）。 */
	function hasExplicitPreset(options) {
		return options !== null && typeof options === "object"
			&& Object.prototype.hasOwnProperty.call(options, "agentPreset")
			&& typeof options.agentPreset === "string" && options.agentPreset.length > 0;
	}

	/** 当前可用的工作区映射；禁用、缺失或损坏的映射返回 null。 */
	function mappedPresetFor(workspaceId) {
		if (typeof workspaceId !== "string" || workspaceId.length === 0) return null;
		const data = workspaceModeStore.getSnapshot().data;
		if (data === null || data.enabled !== true) return null;
		const desired = data.assignments[workspaceId];
		if (typeof desired !== "string" || desired.length === 0) return null;
		const preset = data.presets.find((item) => item && item.id === desired);
		if (preset === undefined || preset.broken !== undefined) return null;
		return desired;
	}

	/** 没有显式工作区时，按主视图会话所属工作区推断默认目标。 */
	function mainWorkspaceId(ctx) {
		const sessions = getService(ctx, "sessions");
		const workspaces = getService(ctx, "workspaces");
		if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== "function") return undefined;
		if (!workspaces || !workspaces.list || typeof workspaces.list.getSnapshot !== "function") return undefined;
		const sessionList = sessions.list.getSnapshot();
		const workspaceSnapshot = workspaces.list.getSnapshot();
		const byId = sessionList && sessionList.byId && typeof sessionList.byId === "object" ? sessionList.byId : null;
		if (byId === null) return undefined;
		const main = Object.values(byId).find((candidate) =>
			candidate && ((candidate.retainedBy && candidate.retainedBy.mainView) || 0) > 0);
		if (main === undefined) return undefined;
		const items = workspaceSnapshot && Array.isArray(workspaceSnapshot.items) ? workspaceSnapshot.items : [];
		const workspace = items.find((item) => item && Array.isArray(item.sessionIds) && item.sessionIds.indexOf(main.id) !== -1);
		return workspace && typeof workspace.workspaceId === "string" ? workspace.workspaceId : undefined;
	}

	/**
	 * 在 DSH 自己的新会话入口直接带上工作区映射：
	 * - 新建/重开工作区空会话时，会话从一开始就以映射模式创建（不会先显示默认模式）；
	 * - 即使 DSH 复用了旧空白会话，也会按请求的 preset 重新组合，不再被旧模式卡住；
	 * - 调用方显式给了 agentPreset（例如 Creator 流程）时不覆盖；
	 * - 返回还原函数，插件卸载或 HMR 时恢复原方法。
	 */
	function installCreationHooks(ctx) {
		const service = getService(ctx, "uiWorkspace");
		if (service === null || service === undefined) return () => {};
		let existing = null;
		try {
			existing = service[CREATION_HOOKS_KEY] || null;
		} catch (err) {
			warn("reading existing creation hooks failed", err);
		}
		if (existing && typeof existing.restore === "function") {
			try { existing.restore(); } catch (err) { warn("restoring previous creation hooks failed", err); }
		}
		const originals = {};
		const descriptors = {};
		for (const name of CREATION_METHODS) {
			try {
				originals[name] = service[name];
				descriptors[name] = Object.getOwnPropertyDescriptor(service, name);
			} catch (err) {
				warn("reading uiWorkspace." + name + " failed", err);
			}
		}
		if (typeof originals.startSession !== "function") return () => {};

		const wrapped = {
			startSession(workspaceId, options) {
				try {
					if (!hasExplicitPreset(options)) {
						const target = typeof workspaceId === "string" && workspaceId.length > 0
							? workspaceId
							: mainWorkspaceId(ctx);
						const mapped = mappedPresetFor(target);
						if (mapped !== null) {
							return originals.startSession.call(this, target, { ...(options || {}), agentPreset: mapped });
						}
					}
				} catch (err) {
					warn("injecting workspace mode into startSession failed", err);
				}
				return originals.startSession.apply(this, arguments);
			},
			openWorkspace(workspaceId, beforeOpen, options) {
				try {
					if (!hasExplicitPreset(options)) {
						const mapped = mappedPresetFor(workspaceId);
						if (mapped !== null) {
							return originals.openWorkspace.call(this, workspaceId, beforeOpen, { ...(options || {}), agentPreset: mapped });
						}
					}
				} catch (err) {
					warn("injecting workspace mode into openWorkspace failed", err);
				}
				return originals.openWorkspace.apply(this, arguments);
			},
			connectWorkspace(workspaceId, options) {
				try {
					if (!hasExplicitPreset(options)) {
						const mapped = mappedPresetFor(workspaceId);
						if (mapped !== null) {
							return originals.connectWorkspace.call(this, workspaceId, { ...(options || {}), agentPreset: mapped });
						}
					}
				} catch (err) {
					warn("injecting workspace mode into connectWorkspace failed", err);
				}
				return originals.connectWorkspace.apply(this, arguments);
			},
		};

		const installed = [];
		const hooks = { restore() {} };
		try {
			for (const name of CREATION_METHODS) {
				if (typeof originals[name] !== "function") continue;
				service[name] = wrapped[name];
				installed.push(name);
			}
			hooks.restore = () => {
				for (const name of installed.splice(0)) {
					try {
						const descriptor = descriptors[name];
						if (descriptor !== undefined) Object.defineProperty(service, name, descriptor);
						else delete service[name];
					} catch (err) {
						warn("restoring uiWorkspace." + name + " failed", err);
					}
				}
				try {
					if (service[CREATION_HOOKS_KEY] === hooks) delete service[CREATION_HOOKS_KEY];
				} catch (_) { /* 已经移除 */ }
			};
			Object.defineProperty(service, CREATION_HOOKS_KEY, {
				value: hooks, configurable: true, enumerable: false, writable: false,
			});
		} catch (err) {
			warn("installing workspace mode creation hooks failed", err);
			hooks.restore();
		}
		return hooks.restore;
	}

	/* ---------------------------------------------------------- 插件入口 -- */

	function apply(ctx) {
		// 设置页只在打开时声明 settings.section 槽位、关闭时收回，所以回调必须
		// 每次声明都跑一遍（slots.inject 的语义）；整个注册由 ctx.effect 持有。
		try {
			const slots = getService(ctx, "slots");
			if (slots !== undefined && slots !== null) {
				ctx.effect(() => slots.inject("settings.section", () => slots.register(
					{ name: "settings.section", id: "workspace-mode", order: 30, label: "工作区模式" },
					WorkspaceModePanel,
				)), "workspace-mode: settings section");
			} else {
				warn("the slots service is unavailable; the settings section is not registered");
			}
		} catch (err) {
			warn("registering the settings section failed", err);
		}

		// 先接管 uiWorkspace 的新会话入口，让新会话直接以映射模式创建。
		try {
			ctx.effect(() => {
				const restore = installCreationHooks(ctx);
				return () => {
					try { restore(); } catch (err) { warn("uninstalling workspace mode creation hooks failed", err); }
				};
			}, "workspace-mode: session creation hooks");
		} catch (err) {
			warn("installing workspace mode creation hooks failed", err);
		}

		// 自动切换控制器随插件 apply 启动；ctx.effect 的清理函数停掉订阅并清 pending。
		try {
			const runtime = createRuntime(ctx);
			activeRuntime = runtime;
			ctx.effect(() => {
				runtime.start();
				return () => {
					runtime.stop();
					if (activeRuntime === runtime) activeRuntime = null;
				};
			}, "workspace-mode: automatic preset switching");
		} catch (err) {
			warn("starting the automatic preset switching controller failed", err);
		}
	}

	exports.name = "workspace-mode-client";
	// remote:agentPresets 必须列入 inject（0.4 起关联服务键名用冒号）：客户端 remote 命名空间只有在声明的
	// 注入范围内才能通过 ctx.get("remote") 访问，否则选模式时会抛错。
	exports.inject = ["slots", "sessions", "workspaces", "remote", "remote:agentPresets"];
	exports.apply = apply;
	exports.notifyAssignmentsChanged = notifyAssignmentsChanged;

	module.exports = exports;

		return module.exports;
	},
});
