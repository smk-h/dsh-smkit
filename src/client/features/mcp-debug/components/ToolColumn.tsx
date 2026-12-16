/**
 * The middle column: one server's tools, and the calls already made.
 *
 * The rows are the server's own `tools/list` entries — the raw name, the raw
 * description — because that is what an inspector is for. They are bucketed by
 * the first letter of the tool name (A-Z, then `#`), with each bucket collapsed
 * by default and rows inside a bucket kept in the server's original order. The
 * model-facing `mcp__<server>__<tool>` name is deliberately not shown: it is
 * a projection this plugin builds, and a reader debugging a server wants the
 * name the server will be asked for.
 *
 * The history is the page's own, not the server's: it holds the calls made in
 * this tab's lifetime, newest first, and clicking one brings its answer back
 * into the right column. That is the one thing a terminal-style dump cannot do.
 */

import { createChevronRightIcon } from '../../../platform/icons/ChevronRightIcon'
import type { ClientDeps, Translator } from '../../../platform/types'
import type { DebugServer, HistoryRow, ToolView } from '../types'

export interface ToolColumnProps {
  t: Translator
  server: DebugServer | null
  /** The matching tools, already filtered by `query`. */
  tools: ToolView[]
  query: string
  selectedTool: string
  /** The poll or a call is in flight. */
  busy: boolean
  /** The selected server has no live transport, so an empty list needs its own words. */
  notConnected: boolean
  history: HistoryRow[]
  onQuery(next: string): void
  onSelectTool(name: string): void
  onRefresh(): void
  onPickHistory(row: HistoryRow): void
  onClearHistory(): void
}

/** `HH:MM:SS` in the reader's own locale, from one epoch millisecond. */
function clock(at: number): string {
  try {
    return new Date(at).toLocaleTimeString()
  } catch {
    return ''
  }
}

/** The one-word verdict of a history row. */
function verdict(t: Translator, row: HistoryRow): string {
  return row.ok ? t('resultOk') : t('resultError')
}

/** First-letter bucket for a tool name; non-Latin and digit/underscore names share "#". */
function initialOf(name: string): string {
  const first = name.trim().charAt(0)
  if (first === '') return '#'
  const upper = first.toLocaleUpperCase()
  return /^[A-Z]$/.test(upper) ? upper : '#'
}

/** Bucket tools by first letter (A-Z, then #), preserving server order inside each bucket. */
function groupTools(tools: ToolView[]): { key: string; tools: ToolView[] }[] {
  const buckets = new Map<string, ToolView[]>()
  for (const tool of tools) {
    const key = initialOf(tool.name)
    const bucket = buckets.get(key)
    if (bucket === undefined) buckets.set(key, [tool])
    else bucket.push(tool)
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => {
      if (left === right) return 0
      if (left === '#') return 1
      if (right === '#') return -1
      return left.localeCompare(right)
    })
    .map(([key, bucket]) => ({ key, tools: bucket }))
}

/** First couple of tool names shown on a collapsed group bar as a preview. */
function previewOf(tools: ToolView[]): string {
  const names = tools.slice(0, 2).map((tool) => tool.name).join(', ')
  return tools.length > 2 ? `${names}, …` : names
}

/** Toggle one key in an expanded-letter set. */
function toggleKey(current: Set<string>, key: string): Set<string> {
  const next = new Set(current)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

/** Run one layout fix after React commits the collapse. */
function nextFrame(action: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(action)
  else if (typeof setTimeout === 'function') setTimeout(action, 0)
}

export function createToolColumn(deps: ClientDeps): (props: ToolColumnProps) => JSX.Element {
  const { h, react } = deps
  const ChevronRightIcon = createChevronRightIcon(deps)

  return function ToolColumn({
    t,
    server,
    tools,
    query,
    selectedTool,
    busy,
    notConnected,
    history,
    onQuery,
    onSelectTool,
    onRefresh,
    onPickHistory,
    onClearHistory,
  }: ToolColumnProps): JSX.Element {
    // Groups start collapsed on every server; the reader opens the letters they
    // care about. While a search is active every non-empty group opens by
    // default (otherwise matches would hide behind closed bars), and collapsing
    // one during the search lasts until the query changes.
    const [expanded, setExpanded] = react.useState<Set<string>>(new Set())
    const [searchCollapsed, setSearchCollapsed] = react.useState<Set<string>>(new Set())
    /** Extra scrollable tail keeping a folded pinned bar at the top of the list. */
    const [tailPad, setTailPad] = react.useState(0)
    const searching = query.trim() !== ''
    const groups = groupTools(tools)

    // A different server starts with its own buckets and no carried-over tail.
    react.useEffect(() => {
      setTailPad(0)
    }, [server?.id])

    const changeQuery = (next: string): void => {
      if (searchCollapsed.size > 0) setSearchCollapsed(new Set())
      setTailPad(0)
      onQuery(next)
    }
    const toggleGroup = (key: string, event?: unknown): void => {
      const wasOpen = searching ? !searchCollapsed.has(key) : expanded.has(key)
      const currentTarget = (event as { currentTarget?: unknown } | undefined)?.currentTarget
      const button = (currentTarget ?? null) as HTMLElement | null
      const groupEl = button?.parentElement ?? null
      const list = groupEl?.parentElement ?? null
      // Keep the view fixed while folding: a bar pinned at the top (or one
      // sitting exactly at the top edge) anchors its own group there, while a
      // bar further down leaves the scroll position untouched. In both cases,
      // add just enough bottom padding so the browser cannot clamp scrollTop
      // when the rows vanish; the signed max-scroll term accounts for content
      // shorter than the viewport as well.
      if (wasOpen && button !== null && groupEl !== null && list !== null) {
        const listBox = list.getBoundingClientRect()
        const groupBox = groupEl.getBoundingClientRect()
        const groupTop = Math.max(0, list.scrollTop + (groupBox.top - listBox.top))
        const anchor = groupTop <= list.scrollTop + 1 ? groupTop : list.scrollTop
        const currentPad = Number.parseFloat(list.style.paddingBottom) || 0
        const contentHeight = list.scrollHeight - currentPad
        const collapsedHeight = Math.max(0, groupEl.offsetHeight - button.offsetHeight)
        const nextMaxScroll = contentHeight - collapsedHeight - list.clientHeight
        const pad = anchor > 0 ? Math.max(0, Math.ceil(anchor - nextMaxScroll)) : 0
        setTailPad(pad)
        if (anchor !== list.scrollTop) list.scrollTop = anchor
        nextFrame(() => {
          list.scrollTop = anchor
        })
      } else {
        setTailPad(0)
      }
      if (searching) setSearchCollapsed((current) => toggleKey(current, key))
      else setExpanded((current) => toggleKey(current, key))
    }

    // "This server lists no tools" and "this server is not connected" are
    // different facts, and the second one is the one a reader can act on: the
    // list is empty because there is nothing to ask, not because the server has
    // no tools. It is also what a click on a dormant server has to say — the row
    // stays selected instead of bouncing back to a live one.
    let empty = ''
    if (server === null) empty = t('toolsPickServer')
    else if (notConnected) empty = t('notConnectedHint')
    else if (server.tools.length === 0) empty = t('toolsEmpty')
    else if (tools.length === 0) empty = t('toolSearchEmpty')

    return (
      <section className="smkit-mcpdebug-tools">
        <div className="smkit-mcpdebug-tools-head">
          <h3 className="smkit-mcpdebug-tools-title">{t('toolsTitle')}</h3>
          <span className="smkit-mcpdebug-tools-total">
            {t(
              (server === null ? 0 : server.tools.length) === 1 ? 'toolCountOne' : 'toolCount',
              { count: server === null ? 0 : server.tools.length },
            )}
          </span>
          <span className="smkit-mcpdebug-tools-spacer" aria-hidden="true" />
          <button
            className="smkit-ui-button"
            type="button"
            disabled={busy || server === null}
            onClick={onRefresh}
          >
            {t('refresh')}
          </button>
        </div>
        <label className="smkit-mcpdebug-tools-search">
          <input
            className="smkit-mcpdebug-tools-search-input"
            type="search"
            value={query}
            placeholder={t('toolSearch')}
            aria-label={t('toolSearch')}
            onChange={(event) => changeQuery(event.target.value)}
          />
        </label>
        <div
          className="smkit-mcpdebug-tools-list"
          style={tailPad > 0 ? { paddingBottom: `${tailPad}px` } : undefined}
        >
          {groups.map((group) => {
            const open = searching ? !searchCollapsed.has(group.key) : expanded.has(group.key)
            return (
              <div className="smkit-mcpdebug-tools-group" key={group.key}>
                <button
                  className="smkit-mcpdebug-tools-group-bar"
                  type="button"
                  aria-expanded={open}
                  aria-label={t('toolGroupLabel', { letter: group.key, count: group.tools.length })}
                  onClick={(event) => toggleGroup(group.key, event)}
                >
                  <span className="smkit-mcpdebug-tools-group-caret" aria-hidden="true">
                    <ChevronRightIcon size={12} />
                  </span>
                  <span className="smkit-mcpdebug-tools-group-badge" aria-hidden="true">
                    {group.key}
                  </span>
                  {open ? null : (
                    <span className="smkit-mcpdebug-tools-group-preview" aria-hidden="true">
                      {previewOf(group.tools)}
                    </span>
                  )}
                  <span className="smkit-mcpdebug-tools-group-count" aria-hidden="true">
                    {group.tools.length}
                  </span>
                </button>
                {open
                  ? group.tools.map((tool) => (
                      <button
                        className="smkit-mcpdebug-tools-row"
                        type="button"
                        data-smkit-active={tool.name === selectedTool ? 'true' : undefined}
                        onClick={() => onSelectTool(tool.name)}
                        key={tool.name}
                      >
                        <span className="smkit-mcpdebug-tools-row-name">{tool.name}</span>
                        <span className="smkit-mcpdebug-tools-row-desc">
                          {tool.description === '' ? t('noDescription') : tool.description}
                        </span>
                      </button>
                    ))
                  : null}
              </div>
            )
          })}
          {empty === '' ? null : <p className="smkit-mcpdebug-tools-empty">{empty}</p>}
        </div>
        <div className="smkit-mcpdebug-tools-history">
          <div className="smkit-mcpdebug-tools-history-head">
            <span className="smkit-mcpdebug-tools-history-title">{t('historyTitle')}</span>
            <span className="smkit-mcpdebug-tools-spacer" aria-hidden="true" />
            {history.length === 0 ? null : (
              <button className="smkit-ui-button" type="button" onClick={onClearHistory}>
                {t('historyClear')}
              </button>
            )}
          </div>
          <div className="smkit-mcpdebug-tools-history-list">
            {history.length === 0 ? (
              <p className="smkit-mcpdebug-tools-empty">{t('historyEmpty')}</p>
            ) : (
              history.map((row, index) => (
                <button
                  className="smkit-mcpdebug-tools-history-row"
                  type="button"
                  data-smkit-ok={row.ok ? 'true' : 'false'}
                  onClick={() => onPickHistory(row)}
                  key={row.id}
                >
                  {/* The number counts up from the oldest call, as the
                      Inspector's history does: a reader says "call 3", not
                      "call at 14:02:31". */}
                  <span className="smkit-mcpdebug-tools-history-seq">{history.length - index}</span>
                  <span className="smkit-mcpdebug-tools-history-name">{row.tool}</span>
                  <span className="smkit-mcpdebug-tools-history-meta">
                    {verdict(t, row)} · {t('resultDuration', { ms: row.durationMs })}
                  </span>
                  <span className="smkit-mcpdebug-tools-history-time">{clock(row.at)}</span>
                </button>
              ))
            )}
          </div>
        </div>
      </section>
    )
  }
}
