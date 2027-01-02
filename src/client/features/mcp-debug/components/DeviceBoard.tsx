/**
 * The devices view's body: every provider the scope filter admits, grouped by
 * scope, each as a stream of device cards — and, while one is open, the device
 * detail dialog over it.
 *
 * It draws what the page hands it and owns only two things: which device's
 * dialog is open, and the copy button's two-second answer. Scoping, the read
 * itself and the "keep the last answer while a server reconnects" rule live in
 * `McpDebugPage` — they need the `/servers` poll the three-column view already
 * runs, and one poll is enough.
 *
 * What a scope looks like: the heading names the scope (Global, or the
 * workspace's directory), then the server the devices came from with its
 * connection dot — the same traffic light the server rail paints, read off the
 * poll — and the device count at the right edge. A scope with one server puts
 * its line in the heading; with several, each server gets its own line below.
 *
 * A provider the poll reports as *not* connected is a kept one: the host skips
 * servers without a live connection, so what is on screen is its last answer,
 * and the line says so. It leaves when the server returns (a fresh read
 * replaces it) or drops off `/servers` altogether.
 */

import { DEVICE_INFO_TOOL } from '../../../../shared/mcp/devices'
import { createLoaderIcon } from '../../../platform/icons/LoaderIcon'
import { isTransientStatus, statusKey } from '../status'
import type { ClientDeps, Translator } from '../../../platform/types'
import type { DeviceProviderView, DeviceView } from '../../../../shared/mcp/devices'
import type { ServerStatus } from '../types'
import { createDeviceDialog } from './DeviceDialog'
import { createDeviceCard } from './DeviceCard'

/** One scope's providers, already labelled by the page. */
export interface DeviceGroup {
  /** Stable across renders: the scope path, or `global`. */
  key: string
  label: string
  /** The full workspace path, for the heading's hover text; empty for the global tier. */
  path: string
  providers: DeviceProviderView[]
}

/** A server in the current scope that is not connected: the empty state names them. */
export interface DormantServer {
  name: string
  status: ServerStatus
}

export interface DeviceBoardProps {
  t: Translator
  groups: DeviceGroup[]
  /** Whether an answer is on screen, as opposed to the first read still pending. */
  loaded: boolean
  loading: boolean
  /** The sentence for a failed read, already translated; null when the last read succeeded. */
  error: string | null
  /** Each server's status as the `/servers` poll reports it. */
  serverStatus: Record<string, ServerStatus>
  dormant: DormantServer[]
  /** Put text on the clipboard; false when the browser refuses. */
  copyText(text: string): Promise<boolean>
  onDebug(providerId: string): void
}

/** How long the copy button's answer stays in place of its icon. */
const COPY_FEEDBACK_MS = 2_000

/** The device key the copy answer is kept by: provider and name together. */
function deviceKey(providerId: string, name: string): string {
  return `${providerId}::${name}`
}

export function createDeviceBoard(deps: ClientDeps): (props: DeviceBoardProps) => JSX.Element {
  const { h, react } = deps
  const DeviceCard = createDeviceCard(deps)
  const DeviceDialog = createDeviceDialog(deps)
  const Spinner = createLoaderIcon(deps)

  return function DeviceBoard(props: DeviceBoardProps): JSX.Element {
    const { t, groups, loaded, loading, error, serverStatus, dormant, copyText } = props
    const [open, setOpen] = react.useState<{ provider: DeviceProviderView; device: DeviceView } | null>(null)
    const [copyNote, setCopyNote] = react.useState<{ key: string; state: 'copied' | 'failed' } | null>(null)

    // Escape closes the dialog, the way it closes every dialog on the platform.
    // A harness without a DOM window has no listener to add; the close button
    // and the backdrop still work there.
    react.useEffect(() => {
      if (open === null || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        return undefined
      }
      const onKey = (event: { key?: string }): void => {
        if (event.key === 'Escape') setOpen(null)
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [open])

    /** Copy one device name and let its card show the answer for a moment. */
    const copy = (key: string, name: string): void => {
      void copyText(name).then((ok) => {
        setCopyNote({ key, state: ok ? 'copied' : 'failed' })
        setTimeout(() => setCopyNote(null), COPY_FEEDBACK_MS)
      })
    }

    /** Whether this provider is a kept answer: the poll says its server is not connected. */
    const kept = (provider: DeviceProviderView): boolean =>
      serverStatus[provider.id] !== undefined && serverStatus[provider.id] !== 'connected'

    /** The server's connection dot, spinning while the status is in transition. */
    const dot = (provider: DeviceProviderView): JSX.Element => {
      const status = serverStatus[provider.id] ?? 'disconnected'
      const transient = isTransientStatus(status)
      return (
        <span
          className="smkit-mcpdebug-devices-provider-dot"
          data-smkit-status={status}
          data-smkit-spin={transient ? 'true' : undefined}
          aria-hidden="true"
        >
          {transient ? <Spinner className="smkit-ui-spin smkit-mcpdebug-devices-provider-dot-spin" size={10} /> : null}
        </span>
      )
    }

    /** The chip: the dot and the server's name. */
    const chip = (provider: DeviceProviderView): JSX.Element => (
      <span className="smkit-mcpdebug-devices-provider-chip" title={t('devicesProviderTitle')}>
        {dot(provider)}
        <span className="smkit-mcpdebug-devices-provider-name" title={provider.name}>
          {provider.name}
        </span>
      </span>
    )

    /** What the read cost and what it brought: the count, the duration, and the kept mark. */
    const meta = (provider: DeviceProviderView): string => {
      const parts = [
        t(provider.devices.length === 1 ? 'devicesCountOne' : 'devicesCount', { count: provider.devices.length }),
        t('resultDuration', { ms: provider.durationMs }),
      ]
      if (kept(provider)) parts.push(t('devicesLastRead'))
      return parts.join(' \u00b7 ')
    }

    /** What one provider shows below its line: cards, a notice, or the verbatim answer. */
    const body = (provider: DeviceProviderView): JSX.Element | JSX.Element[] => {
      if (provider.state === 'error') {
        return (
          <p className="smkit-mcpdebug-devices-group-empty" data-smkit-state="error">
            {t('devicesProviderError', { error: provider.error ?? '' })}
          </p>
        )
      }
      if (provider.state === 'empty' || (provider.devices.length === 0 && provider.raw === undefined)) {
        return <p className="smkit-mcpdebug-devices-group-empty">{t('devicesProviderEmpty')}</p>
      }
      if (provider.devices.length === 0) {
        return [
          <p className="smkit-mcpdebug-devices-group-empty" key="note">
            {t('devicesProviderRaw')}
          </p>,
          <details className="smkit-mcpdebug-devices-raw" key="raw">
            <summary>{t('deviceRawToggle')}</summary>
            <pre>{provider.raw}</pre>
          </details>,
        ]
      }
      return (
        <div className="smkit-mcpdebug-devices-grid">
          {provider.devices.map((device) => {
            const key = deviceKey(provider.id, device.name)
            return (
              <DeviceCard
                t={t}
                device={device}
                providerName={provider.name}
                durationMs={provider.durationMs}
                copyState={copyNote !== null && copyNote.key === key ? copyNote.state : ''}
                onCopy={(name) => copy(key, name)}
                onDetails={() => setOpen({ provider, device })}
                onDebug={() => props.onDebug(provider.id)}
                key={device.name}
              />
            )
          })}
        </div>
      )
    }

    const empty = loaded && groups.length === 0
    const dormantList = dormant.map((server) => `${server.name} (${t(statusKey(server.status))})`).join(', ')

    return (
      <div className="smkit-mcpdebug-devices">
        {error !== null ? (
          <p className="smkit-mcpdebug-devices-notice" data-smkit-kind="error">
            {error}
            {loaded ? <span className="smkit-mcpdebug-devices-notice-more">{t('devicesStaleNote')}</span> : null}
          </p>
        ) : loading ? (
          <p className="smkit-mcpdebug-devices-notice">
            <Spinner className="smkit-ui-spin" size={14} />
            {t('devicesLoading')}
          </p>
        ) : null}
        {empty
          ? [
              <p className="smkit-mcpdebug-devices-empty" key="title">
                {t('devicesEmptyTitle', { tool: DEVICE_INFO_TOOL })}
              </p>,
              <p className="smkit-mcpdebug-devices-empty-note" key="hint">
                {t('devicesEmptyHint')}
              </p>,
              dormant.length === 0 ? null : (
                <p className="smkit-mcpdebug-devices-empty-note" key="dormant">
                  {t('devicesDormant', { list: dormantList })}
                </p>
              ),
            ]
          : null}
        {groups.map((group) => {
          const single = group.providers.length === 1
          return (
            <section className="smkit-mcpdebug-devices-group" key={group.key}>
              <div className="smkit-mcpdebug-devices-group-head">
                <span className="smkit-mcpdebug-devices-group-title" title={group.path === '' ? undefined : group.path}>
                  {group.label}
                </span>
                {single ? chip(group.providers[0]) : null}
                <span className="smkit-mcpdebug-devices-group-count">
                  {single
                    ? meta(group.providers[0])
                    : t(group.providers.length === 1 ? 'serverTotalOne' : 'serverTotal', {
                        count: group.providers.length,
                      })}
                </span>
              </div>
              {group.providers.map((provider) => (
                <div className="smkit-mcpdebug-devices-provider" key={provider.id} data-smkit-state={provider.state}>
                  {single ? null : (
                    <div className="smkit-mcpdebug-devices-provider-head">
                      {chip(provider)}
                      <span className="smkit-mcpdebug-devices-provider-meta">{meta(provider)}</span>
                    </div>
                  )}
                  {body(provider)}
                </div>
              ))}
            </section>
          )
        })}
        {open === null ? null : (
          <DeviceDialog
            t={t}
            device={open.device}
            providerName={open.provider.name}
            durationMs={open.provider.durationMs}
            onClose={() => setOpen(null)}
          />
        )}
      </div>
    )
  }
}
