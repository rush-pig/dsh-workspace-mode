/**
 * The plugin's config schema.
 *
 * schemastery is loaded through `lib/runtime.js` rather than a bare import:
 * the bare specifier resolves through the host's profile interception in most
 * compositions, and the runtime loader adds the packaged-asar / CLI fallbacks
 * for the cases where it does not.
 *
 * Both fields are ordinary (not volatile) fields. `configEditor.edit()` on an
 * ordinary field restarts this row, so `apply()` reads the freshly persisted
 * `config.modes` again. Volatile references would keep the row alive and the
 * in-memory mapping would have to follow external edits by hand.
 */
import { loadRuntime } from '../lib/runtime.js'

export let Config
{
  const zmod = await loadRuntime('@deepseek-ai/schemastery')
  const z = zmod.default ?? zmod
  Config = z.object({
    /** Master switch for the client's automatic switching. */
    enabled: z.boolean().default(true),
    /** Workspace id -> agent preset id. Missing entries follow the Host default. */
    modes: z.dict(z.string()).default({}),
  })
}
