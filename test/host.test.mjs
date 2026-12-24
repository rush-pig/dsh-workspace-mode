import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply } from '../src/plugin.js'
import { API_PREFIX, parseAssignBody } from '../src/api.js'
import { AssignmentState } from '../src/state.js'
import { readPresets, readWorkspaces } from '../src/catalog.js'

const WORKSPACES = [
  { id: 'ws-alpha', title: 'Alpha', path: 'E:/work/alpha', extra: 'ignored' },
  { id: 'ws-beta', title: 'Beta', path: 'E:/work/beta' },
]

const PRESETS = [
  { id: 'standard', name: 'Standard', description: 'Default preset', order: 0 },
  { id: 'plan', name: 'Plan', description: 'Planning preset', broken: 'missing dependency', order: 1 },
  { id: 'custom' },
]

/** Minimal Cordis-like context: lazy ctx.get, effect-owned disposers, inject. */
function createHost(services, config = {}) {
  const disposers = []
  const ctx = {
    logger: { warn() {} },
    fiber: { entry: { options: { id: 'workspace-mode', config } } },
    get(name) {
      return services[name]
    },
    effect(run) {
      const dispose = run()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(_names, run) {
      return run()
    },
  }
  const dispose = () => {
    for (const disposer of disposers.splice(0).reverse()) disposer()
  }
  return { ctx, dispose }
}

function createWebServer() {
  const routes = []
  return {
    routes,
    webServer: {
      routes,
      register(route) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
  }
}

/** Mount the real apply() against stubs and return the registered route handler. */
function mount(config, services) {
  const host = createHost(services, config)
  apply(host.ctx, config)
  const route = services.webServer.routes.at(-1)
  return { ...host, route }
}

/** Invoke one HTTP handler request and parse the JSON response. */
async function request(handler, options = {}) {
  const {
    method = 'GET',
    path = '/state',
    body,
  } = options
  const headers = { ...(options.headers ?? {}) }
  if (method === 'POST' && body !== undefined
    && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json'
  }
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { id: 'peer-1' }
  const payload = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const req = Readable.from(payload)
  req.method = method
  req.url = `${API_PREFIX}${path}`
  req.headers = { ...headers }
  const res = {
    status: 0,
    headers: {},
    text: '',
    writeHead(status, responseHeaders) {
      this.status = status
      Object.assign(this.headers, responseHeaders)
    },
    end(text) {
      this.text = text
    },
  }
  await handler(req, res, peer)
  return { status: res.status, headers: res.headers, text: res.text }
}

function jsonResponse(response) {
  return { status: response.status, body: response.text.length > 0 ? JSON.parse(response.text) : undefined }
}

/** A services bundle with a healthy registry, preset roster and fake editor. */
function createServices(overrides = {}) {
  const { webServer, routes } = createWebServer()
  const edits = []
  let stored = { enabled: true, modes: {} }
  const configEditor = {
    async edit(entry, change) {
      const next = change({ ...stored, modes: { ...stored.modes } }, {})
      edits.push({ entry, next })
      stored = { ...next, modes: { ...next.modes } }
    },
  }
  const services = {
    webServer,
    workspaceRegistry: { list: () => WORKSPACES },
    agentPresets: {
      list: async () => PRESETS,
      resolve: async () => ({ id: 'standard' }),
    },
    configEditor,
    ...overrides,
  }
  return {
    services,
    routes,
    edits,
    stored: () => stored,
    setStored: (value) => { stored = value },
  }
}

test('AssignmentState reads stored modes, sanitizes corrupt entries and supports set/delete', () => {
  const state = new AssignmentState({
    'ws-a': ' preset-a ',
    'ws-b': 42,
    'ws-c': '   ',
    'ws-d': null,
    '   ': 'preset-x',
    ' ws-e ': 'preset-e',
  })
  assert.deepEqual(state.snapshot(), { 'ws-a': 'preset-a', 'ws-e': 'preset-e' })
  assert.equal(state.warnings().length, 4)
  state.set('ws-b', 'preset-b')
  assert.deepEqual(state.snapshot(), { 'ws-a': 'preset-a', 'ws-e': 'preset-e', 'ws-b': 'preset-b' })
  state.set('ws-a', null)
  assert.deepEqual(state.snapshot(), { 'ws-e': 'preset-e', 'ws-b': 'preset-b' })
  assert.deepEqual(new AssignmentState(null).snapshot(), {})
  assert.deepEqual(new AssignmentState(['nope']).warnings().length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(state.snapshot())), state.snapshot())
})

test('parseAssignBody accepts a preset id or null and rejects malformed bodies', () => {
  assert.deepEqual(parseAssignBody({ workspaceId: ' ws-a ', presetId: ' plan ' }), {
    workspaceId: 'ws-a',
    presetId: 'plan',
  })
  assert.deepEqual(parseAssignBody({ workspaceId: 'ws-a', presetId: null }), {
    workspaceId: 'ws-a',
    presetId: null,
  })
  const invalid = [
    null,
    [],
    'text',
    {},
    { workspaceId: 'ws-a' },
    { workspaceId: '', presetId: null },
    { workspaceId: 7, presetId: null },
    { workspaceId: 'ws-a', presetId: 7 },
    { workspaceId: 'ws-a', presetId: '' },
    { workspaceId: 'ws-a', presetId: '   ' },
  ]
  for (const body of invalid) {
    assert.throws(() => parseAssignBody(body), (error) => error.status === 400, JSON.stringify(body))
  }
})

test('catalog readers stay tolerant: missing, throwing and malformed services', async () => {
  assert.deepEqual(await readWorkspaces(undefined), {
    workspaces: [],
    warnings: ['the workspaceRegistry service is unavailable; the workspace list is empty'],
  })
  assert.deepEqual(await readPresets(undefined), {
    presets: [],
    warnings: ['the agentPresets service is unavailable; no agent presets are listed'],
  })
  const workspaces = await readWorkspaces({
    list: () => [WORKSPACES[0], { title: 'no id' }],
  })
  assert.deepEqual(workspaces.workspaces, [{ workspaceId: 'ws-alpha', title: 'Alpha', path: 'E:/work/alpha' }])
  assert.equal(workspaces.warnings.length, 1)
  // DSH 0.4 workspace records have no `path`; read it through the owned environment.
  const v3 = await readWorkspaces({
    list: () => [{ id: 'ws-v3', title: 'V3', defaultEnvironmentId: 'env-1' }],
    environments: { mainDirectory: (id) => (id === 'env-1' ? '/srv/v3' : '') },
  })
  assert.deepEqual(v3.workspaces, [{ workspaceId: 'ws-v3', title: 'V3', path: '/srv/v3' }])
  assert.deepEqual(v3.warnings, [])
  const v3Broken = await readWorkspaces({
    list: () => [{ id: 'ws-broken', defaultEnvironmentId: 'missing' }],
    environments: { mainDirectory: () => { throw new Error('no environment') } },
  })
  assert.deepEqual(v3Broken.workspaces, [{ workspaceId: 'ws-broken', title: 'ws-broken', path: '' }])
  assert.deepEqual(v3Broken.warnings, [])
  const failed = await readPresets({ list: async () => { throw new Error('boom') } })
  assert.deepEqual(failed.presets, [])
  assert.match(failed.warnings[0], /listing agent presets failed \(boom\)/)

  const fromList = await readPresets({
    list: async () => PRESETS,
    resolve: async () => ({ id: 'standard' }),
  })
  assert.deepEqual(fromList.presets, [
    { id: 'standard', name: 'Standard', description: 'Default preset', isDefault: true },
    { id: 'plan', name: 'Plan', description: 'Planning preset', isDefault: false, broken: 'missing dependency' },
    { id: 'custom', name: 'custom', description: '', isDefault: false },
  ])
  assert.deepEqual(fromList.warnings, [])
})

test('GET /state returns workspaces in registry order, preset flags and the stored mapping', async () => {
  const bundle = createServices()
  const host = mount({ enabled: true, modes: { 'ws-alpha': 'plan' } }, bundle.services)
  assert.equal(host.route.kind, 'prefix')
  assert.equal(host.route.path, '/workspace-mode-api')
  assert.equal(host.route.auth, 'required')
  assert.equal(typeof host.route.handler, 'function')

  const response = await jsonResponse(await request(host.route.handler))
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, {
    ok: true,
    enabled: true,
    assignments: { 'ws-alpha': 'plan' },
    workspaces: [
      { workspaceId: 'ws-alpha', title: 'Alpha', path: 'E:/work/alpha' },
      { workspaceId: 'ws-beta', title: 'Beta', path: 'E:/work/beta' },
    ],
    presets: [
      { id: 'standard', name: 'Standard', description: 'Default preset', isDefault: true },
      { id: 'plan', name: 'Plan', description: 'Planning preset', isDefault: false, broken: 'missing dependency' },
      { id: 'custom', name: 'custom', description: '', isDefault: false },
    ],
    warnings: [],
  })
  host.dispose()
})

test('GET /state uses remoteExportList flags and falls back when it throws', async () => {
  const roster = {
    presets: [
      { id: 'roster-a', isDefault: true, name: 'Roster A' },
      { id: 'roster-b', isDefault: false, broken: 'bad row' },
    ],
  }
  const first = createServices({ agentPresets: { remoteExportList: async () => roster } })
  const hostA = mount({}, first.services)
  const stateA = await jsonResponse(await request(hostA.route.handler))
  assert.deepEqual(stateA.body.presets, [
    { id: 'roster-a', name: 'Roster A', description: '', isDefault: true },
    { id: 'roster-b', name: 'roster-b', description: '', isDefault: false, broken: 'bad row' },
  ])
  assert.deepEqual(stateA.body.warnings, [])
  hostA.dispose()

  const second = createServices({
    agentPresets: {
      remoteExportList: async () => { throw new Error('no remote') },
      list: async () => PRESETS,
      resolve: async () => ({ id: 'plan' }),
    },
  })
  const hostB = mount({}, second.services)
  const stateB = await jsonResponse(await request(hostB.route.handler))
  assert.equal(stateB.body.presets.find((preset) => preset.id === 'plan').isDefault, true)
  assert.deepEqual(stateB.body.warnings, [])
  hostB.dispose()
})

test('GET /state without agentPresets or workspaceRegistry returns warnings, not 500', async () => {
  const bundle = createServices()
  delete bundle.services.agentPresets
  delete bundle.services.workspaceRegistry
  const host = mount({ enabled: false, modes: { 'ws-alpha': 'standard' } }, bundle.services)
  const response = await jsonResponse(await request(host.route.handler))
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)
  assert.equal(response.body.enabled, false)
  assert.deepEqual(response.body.assignments, { 'ws-alpha': 'standard' })
  assert.deepEqual(response.body.workspaces, [])
  assert.deepEqual(response.body.presets, [])
  assert.equal(response.body.warnings.length, 2)
  assert.ok(response.body.warnings.some((warning) => warning.includes('agentPresets')))
  assert.ok(response.body.warnings.some((warning) => warning.includes('workspaceRegistry')))
  host.dispose()
})

test('POST /assign adds, updates and removes mappings through read-modify-write persistence', async () => {
  const bundle = createServices()
  bundle.setStored({ enabled: true, modes: { 'ws-beta': 'custom' } })
  const host = mount({ enabled: true, modes: { 'ws-beta': 'custom' } }, bundle.services)

  const added = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'standard' },
  }))
  assert.equal(added.status, 200)
  assert.equal(added.body.persisted, true)
  assert.deepEqual(added.body.assignments, { 'ws-beta': 'custom', 'ws-alpha': 'standard' })
  assert.deepEqual(added.body.warnings, [])
  assert.equal(bundle.edits.length, 1)
  assert.equal(bundle.edits[0].entry, host.ctx.fiber.entry)
  assert.deepEqual(bundle.edits[0].next, { enabled: true, modes: { 'ws-beta': 'custom', 'ws-alpha': 'standard' } })
  assert.deepEqual(bundle.stored(), { enabled: true, modes: { 'ws-beta': 'custom', 'ws-alpha': 'standard' } })

  const updated = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'custom' },
  }))
  assert.equal(updated.body.assignments['ws-alpha'], 'custom')

  const removed = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: null },
  }))
  assert.equal(removed.status, 200)
  assert.deepEqual(removed.body.assignments, { 'ws-beta': 'custom' })
  assert.deepEqual(bundle.stored(), { enabled: true, modes: { 'ws-beta': 'custom' } })

  const alias = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/state', body: { workspaceId: 'ws-beta', presetId: 'standard' },
  }))
  assert.equal(alias.status, 200)
  assert.deepEqual(alias.body.assignments, { 'ws-beta': 'standard' })

  const readBack = await jsonResponse(await request(host.route.handler))
  assert.deepEqual(readBack.body.assignments, { 'ws-beta': 'standard' })
  assert.deepEqual(bundle.edits.at(-1).next, { enabled: true, modes: { 'ws-beta': 'standard' } })
  host.dispose()
})

test('a persisted mapping is read back by a remount with the newly written config', async () => {
  const bundle = createServices()
  bundle.setStored({ enabled: true, modes: {} })
  const first = mount({ enabled: true, modes: {} }, bundle.services)
  const saved = await jsonResponse(await request(first.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'custom' },
  }))
  assert.equal(saved.status, 200)
  first.dispose()

  const reloadedConfig = bundle.stored()
  const second = mount(reloadedConfig, bundle.services)
  const state = await jsonResponse(await request(second.route.handler))
  assert.deepEqual(state.body.assignments, { 'ws-alpha': 'custom' })
  assert.equal(state.body.enabled, true)
  second.dispose()
})

test('a failed persistence write returns 200 with warnings and the in-memory mapping still applies', async () => {
  const bundle = createServices({
    configEditor: { async edit() { throw new Error('disk full') } },
  })
  const host = mount({ enabled: true, modes: {} }, bundle.services)
  const assigned = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'standard' },
  }))
  assert.equal(assigned.status, 200)
  assert.equal(assigned.body.ok, true)
  assert.equal(assigned.body.persisted, false)
  assert.deepEqual(assigned.body.assignments, { 'ws-alpha': 'standard' })
  assert.equal(assigned.body.warnings.length, 1)
  assert.match(assigned.body.warnings[0], /persisting it through the config editor failed \(disk full\)/)
  assert.match(assigned.body.warnings[0], /Host only/)

  const state = await jsonResponse(await request(host.route.handler))
  assert.equal(state.status, 200)
  assert.deepEqual(state.body.assignments, { 'ws-alpha': 'standard' })
  assert.deepEqual(state.body.warnings, [])

  const removed = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: null },
  }))
  assert.equal(removed.status, 200)
  assert.equal(removed.body.persisted, false)
  assert.deepEqual(removed.body.assignments, {})
  assert.equal(removed.body.warnings.length, 1)
  host.dispose()
})

test('a missing configEditor or Loader entry is a warning on 200, not a failed request', async () => {
  const bundle = createServices()
  delete bundle.services.configEditor
  const host = mount({ enabled: true, modes: {} }, bundle.services)
  const response = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'standard' },
  }))
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.assignments, { 'ws-alpha': 'standard' })
  assert.match(response.body.warnings[0], /configEditor service is unavailable/)
  host.dispose()
})

test('POST rejects invalid bodies with 400 and never edits state', async () => {
  const bundle = createServices()
  const host = mount({ enabled: true, modes: { 'ws-alpha': 'standard' } }, bundle.services)
  const badBodies = [
    '{not json',
    '[]',
    'null',
    '',
    JSON.stringify({}),
    JSON.stringify({ workspaceId: 'ws-alpha' }),
    JSON.stringify({ workspaceId: 'ws-alpha', presetId: '' }),
    JSON.stringify({ workspaceId: 'ws-alpha', presetId: 7 }),
    JSON.stringify({ workspaceId: '', presetId: null }),
  ]
  for (const body of badBodies) {
    const response = await jsonResponse(await request(host.route.handler, { method: 'POST', path: '/assign', body }))
    assert.equal(response.status, 400, `body: ${body}`)
    assert.equal(response.body.ok, false)
    assert.equal(typeof response.body.error, 'string')
  }
  assert.equal(bundle.edits.length, 0)
  const state = await jsonResponse(await request(host.route.handler))
  assert.deepEqual(state.body.assignments, { 'ws-alpha': 'standard' })
  host.dispose()
})

test('POST returns 404 for unknown workspace or preset and 400 for a broken preset', async () => {
  const bundle = createServices()
  const host = mount({ enabled: true, modes: {} }, bundle.services)

  const unknownWorkspace = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-nope', presetId: 'standard' },
  }))
  assert.equal(unknownWorkspace.status, 404)
  assert.match(unknownWorkspace.body.error, /unknown workspace: ws-nope/)

  const unknownPreset = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'nope' },
  }))
  assert.equal(unknownPreset.status, 404)
  assert.match(unknownPreset.body.error, /unknown agent preset: nope/)

  const broken = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'plan' },
  }))
  assert.equal(broken.status, 400)
  assert.match(broken.body.error, /unavailable: missing dependency/)

  const unknownOnCancel = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-nope', presetId: null },
  }))
  assert.equal(unknownOnCancel.status, 404)
  assert.equal(bundle.edits.length, 0)
  host.dispose()
})

test('POST without the agentPresets service still allows clearing and rejects unknown presets', async () => {
  const bundle = createServices()
  delete bundle.services.agentPresets
  const host = mount({ enabled: true, modes: { 'ws-alpha': 'standard' } }, bundle.services)
  const cleared = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: null },
  }))
  assert.equal(cleared.status, 200)
  assert.deepEqual(cleared.body.assignments, {})
  const rejected = await jsonResponse(await request(host.route.handler, {
    method: 'POST', path: '/assign', body: { workspaceId: 'ws-alpha', presetId: 'standard' },
  }))
  assert.equal(rejected.status, 404)
  assert.match(rejected.body.error, /unknown agent preset: standard/)
  host.dispose()
})

test('the handler refuses a missing peer with 403, and checks method, path and body size', async () => {
  const bundle = createServices()
  const host = mount({ enabled: true, modes: { 'ws-alpha': 'standard' } }, bundle.services)

  for (const peer of [undefined, null]) {
    const direct = await request(host.route.handler, { peer })
    assert.equal(direct.status, 403)
    assert.deepEqual(JSON.parse(direct.text), { ok: false, error: 'forbidden' })
  }

  const notFound = await jsonResponse(await request(host.route.handler, { path: '/elsewhere' }))
  assert.equal(notFound.status, 404)
  const getAssign = await jsonResponse(await request(host.route.handler, { path: '/assign' }))
  assert.equal(getAssign.status, 405)
  const putState = await jsonResponse(await request(host.route.handler, { method: 'PUT', path: '/state' }))
  assert.equal(putState.status, 405)

  const oversized = await jsonResponse(await request(host.route.handler, {
    method: 'POST',
    path: '/assign',
    body: JSON.stringify({ workspaceId: 'ws-alpha', presetId: 'standard', padding: 'x'.repeat(140 * 1024) }),
  }))
  assert.equal(oversized.status, 413)
  assert.match(oversized.body.error, /request body exceeds/)
  assert.equal(bundle.edits.length, 0)

  const plainText = await jsonResponse(await request(host.route.handler, {
    method: 'POST',
    path: '/assign',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ workspaceId: 'ws-alpha', presetId: 'standard' }),
  }))
  assert.equal(plainText.status, 415)
  assert.match(plainText.body.error, /application\/json/)
  assert.equal(bundle.edits.length, 0)
  host.dispose()
})

test('unloading runs the route disposer and clears the prefix registration', async () => {
  const bundle = createServices()
  const host = mount({ enabled: true, modes: {} }, bundle.services)
  assert.equal(bundle.routes.length, 1)
  host.dispose()
  assert.equal(bundle.routes.length, 0)
})

test('a throwing webServer.register is reported as a warning and does not fail mount', () => {
  const warnings = []
  const services = createServices({
    webServer: { register() { throw new Error('duplicate prefix') } },
  }).services
  const host = createHost(services, {})
  host.ctx.logger = { warn: (line) => warnings.push(line) }
  assert.doesNotThrow(() => apply(host.ctx, {}))
  assert.ok(warnings.some((line) => line.includes('registering /workspace-mode-api failed')))
  assert.doesNotThrow(() => host.dispose())
})
