/**
 * How one device is spelled on screen: the three channel lines a card shows,
 * and the full field list the detail dialog unfolds.
 *
 * Pure functions over the wire shapes (`shared/mcp/devices.ts`) and the
 * translator, kept apart from the components so both the card and the dialog
 * read a device the same way — a line on the card and the dialog's first block
 * must never disagree about what `COM4 @ 115200` means.
 *
 * The lines are about *finding* the device: `user@host:port`, the port at its
 * baud rate, the serial number. Everything else belongs to the dialog, grouped
 * by channel, with a key provider's settings nested under their own heading —
 * the real toolkit sends five of them per channel, and a flat list of
 * "SSH key provider · challengeFilePath" terms was neither scannable nor short
 * enough for a label column.
 *
 * Nothing here ever sees a password: the host dropped them before the response
 * left, and the dialog says only whether one is set.
 */

import type { Translator } from '../../platform/types'
import type { DeviceSerialView, DeviceSshView, DeviceView } from '../../../shared/mcp/devices'

/** One channel line as the card and the dialog draw it. */
export interface ChannelLine {
  key: 'ssh' | 'serial' | 'adb'
  label: string
  enabled: boolean
  text: string
  /** The line's hover text: what the abbreviated value leaves out. */
  title?: string
  /** Trailing remarks — the frame format, the line ending — in the small face. */
  notes: string[]
}

/** One term/value row of the dialog. */
export interface DetailRow {
  term: string
  value: string
  mono?: boolean
  muted?: boolean
}

/** One channel's rows, plus the settings groups nested under it. */
export interface DetailSection {
  title: string
  rows: DetailRow[]
  children: DetailSection[]
}

/** `user@host:port`, with whichever parts the config left out. */
function sshText(ssh: DeviceSshView): string {
  const host = ssh.host ?? ''
  const target = ssh.port === undefined ? host : `${host}:${ssh.port}`
  return ssh.username === undefined ? target : `${ssh.username}@${target}`
}

/** `8N1` from the frame fields that are present; empty when none is. */
function frameText(serial: DeviceSerialView): string {
  if (serial.dataBits === undefined && serial.parity === undefined && serial.stopBits === undefined) {
    return ''
  }
  const parity = (serial.parity ?? '').charAt(0).toUpperCase()
  return `${serial.dataBits ?? ''}${parity}${serial.stopBits ?? ''}`
}

/** The line ending as a reader writes it; the raw escape for anything unusual. */
export function lineEndingText(lineEnding: string): string {
  if (lineEnding === '\r\n') return 'CRLF'
  if (lineEnding === '\n') return 'LF'
  if (lineEnding === '\r') return 'CR'
  return JSON.stringify(lineEnding)
}

/** A TCP serial endpoint has no baud rate to show; the port alone is the address. */
function isTcp(port: string | undefined): boolean {
  return port !== undefined && port.startsWith('tcp://')
}

/** A value as the dialog prints it: a string as it is, the rest as JSON. */
function valueText(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
}

/** The three channel lines. */
export function channelLines(t: Translator, device: DeviceView): ChannelLine[] {
  const { ssh, serial, adb } = device
  // The hover text belongs to a line that is on: a login name under a port the
  // toolkit switched off is a fact the dialog still carries, not this line's.
  const serialTitle = serial.enabled
    ? [
        serial.loginUsername === undefined ? undefined : t('channelSerialLogin', { name: serial.loginUsername }),
        isTcp(serial.port) ? t('channelSerialTcp') : undefined,
      ]
        .filter((entry): entry is string => entry !== undefined)
        .join(' \u00b7 ')
    : ''
  const serialNotes: string[] = []
  const frame = frameText(serial)
  if (frame !== '') serialNotes.push(frame)
  if (serial.lineEnding !== undefined && serial.lineEnding !== '\n') {
    serialNotes.push(lineEndingText(serial.lineEnding))
  }
  const serialText =
    serial.baudRate === undefined || isTcp(serial.port) ? (serial.port ?? '') : `${serial.port ?? ''} @ ${serial.baudRate}`
  return [
    { key: 'ssh', label: 'SSH', enabled: ssh.enabled, text: ssh.enabled ? sshText(ssh) : t('channelOff'), notes: [] },
    {
      key: 'serial',
      label: t('channelSerial'),
      enabled: serial.enabled,
      text: serial.enabled ? serialText : t('channelOff'),
      title: serialTitle === '' ? undefined : serialTitle,
      notes: serialNotes,
    },
    {
      key: 'adb',
      label: 'ADB',
      enabled: adb.bound,
      text: adb.bound ? (adb.serialNo ?? '') : t('adbUnbound'),
      notes: [],
    },
  ]
}

/** A key provider's settings as one nested group: a row per entry. */
function keyProviderGroup(t: Translator, keyProvider: Record<string, unknown> | undefined): DetailSection[] {
  if (keyProvider === undefined) return []
  return [
    {
      title: t('detailKeyProvider'),
      children: [],
      rows: Object.entries(keyProvider).map(([key, value]) => ({
        term: key,
        value: valueText(value),
        mono: typeof value === 'string',
      })),
    },
  ]
}

/**
 * Every field worth the dialog's while, one section per channel; a channel
 * that is off contributes none — the card already says it is off.
 */
export function detailSections(t: Translator, device: DeviceView): DetailSection[] {
  const { ssh, serial, adb } = device
  const sections: DetailSection[] = []
  if (ssh.enabled) {
    const rows: DetailRow[] = []
    if (ssh.host !== undefined) rows.push({ term: t('detailHost'), value: ssh.host, mono: true })
    if (ssh.port !== undefined) rows.push({ term: t('detailPort'), value: String(ssh.port) })
    if (ssh.username !== undefined) rows.push({ term: t('detailUser'), value: ssh.username, mono: true })
    rows.push({
      term: t('detailPassword'),
      value: ssh.hasPassword ? t('passwordSet') : t('passwordUnset'),
      muted: true,
    })
    sections.push({ title: 'SSH', rows, children: keyProviderGroup(t, ssh.keyProvider) })
  }
  if (serial.enabled) {
    const rows: DetailRow[] = []
    if (serial.port !== undefined) rows.push({ term: t('detailPort'), value: serial.port, mono: true })
    if (serial.baudRate !== undefined) rows.push({ term: t('detailSerialBaud'), value: String(serial.baudRate) })
    const frame = frameText(serial)
    if (frame !== '') rows.push({ term: t('detailSerialFrame'), value: frame })
    if (serial.lineEnding !== undefined) {
      rows.push({ term: t('detailSerialLineEnding'), value: lineEndingText(serial.lineEnding) })
    }
    if (serial.loginUsername !== undefined) rows.push({ term: t('detailLogin'), value: serial.loginUsername, mono: true })
    rows.push({
      term: t('detailPassword'),
      value: serial.hasPassword ? t('passwordSet') : t('passwordUnset'),
      muted: true,
    })
    if (serial.mcuDtr !== undefined) rows.push({ term: t('detailSerialMcuDtr'), value: serial.mcuDtr, mono: true })
    if (serial.mcuRts !== undefined) rows.push({ term: t('detailSerialMcuRts'), value: serial.mcuRts, mono: true })
    if (serial.mcuResetOnOpen !== undefined) {
      rows.push({ term: t('detailSerialMcuReset'), value: serial.mcuResetOnOpen ? t('valueOn') : t('valueOff') })
    }
    sections.push({ title: t('channelSerial'), rows, children: keyProviderGroup(t, serial.keyProvider) })
  }
  sections.push({
    title: 'ADB',
    children: [],
    rows: [
      adb.bound
        ? { term: t('detailSerial'), value: adb.serialNo ?? '', mono: true }
        : { term: t('detailSerial'), value: t('detailAdbAuto'), muted: true },
    ],
  })
  return sections
}
