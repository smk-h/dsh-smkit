/**
 * One device card: the name (and whether it is the server's default), one line
 * per channel, and two actions.
 *
 * The lines are about *finding* the device: `user@host:port`, the port at its
 * baud rate, the serial number. Everything else is a click away, in the detail
 * dialog (`DeviceDialog`) — a card never grows, so a board of fifteen stays a
 * list to scan. A channel that is configured but off stays on screen, dimmed: a
 * reader needs to know the slot exists.
 *
 * Nothing here ever sees a password. The host dropped them before the response
 * left (`host/features/mcp/devices/parse.ts`). The one write is the copy
 * button, which puts the device name on the clipboard because that is the
 * `device` argument every toolkit tool takes.
 *
 * The copy answer is the board's state, not this card's: the board keys it by
 * device, so a reader's click on one card never touches another.
 */

import { COPY_ICON } from '../../../platform/icons/CopyIcon'
import { createIcon } from '../../../platform/icons/Icon'
import type { ClientDeps, Translator } from '../../../platform/types'
import type { DeviceView } from '../../../../shared/mcp/devices'
import { channelLines } from '../format'

export interface DeviceCardProps {
  t: Translator
  device: DeviceView
  /** The provider's name, for the footer's "from" line. */
  providerName: string
  /** What the provider's read took, as the host measured it. */
  durationMs: number
  /** The copy button's two-second answer; empty while the button shows its icon. */
  copyState: '' | 'copied' | 'failed'
  onCopy(name: string): void
  onDetails(): void
  onDebug(): void
}

export function createDeviceCard(deps: ClientDeps): (props: DeviceCardProps) => JSX.Element {
  const { h } = deps
  const CopyIcon = createIcon(deps, COPY_ICON)

  return function DeviceCard({
    t,
    device,
    providerName,
    durationMs,
    copyState,
    onCopy,
    onDetails,
    onDebug,
  }: DeviceCardProps): JSX.Element {
    return (
      <article className="smkit-mcpdebug-devices-card">
        <div className="smkit-mcpdebug-devices-card-head">
          <span className="smkit-mcpdebug-devices-card-name" title={device.name}>
            {device.name}
          </span>
          {device.isDefault ? <span className="smkit-mcpdebug-devices-card-badge">{t('deviceDefault')}</span> : null}
          {copyState === '' ? (
            <button
              className="smkit-mcpdebug-devices-card-copy"
              type="button"
              title={t('deviceCopyName')}
              aria-label={t('deviceCopyName')}
              onClick={() => onCopy(device.name)}
            >
              <CopyIcon />
            </button>
          ) : (
            <span className="smkit-mcpdebug-devices-card-copy-note">
              {t(copyState === 'copied' ? 'copied' : 'copyFailed')}
            </span>
          )}
        </div>
        <div className="smkit-mcpdebug-devices-channels">
          {channelLines(t, device).map((line) => (
            <div
              className="smkit-mcpdebug-devices-channel"
              data-smkit-enabled={line.enabled ? 'true' : 'false'}
              key={line.key}
            >
              <span className="smkit-mcpdebug-devices-channel-dot" aria-hidden="true" />
              <span className="smkit-mcpdebug-devices-channel-label">{line.label}</span>
              <span className="smkit-mcpdebug-devices-channel-value" title={line.title}>
                {line.text}
                {line.notes.length === 0 ? null : (
                  <span className="smkit-mcpdebug-devices-channel-note">
                    {' \u00b7 '}
                    {line.notes.join(' \u00b7 ')}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
        {/* A block the host could not parse is the one thing shown in place:
            the card has no fields to show for it, only the server's own words. */}
        {device.raw === undefined
          ? null
          : [
              <p className="smkit-mcpdebug-devices-card-raw-note" key="note">
                {t('deviceRawTitle')}
              </p>,
              <details className="smkit-mcpdebug-devices-raw" key="raw">
                <summary>{t('deviceRawToggle')}</summary>
                <pre>{device.raw}</pre>
              </details>,
            ]}
        <div className="smkit-mcpdebug-devices-card-foot">
          <span className="smkit-mcpdebug-devices-card-from">
            {t('devicesFrom', { name: providerName, ms: durationMs })}
          </span>
          <span className="smkit-mcpdebug-devices-card-actions">
            <button
              className="smkit-mcpdebug-devices-card-action"
              type="button"
              title={t('deviceDebugTitle')}
              onClick={onDebug}
            >
              {t('deviceDebug')}
            </button>
            <button
              className="smkit-mcpdebug-devices-card-action"
              type="button"
              title={t('deviceDetailsTitle', { name: device.name })}
              aria-haspopup="dialog"
              onClick={onDetails}
            >
              {t('deviceDetails')}
            </button>
          </span>
        </div>
      </article>
    )
  }
}
