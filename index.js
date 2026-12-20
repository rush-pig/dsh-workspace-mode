/**
 * dsh-workspace-mode — per-workspace default Agent mode (Host entry).
 *
 * Exports the standard Cordis Host plugin shape: apply(ctx, config), inject,
 * and the Config schema. The implementation lives in src/plugin.js so the
 * Host tests can exercise it without resolving schemastery from the runtime.
 */
import { Config } from './src/config.js'
import { apply } from './src/plugin.js'

export { Config, apply }

/** Every service is optional and read lazily; see src/plugin.js. */
export const inject = []
