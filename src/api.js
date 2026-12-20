/**
 * The plugin's own HTTP surface, mounted on the Host webServer at
 * `/workspace-mode-api`.
 *
 *   GET  /state   → the state document
 *   POST /assign  → apply `{ workspaceId, presetId | null }`, then the state document
 *   POST /state   → compatibility alias for /assign
 *
 * Authentication belongs to the HOST: index/plugin registers the route with
 * `auth: 'required'`, and the Host answers unadmitted requests before this
 * router runs. The handler wrapper additionally refuses a request without an
 * admitted `peer`. Bad parameters are 400, missing workspace/preset 404, a
 * non-JSON POST is 415, and a persistence failure is a warning on a 200 with
 * `persisted: false` (memory already changed).
 */
import { HttpError, readJsonBody, relativePath, sendJson } from './http.js'
import { describe, isPlainObject } from './util.js'

/** Route prefix claimed on the Host webServer. */
export const API_PREFIX = '/workspace-mode-api'

/** Hard cap for a POST body, in bytes. */
export const MAX_BODY_BYTES = 128 * 1024

/** Validate a POST body into `{ workspaceId, presetId }` (`presetId` may be null). */
export function parseAssignBody(body) {
  if (!isPlainObject(body)) {
    throw new HttpError(400, 'request body must be a JSON object')
  }
  if (typeof body.workspaceId !== 'string') {
    throw new HttpError(400, 'body.workspaceId must be a non-empty string')
  }
  const workspaceId = body.workspaceId.trim()
  if (workspaceId.length === 0) {
    throw new HttpError(400, 'body.workspaceId must be a non-empty string')
  }
  if (!Object.hasOwn(body, 'presetId')) {
    throw new HttpError(400, 'body.presetId must be a non-empty string or null')
  }
  const raw = body.presetId
  if (raw === null) return { workspaceId, presetId: null }
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'body.presetId must be a non-empty string or null')
  }
  const presetId = raw.trim()
  if (presetId.length === 0) {
    throw new HttpError(400, 'body.presetId must be a non-empty string or null')
  }
  return { workspaceId, presetId }
}

/**
 * Build the request handler.
 *
 * @param deps
 *   - `buildState()`: resolves to the full state document.
 *   - `assign(workspaceId, presetId)`: validates, updates memory, persists and
 *     resolves to `{ warnings, persisted }` (persistence failures set
 *     `persisted: false`).
 * @returns `(req, res) => Promise<void>`.
 */
export function createWorkspaceModeRouter({ buildState, assign } = {}) {
  const stateDocument = async () => {
    const state = await buildState()
    if (state === null || typeof state !== 'object') {
      throw new Error('the state builder returned no state document')
    }
    return state
  }

  return async function workspaceModeApiHandler(req, res) {
    try {
      const path = relativePath(req.url, API_PREFIX)
      const isState = path === '/state'
      const isAssign = path === '/assign'
      if (!isState && !isAssign) {
        return sendJson(res, 404, { ok: false, error: 'not found' })
      }
      if (req.method === 'GET' && isState) {
        return sendJson(res, 200, await stateDocument())
      }
      if (req.method === 'POST') {
        if (typeof assign !== 'function') {
          return sendJson(res, 500, { ok: false, error: 'this router has no assignment writer' })
        }
        // JSON-only mutation endpoint: a cross-site form or no-cors text/plain
        // request cannot reach the assignment writer, even with cookies.
        const mediaType = String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
        if (mediaType !== 'application/json') {
          return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
        }
        const { workspaceId, presetId } = parseAssignBody(await readJsonBody(req, MAX_BODY_BYTES))
        const applied = await assign(workspaceId, presetId)
        const state = await stateDocument()
        const warnings = []
        if (applied !== null && typeof applied === 'object' && Array.isArray(applied.warnings)) {
          warnings.push(...applied.warnings)
        }
        if (Array.isArray(state.warnings)) warnings.push(...state.warnings)
        const persisted = !(applied !== null && typeof applied === 'object' && applied.persisted === false)
        return sendJson(res, 200, { ...state, warnings, persisted })
      }
      return sendJson(res, 405, { ok: false, error: `method ${String(req.method)} is not allowed on ${path}` })
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      return sendJson(res, status, { ok: false, error: describe(error) })
    }
  }
}
