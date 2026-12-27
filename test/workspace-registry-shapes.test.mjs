/**
 * A dsh 0.4.0 workspace registry lists records that name no directory.
 *
 * Workspace record v2 → v3 took `path` off the entry: a record now owns a
 * default environment, and the environment holds the directories, main one
 * first. Every feature that keys a file by "the workspace path" read
 * `entry.path` off the registry's `list()`, so on 0.4.0 the MCP page listed
 * no project server, the skills page no project scope and the session manager
 * no group — and the MCP tier's reconciliation read the empty result as
 * "every workspace was removed" and forgot each live one on the page's next
 * poll.
 *
 * These cases mount the plugin over a v3-shaped registry and ask each page
 * what it lists. The v2 shape stays covered by every other workspace test,
 * whose stubs still list `{ path }`.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, it } from 'node:test'

// STATE_PATH is derived from homedir() when the module is evaluated, so point
// HOME at a scratch directory *before* the dynamic import below.
const scratchHome = mkdtempSync(join(tmpdir(), 'dsh-smkit-wsshape-'))
process.env.HOME = scratchHome
process.env.USERPROFILE = process.env.HOME // Windows: homedir() 读 USERPROFILE 而非 HOME
process.env.DSH_HOME = join(scratchHome, '.dsh')
mkdirSync(process.env.DSH_HOME, { recursive: true })
writeFileSync(join(process.env.DSH_HOME, 'mcp-manager.json'), JSON.stringify({
  servers: [],
  workspaceTokens: {},
  onDemandToolInjection: false,
}))

const makeDir = (prefix) => realpathSync(mkdtempSync(join(tmpdir(), prefix)))
/** The main directory of the test workspace, and a later one of its environment. */
const wsDir = makeDir('dsh-smkit-wsshape-ws-')
const extraDir = makeDir('dsh-smkit-wsshape-extra-')
const SESSION = 'session-shapes'
const STAMP = '2026-12-27T00:00:00.000Z'

/** A v3 environment: an ordered directory list, the main directory first. */
const environment = {
  id: 'env-1',
  resources: [{ kind: 'dir', path: wsDir }, { kind: 'dir', path: extraDir }],
  createdAt: STAMP,
  updatedAt: STAMP,
}

/** A v3 workspace record: a title, a default environment, and no directory. */
const record = {
  id: 'ws-1',
  title: 'My Board',
  defaultEnvironmentId: 'env-1',
  sessionIds: [SESSION],
  createdAt: STAMP,
  updatedAt: STAMP,
}

/** The registry as 0.4.0 serves it: `list()` records plus the environment store. */
function registryOf(records) {
  return {
    list: () => records,
    environments: {
      require: (id) => {
        if (id !== environment.id) throw new Error(`unknown environment '${id}'`)
        return environment
      },
      get: (id) => (id === environment.id ? environment : undefined),
      mainDirectory: () => environment.resources[0].path,
    },
    archivedSessionIds: [],
  }
}

// The project config the MCP tier discovers, and the v3 storage the skills
// page reads titles from.
const config = join(wsDir, '.dsh', 'dshmm', 'mcp.json')
mkdirSync(join(wsDir, '.dsh', 'dshmm'), { recursive: true })
writeFileSync(config, JSON.stringify({
  mcpServers: { 'ws-board': { type: 'stdio', command: 'node', args: [] } },
}))
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeFileSync(join(process.env.DSH_HOME, 'storages', 'workspace.json'), JSON.stringify({
  unit: { name: 'workspace', version: 3 },
  global: { initialized: true, defaultWorkspaceId: 'ws-1', workspaceIds: ['ws-1'], archivedSessionIds: [], pinnedSessionIds: [] },
  tables: { workspaces: { 'ws-1': record }, environments: { 'env-1': environment } },
}))

const { apply } = await import('../lib/index.js')
const { workspaceDirectoriesOf, workspaceDirectoryOf } =
  await import('../lib/host/platform/util/workspaces.js')
after(() => {
  rmSync(scratchHome, { recursive: true, force: true })
  rmSync(wsDir, { recursive: true, force: true })
  rmSync(extraDir, { recursive: true, force: true })
})

/**
 * Minimal ctx: route mounting, the registry under test, the sessions the
 * manager lists, and an agents registry whose create/resume drive the
 * workspace-scoping decorator.
 */
function makeCtx({ registry, sessions }) {
  const routes = []
  const disposers = []
  const collectEffect = (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  }
  const agent = {
    id: SESSION,
    session: { header: { cwd: wsDir } },
    ctx: {
      tools: {
        register: () => () => {},
        restrict: () => () => {},
        schemas: () => [],
        get: () => undefined,
        execute: async () => ({}),
      },
    },
  }
  const agents = {
    create: (options) => options.setup({ effect: collectEffect }, agent),
    resume: (options) => options.setup({ effect: collectEffect }, agent),
  }
  const services = { workspaceRegistry: registry, sessions, agents: { get: () => undefined } }
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: { guard: () => () => {}, register: () => () => {}, restrict: () => () => {}, execute: async () => ({}) },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    get: (name) => services[name],
    on: () => () => {},
    inject: (names, callback) => {
      if (typeof callback !== 'function') return { dispose: () => {} }
      if (names.includes('webServer')) {
        callback({ webServer: ctx.webServer, get: () => undefined, effect: collectEffect })
      }
      if (names.includes('agents')) callback({ agents, effect: collectEffect })
      return { dispose: () => {} }
    },
    effect: collectEffect,
  }
  apply(ctx)
  const dispose = () => { for (const fn of disposers.reverse()) { try { fn() } catch {} } }
  return { handler: routes[0]?.handler, agents, dispose }
}

/** Call the mounted route with a minimal req/res pair. */
async function request(handler, method, path, body) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = {
    method,
    url: path,
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator]() { for (const chunk of payload) yield chunk },
  }
  const res = {
    code: 0,
    body: '',
    writeHead(code) { this.code = code },
    end(chunk) { this.body = chunk ?? '' },
  }
  await handler(req, res)
  return { code: res.code, json: res.body ? JSON.parse(res.body) : undefined }
}

const settleMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Poll until `condition` yields a truthy value; fail the test on timeout. */
async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await condition()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out waiting for the workspace transport')
    await settleMs(50)
  }
}

/** A dependency-free MCP stub: answers initialize and tools/list. */
function startStub() {
  const server = createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain' })
      res.end()
      return
    }
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      let payload = {}
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch {}
      if (payload.id === undefined) { res.writeHead(202); res.end(); return }
      const result = payload.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'shapes-stub', version: '1' } }
        : payload.method === 'tools/list'
          ? { tools: [{ name: 'echo', description: 'echo back', inputSchema: { type: 'object' } }] }
          : {}
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/mcp`,
        async close() {
          server.closeAllConnections?.()
          await new Promise((done) => server.close(done))
        },
      })
    })
  })
}

it('reads the directories off either generation of workspace record', () => {
  const registry = registryOf([record])
  assert.deepEqual(
    workspaceDirectoriesOf(registry, record),
    [wsDir, extraDir],
    "v3: the default environment's directories, main first",
  )
  assert.equal(workspaceDirectoryOf(registry, record), wsDir)
  assert.deepEqual(
    workspaceDirectoriesOf(registry, { id: 'ws-2', path: wsDir }),
    [wsDir],
    'v2: the record\u2019s own path',
  )
  assert.deepEqual(
    workspaceDirectoriesOf(
      { environments: { get: (id) => (id === 'env-1' ? environment : undefined) } },
      record,
    ),
    [wsDir, extraDir],
    'a store that only offers get',
  )
  assert.deepEqual(
    workspaceDirectoriesOf({ environments: { mainDirectory: () => wsDir } }, record),
    [wsDir],
    'a store that only answers the main directory',
  )
  assert.deepEqual(
    workspaceDirectoriesOf(registry, { ...record, defaultEnvironmentId: 'env-x' }),
    [],
    'an environment the registry does not hold',
  )
  assert.deepEqual(
    workspaceDirectoriesOf(registry, { id: 'ws-2', title: 'Nowhere' }),
    [],
    'a record naming no directory in either shape',
  )
  assert.deepEqual(workspaceDirectoriesOf(registry, null), [])
  assert.equal(workspaceDirectoryOf(registry, { id: 'ws-2' }), undefined)
})

it('lists a v3 workspace and its project servers on the MCP page', async () => {
  const { handler, dispose } = makeCtx({ registry: registryOf([record]) })
  try {
    const { code, json } = await request(handler, 'GET', '/smkit/api/workspaces')
    assert.equal(code, 200)
    assert.equal(json.workspaces.length, 1)
    assert.equal(json.workspaces[0].path, wsDir, 'keyed by the main directory, as `path` used to be')
    assert.deepEqual(
      json.workspaces[0].servers.map((server) => [server.name, server.status]),
      [['ws-board', 'configured']],
    )
  } finally {
    dispose()
  }
})

it('keeps a live workspace the registry lists in its v3 shape', async () => {
  const stub = await startStub()
  writeFileSync(config, JSON.stringify({
    mcpServers: { 'ws-board': { type: 'http', url: stub.url, authMode: 'none' } },
  }))
  const { handler, agents, dispose } = makeCtx({ registry: registryOf([record]) })
  try {
    await agents.create({ setup: async () => {} })
    await waitFor(async () => {
      const current = await request(handler, 'GET', '/smkit/api/workspaces')
      const workspace = current.json.workspaces.find((entry) => entry.path === wsDir)
      return workspace?.servers[0]?.status === 'connected' ? workspace : undefined
    })
    // The page's next poll reconciles against the registry: the workspace is
    // still listed, so nothing of it is released.
    const polled = await request(handler, 'GET', '/smkit/api/workspaces')
    assert.equal(polled.json.workspaces.length, 1)
    assert.equal(polled.json.workspaces[0].servers[0].status, 'connected')
  } finally {
    dispose()
    await stub.close()
  }
})

it('forgets nothing when the registry lists a shape this build cannot read', async () => {
  const stub = await startStub()
  writeFileSync(config, JSON.stringify({
    mcpServers: { 'ws-board': { type: 'http', url: stub.url, authMode: 'none' } },
  }))
  // Neither a `path` nor a resolvable environment: some later generation's
  // record, from this build's point of view. The answer is "unknown", which
  // must never read as "every workspace was removed".
  const { handler, agents, dispose } = makeCtx({ registry: registryOf([{ id: 'ws-9', title: 'Future' }]) })
  try {
    await agents.create({ setup: async () => {} })
    await waitFor(async () => {
      const current = await request(handler, 'GET', '/smkit/api/workspaces')
      return current.json.workspaces[0]?.servers[0]?.status === 'connected'
    })
    const polled = await request(handler, 'GET', '/smkit/api/workspaces')
    assert.equal(polled.json.workspaces.length, 1, 'the live workspace must survive an unreadable registry')
    assert.equal(polled.json.workspaces[0].servers[0].status, 'connected')
  } finally {
    dispose()
    await stub.close()
  }
})

it('accepts every directory of a v3 workspace as a known path', async () => {
  const { handler, dispose } = makeCtx({ registry: registryOf([record]) })
  try {
    const before = JSON.parse(readFileSync(config, 'utf8'))
    for (const path of [wsDir, extraDir]) {
      const { code, json } = await request(handler, 'POST', '/smkit/api/workspaces/servers/delete', {
        path,
        name: 'no-such-server',
      })
      assert.notEqual(code, 403, `${path}: a registered directory must not be refused as unknown`)
      assert.equal(code, 200, JSON.stringify(json))
    }
    assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), before, 'deleting a name the config lacks changes nothing')
  } finally {
    dispose()
  }
})

it('offers the v3 workspace as a project scope on the skills page, titled from v3 storage', async () => {
  const { handler, dispose } = makeCtx({ registry: registryOf([record]) })
  try {
    const { code, json } = await request(handler, 'GET', '/smkit/api/skills/workspaces')
    assert.equal(code, 200)
    assert.deepEqual(json.workspaces, [{ path: wsDir, title: 'My Board' }])
  } finally {
    dispose()
  }
})

it('groups sessions under a v3 workspace in the session manager', async () => {
  const sessions = {
    list: () => [{ header: { id: SESSION, cwd: wsDir, createdAt: 1_710_000_000_000 }, seq: 1 }],
  }
  const { handler, dispose } = makeCtx({ registry: registryOf([record]), sessions })
  try {
    const { code, json } = await request(handler, 'GET', '/smkit/api/sessions/manager')
    assert.equal(code, 200)
    assert.deepEqual(json.workspaces, [{ workspaceId: 'ws-1', path: wsDir, title: 'My Board' }])
    assert.equal(json.sessions.length, 1)
    assert.equal(json.sessions[0].workspaceId, 'ws-1')
  } finally {
    dispose()
  }
})
