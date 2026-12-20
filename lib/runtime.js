/**
 * Runtime-package loader (same seam as dsh-tool-disable / dsh-memory-graph).
 *
 * Bare `@deepseek-ai/*` imports resolve through the host's profile-resolution
 * interception, which covers the profiles tree immediately but only covers
 * newly linked outside-tree roots after a host restart. Until then (and for
 * robustness in general) fall back to the runtime tree the host itself was
 * loaded from:
 *
 *  1. Electron/Desktop — the packaged `app.asar`. Its ESM loader cannot read
 *     inside the archive, but a createRequire anchored there loads through
 *     Electron's patched CJS path.
 *  2. CLI (`dsh`) — the host's own entry chain (`process.argv[1]`, inside the
 *     installed `@deepseek-ai/dsh` package), where `@deepseek-ai/*` resolves
 *     through the installer's node_modules.
 *
 * Both are pure fallbacks: a resolvable bare import never reaches them.
 */
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

let fallbackRequire = undefined

/** Resolve lazily: the anchor must be discovered from the live host process. */
function resolvingRequire() {
  fallbackRequire ??= (async () => {
    const { createRequire } = await import('node:module')
    const anchors = []
    if (process.resourcesPath) {
      anchors.push(join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', 'anchor.js'))
    }
    const entry = process.argv?.[1]
    if (typeof entry === 'string' && entry.length > 0) {
      let dir = dirname(entry)
      for (let depth = 0; depth < 6; depth += 1) {
        anchors.push(join(dir, 'package.json'))
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
      }
    }
    const requires = anchors.map((anchor) => createRequire(pathToFileURL(anchor).href))
    return (name) => {
      let lastError
      for (const require of requires) {
        try { return require(name) } catch (error) { lastError = error }
      }
      throw lastError
    }
  })()
  return fallbackRequire
}

/** Normalize a require() result of a possibly-ESM module. */
function exposed(mod) {
  if (mod && typeof mod === 'object' && mod.__esModule && mod.default !== undefined) {
    return { ...mod.default, ...mod }
  }
  return mod
}

/**
 * Import one runtime module: bare specifier first (normal host path), then the
 * host-runtime require fallbacks. Throws the original bare-import error when
 * neither fallback resolves.
 */
export async function loadRuntime(name) {
  try {
    return await import(name)
  } catch (bareError) {
    try {
      const require = await resolvingRequire()
      return exposed(require(name))
    } catch {
      throw bareError
    }
  }
}
