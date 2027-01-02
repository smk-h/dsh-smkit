/**
 * The debug page: three columns driven by two polls and one POST.
 *
 * It is a page in the main column (a `sidebar.panellist` entry plus the `main`
 * occupant it names), not a settings tab: the Inspector it replaces is a
 * full-window tool, and three columns of server list, tool list and answer need
 * the width the conversation area has.
 *
 * What it reuses is deliberate. Servers and tools come from the very `/servers`
 * and `/workspaces` answers the settings page polls, so the two surfaces cannot
 * disagree about a server's status or a tool's schema; the only new routes are
 * the call itself and the notification ring (`api/debug.ts`). Nothing here
 * writes configuration — restart and disconnect are the settings page's own
 * two runtime actions, and they are called through the same routes.
 *
 * State is per mount and deliberately not persisted: a debug page that came back
 * with yesterday's server selected, or with half-typed arguments in a form whose
 * tool no longer exists, would be lying about what is on the other end.
 *
 * Two bodies share the header (the scope picker and Refresh serve both): the
 * three columns, and the devices view — one aggregated read of what each
 * connected server has configured (`DeviceBoard`), taken when the view is
 * entered and again only when the set of providers changes. Which body is on is
 * a preference rather than page state, so it alone is remembered in
 * `localStorage` and read back on the next mount.
 */

import { createChevronLeftIcon } from '../../../platform/icons/ChevronLeftIcon'
import { createFolderIcon } from '../../../platform/icons/FolderIcon'
import { createMonitorIcon } from '../../../platform/icons/MonitorIcon'
import { createIconSelect } from '../../../platform/ui/IconSelect'
import { createTabs, type TabsClasses } from '../../../platform/ui/Tabs'
import { watchTipBoundaries } from '../../../platform/ui/tip'
import { createDeviceBoard } from './DeviceBoard'
import { createServerColumn } from './ServerColumn'
import { createToolColumn } from './ToolColumn'
import { createToolDetail, type ParamMode } from './ToolDetail'
import { buildArguments, fieldsOf, parseRawArguments, seedArguments } from '../schema'
import { isTransientStatus } from '../status'
import { DEVICE_INFO_TOOL } from '../../../../shared/mcp/devices'
import type { ClientDeps, Translator } from '../../../platform/types'
import type { IconSelectClasses } from '../../../platform/ui/IconSelect'
import type { DeviceProviderView, DevicesResponse } from '../../../../shared/mcp/devices'
import type { DeviceGroup, DormantServer } from './DeviceBoard'
import type { LocalRefusal } from '../schema'
import type {
  CallOutcome,
  DebugGroup,
  DebugNotificationView,
  DebugServer,
  HistoryRow,
  ServerStatus,
  ServerView,
  ToolView,
  WorkspaceServerView,
  WorkspaceView,
} from '../types'

/**
 * How often the page re-reads the host's *state*: the server list with every
 * tool's full schema, which is the expensive half (37 KB with 39 tools).
 *
 * Ten seconds, not three: this panel unmounts whenever you look at something
 * else, and a remount reads immediately, so the timer only covers "something
 * changed while I was watching" — a workspace opening, an outside config edit,
 * a server dropping. Of those, only a drop is even likely here, and a call
 * exposes it at once. The settings page still polls at three seconds; it is a
 * different surface with a different reason to be live.
 */
const STATE_REFRESH_MS = 10_000

/**
 * How often the notification ring is read: about 20 bytes when empty.
 *
 * Kept at three seconds because it is the one thing here that genuinely arrives
 * unasked — a chatty server's log and progress frames — and because it costs
 * nothing to keep up. The two reads are on separate clocks for exactly that
 * reason: the payloads differ by three orders of magnitude.
 */
const NOTIFY_REFRESH_MS = 3_000
/** How long the copy button keeps its answer. */
const COPY_FEEDBACK_MS = 2_000
/** How many past calls the history keeps. */
const HISTORY_LIMIT = 25

/** Filter value for every scope: the global tier plus every workspace. */
const ALL_WORKSPACES = ''
/** Filter value for the profile-wide tier only; not a valid workspace path. */
const GLOBAL_SCOPE = '@global'

/** Where the view the reader last left the page on is remembered between mounts. */
const VIEW_CACHE_KEY = 'smkit.mcp-debug.view'

/** The two bodies the page's header can sit over. */
type PageView = 'debug' | 'devices'

/** The remembered view; Debug for a browser that never chose, or cannot say. */
function rememberedView(): PageView {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_CACHE_KEY) === 'devices'
      ? 'devices'
      : 'debug'
  } catch {
    return 'debug'
  }
}

/** Remember the view for the next mount. A storage that refuses costs a click, nothing else. */
function rememberView(view: PageView): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VIEW_CACHE_KEY, view)
  } catch {
    // Storage disabled (private mode, a hardened profile): the next mount opens on Debug.
  }
}

/** Compact trigger family for the header's workspace picker (see page.css). */
const WORKSPACE_PICKER_CLASSES: IconSelectClasses = {
  root: 'smkit-mcpdebug-page-workspace-picker',
  trigger: 'smkit-mcpdebug-page-workspace-trigger',
  label: 'smkit-mcpdebug-page-workspace-value',
}

/** Compact underline family for the header's view switch (see view.css). */
const VIEW_TABS_CLASSES: TabsClasses = {
  root: 'smkit-mcpdebug-view-tabs',
  tab: 'smkit-mcpdebug-view-tab',
}

/** What the device view knows: the last read, and the providers it no longer covers. */
interface DeviceRead {
  /** The last answer; null until the first read lands. */
  current: DevicesResponse | null
  /** Providers a later read did not mention. Their last answer stays on screen
   * while `/servers` says their server is not connected (`DeviceBoard`). */
  retired: DeviceProviderView[]
}

/** The list with earlier duplicates of a provider dropped, so the newest answer wins. */
function latestPerProvider(list: DeviceProviderView[]): DeviceProviderView[] {
  const byId = new Map<string, DeviceProviderView>()
  for (const provider of list) byId.set(provider.id, provider)
  return [...byId.values()]
}

/** Optimistic status shown for one server between a click and fresh poll data. */
interface StatusPreview {
  status: ServerStatus
  at: number
  /** True while the action request is still in flight: polls must not retire it. */
  hold: boolean
}

/** The last path segment of a workspace, or the path itself when there is none. */
function baseName(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).pop() || path
}

/** One global server view as the page's flat row. */
function fromGlobal(view: ServerView): DebugServer {
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    status: view.status,
    serverInfo: view.serverInfo,
    command: view.command,
    args: view.args,
    cwd: view.cwd,
    url: view.url,
    env: view.env,
    tools: view.tools ?? [],
    error: view.error,
    scope: '',
  }
}

/** One workspace server view as the page's flat row. */
function fromWorkspace(view: WorkspaceServerView, path: string): DebugServer {
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    status: view.status,
    authMode: view.authMode,
    serverInfo: view.serverInfo,
    command: view.command,
    args: view.args,
    cwd: view.cwd,
    url: view.url,
    env: view.env,
    tools: view.tools ?? [],
    error: view.error,
    scope: path,
  }
}

/** Normalize a workspace path for cross-platform comparison. */
function pathKey(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** Whether two workspace paths name the same directory. */
function sameWorkspacePath(left: string, right: string): boolean {
  const a = pathKey(left)
  const b = pathKey(right)
  if (a === b) return true
  const windows = /^[A-Za-z]:/.test(a) || /^[A-Za-z]:/.test(b) || a.includes('\\') || b.includes('\\')
  return windows && a.toLowerCase() === b.toLowerCase()
}

/**
 * Resolve the origin workspace candidate to one of the host's workspaces:
 * exact path first, then the deepest workspace that contains it (a session's
 * cwd can be a subdirectory of its workspace).
 */
function workspaceForPath(workspaces: readonly WorkspaceView[], candidate: string): string | undefined {
  if (candidate === '') return undefined
  const exact = workspaces.find((workspace) => sameWorkspacePath(workspace.path, candidate))
  if (exact !== undefined) return exact.path
  const target = pathKey(candidate)
  const targetLower = target.toLowerCase()
  let best: string | undefined
  let bestLength = -1
  for (const workspace of workspaces) {
    const base = pathKey(workspace.path)
    if (base === '') continue
    const windows = /^[A-Za-z]:/.test(base) || /^[A-Za-z]:/.test(target) || base.includes('\\') || target.includes('\\')
    const prefix = windows ? base.toLowerCase() : base
    const value = windows ? targetLower : target
    if (!value.startsWith(`${prefix}/`)) continue
    if (base.length > bestLength) {
      best = workspace.path
      bestLength = base.length
    }
  }
  return best
}

/** Narrow the grouped server list to one workspace filter value. */
function filterGroups(groups: DebugGroup[], filter: string): DebugGroup[] {
  if (filter === ALL_WORKSPACES) return groups
  if (filter === GLOBAL_SCOPE) return groups.filter((group) => group.path === '')
  return groups.filter((group) => group.path === filter)
}

/** Put one command on the clipboard; false when the browser refuses. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function createMcpDebugPage(
  deps: ClientDeps,
  boundT: Translator,
  onBack?: () => void,
  /** Path of the workspace the reader came from, when the host exposes it. */
  originWorkspace?: () => string | undefined,
): (props: { t?: Translator }) => JSX.Element {
  const { h, react, api } = deps
  const ChevronLeftIcon = createChevronLeftIcon(deps)
  const FolderIcon = createFolderIcon(deps)
  const MonitorIcon = createMonitorIcon(deps)
  const IconSelect = createIconSelect(deps)
  const Tabs = createTabs(deps)
  const ServerColumn = createServerColumn(deps)
  const ToolColumn = createToolColumn(deps)
  const ToolDetail = createToolDetail(deps)
  const DeviceBoard = createDeviceBoard(deps)

  return function McpDebugPage(props: { t?: Translator }): JSX.Element {
    // The slot hands the registration's namespace-bound translator down as
    // `t`; the closure's is the same function, kept as the fallback a harness
    // that renders the component directly would need.
    const t = props?.t ?? boundT
    const [originPath] = react.useState<string>(() => originWorkspace?.() ?? '')

    const [servers, setServers] = react.useState<ServerView[]>([])
    const [workspaces, setWorkspaces] = react.useState<WorkspaceView[]>([])
    /** null until the reader picks a workspace explicitly; auto follows originPath. */
    const [workspaceFilter, setWorkspaceFilter] = react.useState<string | null>(null)
    const [selectedId, setSelectedId] = react.useState('')
    const [query, setQuery] = react.useState('')
    const [toolName, setToolName] = react.useState('')
    const [mode, setMode] = react.useState<ParamMode>('form')
    const [values, setValues] = react.useState<Record<string, string>>({})
    const [rawText, setRawText] = react.useState('')
    const [running, setRunning] = react.useState(false)
    const [outcome, setOutcome] = react.useState<CallOutcome | null>(null)
    const [history, setHistory] = react.useState<HistoryRow[]>([])
    const [copyState, setCopyState] = react.useState('')
    /** Field name → why the last run refused it; cleared as soon as it is edited. */
    const [invalid, setInvalid] = react.useState<Record<string, LocalRefusal>>({})
    /** The raw box's own refusal (it has no fields to mark). */
    const [rawError, setRawError] = react.useState<LocalRefusal | null>(null)
    const [notifications, setNotifications] = react.useState<DebugNotificationView[]>([])
    /** Which server action is in flight, so only that control changes appearance. */
    const [actionBusy, setActionBusy] = react.useState<'restart' | 'stop' | null>(null)
    /** Click-time status overlays until a fresh poll observes the server settle. */
    const [statusPreviews, setStatusPreviews] = react.useState<Map<string, StatusPreview>>(new Map())

    // The devices view. Which body is on is a preference (remembered across
    // mounts); everything else about the view is per mount, like the rest.
    const [view, setViewState] = react.useState<PageView>(rememberedView)
    const [deviceRead, setDeviceRead] = react.useState<DeviceRead>({ current: null, retired: [] })
    const [devicesLoading, setDevicesLoading] = react.useState(false)
    /** Why the last read failed: an HTTP status, or the empty string when the host did not answer. */
    const [devicesError, setDevicesError] = react.useState<string | null>(null)
    /** The provider set the last device read was made for; null until the view is entered. */
    const [requestedKey, setRequestedKey] = react.useState<string | null>(null)
    /** Whether a `/servers` poll has settled; the device read waits for it (see the effect). */
    const [stateRead, setStateRead] = react.useState(false)

    const refreshAll = react.useCallback(() => {
      const requestedAt = Date.now()
      Promise.all([api('/servers'), api('/workspaces')])
        .then(([serversResult, workspacesResult]) => {
          setStateRead(true)
          const nextServers = serversResult.ok ? serversResult.body.servers ?? [] : undefined
          const nextWorkspaces = workspacesResult.ok ? workspacesResult.body.workspaces ?? [] : undefined
          if (nextServers !== undefined) setServers(nextServers)
          if (nextWorkspaces !== undefined) setWorkspaces(nextWorkspaces)
          if (nextServers === undefined && nextWorkspaces === undefined) return
          // Retire a preview only after the action request settled and a poll
          // requested after the preview sees this server in a settled status.
          setStatusPreviews((previews) => {
            if (previews.size === 0) return previews
            const next = new Map(previews)
            const retire = (server: { id?: unknown; status?: unknown }): void => {
              if (typeof server.id !== 'string' || typeof server.status !== 'string') return
              const preview = next.get(server.id)
              if (preview === undefined || preview.hold || requestedAt < preview.at) return
              if (!isTransientStatus(server.status)) next.delete(server.id)
            }
            for (const server of nextServers ?? []) retire(server)
            for (const workspace of nextWorkspaces ?? []) {
              for (const server of workspace.servers ?? []) retire(server)
            }
            return next.size === previews.size ? previews : next
          })
        })
        .catch(() => {
          setStateRead(true)
        })
    }, [])

    /** Overlay a click-time preview status onto one polled server status. */
    const statusOf = (id: string, status: ServerStatus): ServerStatus =>
      statusPreviews.get(id)?.status ?? status
    const previewStatus = (id: string, status: ServerStatus): void => {
      setStatusPreviews((previews) =>
        new Map(previews).set(id, { status, at: Date.now(), hold: true }),
      )
    }
    const releasePreview = (id: string): void => {
      setStatusPreviews((previews) => {
        const current = previews.get(id)
        if (current === undefined || !current.hold) return previews
        return new Map(previews).set(id, { ...current, hold: false })
      })
    }

    const refreshNotifications = react.useCallback((id: string) => {
      if (id === '') return
      api(`/debug/notifications?id=${encodeURIComponent(id)}`)
        .then((result) => {
          if (result.ok) setNotifications(result.body.notifications ?? [])
        })
        .catch(() => {})
    }, [])

    /**
     * Read every provider once. `key` is the provider set the read is made for
     * (see the effect below): the page remembers it so the same set is not
     * asked for twice.
     */
    const refreshDevices = react.useCallback((key: string) => {
      setRequestedKey(key)
      setDevicesLoading(true)
      api('/devices')
        .then((result) => {
          setDevicesLoading(false)
          if (!result.ok) {
            setDevicesError(String(result.status))
            return
          }
          const providers: DeviceProviderView[] = Array.isArray(result.body.providers)
            ? result.body.providers
            : []
          const next: DevicesResponse = {
            providers,
            at: typeof result.body.at === 'number' ? result.body.at : Date.now(),
          }
          setDeviceRead((previous) => ({
            current: next,
            // A provider this read did not mention is retired, not dropped: the
            // host skips servers without a live connection, and the last answer
            // under a dimmed dot is better than a hole while one reconnects.
            retired: latestPerProvider([
              ...previous.retired.filter((kept) => !providers.some((fresh) => fresh.id === kept.id)),
              ...(previous.current?.providers ?? []).filter(
                (kept) => !providers.some((fresh) => fresh.id === kept.id),
              ),
            ]),
          }))
          setDevicesError(null)
        })
        .catch(() => {
          setDevicesLoading(false)
          setDevicesError('')
        })
    }, [])

    // Flatten both tiers once per render; every column reads the same list.
    //
    // Every heading is a *scope* and nothing else, and an empty scope is not
    // drawn at all — including the global one. A heading with nothing under it
    // sits directly on top of the next heading, which reads as if that next
    // heading were its child: a reader saw the global heading, then a
    // workspace's directory name, then that workspace's server, and took the
    // middle line for a server in the global tier. The workspace headings carry
    // their own prefix for the same reason.
    const allGroups: DebugGroup[] = [
      {
        label: t('groupGlobal'),
        path: '',
        servers: servers.map((view) => fromGlobal({ ...view, status: statusOf(view.id, view.status) })),
      },
      ...workspaces.map((workspace) => ({
        label: t('groupWorkspace', { name: baseName(workspace.path) }),
        path: workspace.path,
        servers: (workspace.servers ?? []).map((view) =>
          fromWorkspace({ ...view, status: statusOf(view.id, view.status) }, workspace.path),
        ),
      })),
    ].filter((group) => group.servers.length > 0)

    // The page opens on the workspace it was opened from when that workspace
    // is still listed; an explicit pick (including All) wins from then on.
    // A filter value whose workspace disappeared falls back to everything.
    const autoWorkspace = workspaceFilter === null ? workspaceForPath(workspaces, originPath) : undefined
    const requestedFilter = workspaceFilter ?? autoWorkspace ?? ALL_WORKSPACES
    const activeWorkspace =
      requestedFilter === ALL_WORKSPACES || requestedFilter === GLOBAL_SCOPE
        ? undefined
        : workspaces.find((workspace) => sameWorkspacePath(workspace.path, requestedFilter))
    const workspaceFilterValue =
      requestedFilter === ALL_WORKSPACES || requestedFilter === GLOBAL_SCOPE
        ? requestedFilter
        : activeWorkspace !== undefined
          ? activeWorkspace.path
          : ALL_WORKSPACES
    const groups = filterGroups(allGroups, workspaceFilterValue)
    const filteredToWorkspace =
      workspaceFilterValue !== ALL_WORKSPACES && workspaceFilterValue !== GLOBAL_SCOPE
    const workspaceOptions = [
      { value: ALL_WORKSPACES, label: t('allWorkspaces') },
      { value: GLOBAL_SCOPE, label: t('groupGlobal'), icon: <MonitorIcon /> },
      ...workspaces.map((workspace) => ({
        value: workspace.path,
        label: baseName(workspace.path),
        title: workspace.path,
        group: t('groupWorkspaces'),
        icon: <FolderIcon />,
      })),
    ]

    const all = groups.flatMap((group) => group.servers)
    // With nothing picked yet the page opens on something rather than on an
    // empty middle column — the Inspector's own behaviour, and the reason a
    // reader does not have to click twice before seeing what a server offers. A
    // live server wins over a dormant one; the click still overrides it.
    const selected =
      all.find((server) => server.id === selectedId) ??
      all.find((server) => server.status === 'connected') ??
      all[0] ??
      null
    const selectedKey = selected === null ? '' : selected.id

    // The device view's inputs, all read off the same poll.
    //
    // Every connected server whose snapshot lists the inventory tool, over every
    // scope — the read is aggregate, so a scope change never costs a request.
    // Joined into one string, this is the set a `/devices` read covers; when it
    // changes (a workspace opened, a provider dropped, one reconnected), the
    // view reads again.
    const everyServer = allGroups.flatMap((group) => group.servers)
    const providerKey = everyServer
      .filter(
        (server) => server.status === 'connected' && server.tools.some((tool) => tool.name === DEVICE_INFO_TOOL),
      )
      .map((server) => server.id)
      .sort()
      .join(',')
    const serverStatus: Record<string, ServerStatus> = {}
    for (const server of everyServer) serverStatus[server.id] = server.status
    const current = deviceRead.current
    const currentProviders = current?.providers ?? []
    const inScope = (scope: string): boolean => {
      if (workspaceFilterValue === ALL_WORKSPACES) return true
      if (workspaceFilterValue === GLOBAL_SCOPE) return scope === ''
      return sameWorkspacePath(scope, workspaceFilterValue)
    }
    // A retired provider stays on screen only while its server is listed and not
    // connected; one whose server is back is about to be replaced by a fresh read.
    const retired = deviceRead.retired.filter(
      (provider) =>
        !currentProviders.some((fresh) => fresh.id === provider.id) &&
        serverStatus[provider.id] !== undefined &&
        serverStatus[provider.id] !== 'connected',
    )
    const deviceGroups: DeviceGroup[] = []
    for (const provider of [...currentProviders, ...retired].filter((entry) => inScope(entry.scope))) {
      const path = provider.scope
      let group = deviceGroups.find((entry) => entry.path === path)
      if (group === undefined) {
        group = {
          key: path === '' ? 'global' : path,
          label: path === '' ? t('groupGlobal') : t('groupWorkspace', { name: baseName(path) }),
          path,
          providers: [],
        }
        deviceGroups.push(group)
      }
      group.providers.push(provider)
    }
    // The servers in scope that are not connected: the empty state names them,
    // because a connected one is the only kind the host can ask.
    const dormant: DormantServer[] = all
      .filter((server) => server.status !== 'connected')
      .map((server) => ({ name: server.name, status: server.status }))

    // Two clocks, one per payload size: the state read is 37 KB of schemas, the
    // ring read is 20 bytes. Waking both at the fast rate would pay for the
    // expensive one twenty times a minute to stay current about things that
    // mostly change when the reader does something.
    react.useEffect(() => {
      refreshAll()
      const timer = setInterval(refreshAll, STATE_REFRESH_MS)
      return () => clearInterval(timer)
    }, [refreshAll])

    react.useEffect(() => {
      // Only the three-column view has a selected server to listen to.
      if (view !== 'debug' || selectedKey === '') return undefined
      refreshNotifications(selectedKey)
      const timer = setInterval(() => refreshNotifications(selectedKey), NOTIFY_REFRESH_MS)
      return () => clearInterval(timer)
    }, [refreshNotifications, selectedKey, view])

    // When the device view reads: on entering it, and then whenever the
    // provider set differs from the one the last read was made for — never on
    // a timer, because each read costs two `tools/call` per provider and device
    // configuration barely changes. The first poll has to settle first, or the
    // read would key on an empty set and repeat the moment the servers land.
    react.useEffect(() => {
      if (view !== 'devices' || !stateRead) return
      if (requestedKey !== null && requestedKey === providerKey) return
      refreshDevices(providerKey)
    }, [view, stateRead, providerKey, requestedKey, refreshDevices])

    // The workspace picker's path bubble is clamped against clip edges the
    // same way the settings pages clamp theirs (see platform/ui/tip).
    react.useEffect(() => watchTipBoundaries(), [])

    const normalized = query.trim().toLocaleLowerCase()
    const tools: ToolView[] = selected === null
      ? []
      : selected.tools.filter(
          (tool) =>
            normalized === '' ||
            tool.name.toLocaleLowerCase().includes(normalized) ||
            tool.description.toLocaleLowerCase().includes(normalized),
        )
    const tool = selected === null ? null : selected.tools.find((one) => one.name === toolName) ?? null
    const fields = fieldsOf(tool?.parameters)

    /** Record one finished (or refused) call at the head of the history. */
    const remember = (name: string, next: CallOutcome): void => {
      const row: HistoryRow = { ...next, id: Date.now(), tool: name, at: Date.now() }
      setHistory([row, ...history].slice(0, HISTORY_LIMIT))
      setOutcome(next)
    }

    const pickServer = (id: string): void => {
      setSelectedId(id)
      setToolName('')
      setOutcome(null)
      setNotifications([])
      refreshNotifications(id)
    }

    /** Switch the body under the header. The scope filter stays as it is, so a workspace picked in one view is the one the other shows. */
    const changeView = (next: PageView): void => {
      if (next === view) return
      setViewState(next)
      rememberView(next)
      // Entering the view reads once even when the provider set has not moved.
      setRequestedKey(null)
    }

    /** The card's "debug this server": back to the columns with that server selected. */
    const debugServer = (id: string): void => {
      if (view !== 'debug') changeView('debug')
      // The provider sits inside the current scope filter, or the card would not
      // have been drawn, so the selection lands on it.
      pickServer(id)
    }

    /** Change the workspace filter and keep the selection inside its scope. */
    const changeWorkspace = (next: string): void => {
      setWorkspaceFilter(next)
      const nextServers = filterGroups(allGroups, next).flatMap((group) => group.servers)
      if (nextServers.some((server) => server.id === selectedKey)) return
      if (nextServers.length === 0) {
        setSelectedId('')
        setToolName('')
        setOutcome(null)
        setNotifications([])
        return
      }
      const chosen = nextServers.find((server) => server.status === 'connected') ?? nextServers[0]
      pickServer(chosen.id)
    }

    const pickTool = (name: string): void => {
      const picked = selected === null ? undefined : selected.tools.find((one) => one.name === name)
      const nextFields = fieldsOf(picked?.parameters)
      setToolName(name)
      setValues({})
      setRawText(seedArguments(nextFields))
      setMode('form')
      setOutcome(null)
      setCopyState('')
      setInvalid({})
      setRawError(null)
    }

    /** Switch editors, seeding the other one from what this one holds. */
    const switchMode = (next: ParamMode): void => {
      if (next === mode) return
      // The marks belong to the editor that made them: the other one shows the
      // same values, and a red border under a value that is now visible in a
      // different shape would be a claim the page cannot back.
      setInvalid({})
      setRawError(null)
      if (next === 'raw') {
        const prepared = buildArguments(fields, values)
        setRawText(JSON.stringify(prepared.args ?? {}, null, 2))
      } else {
        const prepared = parseRawArguments(rawText)
        const restored: Record<string, string> = {}
        for (const field of fields) {
          const value = prepared.args?.[field.name]
          if (value === undefined) continue
          restored[field.name] = typeof value === 'string' ? value : JSON.stringify(value)
        }
        setValues(restored)
      }
      setMode(next)
    }

    const run = (): void => {
      if (tool === null || selected === null || running) return
      const prepared = mode === 'raw' ? parseRawArguments(rawText) : buildArguments(fields, values)
      if (prepared.invalid !== undefined) {
        // Mark every offending field and send nothing: the form is the message,
        // so the reader fixes it where it is wrong instead of reading a sentence
        // about it in the answer pane.
        setInvalid(Object.fromEntries(prepared.invalid.map((entry) => [entry.name, entry.refusal])))
        setRawError(null)
        return
      }
      if (prepared.args === undefined) {
        setInvalid({})
        setRawError(prepared.refusal ?? null)
        return
      }
      setInvalid({})
      setRawError(null)
      setRunning(true)
      const startedAt = Date.now()
      api('/debug/call', {
        method: 'POST',
        body: JSON.stringify({ id: selected.id, tool: tool.name, arguments: prepared.args }),
      })
        .then((result) => {
          const body = result.body ?? {}
          const answered: CallOutcome =
            result.ok && typeof body.ok === 'boolean'
              ? {
                  ok: body.ok === true,
                  durationMs:
                    typeof body.durationMs === 'number' ? body.durationMs : Date.now() - startedAt,
                  result: body.result,
                  error: typeof body.error === 'string' && body.error !== '' ? body.error : undefined,
                }
              : {
                  ok: false,
                  durationMs: Date.now() - startedAt,
                  error: String(body.error ?? `HTTP ${result.status}`),
                }
          remember(tool.name, answered)
          setRunning(false)
          refreshNotifications(selected.id)
        })
        .catch((error: unknown) => {
          remember(tool.name, {
            ok: false,
            durationMs: Date.now() - startedAt,
            error: String(error),
          })
          setRunning(false)
        })
    }

    const copyInput = (): void => {
      const prepared = mode === 'raw' ? parseRawArguments(rawText) : buildArguments(fields, values)
      void copyText(JSON.stringify(prepared.args ?? {}, null, 2)).then((ok) => {
        setCopyState(ok ? 'copied' : 'failed')
        setTimeout(() => setCopyState(''), COPY_FEEDBACK_MS)
      })
    }

    const clearInput = (): void => {
      setValues({})
      setRawText(seedArguments(fields))
      setOutcome(null)
      setCopyState('')
      setInvalid({})
      setRawError(null)
    }

    /** Restart or disconnect one server through the settings page's own route. */
    const act = (server: DebugServer, action: 'restart' | 'stop'): void => {
      if (actionBusy !== null) return
      setActionBusy(action)
      // Preview the intermediate status at click time, like the settings page:
      // a restart spins as connecting and a stop dims to disconnected until
      // the follow-up poll settles it.
      previewStatus(server.id, action === 'restart' ? 'connecting' : 'disconnected')
      api(`/servers/${encodeURIComponent(server.id)}/${action}`, { method: 'POST' })
        .then((result) => {
          setActionBusy(null)
          releasePreview(server.id)
          refreshAll()
          if (!result.ok) {
            remember(
              action === 'restart' ? t('restart') : t('stop'),
              {
                ok: false,
                durationMs: 0,
                error: t(action === 'restart' ? 'restartFailed' : 'stopFailed', { status: result.status }),
              },
            )
          }
        })
        .catch(() => {
          setActionBusy(null)
          releasePreview(server.id)
          refreshAll()
        })
    }

    return (
      <div className="smkit-mcpdebug-page">
        <div className="smkit-mcpdebug-page-head">
          {onBack === undefined ? null : (
            <button
              className="smkit-mcpdebug-page-back"
              type="button"
              onClick={onBack}
            >
              <ChevronLeftIcon size={14} />
              <span>{t('backToConversation')}</span>
            </button>
          )}
          <h2 className="smkit-mcpdebug-page-title">{t('pageTitle')}</h2>
          <Tabs
            tabs={[
              { id: 'debug', label: t('viewDebug') },
              { id: 'devices', label: t('viewDevices') },
            ]}
            active={view}
            onChange={(next) => changeView(next as PageView)}
            ariaLabel={t('viewSwitchLabel')}
            classes={VIEW_TABS_CLASSES}
          />
          <span className="smkit-mcpdebug-page-spacer" aria-hidden="true" />
          <div className="smkit-mcpdebug-page-workspace">
            <span className="smkit-mcpdebug-page-workspace-label">{t('viewWorkspace')}</span>
            <IconSelect
              ariaLabel={t('viewWorkspace')}
              value={workspaceFilterValue}
              options={workspaceOptions}
              onChange={changeWorkspace}
              classes={WORKSPACE_PICKER_CLASSES}
            />
          </div>
          <button
            className="smkit-ui-button"
            type="button"
            onClick={() => {
              refreshAll()
              // Each body refreshes what only it shows: the ring for the columns,
              // the aggregated read for the devices view.
              if (view === 'debug') refreshNotifications(selectedKey)
              else refreshDevices(providerKey)
            }}
          >
            {t('refresh')}
          </button>
        </div>
        <p className="smkit-mcpdebug-page-intro">{t(view === 'debug' ? 'pageIntro' : 'devicesIntro')}</p>
        {view === 'devices' ? (
          <DeviceBoard
            t={t}
            groups={deviceGroups}
            loaded={current !== null}
            loading={devicesLoading}
            error={
              devicesError === null
                ? null
                : devicesError === ''
                  ? t('devicesUnreachable')
                  : t('devicesFailed', { status: devicesError })
            }
            serverStatus={serverStatus}
            dormant={dormant}
            copyText={copyText}
            onDebug={debugServer}
          />
        ) : (
          <div className="smkit-mcpdebug-page-body">
            <ServerColumn
              t={t}
              groups={groups}
              selectedId={selectedKey}
              emptyText={t(filteredToWorkspace ? 'serversEmptyWorkspace' : 'serversEmpty')}
              busyAction={actionBusy}
              onSelect={pickServer}
              onRestart={(server) => act(server, 'restart')}
              onStop={(server) => act(server, 'stop')}
            />
            <ToolColumn
              t={t}
              server={selected}
              tools={tools}
              query={query}
              selectedTool={toolName}
              busy={running}
              notConnected={selected !== null && selected.status !== 'connected'}
              history={history}
              onQuery={setQuery}
              onSelectTool={pickTool}
              onRefresh={refreshAll}
              onPickHistory={(row) => {
                setToolName(row.tool)
                setOutcome({
                  ok: row.ok,
                  durationMs: row.durationMs,
                  result: row.result,
                  error: row.error,
                })
              }}
              onClearHistory={() => setHistory([])}
            />
            <ToolDetail
              t={t}
              tool={tool}
              fields={fields}
              mode={mode}
              values={values}
              rawText={rawText}
              running={running}
              outcome={outcome}
              copyState={copyState}
              notifications={notifications}
              notConnected={selected !== null && selected.status !== 'connected'}
              onMode={switchMode}
              invalid={invalid}
              rawError={rawError}
              onValue={(name, value) => {
                setValues({ ...values, [name]: value })
                if (invalid[name] === undefined) return
                const next = { ...invalid }
                delete next[name]
                setInvalid(next)
              }}
              onRawText={(text) => {
                setRawText(text)
                if (rawError !== null) setRawError(null)
              }}
              onRun={run}
              onCopy={copyInput}
              onClearInput={clearInput}
              onClearNotifications={() => {
                const id = selectedKey
                setNotifications([])
                if (id === '') return
                api('/debug/notifications/clear', {
                  method: 'POST',
                  body: JSON.stringify({ id }),
                }).catch(() => {})
              }}
            />
          </div>
        )}
      </div>
    )
  }
}
