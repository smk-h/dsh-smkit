/**
 * The debug page's browser half: what it seats, and what a call sends.
 *
 * Two things are worth pinning here, and neither is markup:
 *
 * - the pair of seats. A `main` page nobody can open, or a rail entry whose id
 *   names no `main` key, is a dead page that still looks wired up — so the two
 *   ids are asserted against each other, and against the label the rail shows.
 * - the request the run button makes. The page is the only place that turns a
 *   form (string values) into an `arguments` object, and the host re-sends what
 *   it is handed; a coercion bug here is a silently different tool call, which
 *   is exactly what a debug surface must not do.
 *
 * The bundle runs in a VM with a hook harness and a stubbed `fetch`; nothing is
 * rendered, and no DOM exists.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { it } from 'node:test'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

const ONE_SERVER = {
  servers: [
    {
      id: 'srv-1',
      name: 'stub',
      type: 'stdio',
      enabled: true,
      status: 'connected',
      toolCount: 1,
      serverInfo: { name: 'debug-stub', version: '9.9.9' },
      tools: [
        {
          name: 'echo',
          publicName: 'mcp__stub__echo',
          description: 'Echo the text back',
          parameters: {
            properties: {
              text: { type: 'string' },
              count: { type: 'number' },
              mode: { type: 'string', enum: ['fast', 'slow'] },
            },
            required: ['text'],
          },
        },
      ],
      error: '',
      command: 'node',
      args: ['stub.js'],
    },
  ],
}

const response = (body, ok = true, status = 200) => ({ ok, status, json: async () => body })
const settle = () => new Promise((resolve) => setImmediate(resolve))

/** Every string under one node, flattened — how a case finds a row by its name. */
function flatten(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return (node.children ?? []).map(flatten).join(' ')
}

/** One server whose tools span several first-letter buckets, including non-letters. */
const GROUPED_SERVER = {
  servers: [
    {
      ...ONE_SERVER.servers[0],
      toolCount: 5,
      tools: [
        { name: 'zeta', publicName: 'mcp__stub__zeta', description: 'Last letter', parameters: { properties: {} } },
        { name: 'alpha', publicName: 'mcp__stub__alpha', description: 'First letter', parameters: { properties: {} } },
        { name: 'beta', publicName: 'mcp__stub__beta', description: 'Second letter', parameters: { properties: {} } },
        { name: '_private', publicName: 'mcp__stub___private', description: 'Not a letter', parameters: { properties: {} } },
        { name: 'apple', publicName: 'mcp__stub__apple', description: 'Same bucket', parameters: { properties: {} } },
      ],
    },
  ],
}

/** One workspace whose own server is configured but not connected. */
const DORMANT_WORKSPACES = {
  workspaces: [
    {
      path: '/proj/dormant',
      exclude: [],
      error: '',
      servers: [
        {
          id: 'ws-dormant',
          name: 'dormant',
          type: 'http',
          authMode: 'none',
          source: 'workspace',
          status: 'configured',
          toolCount: 0,
          tools: [],
          error: '',
        },
      ],
    },
  ],
}

/** Two workspaces that both configure a server with the same name, plus an empty one. */
const FILTER_WORKSPACES = {
  workspaces: [
    {
      path: '/proj/alpha',
      exclude: [],
      error: '',
      servers: [
        {
          id: 'ws-alpha',
          name: 'shared',
          type: 'stdio',
          authMode: 'none',
          status: 'connected',
          tools: [],
          error: '',
        },
      ],
    },
    {
      path: '/proj/beta',
      exclude: [],
      error: '',
      servers: [
        {
          id: 'ws-beta',
          name: 'shared',
          type: 'stdio',
          authMode: 'none',
          status: 'connected',
          tools: [],
          error: '',
        },
      ],
    },
    { path: '/proj/gamma', exclude: [], error: '', servers: [] },
  ],
}

/**
 * Mount the bundle and hand back the one page component, its seats, and a
 * renderer that keeps hook state across passes.
 */
function mount(handler, options = {}) {
  const dictionaries = {}
  const storage = new Map()
  // The seats are opt-in: a browser whose mirror was never written seats
  // nothing. Cases that need the page seed the mirror, `debugPage: false` seeds
  // it the other way, and `noCache: true` leaves storage untouched on purpose.
  if (options.noCache !== true) {
    storage.set('smkit.mcp-debug.enabled', options.debugPage === false ? 'false' : 'true')
  }
  // The view the page last left off on is a preference too (`smkit.mcp-debug.view`);
  // a case that starts on the devices view seeds it, every other starts on Debug.
  if (options.view !== undefined) storage.set('smkit.mcp-debug.view', options.view)
  const registrations = []
  const effects = []
  const calls = []
  const states = new Map()
  let hookIndex = 0
  /* Hooks are keyed by the component that owns them, the way React keys them by
   * position: the page and the settings section are separate roots here, and a
   * bare index would let one component read the other's state. */
  let hookPath = 'root'
  let exported

  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    useState: (initial) => {
      const key = `${hookPath}#${hookIndex++}`
      if (!states.has(key)) states.set(key, typeof initial === 'function' ? initial() : initial)
      return [
        states.get(key),
        (value) => {
          states.set(key, typeof value === 'function' ? value(states.get(key)) : value)
        },
      ]
    },
    useEffect: (effect) => {
      effects.push(effect)
    },
    useCallback: (callback) => callback,
  }

  runInNewContext(source, {
    window: { __ModuleLoader__: { load: ({ factory }) => { exported = factory(() => react) } } },
    fetch: async (url, options) => {
      const path = String(url).replace('/smkit/api', '')
      if (options?.body !== undefined) calls.push({ path, body: JSON.parse(options.body) })
      return handler(path, options)
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, String(value))
      },
      removeItem: (key) => {
        storage.delete(key)
      },
    },
  })

  exported.apply({
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') registrations.push({ dispose })
    },
    locale: {
      register(namespace, table) {
        dictionaries[namespace] = table
        return () => {}
      },
      bind: (namespace) => (key, values = {}) => {
        const tables = dictionaries[namespace] ?? {}
        const raw = tables.en?.[key] ?? key
        return String(raw).replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match))
      },
    },
    // Optional host services reached through reflection (`layout` for the back
    // control, `uiSession`/`workspaces` for origin-workspace resolution).
    ...(Object.keys({ ...options.services, ...(options.layout === undefined ? {} : { layout: options.layout }) }).length === 0
      ? {}
      : {
          reflect: {
            get: (name) => options.services?.[name] ?? (name === 'layout' ? options.layout : undefined),
          },
        }),
    ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
    slots: {
      inject: (_name, setup) => setup(),
      register: (options, component) => {
        const entry = { options, component }
        registrations.push(entry)
        return () => {
          const index = registrations.indexOf(entry)
          if (index >= 0) registrations.splice(index, 1)
        }
      },
    },
  })

  const translate = (key, values = {}) => {
    const raw = dictionaries['mcp-debug']?.en?.[key] ?? key
    return String(raw).replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match))
  }

  const seat = (name, key) =>
    registrations.find(
      (entry) =>
        entry.options?.name === name &&
        (key === undefined || entry.options.key === key || entry.options.id === key),
    )

  /** Render the page, walking every component and collecting text and nodes. */
  const render = () => {
    const nodes = []
    const text = []
    const walk = (node) => {
      if (node === null || node === undefined) return
      if (typeof node === 'string' || typeof node === 'number') {
        text.push(String(node))
        return
      }
      nodes.push(node)
      if (typeof node.type === 'function') {
        const saved = hookIndex
        const savedPath = hookPath
        hookIndex = 0
        hookPath = node.type.name || 'anon'
        walk(node.type(node.props))
        hookIndex = saved
        hookPath = savedPath
        return
      }
      for (const child of node.children ?? []) walk(child)
    }
    hookIndex = 0
    hookPath = 'McpDebugPage'
    walk(page({ t: translate }))
    return { nodes, text: text.join(' ') }
  }

  const page = seat('main', 'smkit-mcp-debug')?.component
  // A profile whose cache says "off" — or says nothing at all — seats nothing,
  // which is the point of those cases; every other case needs the page.
  const expectsPage = options.noCache !== true && options.debugPage !== false
  if (expectsPage) assert.ok(page, 'the feature must seat its page in the main column')
  /** Render the merged settings section, the way the shell does. */
  const renderSection = () => {
    const section = registrations.find((entry) => entry.options?.name === 'settings.section')
    assert.ok(section, 'the settings section is seated')
    const nodes = []
    const text = []
    const walk = (node) => {
      if (node === null || node === undefined) return
      if (typeof node === 'string' || typeof node === 'number') {
        text.push(String(node))
        return
      }
      nodes.push(node)
      if (typeof node.type === 'function') {
        const saved = hookIndex
        const savedPath = hookPath
        hookIndex = 0
        hookPath = node.type.name || 'anon'
        walk(node.type(node.props))
        hookIndex = saved
        hookPath = savedPath
        return
      }
      for (const child of node.children ?? []) walk(child)
    }
    hookIndex = 0
    hookPath = 'SettingsSection'
    walk(section.component({}))
    return { nodes, text: text.join(' ') }
  }

  return { registrations, seat, render, renderSection, translate, effects, calls, dictionaries, storage }
}

/** Find one first-letter bar in the tool column by its letter label. */
function toolGroupBar(app, letter) {
  return app
    .render()
    .nodes.find(
      (node) =>
        node.type === 'button' &&
        String(node.props?.className ?? '') === 'smkit-mcpdebug-tools-group-bar' &&
        flatten(node).trim().startsWith(`${letter} `),
    )
}

/** Open a collapsed tool group like a reader clicking its bar. */
function expandToolGroup(app, letter) {
  const bar = toolGroupBar(app, letter)
  assert.ok(bar, `tool group ${letter} must render`)
  if (bar.props['aria-expanded'] === false) bar.props.onClick()
}

/** A stub that answers the three GETs and records the call. */
function stubFetch(answer = { content: [{ type: 'text', text: 'echo:hi' }] }) {
  return async (path) => {
    if (path === '/servers') return response(ONE_SERVER)
    if (path === '/workspaces') return response({ workspaces: [] })
    if (path.startsWith('/debug/notifications')) return response({ notifications: [] })
    if (path === '/debug/call') return response({ ok: true, durationMs: 3, result: answer })
    return response({})
  }
}

it('seats one page and the rail entry that opens it, under one id', () => {
  const app = mount(stubFetch())
  const main = app.seat('main', 'smkit-mcp-debug')
  const rail = app.seat('sidebar.panellist', 'smkit-mcp-debug')
  assert.equal(main.options.locale, 'mcp-debug')
  assert.equal(rail.options.locale, 'mcp-debug')
  assert.equal(typeof rail.options.label, 'function')
  assert.equal(rail.options.label(), 'MCP debug', 'the rail entry is named by the feature dictionary')
  assert.equal(
    typeof rail.component,
    'function',
    'the rail draws the glyph, not a label: its component is the icon',
  )
})

it('lists the connected server, its tools behind a collapsed group, and the server identity', async () => {
  const app = mount(stubFetch())
  app.render()
  for (const effect of app.effects) effect()
  await settle()
  const collapsed = app.render()
  assert.match(collapsed.text, /MCP debug/)
  assert.match(collapsed.text, /stub/)
  assert.match(collapsed.text, /9\.9\.9/, 'the handshake version reaches the rail')
  assert.equal(toolGroupBar(app, 'E').props['aria-expanded'], false, 'groups start collapsed')
  assert.doesNotMatch(collapsed.text, /Echo the text back/, 'a collapsed group hides its rows')

  expandToolGroup(app, 'E')
  const { text } = app.render()
  assert.equal(toolGroupBar(app, 'E').props['aria-expanded'], true)
  assert.match(text, /echo/)
  assert.match(text, /Echo the text back/)
})

it('groups tools by first letter in collapsed bars that open on click and during search', async () => {
  const app = mount(async (path) => {
    if (path === '/servers') return response(GROUPED_SERVER)
    if (path === '/workspaces') return response({ workspaces: [] })
    if (path.startsWith('/debug/notifications')) return response({ notifications: [] })
    return response({})
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  const bars = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-tools-group-bar')
  const badgeLetters = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-tools-group-badge')
      .map((node) => flatten(node).trim())
  const groupCounts = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-tools-group-count')
      .map((node) => flatten(node).trim())
  const rowNames = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-tools-row-name')
      .map((node) => flatten(node).trim())
  const searchInput = () =>
    app
      .render()
      .nodes.find((node) => node.type === 'input' && node.props?.['aria-label'] === 'Search tools…')

  assert.deepEqual(badgeLetters(), ['A', 'B', 'Z', '#'], 'bars are sorted A-Z with non-letters last')
  assert.deepEqual(groupCounts(), ['2', '1', '1', '1'], 'bars carry their counts')
  assert.ok(bars().every((node) => node.props['aria-expanded'] === false), 'all bars start collapsed')
  assert.match(flatten(toolGroupBar(app, 'A')), /alpha, apple/, 'a collapsed bar previews its first tools')
  assert.deepEqual(rowNames(), [], 'no tool rows are shown before expanding')

  toolGroupBar(app, 'A').props.onClick()
  assert.equal(toolGroupBar(app, 'A').props['aria-expanded'], true, 'clicking a bar opens it')
  assert.deepEqual(rowNames(), ['alpha', 'apple'], 'rows keep the server order inside a bucket')
  assert.doesNotMatch(flatten(toolGroupBar(app, 'A')), /alpha, apple/, 'the preview yields to the rows')
  toolGroupBar(app, 'A').props.onClick()
  assert.equal(toolGroupBar(app, 'A').props['aria-expanded'], false, 'clicking again collapses it')
  assert.deepEqual(rowNames(), [])

  toolGroupBar(app, 'Z').props.onClick()
  assert.deepEqual(rowNames(), ['zeta'])

  searchInput().props.onChange({ target: { value: 'alp' } })
  assert.deepEqual(badgeLetters(), ['A'], 'search keeps only matching buckets')
  assert.deepEqual(groupCounts(), ['1'])
  assert.equal(toolGroupBar(app, 'A').props['aria-expanded'], true, 'matching buckets auto-open during search')
  assert.deepEqual(rowNames(), ['alpha'])

  searchInput().props.onChange({ target: { value: '' } })
  assert.deepEqual(badgeLetters(), ['A', 'B', 'Z', '#'], 'clearing search restores every bucket')
  assert.deepEqual(groupCounts(), ['2', '1', '1', '1'])
  assert.equal(toolGroupBar(app, 'A').props['aria-expanded'], false, 'search expansion is not sticky')
  assert.equal(toolGroupBar(app, 'Z').props['aria-expanded'], true, 'manual expansion survives a search')
  assert.deepEqual(rowNames(), ['zeta'])
})

it('changes only the clicked server action while it is in flight', async () => {
  const release = Promise.withResolvers()
  const base = stubFetch()
  const app = mount(async (path, options) => {
    if (path === '/servers/srv-1/restart') {
      await release.promise
      return response({})
    }
    return base(path, options)
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  const button = (label) =>
    app
      .render()
      .nodes.find((node) => node.type === 'button' && flatten(node).trim() === label)

  button('Restart').props.onClick()
  await settle()

  assert.equal(button('Restart').props.disabled, true, 'the running action is disabled')
  assert.equal(button('Restart').props['data-smkit-busy'], 'true', 'and carries the spinner state')
  assert.equal(button('Restart').props['data-smkit-pending'], undefined, 'no ellipsis overlay')
  const spin = app
    .render()
    .nodes.find((node) => String(node.props?.className ?? '').includes('smkit-mcpdebug-servers-action-spin'))
  assert.ok(spin, 'a rotating arc renders inside the button')
  assert.match(String(spin.props.className), /smkit-ui-spin/)

  // The row previews "Connecting" with a spinning status arc from the click,
  // just like the settings page's preview while a restart is in flight.
  const row = () =>
    app
      .render()
      .nodes.find((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-row')
  assert.match(flatten(row()), /Connecting/, 'the row switches to the connecting status')
  const dot = () =>
    app
      .render()
      .nodes.find((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-dot')
  assert.equal(dot().props['data-smkit-status'], 'connecting')
  assert.equal(dot().props['data-smkit-spin'], 'true')
  const dotSpin = app
    .render()
    .nodes.find((node) => String(node.props?.className ?? '').includes('smkit-mcpdebug-servers-dot-spin'))
  assert.ok(dotSpin, 'the transient status dot renders a spinning arc')
  assert.equal(Boolean(button('Disconnect').props.disabled), false, 'the sibling action does not dim')
  assert.equal(button('Refresh').props.disabled, undefined, 'the header refresh does not dim')

  release.resolve()
  await settle()
  await settle()
  assert.equal(Boolean(button('Restart').props.disabled), false, 'the action returns to normal when done')
  assert.equal(button('Restart').props['data-smkit-busy'], undefined)
  assert.equal(button('Restart').props['data-smkit-pending'], undefined)
  assert.equal(dot().props['data-smkit-status'], 'connected', 'the poll settles the preview back to connected')
  assert.equal(dot().props['data-smkit-spin'], undefined)
})

it('filters the server list by workspace from the header picker', async () => {
  const base = stubFetch()
  const app = mount(async (path, options) => {
    if (path === '/workspaces') return response(FILTER_WORKSPACES)
    return base(path, options)
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  const groupNames = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-group-name')
      .map((node) => flatten(node))
  const serverRows = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-row')
  const trigger = () =>
    app
      .render()
      .nodes.find((node) => node.type === 'button' && node.props?.['aria-label'] === 'View workspace')
  const option = (label) =>
    app
      .render()
      .nodes.find(
        (node) =>
          node.type === 'button' &&
          node.props?.role === 'option' &&
          flatten(node).trim() === label,
      )

  assert.deepEqual(
    groupNames(),
    ['Global', 'Workspace · alpha', 'Workspace · beta'],
    'all scopes appear by default, with the empty workspace left out',
  )

  trigger().props.onClick()
  const beta = option('beta')
  assert.ok(beta, 'the menu lists every workspace, including the empty one')
  beta.props.onClick()
  await settle()

  assert.deepEqual(groupNames(), ['Workspace · beta'], 'only the chosen workspace is listed')
  assert.equal(serverRows().length, 1, 'its server is the only row')
  const selectedRow = serverRows().find((node) => node.props['data-smkit-active'] === 'true')
  assert.ok(selectedRow, 'the selection moves into the filtered scope')
  assert.match(flatten(selectedRow), /shared/)
  assert.doesNotMatch(app.render().text, /debug-stub/, 'the old global server is no longer selected')

  trigger().props.onClick()
  option('gamma').props.onClick()
  await settle()
  assert.deepEqual(groupNames(), [], 'the empty workspace draws no group heading')
  assert.equal(serverRows().length, 0)
  assert.match(app.render().text, /This workspace has no MCP server yet/)

  trigger().props.onClick()
  option('All').props.onClick()
  await settle()
  assert.deepEqual(groupNames(), ['Global', 'Workspace · alpha', 'Workspace · beta'])
})

it('opens filtered to the workspace of the current session', async () => {
  const base = stubFetch()
  const app = mount(async (path, options) => {
    if (path === '/workspaces') return response(FILTER_WORKSPACES)
    return base(path, options)
  }, {
    sessions: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          ids: ['sess-beta'],
          byId: {
            'sess-beta': { cwd: '/proj/beta', retainedBy: { mainView: 1 } },
          },
        }),
      },
    },
    services: {
      uiSession: { adapter: { current: { getSnapshot: () => ({ key: 'sess-beta' }) } } },
      workspaces: {
        list: {
          getSnapshot: () => ({
            items: [
              { workspaceId: 'ws-beta', path: '/proj/beta', title: 'beta', sessionIds: ['sess-beta'] },
            ],
          }),
        },
      },
    },
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  const groupNames = () =>
    app
      .render()
      .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-group-name')
      .map((node) => flatten(node))
  const trigger = () =>
    app
      .render()
      .nodes.find((node) => node.type === 'button' && node.props?.['aria-label'] === 'View workspace')

  assert.deepEqual(groupNames(), ['Workspace · beta'], 'the originating workspace is selected from the start')
  assert.match(flatten(trigger()), /beta/, 'the picker shows the originating workspace')

  // An explicit "全部" wins from then on.
  trigger().props.onClick()
  const all = app
    .render()
    .nodes.find(
      (node) => node.type === 'button' && node.props?.role === 'option' && flatten(node).trim() === 'All',
    )
  all.props.onClick()
  await settle()
  assert.deepEqual(groupNames(), ['Global', 'Workspace · alpha', 'Workspace · beta'])
})

it('falls back to the session cwd when no workspace service is present', async () => {
  const base = stubFetch()
  const app = mount(async (path, options) => {
    if (path === '/workspaces') return response(FILTER_WORKSPACES)
    return base(path, options)
  }, {
    sessions: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          ids: ['sess-sub'],
          byId: {
            'sess-sub': { cwd: '/proj/alpha/child', retainedBy: { mainView: 1 } },
          },
        }),
      },
    },
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()
  const groupNames = app
    .render()
    .nodes.filter((node) => String(node.props?.className ?? '') === 'smkit-mcpdebug-servers-group-name')
    .map((node) => flatten(node))
  assert.deepEqual(groupNames, ['Workspace · alpha'], 'a cwd nested under a workspace resolves to it')
})

it('sends the form as one arguments object and renders the answer', async () => {
  const app = mount(stubFetch())
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  // Pick the tool from the middle column.
  expandToolGroup(app, 'E')
  const row = app.render().nodes.find((node) => String(node.props?.className).includes('smkit-mcpdebug-tools-row'))
  assert.ok(row, 'the tool list must draw a row')
  row.props.onClick()
  await settle()

  // The form has one control per declared parameter.
  const textField = app.render().nodes.find((node) => node.type === 'input' && node.props['aria-label'] === 'text')
  assert.ok(textField, 'the required string parameter renders an input')
  textField.props.onChange({ target: { value: 'hi' } })

  const run = app.render().nodes.find(
    (node) => node.type === 'button' && String(node.props?.className).includes('smkit-mcpdebug-detail-run'),
  )
  assert.ok(run, 'the run button must render')
  run.props.onClick()
  await settle()

  const call = app.calls.find((entry) => entry.path === '/debug/call')
  assert.ok(call, 'the run button must post to the call route')
  assert.deepEqual(call.body, { id: 'srv-1', tool: 'echo', arguments: { text: 'hi' } })

  const after = app.render()
  assert.match(after.text, /echo:hi/, "the server's content block is shown as text")
  assert.match(after.text, /OK/, 'the answer is marked successful')
  assert.match(after.text, /3 ms/, 'the duration the host measured is shown')
})

it('marks an empty required parameter red instead of sending, and clears it when filled', async () => {
  const app = mount(stubFetch())
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  expandToolGroup(app, 'E')
  const row = app.render().nodes.find((node) => String(node.props?.className).includes('smkit-mcpdebug-tools-row'))
  row.props.onClick()
  await settle()

  const run = () =>
    app.render().nodes.find(
      (node) => node.type === 'button' && String(node.props?.className).includes('smkit-mcpdebug-detail-run'),
    )
  const field = () =>
    app.render().nodes.find((node) => node.props?.className === 'smkit-mcpdebug-detail-field')
  const message = () =>
    app.render().nodes.find((node) => node.props?.className === 'smkit-mcpdebug-detail-field-error')

  assert.equal(field().props['data-smkit-invalid'], undefined, 'an untouched field carries no mark')
  run().props.onClick()
  await settle()

  assert.equal(
    app.calls.filter((entry) => entry.path === '/debug/call').length,
    0,
    'a required parameter left empty must not reach the host',
  )
  assert.equal(field().props['data-smkit-invalid'], 'true', 'the offending field is marked')
  assert.match(flatten(message()), /"text" is required/, 'the reason sits under the field')
  assert.match(app.render().text, /No call yet/, 'nothing was recorded as a call')

  // Typing a value clears the mark — the page drops the entry on that change.
  app.render().nodes.find((node) => node.type === 'input' && node.props['aria-label'] === 'text').props.onChange(
    { target: { value: 'hi' } },
  )
  await settle()
  assert.equal(field().props['data-smkit-invalid'], undefined, 'the mark goes away with the value')
  assert.equal(message(), undefined)
  assert.match(app.render().text, /No call yet/)

  // ...and the same button now sends.
  run().props.onClick()
  await settle()
  assert.equal(app.calls.filter((entry) => entry.path === '/debug/call').length, 1)
})

it('marks which parameter editor is in force', async () => {
  const app = mount(stubFetch())
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  expandToolGroup(app, 'E')
  const row = app.render().nodes.find((node) => String(node.props?.className).includes('smkit-mcpdebug-tools-row'))
  row.props.onClick()
  await settle()

  const modes = () =>
    app.render().nodes.filter(
      (node) => node.type === 'button' && String(node.props?.className ?? '').includes('smkit-ui-button') && node.props['aria-pressed'] !== undefined,
    )
  const pressed = () => modes().filter((node) => node.props['aria-pressed'] === true).map((node) => node.props['data-smkit-active'])

  const form = modes().find((node) => flatten(node).trim() === 'Form')
  const raw = modes().find((node) => flatten(node).trim() === 'JSON')
  assert.ok(form && raw, 'both editors are offered')
  assert.equal(form.props['data-smkit-active'], 'true', 'the form is the one in force when a tool is picked')
  assert.equal(raw.props['data-smkit-active'], undefined)
  assert.deepEqual(pressed(), ['true'], 'exactly one half is marked pressed')

  raw.props.onClick()
  await settle()
  const switched = modes()
  const rawNow = switched.find((node) => flatten(node).trim() === 'JSON')
  const formNow = switched.find((node) => flatten(node).trim() === 'Form')
  assert.equal(rawNow.props['data-smkit-active'], 'true', 'the JSON half is marked instead')
  assert.equal(formNow.props['data-smkit-active'], undefined)
  assert.deepEqual(
    switched.filter((node) => node.props['aria-pressed'] === true).map((node) => flatten(node).trim()),
    ['JSON'],
  )
  const box = app.render().nodes.find((node) => node.type === 'textarea')
  assert.ok(box, 'the raw editor is a textarea')
  assert.deepEqual(JSON.parse(box.props.value), {}, 'the box is seeded from the form, which is still empty')
})

it('returns to the conversation through the layout service from the header button', async () => {
  const panelCalls = []
  const app = mount(stubFetch(), {
    layout: { selectPanel: (id) => panelCalls.push(id) },
  })
  app.render()
  for (const effect of app.effects) effect()
  await settle()

  const back = app
    .render()
    .nodes.find((node) => node.type === 'button' && flatten(node).trim() === 'Back to chat')
  assert.ok(back, 'the page header offers a back-to-chat button')
  back.props.onClick()
  assert.deepEqual(panelCalls, [null], 'selectPanel(null) brings the Conversation back')
})

it('seats nothing in a browser whose cache says the page is off', async () => {
  const app = mount(stubFetch(), { debugPage: false })
  await settle()
  // Scoped to this page's own id: other features seat their own `main` pages
  // (the process monitor is one), and the gate only ever removes this one.
  assert.equal(
    app.registrations.filter((entry) => entry.options?.name === 'main' && entry.options?.key === 'smkit-mcp-debug').length,
    0,
    'no page',
  )
  assert.equal(
    app.registrations.filter((entry) => entry.options?.name === 'sidebar.panellist' && entry.options?.id === 'smkit-mcp-debug').length,
    0,
    'no rail entry either',
  )
  assert.equal(
    app.calls.filter((entry) => entry.path === '/settings').length,
    0,
    'the gate is answered from storage: mounting must not cost a request',
  )
})

it('seats nothing on a first install, and picks the page up when settings report it on', async () => {
  let stored = true
  const app = mount(async (path) => {
    if (path === '/settings') {
      return response({ onDemandToolInjection: false, debugPageEnabled: stored, toolCallTimeoutMs: 60_000 })
    }
    if (path === '/servers') return response({ servers: [] })
    if (path === '/workspaces') return response({ workspaces: [] })
    return response({})
  }, { noCache: true })
  await settle()
  const seats = () => ({
    main: app.registrations.filter((entry) => entry.options?.name === 'main' && entry.options?.key === 'smkit-mcp-debug').length,
    rail: app.registrations.filter((entry) => entry.options?.name === 'sidebar.panellist' && entry.options?.id === 'smkit-mcp-debug').length,
  })
  assert.deepEqual(seats(), { main: 0, rail: 0 }, 'the page is opt-in: no mirror means no seats')

  // Opening Settings → MCP polls the host, whose answer is the source of truth.
  app.renderSection()
  for (const effect of app.effects) effect()
  await settle()
  assert.deepEqual(seats(), { main: 1, rail: 1 }, 'a profile that keeps the page gets both seats back')
  assert.equal(app.storage.get('smkit.mcp-debug.enabled'), 'true', 'and the mirror is written for the next load')
})

it('takes both seats away when the settings switch is turned off, and puts them back', async () => {
  let stored = true
  const app = mount(async (path, options) => {
    if (path === '/settings/debug-page') {
      stored = JSON.parse(options.body).enabled === true
      return response({ debugPageEnabled: stored })
    }
    if (path === '/settings') {
      return response({ onDemandToolInjection: false, debugPageEnabled: stored, toolCallTimeoutMs: 60_000 })
    }
    if (path === '/servers') return response({ servers: [] })
    if (path === '/workspaces') return response({ workspaces: [] })
    return response({})
  })
  await settle()
  const seats = () => ({
    // This page's pair only — other features seat their own (the process
    // monitor is one) and the switch must not touch those.
    main: app.registrations.filter((entry) => entry.options?.name === 'main' && entry.options?.key === 'smkit-mcp-debug').length,
    rail: app.registrations.filter((entry) => entry.options?.name === 'sidebar.panellist' && entry.options?.id === 'smkit-mcp-debug').length,
  })
  assert.deepEqual(seats(), { main: 1, rail: 1 }, 'the mirror says on, so both seats are there')

  // Render the merged settings section and drive its debug-page switch. The
  // switch lives in the Advanced sub-view: the list is one scope's servers,
  // and a plugin-wide switch belongs to none of them.
  const switchFor = () =>
    app
      .renderSection()
      .nodes.find((node) => node.type === 'button' && node.props['aria-label'] === 'MCP debug page')
  app.renderSection()
  for (const effect of app.effects) effect()
  await settle()

  const advanced = app
    .renderSection()
    .nodes.find(
      (node) =>
        node.type === 'button' &&
        String(node.props?.className ?? '').includes('smkit-mcp-section-toolbar-action'),
    )
  assert.ok(advanced, 'the toolbar offers the Advanced sub-view')
  advanced.props.onClick()

  const toggle = switchFor()
  assert.ok(toggle, 'the MCP page offers the switch')
  assert.equal(toggle.props['aria-checked'], true, 'it reports the stored value')
  toggle.props.onClick()
  await settle()
  await settle()

  const written = app.calls.find((entry) => entry.path === '/settings/debug-page')
  assert.deepEqual(written?.body, { enabled: false }, 'the switch writes the stored value')
  assert.deepEqual(seats(), { main: 0, rail: 0 }, 'the page and its rail entry are gone without a restart')
  assert.equal(app.storage.get('smkit.mcp-debug.enabled'), 'false', 'and the next load reads it without a request')

  // And back on.
  const again = switchFor()
  assert.ok(again, 'the switch is still there (the settings page is not the debug page)')
  again.props.onClick()
  await settle()
  await settle()
  assert.deepEqual(seats(), { main: 1, rail: 1 }, 'turning it back on restores both')
  assert.equal(app.storage.get('smkit.mcp-debug.enabled'), 'true')
})

/* ---------------------------------------------------------- the devices view */

/** The same server, listing the toolkit's inventory tool. */
const TOOLKIT_SERVER = {
  servers: [
    {
      ...ONE_SERVER.servers[0],
      toolCount: 1,
      tools: [{ name: 'device_info_tool', publicName: 'mcp__stub__device_info_tool', description: 'Devices', parameters: { properties: {} } }],
    },
  ],
}

/** One aggregated `/devices` answer: a healthy provider, an empty one, a failing one. */
const DEVICE_PROVIDERS = {
  providers: [
    {
      id: 'srv-1',
      name: 'stub',
      scope: '',
      state: 'ok',
      durationMs: 7,
      devices: [
        {
          name: 'board-a',
          isDefault: true,
          ssh: { enabled: true, host: '192.168.16.109', port: 22, username: 'root', hasPassword: true, keyProvider: { mode: 'file', keyFilePath: 'k.txt' } },
          serial: { enabled: true, port: 'COM4', baudRate: 115200, lineEnding: '\r\n', loginUsername: 'root', hasPassword: false },
          adb: { bound: true, serialNo: '43b1e5fe' },
        },
        {
          name: 'board-b',
          isDefault: false,
          ssh: { enabled: false, host: 'none', hasPassword: false },
          serial: { enabled: false },
          adb: { bound: false },
        },
      ],
    },
    { id: 'ws-beta', name: 'plain', scope: '/proj/beta', state: 'empty', durationMs: 3, devices: [] },
    { id: 'ws-alpha', name: 'broken', scope: '/proj/alpha', state: 'error', error: 'config.yaml is unreadable', durationMs: 2, devices: [] },
  ],
  at: 1,
}

/**
 * Render, run only the effects that render registered, and let the requests
 * settle — one React commit, as far as this harness goes. The effects array
 * grows with every render; running all of it would re-run a stale commit's
 * effects, which React never does.
 */
async function commit(app) {
  const before = app.effects.length
  app.render()
  for (const effect of app.effects.slice(before)) effect()
  await settle()
  await settle()
}

/** Every node of one class, from a fresh render. */
function byClass(app, name) {
  return app.render().nodes.filter((node) => String(node.props?.className ?? '').split(' ').includes(name))
}

/** The one button whose text is exactly `label`. */
function buttonOf(app, label) {
  return app.render().nodes.find((node) => node.type === 'button' && flatten(node).trim() === label)
}

/** The header's view tabs, by label. */
function viewTab(app, label) {
  return app
    .render()
    .nodes.find((node) => node.type === 'button' && node.props?.role === 'tab' && flatten(node).trim() === label)
}

/** A stub answering the devices view's reads and counting them. */
function devicesStub(overrides = {}) {
  const counts = { devices: 0, notifications: 0 }
  let servers = ONE_SERVER
  let providers = DEVICE_PROVIDERS
  const handler = async (path) => {
    if (path === '/devices') {
      counts.devices += 1
      return providers === null ? response({}, false, 500) : response(providers)
    }
    if (path === '/servers') return response(servers)
    if (path === '/workspaces') return response(overrides.workspaces ?? { workspaces: [] })
    if (path.startsWith('/debug/notifications')) {
      counts.notifications += 1
      return response({ notifications: [] })
    }
    return response({})
  }
  return {
    handler,
    counts,
    setServers: (next) => {
      servers = next
    },
    setProviders: (next) => {
      providers = next
    },
  }
}

/** The three channel lines of one card: its enabled mark and its text. */
function channelLines(card) {
  return card.children
    .filter((node) => node !== null && String(node.props?.className ?? '') === 'smkit-mcpdebug-devices-channels')
    .flatMap((node) => node.children)
    .map((line) => ({ enabled: line.props['data-smkit-enabled'], text: flatten(line).replace(/\s+/g, ' ').trim() }))
}

it('opens on the devices view when that is the remembered view, and reads the providers once', async () => {
  const stub = devicesStub({ workspaces: FILTER_WORKSPACES })
  const app = mount(stub.handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 1, 'one aggregated read, not one per server')
  assert.equal(stub.counts.notifications, 0, 'the devices view has no server to listen to')

  const { text } = app.render()
  assert.match(text, /Read-only/, 'the intro says what this view is')
  assert.doesNotMatch(text, /Echo the text back/, 'the three columns are not drawn')
  assert.deepEqual(
    byClass(app, 'smkit-mcpdebug-devices-group-title').map(flatten),
    ['Global', 'Workspace · beta', 'Workspace · alpha'],
    "one group per scope, in the answer's order",
  )
  const cards = byClass(app, 'smkit-mcpdebug-devices-card')
  assert.equal(cards.length, 2, 'a card per device; the empty and failing providers draw a notice instead')
  const [a, b] = cards
  assert.deepEqual(channelLines(a), [
    { enabled: 'true', text: 'SSH root@192.168.16.109:22' },
    { enabled: 'true', text: 'Serial COM4 @ 115200 · CRLF' },
    { enabled: 'true', text: 'ADB 43b1e5fe' },
  ])
  assert.match(flatten(a), /default/, 'the default device wears its badge')
  assert.match(flatten(a), /From stub · 7 ms/, 'the card names its provider')
  assert.deepEqual(
    channelLines(b),
    [
      { enabled: 'false', text: 'SSH off' },
      { enabled: 'false', text: 'Serial off' },
      { enabled: 'false', text: 'ADB not bound' },
    ],
    'an off channel stays on screen, dimmed',
  )
  assert.match(text, /This server has no device configured/)
  assert.match(text, /Could not read it: config\.yaml is unreadable/, 'a failing provider is its own notice, the others whole')
})

it('opens the full field list in a dialog, says whether a password is set and never its value', async () => {
  const app = mount(devicesStub().handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  const dialog = () => app.render().nodes.find((node) => node.props?.role === 'dialog')
  assert.equal(dialog(), undefined, 'no dialog before the click')
  assert.match(flatten(byClass(app, 'smkit-mcpdebug-devices-card')[0]), /192\.168\.16\.109/, 'the card carries the finding lines')
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-dialog-term').length, 0, 'the field list is the dialog\'s alone')

  buttonOf(app, 'Details').props.onClick()
  assert.ok(dialog(), 'the dialog opens')
  assert.equal(dialog().props['aria-modal'], 'true')
  assert.equal(dialog().props['aria-label'], 'Full configuration of device board-a')
  assert.deepEqual(
    byClass(app, 'smkit-mcpdebug-devices-dialog-section-title').map(flatten),
    ['SSH', 'Serial', 'ADB'],
    'one section per channel',
  )
  const values = byClass(app, 'smkit-mcpdebug-devices-dialog-value')
  const terms = byClass(app, 'smkit-mcpdebug-devices-dialog-term')
  assert.deepEqual(
    terms.map((term, index) => `${flatten(term).trim()} = ${flatten(values[index]).trim()}`),
    [
      'Host = 192.168.16.109',
      'Port = 22',
      'User = root',
      'Password = set, not shown',
      'mode = file',
      'keyFilePath = k.txt',
      'Port = COM4',
      'Baud rate = 115200',
      'Line ending = CRLF',
      'Login = root',
      'Password = not set',
      'Serial number = 43b1e5fe',
    ],
    'every field the host sent, channel by channel, with the password as a fact and not a value',
  )
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-dialog-nested').length, 1, "the key provider is a group of its own under SSH")
  assert.match(String(values[0].props.className), /-mono$/, 'a host prints in the mono face')
  assert.doesNotMatch(String(values[3].props.className), /-mono$/, 'a sentence does not')
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-card').length, 2, 'the board behind the dialog is unchanged')

  app.render().nodes.find((node) => node.type === 'button' && node.props?.['aria-label'] === 'Close').props.onClick()
  assert.equal(dialog(), undefined, 'the close button closes it')
  buttonOf(app, 'Details').props.onClick()
  assert.ok(dialog())
  app
    .render()
    .nodes.find((node) => String(node.props?.className ?? '') === 'smkit-ui-dialog-overlay')
    .props.onClick()
  assert.equal(dialog(), undefined, 'and so does the backdrop')
})

it('answers the copy button with the clipboard\'s verdict', async () => {
  const app = mount(devicesStub().handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  const copies = () => app.render().nodes.filter((node) => node.props?.['aria-label'] === 'Copy device name')
  assert.equal(copies().length, 2, 'every card offers to copy its name')
  copies()[0].props.onClick()
  await settle()
  // No clipboard exists in this harness, which is the refusal path.
  assert.match(app.render().text, /Copy failed/, 'the button gives way to the answer')
  assert.equal(copies().length, 1, 'on that card only; the icon comes back when the answer is gone')
})

it('switches views from the header, keeps the scope filter, and reads only on entering or refreshing', async () => {
  const stub = devicesStub({ workspaces: FILTER_WORKSPACES })
  const app = mount(stub.handler)
  await commit(app)
  assert.equal(viewTab(app, 'Debug').props['aria-selected'], true, 'the page still opens on the columns')
  assert.equal(stub.counts.devices, 0, 'the columns never read devices')

  const trigger = () =>
    app.render().nodes.find((node) => node.type === 'button' && node.props?.['aria-label'] === 'View workspace')
  const option = (label) =>
    app
      .render()
      .nodes.find((node) => node.type === 'button' && node.props?.role === 'option' && flatten(node).trim() === label)
  trigger().props.onClick()
  option('beta').props.onClick()
  await settle()
  assert.match(flatten(trigger()), /beta/)
  const ringReads = stub.counts.notifications

  viewTab(app, 'Devices').props.onClick()
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 1, 'entering the view reads once')
  assert.equal(app.storage.get('smkit.mcp-debug.view'), 'devices', 'and the choice is remembered')
  assert.equal(viewTab(app, 'Devices').props['aria-selected'], true)
  assert.match(flatten(trigger()), /beta/, 'the scope filter survives the switch')
  assert.deepEqual(
    byClass(app, 'smkit-mcpdebug-devices-group-title').map(flatten),
    ['Workspace · beta'],
    'the aggregated answer is filtered locally to the picked workspace',
  )
  assert.equal(stub.counts.notifications, ringReads, 'no notification read while the columns are away')

  trigger().props.onClick()
  option('All').props.onClick()
  await commit(app)
  assert.equal(stub.counts.devices, 1, 'changing the scope costs no request')
  assert.deepEqual(
    byClass(app, 'smkit-mcpdebug-devices-group-title').map(flatten),
    ['Global', 'Workspace · beta', 'Workspace · alpha'],
  )

  buttonOf(app, 'Refresh').props.onClick()
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 2, 'the header refresh reads again')

  viewTab(app, 'Debug').props.onClick()
  await commit(app)
  assert.equal(app.storage.get('smkit.mcp-debug.view'), 'debug')
  assert.ok(byClass(app, 'smkit-mcpdebug-servers-row').length > 0, 'the columns are back')
  assert.equal(byClass(app, 'smkit-mcpdebug-devices').length, 0)
  buttonOf(app, 'Refresh').props.onClick()
  await commit(app)
  assert.equal(stub.counts.devices, 2, 'and the columns do not read devices')
})

it('returns to the columns with the card\'s server selected', async () => {
  const app = mount(devicesStub().handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  buttonOf(app, 'Debug this server').props.onClick()
  await commit(app)
  assert.equal(app.storage.get('smkit.mcp-debug.view'), 'debug')
  const selected = byClass(app, 'smkit-mcpdebug-servers-row').find((node) => node.props['data-smkit-active'] === 'true')
  assert.ok(selected, 'the provider is the selected server')
  assert.match(flatten(selected), /stub/)
})

it('reads again when the provider set changes, keeping a reconnecting server\'s last answer', async () => {
  const stub = devicesStub()
  stub.setServers(TOOLKIT_SERVER)
  const app = mount(stub.handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 1)
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-card').length, 2)

  // The server drops: the next poll says reconnecting, the provider set shrinks,
  // and the read that follows no longer mentions it.
  stub.setServers({ servers: [{ ...TOOLKIT_SERVER.servers[0], status: 'reconnecting' }] })
  stub.setProviders({ providers: [], at: 2 })
  await commit(app) // the poll lands
  await commit(app) // the read it triggered lands
  await commit(app)
  assert.equal(stub.counts.devices, 2, 'a changed provider set reads again')
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-card').length, 2, 'its last answer stays on screen')
  assert.match(app.render().text, /last read/, 'and says that it is one')
  const dot = () => byClass(app, 'smkit-mcpdebug-devices-provider-dot')[0]
  assert.equal(dot().props['data-smkit-status'], 'reconnecting', 'under the status the poll reports')
  assert.equal(dot().props['data-smkit-spin'], 'true')

  // It is back: the set grows, a fresh read names it, and the kept answer is replaced.
  stub.setServers(TOOLKIT_SERVER)
  stub.setProviders(DEVICE_PROVIDERS)
  await commit(app)
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 3)
  assert.doesNotMatch(app.render().text, /last read/)
  assert.equal(dot().props['data-smkit-status'], 'connected')

  // A poll that changes nothing reads nothing.
  await commit(app)
  await commit(app)
  assert.equal(stub.counts.devices, 3)
})

it('names the servers that are not connected when nothing provides devices', async () => {
  const stub = devicesStub({ workspaces: DORMANT_WORKSPACES })
  stub.setProviders({ providers: [], at: 2 })
  const app = mount(stub.handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  const { text } = app.render()
  assert.match(text, /No connected MCP server in the current scope provides device_info_tool\./)
  assert.match(text, /Not connected: dormant \(Configured\)\./, 'the way in is named')
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-group').length, 0)
})

it('reports a failed read and keeps the previous answer under it', async () => {
  const stub = devicesStub()
  const app = mount(stub.handler, { view: 'devices' })
  await commit(app)
  await commit(app)
  await commit(app)
  stub.setProviders(null)
  buttonOf(app, 'Refresh').props.onClick()
  await commit(app)
  await commit(app)
  const { text } = app.render()
  assert.match(text, /Could not read devices \(HTTP 500\)/)
  assert.match(text, /What follows is the previous read\./)
  assert.equal(byClass(app, 'smkit-mcpdebug-devices-card').length, 2, 'the cards are still there')
})
