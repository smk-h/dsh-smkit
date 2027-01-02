/**
 * The device view's host half: the parser, and the one aggregated route.
 *
 * What is worth pinning is the set of promises `shared/mcp/devices.ts` makes:
 *
 * - a password the server reported never reaches the response — it becomes
 *   `hasPassword`, and a deep walk over the answer finds no secret field;
 * - "enabled" follows the toolkit's own conventions (`host: "none"`,
 *   `port: "none"`, `serialNo: "sn_none"` or absent, the `sn_` marker);
 * - one device whose block does not parse is marked on its own, while the rest
 *   of the inventory stays whole;
 * - the route asks only the connections whose snapshot lists `device_info_tool`,
 *   in either tier, two calls each, and shapes a failure as that provider's own
 *   `error` rather than a failing request.
 *
 * The MCP endpoint is a stubbed `fetch` (the same shape `mcp-debug.test.mjs`
 * uses): the assertions are about the JSON-RPC traffic the plugin emits.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, it } from 'node:test'

// STATE_PATH is derived from homedir() when the module is evaluated, so point
// HOME at a scratch directory *before* the dynamic import below.
const scratchHome = mkdtempSync(join(tmpdir(), 'dsh-smkit-devices-'))
process.env.HOME = scratchHome
process.env.USERPROFILE = process.env.HOME
mkdirSync(join(scratchHome, '.dsh'), { recursive: true })

const {
  apply,
  DEVICE_INFO_TOOL,
  collectProviders,
  defaultDeviceOf,
  parseDeviceInventory,
  textOfResult,
} = await import('../lib/index.js')
after(() => rmSync(scratchHome, { recursive: true, force: true }))

/* ------------------------------------------------------------ the parser */

/** What the toolkit's `{ device: "all" }` answers for two devices: the compact form. */
const ALL_TEXT = [
  '--- Device: board-a ---',
  '[SSH]',
  '{',
  '  "host": "192.168.16.109",',
  '  "port": 22,',
  '  "username": "root",',
  '  "password": "s3cret-ssh",',
  '  "keyProvider": { "mode": "file", "challengeFilePath": "./challenge.txt", "pollInterval": 500 }',
  '}',
  '[Serial]',
  '{',
  '  "port": "COM4",',
  '  "baudRate": 115200,',
  '  "loginUsername": "root",',
  '  "loginPassword": "s3cret-serial",',
  '  "keyProvider": { "mode": "file" }',
  '}',
  '[ADB]',
  '{',
  '  "serialNo": "sn_none"',
  '}',
  '',
  '--- Device: board-b ---',
  '[SSH]',
  '{ "host": "none", "port": 22, "username": "sumu", "password": "root" }',
  '[Serial]',
  '{ "port": "tcp://127.0.0.1:4444", "baudRate": 115200 }',
  '[ADB]',
  '{ "serialNo": "sn_43b1e5fe7b186666" }',
  '',
].join('\n')

/** Every key anywhere under `value`. */
function keysEverywhere(value, out = new Set()) {
  if (value === null || typeof value !== 'object') return out
  for (const [key, inner] of Object.entries(value)) {
    out.add(key)
    keysEverywhere(inner, out)
  }
  return out
}

it('parses the compact all-listing into devices in server order', () => {
  const parsed = parseDeviceInventory(ALL_TEXT)
  assert.equal(parsed.empty, false)
  assert.equal(parsed.raw, undefined)
  assert.deepEqual(parsed.devices.map((device) => device.name), ['board-a', 'board-b'])
  const [a, b] = parsed.devices
  assert.deepEqual(a.ssh, {
    enabled: true,
    host: '192.168.16.109',
    port: 22,
    username: 'root',
    hasPassword: true,
    keyProvider: { mode: 'file', challengeFilePath: './challenge.txt', pollInterval: 500 },
  })
  assert.deepEqual(a.serial, {
    enabled: true,
    port: 'COM4',
    baudRate: 115200,
    loginUsername: 'root',
    hasPassword: true,
    keyProvider: { mode: 'file' },
  })
  assert.deepEqual(a.adb, { bound: false }, 'sn_none is the toolkit\'s "not bound"')
  assert.equal(a.isDefault, false, 'the listing itself never says which one is default')
  assert.equal(a.raw, undefined)
  // board-b: SSH switched off by the toolkit's own marker, a TCP serial endpoint, a bound ADB.
  assert.equal(b.ssh.enabled, false)
  assert.equal(b.ssh.host, 'none')
  assert.equal(b.serial.enabled, true)
  assert.equal(b.serial.port, 'tcp://127.0.0.1:4444')
  assert.equal(b.serial.loginUsername, undefined, 'fields the toolkit did not send stay absent')
  assert.equal(b.serial.hasPassword, false)
  assert.deepEqual(b.adb, { bound: true, serialNo: '43b1e5fe7b186666' }, 'the sn_ marker is not the serial')
})

it('drops every password on the way in', () => {
  const parsed = parseDeviceInventory(ALL_TEXT)
  const keys = keysEverywhere(parsed)
  for (const secret of ['password', 'loginPassword']) {
    assert.equal(keys.has(secret), false, `${secret} must not reach the view`)
  }
  assert.equal(JSON.stringify(parsed).includes('s3cret'), false, 'no secret value survives anywhere')
  // The booleans still tell the truth about what the server had.
  assert.deepEqual(parsed.devices.map((device) => [device.ssh.hasPassword, device.serial.hasPassword]), [[true, true], [true, false]])
  // A nested secret-looking key inside keyProvider is dropped too, the rest of it kept.
  const [device] = parseDeviceInventory(
    '--- Device: x ---\n[SSH]\n{ "host": "h", "password": "p", "keyProvider": { "mode": "file", "token": "t", "keyFilePath": "k.txt" } }',
  ).devices
  assert.deepEqual(device.ssh.keyProvider, { mode: 'file', keyFilePath: 'k.txt' })
})

it("follows the toolkit's conventions for a channel that is off", () => {
  const text = [
    '--- Device: off ---',
    '[SSH]',
    '{ "host": "none", "port": 22, "username": "root", "password": "root" }',
    '[Serial]',
    '{ "port": "none", "baudRate": 115200 }',
    '[ADB]',
    '{}',
    '',
    '--- Device: stm ---',
    '[Serial]',
    '{ "port": "COM4", "baudRate": 115200, "lineEnding": "\\r\\n" }',
    '[ADB]',
    '{ "serialNo": "" }',
    '',
  ].join('\n')
  const [off, stm] = parseDeviceInventory(text).devices
  assert.equal(off.ssh.enabled, false)
  assert.equal(off.serial.enabled, false)
  assert.deepEqual(off.adb, { bound: false }, 'an absent serialNo is unbound')
  assert.deepEqual(stm.adb, { bound: false }, 'so is an empty one')
  assert.equal(stm.ssh.enabled, false, 'no [SSH] block at all reads as off')
  assert.equal(stm.serial.lineEnding, '\r\n', 'escaped control characters arrive decoded')
})

it('parses the single-device form, CRLF input, and the empty-config answer', () => {
  const single = parseDeviceInventory('Device: board-a\n\n[SSH]\n{ "host": "h", "port": 22 }\n\n[Serial]\n{ "port": "none" }\n\n[ADB]\n{ "serialNo": "sn_none" }\n')
  assert.deepEqual(single.devices.map((device) => device.name), ['board-a'])
  assert.equal(single.devices[0].ssh.enabled, true)

  const crlf = parseDeviceInventory(ALL_TEXT.replace(/\n/g, '\r\n'))
  assert.deepEqual(crlf.devices.map((device) => device.name), ['board-a', 'board-b'])

  assert.deepEqual(parseDeviceInventory('No devices configured.'), { devices: [], empty: true })
  assert.deepEqual(parseDeviceInventory('No devices configured.\n'), { devices: [], empty: true })
})

it('marks only the device whose block does not parse, and keeps the whole answer when no head is found', () => {
  const text = [
    '--- Device: good ---',
    '[SSH]',
    '{ "host": "h", "port": 22 }',
    '',
    '--- Device: bad ---',
    '[SSH]',
    '{ this is not json',
    '[Serial]',
    '{ "port": "COM3" }',
    '',
    '--- Device: nothing ---',
    'the toolkit changed its format entirely',
    '',
  ].join('\n')
  const parsed = parseDeviceInventory(text)
  assert.equal(parsed.devices.length, 3)
  assert.equal(parsed.devices[0].raw, undefined)
  assert.equal(parsed.devices[0].ssh.enabled, true)
  assert.equal(parsed.devices[1].raw, '[SSH]\n{ this is not json\n[Serial]\n{ "port": "COM3" }')
  assert.equal(parsed.devices[1].serial.port, 'COM3', 'the sections that did parse still count')
  assert.equal(parsed.devices[2].raw, 'the toolkit changed its format entirely', 'a block with no section head is not a device')
  assert.equal(parsed.raw, undefined, 'the inventory as a whole is fine')

  const headless = parseDeviceInventory('some prose without a single Device: head')
  assert.deepEqual(headless, { devices: [], empty: false, raw: 'some prose without a single Device: head' })
  assert.deepEqual(parseDeviceInventory(''), { devices: [], empty: false, raw: '' })
})

it('reads the default device name out of a bare answer', () => {
  assert.equal(defaultDeviceOf('Device: board-b\n\n[SSH]\n{ "host": "none" }'), 'board-b')
  assert.equal(defaultDeviceOf('--- Device: board-b ---\n[SSH]\n{}'), 'board-b')
  assert.equal(defaultDeviceOf('Device:   spaced  \n[SSH]\n{}'), 'spaced')
  assert.equal(defaultDeviceOf('No devices configured.'), undefined)
  assert.equal(defaultDeviceOf(''), undefined)
})

it('joins the text blocks of a call answer', () => {
  assert.equal(textOfResult({ content: [{ type: 'text', text: 'a' }, { type: 'image', data: 'x' }, { type: 'text', text: 'b' }] }), 'a\nb')
  assert.equal(textOfResult({ content: [], text: 'bare' }), 'bare')
  assert.equal(textOfResult({}), '')
})

/* -------------------------------------------------------- provider lookup */

/** A live connection shaped the way the runtime holds one. */
function liveConnection(handle) {
  return { sessionId: null, status: 'connected', error: '', toolCount: handle.tools.length, tools: new Map(), handle, transport: null }
}

/** A handle whose snapshot lists `names`, with a `call` that records what it was asked. */
function handleListing(names) {
  const calls = []
  return {
    kind: 'http',
    sessionId: null,
    transport: null,
    closed: false,
    tools: names.map((name) => ({ name })),
    call: async (name, args) => {
      calls.push({ name, args })
      return { content: [{ type: 'text', text: 'Device: a\n[SSH]\n{}' }] }
    },
    calls,
  }
}

it('finds the providers in both tiers and asks only connections that list the tool', () => {
  const provider = handleListing(['device_info_tool', 'greet_tool'])
  const other = handleListing(['greet_tool'])
  const closed = handleListing(['device_info_tool'])
  closed.closed = true
  const wsProvider = handleListing(['device_info_tool'])
  const runtime = {
    state: { servers: [{ id: 'g1', name: 'embedded-board' }, { id: 'g2', name: 'plain' }, { id: 'g3', name: 'gone' }] },
    live: new Map([
      ['g1', liveConnection(provider)],
      ['g2', liveConnection(other)],
      ['g9', liveConnection(closed)],
    ]),
    workspaces: new Map([
      ['/proj/a', { path: '/proj/a', rawPath: 'C:\\proj\\a', servers: new Map([['board', { server: { id: 'ws-a', name: 'board' }, handle: wsProvider }]]) }],
      ['/proj/b', { path: '/proj/b', rawPath: '', servers: new Map([['dormant', { server: { id: 'ws-b', name: 'dormant' }, handle: null }]]) }],
    ]),
  }
  const providers = collectProviders({ runtime })
  assert.deepEqual(
    providers.map((entry) => [entry.id, entry.name, entry.scope]),
    [
      ['g1', 'embedded-board', ''],
      ['ws-a', 'board', 'C:\\proj\\a'],
    ],
    'the global tier first, then the workspace; a closed handle, a server without the tool and a stale live record are all skipped',
  )
  assert.equal(providers[0].handle, provider)
  assert.equal(providers[1].handle, wsProvider)
})

/* --------------------------------------------------------------- the route */

/**
 * An empty profile file before each mount. `authMode: 'none'` passes the
 * credential gate, so a mount auto-connects every server the file lists — and
 * the servers an earlier route test registered would answer this one's stub.
 */
function freshProfile() {
  writeFileSync(
    join(scratchHome, '.dsh', 'mcp-manager.json'),
    JSON.stringify({ servers: [], workspaceTokens: {}, onDemandToolInjection: false }),
  )
}

/** Minimal ctx: enough for apply() to mount its routes without a real harness. */
function makeCtx(services = {}) {
  const routes = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: {
      register: () => () => {},
      restrict: () => () => {},
      guard: () => () => {},
      execute: async () => ({ content: [] }),
    },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    get: (name) => services[name],
    on: () => () => {},
    inject: (names, callback) => {
      if (typeof callback === 'function' && names.includes('webServer')) {
        callback({
          webServer: ctx.webServer,
          get: (name) => services[name],
          effect: (fn) => { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
        })
      }
      return { dispose: () => {} }
    },
    effect: (fn) => { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  }
  apply(ctx)
  return { handler: routes[0]?.handler }
}

/** Call the mounted route with a minimal req/res pair. */
async function request(handler, method, path) {
  const req = { method, url: path, headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator]() {} }
  const res = { code: 0, body: '', writeHead(code) { this.code = code }, end(chunk) { this.body = chunk ?? '' } }
  await handler(req, res)
  return { code: res.code, json: res.body ? JSON.parse(res.body) : undefined }
}

/**
 * An MCP endpoint shaped like embedded-mcp-toolkit: it lists `device_info_tool`
 * (unless the URL ends in `/plain`) and answers each `tools/call` with whatever
 * `answer(url, name, args)` returns.
 * @returns the JSON-RPC calls the plugin sent, and a restore.
 */
function stubToolkitFetch(answer) {
  const real = globalThis.fetch
  const sent = []
  globalThis.fetch = async (url, options = {}) => {
    const payload = JSON.parse(String(options.body ?? '{}'))
    sent.push({ url: String(url), method: payload.method, params: payload.params })
    let result = {}
    if (payload.method === 'initialize') {
      result = { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'toolkit-stub', version: '2.3.0' } }
    } else if (payload.method === 'tools/list') {
      const tools = [{ name: 'greet_tool', description: 'greet', inputSchema: { type: 'object' } }]
      if (!String(url).endsWith('/plain')) tools.push({ name: 'device_info_tool', description: 'devices', inputSchema: { type: 'object' } })
      result = { tools }
    } else if (payload.method === 'tools/call') {
      result = answer(String(url), payload.params?.name, payload.params?.arguments ?? {}) ?? {}
    }
    return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }) }
  }
  return { sent, restore() { globalThis.fetch = real } }
}

const textResult = (text) => ({ content: [{ type: 'text', text }] })

/** POST a JSON body through the mounted route. */
async function post(handler, path, body) {
  const payload = [Buffer.from(JSON.stringify(body))]
  const req = { method: 'POST', url: path, headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator]() { for (const chunk of payload) yield chunk } }
  const res = { code: 0, body: '', writeHead(code) { this.code = code }, end(chunk) { this.body = chunk ?? '' } }
  await handler(req, res)
  return { code: res.code, json: res.body ? JSON.parse(res.body) : undefined }
}

/** Register and connect one HTTP server through the real route. */
async function addServer(handler, name, url = 'http://127.0.0.1:9/mcp') {
  const created = await post(handler, '/smkit/api/servers', { name, type: 'http', url, authMode: 'none' })
  assert.equal(created.code, 201)
  const connected = await post(handler, `/smkit/api/servers/${created.json.server.id}/connect`, {})
  assert.equal(connected.json.server.status, 'connected')
  return created.json.server.id
}

/** The toolkit's answers for a healthy server: the listing, and board-b as the default. */
const healthyAnswers = (_url, name, args) => {
  if (name !== DEVICE_INFO_TOOL) return textResult('hi')
  return textResult(args.device === 'all' ? ALL_TEXT : 'Device: board-b\n[SSH]\n{}')
}

it('aggregates every connected provider with two calls each and marks the default device', async () => {
  const stub = stubToolkitFetch(healthyAnswers)
  try {
    freshProfile()
    const { handler } = makeCtx()
    const id = await addServer(handler, 'embedded-board')
    // A second server that does not list the tool: configured, connected, never asked.
    await addServer(handler, 'plain', 'http://127.0.0.1:9/plain')

    const answered = await request(handler, 'GET', '/smkit/api/devices')
    assert.equal(answered.code, 200)
    assert.equal(answered.json.providers.length, 1, 'only the server that lists the tool is a provider')
    const [provider] = answered.json.providers
    assert.equal(provider.id, id)
    assert.equal(provider.name, 'embedded-board')
    assert.equal(provider.scope, '')
    assert.equal(provider.state, 'ok')
    assert.equal(typeof provider.durationMs, 'number')
    assert.deepEqual(provider.devices.map((device) => [device.name, device.isDefault]), [['board-a', false], ['board-b', true]])
    assert.equal(typeof answered.json.at, 'number')

    const calls = stub.sent.filter((entry) => entry.method === 'tools/call')
    assert.deepEqual(
      calls.map((entry) => entry.params),
      [
        { name: 'device_info_tool', arguments: { device: 'all' } },
        { name: 'device_info_tool', arguments: {} },
      ],
      'two calls per provider: the listing and the default device\'s name',
    )
    assert.equal(keysEverywhere(answered.json).has('password'), false)
  } finally {
    stub.restore()
  }
})

it('answers an empty list when nothing provides the tool', async () => {
  const stub = stubToolkitFetch(healthyAnswers)
  try {
    freshProfile()
    const { handler } = makeCtx()
    await addServer(handler, 'plain', 'http://127.0.0.1:9/plain')
    const answered = await request(handler, 'GET', '/smkit/api/devices')
    assert.equal(answered.code, 200)
    assert.deepEqual(answered.json.providers, [])
    assert.equal(typeof answered.json.at, 'number')
    assert.equal(stub.sent.filter((entry) => entry.method === 'tools/call').length, 0, 'nothing was asked')
  } finally {
    stub.restore()
  }
})

it('shapes a failing provider as that provider alone, the others whole', async () => {
  const stub = stubToolkitFetch((url, name, args) => {
    if (name !== DEVICE_INFO_TOOL) return textResult('hi')
    if (url.endsWith('/broken')) {
      return args.device === 'all' ? { isError: true, content: [{ type: 'text', text: 'config.yaml is unreadable' }] } : textResult('')
    }
    return textResult(args.device === 'all' ? ALL_TEXT : 'Device: board-b\n[SSH]\n{}')
  })
  try {
    freshProfile()
    const { handler } = makeCtx()
    await addServer(handler, 'broken', 'http://127.0.0.1:9/broken')
    await addServer(handler, 'whole', 'http://127.0.0.1:9/whole')
    const answered = await request(handler, 'GET', '/smkit/api/devices')
    assert.equal(answered.code, 200, 'a failing provider is still a 200')
    assert.deepEqual(
      answered.json.providers.map((provider) => [provider.name, provider.state]),
      [['broken', 'error'], ['whole', 'ok']],
      'in registration order: the global tier as the config lists it',
    )
    assert.equal(answered.json.providers[0].error, 'config.yaml is unreadable')
    assert.deepEqual(answered.json.providers[0].devices, [])
    assert.equal(answered.json.providers[1].devices.length, 2)
    assert.equal(answered.json.providers[1].raw, undefined)
  } finally {
    stub.restore()
  }
})

it('reports the empty-config answer as empty, not as an error', async () => {
  const stub = stubToolkitFetch((_url, name) => textResult(name === DEVICE_INFO_TOOL ? 'No devices configured.' : 'hi'))
  try {
    freshProfile()
    const { handler } = makeCtx()
    await addServer(handler, 'bare')
    const answered = await request(handler, 'GET', '/smkit/api/devices')
    assert.equal(answered.json.providers[0].state, 'empty')
    assert.equal(answered.json.providers[0].error, undefined)
  } finally {
    stub.restore()
  }
})
