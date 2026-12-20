/**
 * The live workspace -> preset mapping.
 *
 * The table is seeded from `config.modes` on every `apply()` and updated in
 * memory by POST /assign before the config editor writes it back. A failed
 * persistence write therefore still changes this Host's state (and reports a
 * warning); a successful write restarts the row and rebuilds the table from
 * the new config. Stored values are sanitized: only non-empty string preset
 * ids under non-empty workspace ids survive, so a hand-edited row with a
 * corrupt entry cannot poison the state document.
 */
import { isPlainObject } from './util.js'

export class AssignmentState {
  #values = new Map()
  #warnings = []

  constructor(raw) {
    this.replace(raw)
  }

  /** Seed from a raw `config.modes` value, recording why corrupt entries were ignored. */
  replace(raw) {
    this.#values = new Map()
    this.#warnings = []
    if (raw === undefined || raw === null) return
    if (!isPlainObject(raw)) {
      this.#warnings.push('config.modes is not an object; stored workspace assignments are ignored')
      return
    }
    for (const [key, value] of Object.entries(raw)) {
      const workspaceId = key.trim()
      if (workspaceId.length === 0) {
        this.#warnings.push(`config.modes has an empty workspace id key (${JSON.stringify(key)}); entry ignored`)
        continue
      }
      if (typeof value !== 'string' || value.trim().length === 0) {
        this.#warnings.push(`config.modes[${JSON.stringify(key)}] must be a non-empty preset id string; entry ignored`)
        continue
      }
      this.#values.set(workspaceId, value.trim())
    }
  }

  /** Apply one validated assignment; `null` removes the mapping. */
  set(workspaceId, presetId) {
    if (presetId === null) this.#values.delete(workspaceId)
    else this.#values.set(workspaceId, presetId)
  }

  /** Plain JSON-ready copy of the mapping. */
  snapshot() {
    return Object.fromEntries(this.#values)
  }

  /** Warnings produced while sanitizing the stored config. */
  warnings() {
    return [...this.#warnings]
  }
}
