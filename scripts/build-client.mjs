/**
 * Bundle the browser half: `client/index.js` (authored as a CommonJS-style
 * module body) → `lib/client.js`, the single-file
 * `window.__ModuleLoader__.load({ id, factory })` artifact that
 * `@deepseek-ai/dsh-client-modules` serves and the Web shell materializes.
 *
 * The Host only serves the built artifact, so run this after every edit:
 *   node scripts/build-client.mjs
 *
 * The artifact must begin with the loader call itself (no banner comment):
 * the shell's module loader reads the registration from that expression.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = join(root, 'client', 'index.js')
const outPath = join(root, 'lib', 'client.js')

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const id = pkg.name
if (typeof id !== 'string' || id.length === 0) throw new Error('package.json has no name')

const source = readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n')

// Guard: the authored file is the module body, not an already-wrapped bundle.
// (Prose mentioning the loader is fine; an actual call in the source is not.)
if (/__ModuleLoader__\s*\.\s*load\s*\(/.test(source)) {
  throw new Error('client/index.js must be the module body; the build script adds the loader registration')
}

// Re-indent the module body by one tab so the artifact reads like the other
// hand-written client halves shipped in this workspace.
const body = source
  .split('\n')
  .map((line) => (line.length > 0 ? `\t${line}` : line))
  .join('\n')

const bundle = [
  'window.__ModuleLoader__.load({',
  `\tid: ${JSON.stringify(id)},`,
  '\tfactory: (require) => {',
  body,
  '\t\treturn module.exports;',
  '\t},',
  '});',
  '',
].join('\n')

if (!bundle.startsWith('window.__ModuleLoader__.load({')) {
  throw new Error('generated artifact does not start with the loader registration')
}
if (!bundle.includes(`id: ${JSON.stringify(id)},`)) {
  throw new Error(`generated artifact does not carry module id ${id}`)
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, bundle)
console.log(`built ${outPath} (${bundle.length} chars) for module id ${id}`)
