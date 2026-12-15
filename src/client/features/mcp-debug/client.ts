/**
 * The MCP debug page as a client feature.
 *
 * It takes two seats that only make sense as a pair:
 *
 * - `main` (keyed) hosts the page itself. `main` is the shell's central-panel
 *   seat, so the page gets the whole conversation area instead of a column —
 *   three panes of server list, tool list and answer is what the Inspector this
 *   replaces occupies, and the settings dialog is too narrow for it.
 * - `sidebar.panellist` (list) is the rail entry that opens it. The two share
 *   one id: the sidebar addresses a `main` key by the list entry's own id, so a
 *   page whose two ids disagreed would render a panel nobody could open. This is
 *   the same pair DSH's own pages and the memory-system plugin use.
 *
 * Both are gated (see `gate.ts`): the switch on Settings → MCP decides whether
 * the page exists at all, and it takes effect **without a restart** — the two
 * `slots.register` calls are held as disposers and re-run on the change. A slot
 * declaration (`slots.inject`) is kept for the plugin's lifetime either way,
 * because that belongs to the shell, not to this switch; only the entries inside
 * it come and go.
 *
 * Nothing here reads the stored value itself: the gate starts from its
 * `localStorage` mirror (see `gate.ts` for why that is not a request), and the
 * settings page reports what the host stored on every poll.
 */

import { MCP_DEBUG_LOCALE_EN } from './i18n/en'
import { MCP_DEBUG_LOCALE_ZH } from './i18n/zh'
import { createBugIcon } from './icons/BugIcon'
import { createMcpDebugPage } from './components/McpDebugPage'
import { debugPageEnabled, onDebugPageChange } from './gate'
import { MCP_DEBUG_CSS } from './styles'
import type { ClientContext, ClientDeps, ClientFeature, Translator } from '../../platform/types'

/**
 * The page's id: the `main` key the rail entry addresses.
 *
 * Prefixed with the plugin's own root because `main` is a flat key space shared
 * with every other plugin in the profile (the shell reserves `conversation`).
 */
export const MCP_DEBUG_PANEL = 'smkit-mcp-debug'

/** Where the rail entry sits among the shell's panel launchers. */
const RAIL_ORDER = 40

export const mcpDebugFeature: ClientFeature = {
  id: 'mcp-debug',
  locale: { namespace: 'mcp-debug', zh: MCP_DEBUG_LOCALE_ZH, en: MCP_DEBUG_LOCALE_EN },
  styles: [{ name: 'mcp-debug', css: MCP_DEBUG_CSS }],
  register(ctx: ClientContext, deps: ClientDeps, t: Translator): void {
    // Built once per registration: the slot hands the seat a component identity
    // it keeps for the section's lifetime, so rebuilding it per render would
    // remount the page (and drop its state) on every shell commit.
    //
    // The page header's back control asks the layout service to return to the
    // Conversation (`selectPanel(null)`), the same cross-plugin navigation face
    // the process monitor uses to open its page. Reached through reflection at
    // click time: a host without the service costs the gesture, not the entry.
    const backToConversation = (): void => {
      const layout = ctx.reflect?.get('layout') as
        | { selectPanel?: (id: string | null) => void }
        | undefined
      layout?.selectPanel?.(null)
    }
    // Which workspace the reader came from: the page opens filtered to the
    // current session's workspace when the host exposes it. Read once when the
    // page mounts (clicking a rail entry mounts it; returning to a session
    // unmounts it), through optional services so older hosts fall back to All.
    const originWorkspace = (): string | undefined => {
      try {
        const list = ctx.sessions?.list?.getSnapshot()
        if (list === undefined) return undefined
        const byId = (list.byId ?? {}) as Record<
          string,
          { cwd?: string; retainedBy?: Record<string, number | undefined> }
        >
        let sessionId: string | undefined
        try {
          const uiSession = ctx.reflect?.get('uiSession') as
            | { adapter?: { current?: { getSnapshot?(): { key?: unknown } } } }
            | undefined
          const key = uiSession?.adapter?.current?.getSnapshot?.()?.key
          if (typeof key === 'string' && key !== '') sessionId = key
        } catch {
          // Host without uiSession: fall back to the main-view retention below.
        }
        if (sessionId === undefined) {
          sessionId = Object.keys(byId).find((id) => (byId[id]?.retainedBy?.mainView ?? 0) > 0)
        }
        try {
          const workspaces = ctx.reflect?.get('workspaces') as
            | {
                list?: {
                  getSnapshot?(): {
                    items?: readonly { path?: string; sessionIds?: readonly string[] }[]
                  }
                }
              }
            | undefined
          const items = workspaces?.list?.getSnapshot?.()?.items ?? []
          if (sessionId !== undefined) {
            const owner = items.find(
              (item) => Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId!),
            )
            if (typeof owner?.path === 'string' && owner.path !== '') return owner.path
          }
        } catch {
          // Host without the workspaces service: the session's cwd still matches.
        }
        if (sessionId !== undefined) {
          const cwd = byId[sessionId]?.cwd
          if (typeof cwd === 'string' && cwd !== '') return cwd
        }
        const retained = Object.values(byId).find((entry) => (entry?.retainedBy?.mainView ?? 0) > 0)
        return typeof retained?.cwd === 'string' && retained.cwd !== '' ? retained.cwd : undefined
      } catch {
        return undefined
      }
    }
    const Page = createMcpDebugPage(deps, t, backToConversation, originWorkspace)
    const BugIcon = createBugIcon(deps)

    /** Whether the shell has declared the seat, and what we put in it. */
    let mainReady = false
    let railReady = false
    let stopMain: (() => void) | null = null
    let stopRail: (() => void) | null = null

    /** Make the entries match the gate. Idempotent, so any caller may run it. */
    const sync = (): void => {
      const on = debugPageEnabled()
      if (on && mainReady && stopMain === null) {
        stopMain = ctx.slots.register({ name: 'main', key: MCP_DEBUG_PANEL, locale: 'mcp-debug' }, Page)
      } else if (!on && stopMain !== null) {
        stopMain()
        stopMain = null
      }
      if (on && railReady && stopRail === null) {
        stopRail = ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: MCP_DEBUG_PANEL,
            order: RAIL_ORDER,
            label: () => t('panelLabel'),
            locale: 'mcp-debug',
          },
          BugIcon,
        )
      } else if (!on && stopRail !== null) {
        stopRail()
        stopRail = null
      }
    }

    ctx.slots.inject('main', () => {
      mainReady = true
      sync()
      return () => {
        mainReady = false
        stopMain?.()
        stopMain = null
      }
    })
    ctx.slots.inject('sidebar.panellist', () => {
      railReady = true
      sync()
      return () => {
        railReady = false
        stopRail?.()
        stopRail = null
      }
    })

    ctx.effect(() => onDebugPageChange(sync), 'smkit: mcp-debug/gate')
  },
}
