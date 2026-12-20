/**
 * dsh-workspace-mode — Host half.
 *
 * Keeps the workspace -> default Agent preset mapping and serves it, together
 * with the live workspace and preset catalogs, over one authenticated prefix
 * route. The client half reads that route, renders the Settings section and
 * switches blank Sessions to their workspace's preset.
 *
 * This half registers no tool, command or prompt section. Every service it
 * touches (workspaceRegistry, agentPresets, webServer, configEditor) is read
 * lazily through ctx.get(), so a preset-free composition still loads and GET
 * /state answers with empty presets and warnings. The route and its cleanup
 * are owned by ctx.effect + ctx.inject(['webServer']).
 */
import { API_PREFIX, createWorkspaceModeRouter } from './api.js'
import { readPresets, readWorkspaces } from './catalog.js'
import { HttpError, sendJson } from './http.js'
import { createConfigWriter } from './persist.js'
import { AssignmentState } from './state.js'
import { describe, fieldOf } from './util.js'

/** Plugin body; `config` is the validated (ordinary-field) row config. */
export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? {}
  const warn = (message) => {
    const line = `workspace-mode: ${message}`
    try {
      if (typeof logger.warn === 'function') logger.warn(line)
      else console.warn(line)
    } catch {
      /* logging must never break mount */
    }
  }

  /** Read a Host service without letting a teardown race escape. */
  const read = (serviceName) => {
    try {
      return ctx.get(serviceName)
    } catch {
      return undefined
    }
  }

  const enabled = fieldOf(config, 'enabled') !== false

  // Seeded from the row config on every apply(): a successful configEditor
  // edit restarts this row, so external edits and restarts both land here.
  const state = new AssignmentState(fieldOf(config, 'modes'))
  const writeAssignment = createConfigWriter(ctx, enabled)

  /** One state document, including warnings from tolerant catalog reads. */
  const buildState = async () => {
    const warnings = state.warnings()
    const workspaceResult = await readWorkspaces(read('workspaceRegistry'))
    warnings.push(...workspaceResult.warnings)
    const presetResult = await readPresets(read('agentPresets'))
    warnings.push(...presetResult.warnings)
    return {
      ok: true,
      enabled,
      assignments: state.snapshot(),
      workspaces: workspaceResult.workspaces,
      presets: presetResult.presets,
      warnings,
    }
  }

  /** Validate against the live catalogs, change memory first, persist last. */
  const assign = async (workspaceId, presetId) => {
    const warnings = []
    let persisted = true
    const workspaceResult = await readWorkspaces(read('workspaceRegistry'))
    warnings.push(...workspaceResult.warnings)
    if (!workspaceResult.workspaces.some((workspace) => workspace.workspaceId === workspaceId)) {
      throw new HttpError(404, `unknown workspace: ${workspaceId}`)
    }
    if (presetId !== null) {
      const presetResult = await readPresets(read('agentPresets'))
      const preset = presetResult.presets.find((candidate) => candidate.id === presetId)
      if (preset === undefined) {
        const detail = presetResult.warnings.length > 0 ? ` (${presetResult.warnings.join('; ')})` : ''
        throw new HttpError(404, `unknown agent preset: ${presetId}${detail}`)
      }
      if (preset.broken !== undefined) {
        throw new HttpError(400, `agent preset "${presetId}" is unavailable: ${preset.broken}`)
      }
    }
    state.set(workspaceId, presetId)
    try {
      await writeAssignment(workspaceId, presetId)
    } catch (error) {
      persisted = false
      warnings.push(
        'the assignment applies to this Host only: persisting it through the config editor failed '
        + `(${describe(error)}), so it will not survive a reload`,
      )
    }
    return { warnings, persisted }
  }

  const router = createWorkspaceModeRouter({ buildState, assign })

  const handler = (req, res, peer) => {
    // Route admission is the Host's job (auth: 'required'); this is the last
    // guard so a request without an admitted peer never reaches the router.
    if (peer === undefined || peer === null) {
      return sendJson(res, 403, { ok: false, error: 'forbidden' })
    }
    return router(req, res)
  }

  // Registration waits for webServer through ctx.inject and is owned by
  // ctx.effect, so unloading the row removes the route.
  ctx.effect(() => ctx.inject(['webServer'], () => {
    const webServer = read('webServer')
    if (webServer === null || webServer === undefined || typeof webServer.register !== 'function') {
      warn('the webServer service is unavailable; the workspace-mode API is not registered')
      return () => {}
    }
    let dispose
    try {
      dispose = webServer.register({ kind: 'prefix', path: API_PREFIX, handler, auth: 'required' })
    } catch (error) {
      // A duplicate prefix means another composition member owns it; stay
      // inert rather than failing the fiber.
      warn(`registering ${API_PREFIX} failed (${describe(error)})`)
      return () => {}
    }
    return () => {
      try {
        if (typeof dispose === 'function') dispose()
      } catch {
        /* already removed */
      }
    }
  }), 'workspace-mode: HTTP API route')
}
