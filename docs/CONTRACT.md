# dsh-workspace-mode 内部契约

## 目标

为每个 DSH Workspace 记录一个默认 Agent 模式（preset id）。用户打开工作区或
新建会话时，如果当前主视图是一个尚未开始的空白会话，并且该工作区配置了模式，
则自动把该空白会话切到配置的模式。未配置的工作区沿用 DSH 默认模式。

## Host

- 插件名：`dsh-workspace-mode`，Loader row id：`workspace-mode`。
- 配置：`{ enabled: boolean, modes: Record<workspaceId, presetId> }`。用
  `ctx.configEditor.edit(ctx.fiber.entry, ...)` 持久化，不直接改 profile 文件。
- HTTP 路由前缀 `/workspace-mode-api`，经 `webServer.register({ kind: 'prefix',
  path: API_PREFIX, handler, auth: 'required' })` 注册。处理函数收到 `peer` 为空时
  返回 403。
- `GET /workspace-mode-api/state` 返回：

```json
{
  "ok": true,
  "enabled": true,
  "assignments": { "<workspaceId>": "<presetId>" },
  "workspaces": [{ "workspaceId": "...", "title": "...", "path": "..." }],
  "presets": [{ "id": "...", "name": "...", "description": "...", "broken": "可选错误文本", "isDefault": true }],
  "warnings": []
}
```

  `presets` 保留 `broken` 项供界面提示；`workspaces` 按 Registry 顺序给出。无
  `agentPresets` 服务时 `presets` 为空并给 warnings。服务不可用不抛 500，返回
  可解释的 warnings。`isDefault` 标记当前 Host 默认 preset。

- `POST /workspace-mode-api/assign`，要求 `Content-Type: application/json`（否则 415），请求体 `{ "workspaceId": "...", "presetId": "..." }`
  或 `presetId: null` 表示取消设置。校验 workspace 存在、preset 存在且未损坏；
  更新内存状态并持久化，然后返回与 GET 相同的 state 文档，另带 `persisted: true/false`。参数错误返回 400，
  workspace/preset 不存在返回 404，请求体非法 JSON 返回 400。持久化失败时仍
  返回 200 + `warnings`（本 Host 内存生效，但重启不保留）。body 大小上限 128KB。
- 配置变更（外部编辑或重启）后 state 反映最新 `config.modes`。所有注册都通过
  `ctx.effect`，卸载时清理。
- 额外别名 `POST /workspace-mode-api/state` 可接受同样请求体，保持兼容；主要
  客户端只用 `/assign`。

## Client

- 构建产物 `lib/client.js`，由 `scripts/build-client.mjs` 将 `client/index.js`
  包装为 `window.__ModuleLoader__.load({ id: "dsh-workspace-mode", factory })`。
  `client/index.js` 用 CommonJS 风格 `require("react")`，可另建纯函数辅助文件。
- 注册 `settings.section`：`id: "workspace-mode"`, `order: 30`, `label:
  "工作区模式"`。面板显示所有工作区（标题、路径）和模式下拉框；选项含
  “跟随默认模式”与可用 preset 名称；修改后 POST `/assign`，显示保存中/已保存/
  失败。界面使用 `--dsw-alias-*` 主题变量，不复用 Harness 内部 Client 包。
- 新会话创建入口：包装 `ctx.uiWorkspace.startSession` / `openWorkspace` / `connectWorkspace`，调用方未显式给 `agentPreset` 且工作区有健康映射时，把映射直接作为创建请求的 `agentPreset` 传给 DSH；`startSession` 未指定工作区时按主视图会话所属工作区解析。卸载/HMR 时还原。此路径保证新建会话与旧空白会话的手动选择解耦。
- 自动切换兜底控制器：插件加载时 GET state，监听 `ctx.sessions.list` 与
  `ctx.workspaces.list` 变化；找到 `retainedBy.mainView > 0` 的主会话。仅当：
  1. `enabled === true` 且 assignments 已加载；
  2. 工作区存在且有映射，preset 在 roster 中存在且非 broken；
  3. 主会话 `blank === true`，不是子代理/分叉等非普通会话；
  4. 本页尚未处理过该 sessionId（初次处理时：若其已记录模式既非空又等于
     当前默认，允许映射；若等于映射则直接标记完成；若为非默认的显式模式，
     视为用户/显式流程的选择，保留它并标记完成；模式缺失则应用映射）。
  满足后才调用 `ctx.remote.agentPresets.select(sessionId, presetId)`；无论成功、
  被拒或跳过，都把该 sessionId 记为已处理，避免与用户之后的手动选择打架。
  会话开始后不处理；已有非空模式且非默认的会话不改写（保护 Creator 流程）。
- 本页在设置面板修改某工作区映射成功后，清除该工作区会话的“已处理”标记并
  重新尝试；本页手动选择过的空白会话（包括手动选回默认模式）不被映射覆盖；
  其他工作区不受影响。
- 运行时还需要一个可注入的小型状态存储，供设置面板与控制器共享 assignments
  和 roster；初始加载、连接恢复（`connection/reset`）后重新 GET state，失败
  只在控制台告警与设置页提示，不抛出未处理异常。
- 卸载时停止订阅和清理 pending，所有注册用 `ctx.effect` 或 `slots.inject`。
- 对外只读接口，不新增模型工具、不改 DSH 核心文件、不直接写 profile。

## 展示与文档

- `locale/zh.json` 与 `locale/en.json` 包含 `meta.title`、`meta.description`。
- `icon.svg` 为原创、可辨识的简单 SVG（工作区文件夹 + 模式徽记）。
- `README.md` 简短说明安装、使用、行为边界；`docs/DETAIL.md` 作为插件详情页，
  只写已实现并验证的能力，避免夸大。
- 可选：`test/*.test.mjs` 使用 Node 内置 test 覆盖 Host 映射/校验/API。
