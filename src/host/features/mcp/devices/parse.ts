/**
 * The device view's parser: embedded-mcp-toolkit's `device_info_tool` text,
 * turned into the shapes `shared/mcp/devices.ts` names — and redacted on the way.
 *
 * The server answers in prose, not JSON: `{ device: "all" }` yields one block per
 * configured device, each opened by `--- Device: <name> ---` and holding three
 * sections, `[SSH]`, `[Serial]`, `[ADB]`, whose bodies happen to be JSON. The
 * single-device form (no argument) is the same with a bare `Device: <name>` head
 * and no separators. This module is the one place that knows the layout.
 *
 * Three rules shape it:
 *
 * - **Wide in, strict out.** Field names the toolkit did not send stay absent;
 *   a section whose JSON does not parse marks *that device* unparsed and leaves
 *   the others whole. A toolkit that grows a field must not turn the whole page
 *   into raw text.
 * - **Secrets are dropped here, not hidden later.** The views copy whitelisted
 *   fields only: `password` and `loginPassword` never enter a view — they
 *   collapse into `hasPassword`. Nothing downstream has to remember to mask
 *   anything, and a log of the response cannot leak one.
 * - **The toolkit's own conventions decide "enabled".** It switches a channel
 *   off with `host: "none"` / `port: "none"`, and leaves ADB unbound with
 *   `serialNo: "sn_none"` or nothing at all; the `sn_` prefix is its marker, not
 *   part of the serial number. The parser mirrors those rules so the page and
 *   the server never disagree about what is on.
 *
 * Pure by design: the route (`api/devices.ts`) does the talking, the tests
 * (`test/devices.test.mjs`) import these functions straight from `lib/index.js`.
 */

import type { DeviceAdbView, DeviceSerialView, DeviceSshView, DeviceView } from '../../../../shared/mcp/devices.js'
import { DEVICE_INFO_TOOL } from '../../../../shared/mcp/devices.js'
import { isRecord } from '../../../platform/util/text.js'

/** Re-exported so the parser's callers (and the tests) name the tool from one place. */
export { DEVICE_INFO_TOOL }

/** `--- Device: <name> ---` (the `all` listing) or `Device: <name>` (one device). */
const DEVICE_HEAD = /^[ \t]*(?:---[ \t]*)?Device:[ \t]*(.*?)[ \t]*(?:---)?[ \t]*$/gm
/** The same head, for finding the first one in a single-device answer. */
const DEVICE_HEAD_FIRST = /^[ \t]*(?:---[ \t]*)?Device:[ \t]*(.*?)[ \t]*(?:---)?[ \t]*$/m
/** A section head, alone on its line. */
const SECTION_HEAD = /^[ \t]*\[(SSH|Serial|ADB)\][ \t]*$/
/** The toolkit's answer when the config lists no device. */
const NO_DEVICES = /^No devices configured\.?$/

/** Keys that must never reach the browser, wherever they appear. */
const SECRET_KEYS = /^(?:password|loginPassword|passphrase|privateKey|secret|token)$/

/** What one `device_info_tool({ device: 'all' })` answer parsed into. */
export interface ParsedInventory {
  devices: DeviceView[]
  /** The server answered "No devices configured." */
  empty: boolean
  /** The whole answer, when not one `Device:` head could be found in it. */
  raw?: string
}

/** A string field as sent, or undefined. */
function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** A number field as sent, or undefined. */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Whether a secret field carried a non-empty string. */
function hasSecret(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === 'string' && (record[key] as string) !== ''
}

/** A nested object with its secret-looking keys removed; undefined for anything else. */
function nestedOf(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) {
    if (!SECRET_KEYS.test(key)) out[key] = inner
  }
  return out
}

/** The `[SSH]` section as the page shows it. */
function sshView(record: Record<string, unknown>): DeviceSshView {
  const host = stringOf(record.host)
  const view: DeviceSshView = {
    enabled: host !== undefined && host !== 'none',
    hasPassword: hasSecret(record, 'password'),
  }
  if (host !== undefined) view.host = host
  const port = numberOf(record.port)
  if (port !== undefined) view.port = port
  const username = stringOf(record.username)
  if (username !== undefined) view.username = username
  const keyProvider = nestedOf(record.keyProvider)
  if (keyProvider !== undefined) view.keyProvider = keyProvider
  return view
}

/** The `[Serial]` section as the page shows it. */
function serialView(record: Record<string, unknown>): DeviceSerialView {
  const port = stringOf(record.port)
  const view: DeviceSerialView = {
    enabled: port !== undefined && port !== 'none',
    hasPassword: hasSecret(record, 'loginPassword'),
  }
  if (port !== undefined) view.port = port
  const baudRate = numberOf(record.baudRate)
  if (baudRate !== undefined) view.baudRate = baudRate
  const dataBits = numberOf(record.dataBits)
  if (dataBits !== undefined) view.dataBits = dataBits
  const stopBits = numberOf(record.stopBits)
  if (stopBits !== undefined) view.stopBits = stopBits
  const parity = stringOf(record.parity)
  if (parity !== undefined) view.parity = parity
  const lineEnding = stringOf(record.lineEnding)
  if (lineEnding !== undefined) view.lineEnding = lineEnding
  const loginUsername = stringOf(record.loginUsername)
  if (loginUsername !== undefined) view.loginUsername = loginUsername
  const keyProvider = nestedOf(record.keyProvider)
  if (keyProvider !== undefined) view.keyProvider = keyProvider
  const mcuDtr = stringOf(record.mcuDtr)
  if (mcuDtr !== undefined) view.mcuDtr = mcuDtr
  const mcuRts = stringOf(record.mcuRts)
  if (mcuRts !== undefined) view.mcuRts = mcuRts
  if (typeof record.mcuResetOnOpen === 'boolean') view.mcuResetOnOpen = record.mcuResetOnOpen
  return view
}

/** The `[ADB]` section as the page shows it. */
function adbView(record: Record<string, unknown>): DeviceAdbView {
  const serialNo = stringOf(record.serialNo)
  const bound = serialNo !== undefined && serialNo !== '' && serialNo !== 'sn_none'
  const view: DeviceAdbView = { bound }
  if (bound) view.serialNo = serialNo.replace(/^sn_/, '')
  return view
}

/** One device block: its three sections parsed, or its text kept when one would not. */
function deviceFromBlock(name: string, block: string): DeviceView {
  const sections = new Map<string, unknown>()
  let current: string | null = null
  let sawSection = false
  let unparsed = false
  const buffer: string[] = []
  const flush = (): void => {
    if (current === null) return
    const body = buffer.join('\n').trim()
    try {
      const parsed: unknown = body === '' ? {} : JSON.parse(body)
      if (isRecord(parsed)) sections.set(current, parsed)
      else unparsed = true
    } catch {
      unparsed = true
    }
    buffer.length = 0
    current = null
  }
  for (const line of block.split('\n')) {
    const head = SECTION_HEAD.exec(line)
    if (head !== null) {
      flush()
      current = head[1]
      sawSection = true
      continue
    }
    if (current !== null) buffer.push(line)
  }
  flush()
  const ssh = sections.get('SSH')
  const serial = sections.get('Serial')
  const adb = sections.get('ADB')
  const view: DeviceView = {
    name,
    isDefault: false,
    ssh: sshView(isRecord(ssh) ? ssh : {}),
    serial: serialView(isRecord(serial) ? serial : {}),
    adb: adbView(isRecord(adb) ? adb : {}),
  }
  // A block with no section head at all is not a device the parser understands
  // either: every channel would read "off" and that is a claim nobody made.
  return unparsed || !sawSection ? { ...view, raw: block.trim() } : view
}

/**
 * Parse the `all` listing into devices.
 * @param text - The text blocks of one `device_info_tool({ device: 'all' })` answer.
 * @returns The devices in server order; `empty` for "No devices configured.";
 *   `raw` for the whole answer when it carries no `Device:` head.
 */
export function parseDeviceInventory(text: string): ParsedInventory {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (NO_DEVICES.test(normalized.trim())) return { devices: [], empty: true }
  const heads = [...normalized.matchAll(DEVICE_HEAD)]
  if (heads.length === 0) return { devices: [], empty: false, raw: text }
  const devices = heads.map((head, index) => {
    const start = (head.index ?? 0) + head[0].length
    const end = index + 1 < heads.length ? (heads[index + 1].index ?? normalized.length) : normalized.length
    return deviceFromBlock(head[1].trim(), normalized.slice(start, end))
  })
  return { devices, empty: false }
}

/**
 * Read the device name out of a bare `device_info_tool({})` answer — the one
 * every tool call without a `device` targets.
 * @param text - The text of the single-device answer.
 * @returns The name, or undefined when the answer carries no `Device:` head.
 */
export function defaultDeviceOf(text: string): string | undefined {
  const head = DEVICE_HEAD_FIRST.exec(text.replace(/\r\n?/g, '\n'))
  return head === null ? undefined : head[1].trim()
}
