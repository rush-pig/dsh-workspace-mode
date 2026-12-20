# 工作区模式

为每个 DSH 工作区指定默认的 Agent 模式（agent preset）。在 **设置 → 工作区模式** 中，每个工作区（标题、路径）都有一个下拉框：选择任意可用预设，或选择“跟随默认模式”。修改提交后，面板显示保存中 / 已保存 / 失败；保存失败时 Host 仍在本进程内存中生效，但重启后不保留。

## 自动切换

- 在打开或新建该工作区的空白会话时，插件把工作区映射直接传给 DSH 的会话创建入口（`startSession` / `openWorkspace` / `connectWorkspace`），由 Host 创建或重新组合会话时就选定该模式，因此新建会话不会先显示默认模式。该入口不会覆盖调用方显式传入的模式（例如 Creator 流程）。
- 仅当插件 `enabled` 为 `true`、工作区存在映射、映射的预设存在且未损坏、会话是普通的未开始空白会话（不是子代理、分叉等）时才尝试。
- 没有映射的工作区继续跟随全局默认模式。`enabled: false` 时不做任何自动切换。
- 已有内容的会话不会被改写。会话若已经记录了非默认的显式模式，视为用户或显式流程的选择，保持不变。页面内监听空白会话作为启动恢复等路径的兜底：每个页面里的每个会话只自动处理一次；在设置中修改某工作区的映射后，本页中跟随旧映射的空白会话会切到新映射，手动选择过的会话（包括手动选回全局默认）保持不动，其他工作区不受影响。手动选择的记录只在当前页面生命周期内有效；再次点击“新会话”会按工作区最新映射创建新的空白会话，不受旧空白会话的手动选择影响。
- 这是 DSH Web 客户端在当前页面内执行的行为，不是 Host 对所有新会话的强制策略。

## 数据与保存

- 映射保存在插件行配置的 `modes` 字典中（`workspaceId -> presetId`），通过 Host 的 `configEditor.edit` 写入 profile 配置层；不直接修改 profile 文件，也不修改 DSH 核心文件。
- 修改映射后 Host 先更新内存状态，再尝试持久化。持久化失败时接口仍返回 `200`，附带警告与 `persisted: false`，本次修改只对当前 Host 进程有效，设置面板会显示“未写入配置”的警告而不是“已保存”。
- 外部修改插件配置或重启后，Host 会从最新的 `config.modes` 重新读取映射。缺失或损坏的配置项被忽略，并在 state 的 `warnings` 中说明。
- 设置界面会列出损坏的预设供识别，但损坏的预设不能被选择为映射。工作区或预设服务不可用时，Host 仍返回 `200`，对应列表为空并给出 `warnings`。
- 不新增模型工具、命令或提示词；除所选模式的正常行为外，不会向模型暴露新的内容。

## Host 接口

Host 注册需要认证的 prefix 路由 `/workspace-mode-api`（`auth: 'required'`）；未拿到已认证 peer 的请求返回 `403`。

- `GET /state`：返回 `{ ok, enabled, assignments, workspaces, presets, warnings }`。`workspaces` 按工作区注册表顺序给出；`presets` 含 `isDefault`，损坏项带 `broken` 文本。
- `POST /assign`：要求 `Content-Type: application/json`，请求体 `{ workspaceId, presetId }`；`presetId: null` 取消映射。成功响应额外带 `persisted` 表示是否写入配置。`400` 表示 body / JSON 无效或预设已损坏，`404` 表示 workspace 或 preset 不存在，`415` 表示请求不是 JSON。`POST /state` 是同一请求体的兼容别名。
- 请求体上限为 128 KiB。

## English

Set a default agent mode (agent preset) for each DSH workspace. In **Settings → 工作区模式**, every workspace (title and path) has a dropdown to pick an available preset or “follow the default mode”. Changes show saving / saved / failed. If saving fails, the Host still applies the change in memory for this process, but it does not survive a restart.

- When a blank, not-yet-started Session in a workspace is opened or created and is the current main view, it switches to that workspace's mapped preset. This only happens when the plugin is enabled, the workspace has a mapping, the mapped preset exists and is not broken, and the Session is an ordinary blank Session (not a subagent, fork, or similar).
- Workspaces without a mapping follow the global default; `enabled: false` disables automatic switching. Sessions with content and Sessions that already record a non-default explicit mode are left alone. Each Session is auto-handled at most once per page; changing a workspace's mapping switches blank Sessions that followed the old mapping to the new one, while a manual choice (including choosing the global default) is kept for the rest of that page's lifetime, without affecting other workspaces.
- Switching is performed by the DSH Web client in the open page; it is not a Host-wide policy for every new Session.
- Mappings live in the plugin row's `modes` dictionary (`workspaceId -> presetId`) and are written through the Host `configEditor.edit` path, never by editing profile files or DSH core files. The Host updates memory first, then persists; a failed persistence write is a `200` response with a warning and applies only to this Host process. External config edits and restarts reload `config.modes`; corrupt entries are ignored with a warning.
- The Settings panel lists broken presets for awareness but they cannot be chosen. Missing workspace or preset services yield empty lists and `warnings`, not a failed request. The plugin adds no model tools, commands, or prompt sections.

The Host serves an authenticated `/workspace-mode-api` prefix route (`auth: 'required'`; a missing admitted peer gets `403`). `GET /state` returns `{ ok, enabled, assignments, workspaces, presets, warnings }`, with workspaces in registry order and presets carrying `isDefault` plus `broken` when activation failed. `POST /assign` takes `{ workspaceId, presetId }` (`presetId: null` clears the mapping): `400` for an invalid body/JSON or a broken preset, `404` for an unknown workspace or preset. `POST /state` is a compatibility alias. The request body limit is 128 KiB.
