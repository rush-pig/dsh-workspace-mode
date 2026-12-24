/**
 * Read-only snapshots of the two Host registries the state document exposes.
 *
 * Both readers are tolerant: a missing service, a throwing list() or an
 * unexpected shape becomes an empty array plus an explanatory warning, never
 * an exception that would turn GET /state into a 500. Workspaces stay in
 * registry order. Presets keep `broken` entries (the settings UI shows them)
 * and mark the current Host default.
 */
import { describe, isPlainObject } from './util.js'

const MISSING_WORKSPACES = 'the workspaceRegistry service is unavailable; the workspace list is empty'
const MISSING_PRESETS = 'the agentPresets service is unavailable; no agent presets are listed'

/**
 * Main directory of one workspace record, tolerant of both record shapes:
 * older hosts carry `path` directly; 0.4 workspaces carry
 * `defaultEnvironmentId` and expose the directory through
 * `workspaceRegistry.environments.mainDirectory()`.
 */
function workspacePathOf(registry, row) {
  if (typeof row.path === 'string') return row.path
  const environmentId = row.defaultEnvironmentId
  if (typeof environmentId !== 'string' || environmentId.length === 0) return ''
  try {
    const environments = registry && registry.environments
    if (environments && typeof environments.mainDirectory === 'function') {
      const path = environments.mainDirectory(environmentId)
      return typeof path === 'string' ? path : ''
    }
  } catch {
    /* an unreadable environment degrades to an empty path, never a 500 */
  }
  return ''
}

/** Workspace records in `workspaceRegistry.list()` order, reduced to the API shape. */
export async function readWorkspaces(registry) {
  if (registry === null || registry === undefined || typeof registry.list !== 'function') {
    return { workspaces: [], warnings: [MISSING_WORKSPACES] }
  }
  let rows
  try {
    rows = await registry.list()
  } catch (error) {
    return { workspaces: [], warnings: [`listing workspaces failed (${describe(error)})`] }
  }
  if (!Array.isArray(rows)) {
    return { workspaces: [], warnings: ['the workspaceRegistry returned no workspace list'] }
  }
  const workspaces = []
  const warnings = []
  for (const row of rows) {
    if (!isPlainObject(row) || typeof row.id !== 'string' || row.id.length === 0) {
      warnings.push('ignored a workspace record without an id')
      continue
    }
    workspaces.push({
      workspaceId: row.id,
      title: typeof row.title === 'string' && row.title.length > 0 ? row.title : row.id,
      path: workspacePathOf(registry, row),
    })
  }
  return { workspaces, warnings }
}

/** Resolve the default preset id for the list()+resolve() fallback path. */
async function defaultPresetId(service, warnings) {
  if (typeof service.resolve !== 'function') {
    warnings.push('the default agent preset cannot be resolved; no preset is marked as default')
    return undefined
  }
  try {
    const resolved = await service.resolve()
    return isPlainObject(resolved) && typeof resolved.id === 'string' ? resolved.id : undefined
  } catch (error) {
    warnings.push(`the default agent preset could not be resolved (${describe(error)}); no preset is marked as default`)
    return undefined
  }
}

/**
 * Preset rows from the selection roster when available (it carries
 * `isDefault`), otherwise from `list()` plus `resolve()` for the default.
 */
export async function readPresets(service) {
  if (service === null || service === undefined) {
    return { presets: [], warnings: [MISSING_PRESETS] }
  }
  const warnings = []
  let rows
  let flagFromRow = false
  if (typeof service.remoteExportList === 'function') {
    try {
      const roster = await service.remoteExportList()
      if (isPlainObject(roster) && Array.isArray(roster.presets)) {
        rows = roster.presets
        flagFromRow = true
      }
    } catch {
      // The roster export is an optimization; fall through to list() + resolve().
    }
  }
  let defaultId
  if (rows === undefined) {
    if (typeof service.list !== 'function') {
      return { presets: [], warnings: ['the agentPresets service exposes no preset list; no agent presets are listed'] }
    }
    try {
      rows = await service.list()
    } catch (error) {
      return { presets: [], warnings: [`listing agent presets failed (${describe(error)})`] }
    }
    if (!Array.isArray(rows)) {
      return { presets: [], warnings: ['the agentPresets service returned no preset list'] }
    }
    defaultId = await defaultPresetId(service, warnings)
  }
  const presets = []
  for (const row of rows) {
    if (!isPlainObject(row) || typeof row.id !== 'string' || row.id.length === 0) {
      warnings.push('ignored an agent preset record without an id')
      continue
    }
    const preset = {
      id: row.id,
      name: typeof row.name === 'string' && row.name.length > 0 ? row.name : row.id,
      description: typeof row.description === 'string' ? row.description : '',
      isDefault: flagFromRow ? row.isDefault === true : row.id === defaultId,
    }
    if (typeof row.broken === 'string' && row.broken.length > 0) preset.broken = row.broken
    presets.push(preset)
  }
  return { presets, warnings }
}
