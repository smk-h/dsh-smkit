/**
 * The device detail dialog: one device's full configuration, read-only.
 *
 * Opened from a card's "Details" button. The card stays compact — a board of
 * fifteen of them is a list to scan, and an unfolded block of twenty rows made
 * one of them a page — so everything beyond the three channel lines lives here,
 * in the platform's dialog frame (`.smkit-ui-dialog`, the one the confirmation
 * and the skill detail dialogs wear), so every dialog in the plugin reads as
 * one family. Only the width, the close control and the sectioned field list
 * are this feature's own.
 *
 * The list is grouped by channel (SSH, Serial, ADB) with a key provider's
 * settings nested under their own heading. It is rendered from the data the
 * board already holds: nothing is fetched, so the dialog opens whole.
 *
 * It closes on Escape, on the backdrop, and on its own close button; the
 * backdrop press is told apart from a press inside by `stopPropagation`, the
 * same way the skill detail dialog does it.
 */

import { createXIcon } from '../../../platform/icons/XIcon'
import type { ClientDeps, Translator } from '../../../platform/types'
import type { DeviceView } from '../../../../shared/mcp/devices'
import { channelLines, detailSections, type DetailRow, type DetailSection } from '../format'

export interface DeviceDialogProps {
  t: Translator
  device: DeviceView
  /** The provider's name, for the footer's "from" line. */
  providerName: string
  /** What the provider's read took, as the host measured it. */
  durationMs: number
  onClose(): void
}

/** The value cell's classes: the base, then the mono and muted marks it carries. */
function valueClass(row: DetailRow): string {
  const classes = ['smkit-mcpdebug-devices-dialog-value']
  if (row.mono === true) classes.push('smkit-mcpdebug-devices-dialog-value-mono')
  if (row.muted === true) classes.push('smkit-mcpdebug-devices-dialog-value-muted')
  return classes.join(' ')
}

export function createDeviceDialog(deps: ClientDeps): (props: DeviceDialogProps) => JSX.Element {
  const { h } = deps
  const XIcon = createXIcon(deps)

  /** One term/value list. */
  const rows = (list: DetailRow[]): JSX.Element => (
    <dl className="smkit-mcpdebug-devices-dialog-rows">
      {list.flatMap((row, index) => [
        <dt className="smkit-mcpdebug-devices-dialog-term" key={`${index}-term`}>
          {row.term}
        </dt>,
        <dd className={valueClass(row)} title={row.value} key={`${index}-value`}>
          {row.value}
        </dd>,
      ])}
    </dl>
  )

  /** One channel: its heading, its rows, and the settings groups nested under it. */
  const section = (entry: DetailSection): JSX.Element => (
    <section className="smkit-mcpdebug-devices-dialog-section" key={entry.title}>
      <h3 className="smkit-mcpdebug-devices-dialog-section-title">{entry.title}</h3>
      {rows(entry.rows)}
      {entry.children.map((child) => (
        <div className="smkit-mcpdebug-devices-dialog-nested" key={child.title}>
          <div className="smkit-mcpdebug-devices-dialog-nested-title">{child.title}</div>
          {rows(child.rows)}
        </div>
      ))}
    </section>
  )

  return function DeviceDialog({ t, device, providerName, durationMs, onClose }: DeviceDialogProps): JSX.Element {
    return (
      <div className="smkit-ui-dialog-overlay" onClick={onClose}>
        <div
          className="smkit-ui-dialog smkit-mcpdebug-devices-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t('deviceDetailsTitle', { name: device.name })}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="smkit-mcpdebug-devices-dialog-head">
            <span className="smkit-mcpdebug-devices-dialog-name" title={device.name}>
              {device.name}
            </span>
            {device.isDefault ? <span className="smkit-mcpdebug-devices-card-badge">{t('deviceDefault')}</span> : null}
            <button
              className="smkit-ui-icon-button smkit-mcpdebug-devices-dialog-close"
              type="button"
              aria-label={t('close')}
              onClick={onClose}
            >
              <XIcon size={14} />
            </button>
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
          {device.raw === undefined ? null : (
            <div className="smkit-mcpdebug-devices-dialog-raw">
              <p className="smkit-mcpdebug-devices-card-raw-note">{t('deviceRawTitle')}</p>
              <pre>{device.raw}</pre>
            </div>
          )}
          {detailSections(t, device).map(section)}
          <div className="smkit-mcpdebug-devices-dialog-foot">
            {t('devicesFrom', { name: providerName, ms: durationMs })}
          </div>
        </div>
      </div>
    )
  }
}
