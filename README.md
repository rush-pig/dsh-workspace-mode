# dsh-workspace-mode

为每个 DSH 工作区指定一个默认 Agent 模式（agent preset）。在 **设置 → 工作区模式** 为工作区选择模式后，打开或新建该工作区的空白会话会自动切到所选预设；没有映射的工作区继续跟随全局默认。

## 安装

本包是 DSH bundle：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，安装后插入 `workspace-mode` 行，默认配置为 `enabled: true`、`modes: {}`。在 DSH 的插件管理里从本目录安装即可。`lib/client.js` 是由 `client/index.js` 打包出的浏览器产物；修改 `client/` 后，在包目录运行 `node scripts/build-client.mjs` 重新生成它。安装或更新后刷新已有的 DSH Web 页面。

## 使用

1. 打开 **设置 → 工作区模式**。面板列出所有工作区（标题与路径）；每个工作区有一个模式下拉框。
2. 选择某个可用预设，或选择“跟随默认模式”。修改会立即提交，并显示保存中 / 已保存 / 失败。
3. 打开或新建该工作区的空白会话时，插件在 DSH 的会话创建入口直接带上映射的模式，新会话一开始就是所选模式。没有映射、映射损坏或预设不可用的工作区不做切换。只对尚未开始的空白会话生效；已有内容的会话不会改写。在当前页面手动切换模式后，本页不再自动覆盖你的选择；再点一次“新会话”会按工作区映射创建新的空白会话。

## 行为边界

- 只处理尚未开始的空白主会话；已有内容的会话、子代理/分叉等非普通会话、以及已经结束空白阶段的会话不会被改写。
- 每个页面内的每个会话只自动处理一次；会话已经记录了非默认的显式模式时，不会被映射覆盖。你在设置里改动某工作区的映射后，本页中跟随旧映射的空白会话会切到新映射，手动选择过的会话保持不动，其他工作区不受影响；新建会话始终按最新映射创建。
- 自动切换是 DSH Web 客户端行为，不是 Host 对任意新会话（例如终端或子代理）的强制策略。
- `enabled: false` 关闭自动切换，已有映射仍保留在配置中。
- 映射通过 Host 的 `configEditor` 写回 profile 的插件行，不直接改 profile 文件。写回失败时本次修改仍在本 Host 内存生效，界面收到警告，但重启后不保留。
- 不新增模型工具或命令，不改 DSH 核心文件。

## 配置

```yaml
enabled: true
modes:
  <workspaceId>: <presetId>   # 省略某个工作区表示跟随全局默认
```

`modes` 的值可以是任意字符串；Host 与客户端只应用存在且未损坏的预设，无法识别的映射不会生效。损坏的配置项会被忽略并在 `warnings` 中说明。

## HTTP API

Host 在 `/workspace-mode-api` 注册一个需要认证的 prefix 路由（`auth: 'required'`），文档为 JSON：

- `GET /workspace-mode-api/state` → `{ ok, enabled, assignments, workspaces, presets, warnings }`。
- `POST /workspace-mode-api/assign`，`Content-Type: application/json`，请求体 `{ "workspaceId": "...", "presetId": "..." }` 或 `presetId: null`（取消设置）。成功返回同一份 state 文档并带 `persisted: true/false`；无效 body / 无效 JSON 为 `400`，未知 workspace 或 preset 为 `404`，损坏的 preset 为 `400`，非 JSON 请求为 `415`。持久化失败仍是 `200`，附带警告且 `persisted: false`（界面会显示警告而不是“已保存”）。`POST /workspace-mode-api/state` 是兼容别名。
- 服务不可用时 GET 仍返回 `200`，相应列表为空并在 `warnings` 中说明原因。请求体上限 128 KiB，超出为 `413`。

更完整的功能与边界说明见 [docs/DETAIL.md](docs/DETAIL.md)。
