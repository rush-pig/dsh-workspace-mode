/**
 * Persist one workspace assignment through the Host's `configEditor`.
 *
 * The row lives in the profile's Loader tree, so the supported write path is
 * `configEditor.edit(entry, current => next)`: it validates the next config
 * against this plugin's schema, writes the profile patch layer under a file
 * lock, and reconciles the Loader. This plugin never edits profile files.
 *
 * Read-modify-write: `modes` is a dictionary one workspace per key, so the
 * callback copies the current dictionary and changes only this one key.
 * `presetId === null` deletes the key. A caller treats a failure here as a
 * warning: the in-memory table already changed for this Host.
 */
import { isPlainObject } from './util.js'

/** Read a Host service without letting a teardown race escape. */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}

/** Copy a modes dictionary, or start a fresh one when the stored value is corrupt. */
function copyModes(value) {
  return isPlainObject(value) ? { ...value } : {}
}

/**
 * Build the config writer for one mounted row.
 *
 * @param ctx — the plugin context (its fiber carries the Loader entry).
 * @param enabled — the applied `enabled` value, used only when the raw config
 *   does not carry one yet.
 * @returns `async (workspaceId, presetId | null) => void`; rejects when the
 *   editor is unavailable or refuses the write.
 */
export function createConfigWriter(ctx, enabled) {
  return async function writeAssignment(workspaceId, presetId) {
    const configEditor = serviceOf(ctx, 'configEditor')
    if (configEditor === null || configEditor === undefined || typeof configEditor.edit !== 'function') {
      throw new Error('the configEditor service is unavailable in this composition')
    }
    let entry
    try {
      entry = ctx?.fiber?.entry
    } catch {
      entry = undefined
    }
    if (entry === undefined || entry === null) {
      throw new Error('this plugin row carries no Loader entry to edit')
    }
    await configEditor.edit(entry, (current) => {
      const base = isPlainObject(current) ? { ...current } : {}
      const modes = copyModes(base.modes)
      if (presetId === null) {
        delete modes[workspaceId]
      } else {
        // defineProperty writes an own data property even for "__proto__".
        Object.defineProperty(modes, workspaceId, {
          value: presetId,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      if (base.enabled === undefined && typeof enabled === 'boolean') base.enabled = enabled
      base.modes = modes
      return base
    })
  }
}
