/**
 * The wire contract of the debug page's device view: what `GET /smkit/api/devices`
 * answers.
 *
 * The host calls `device_info_tool` on every connected server that lists it,
 * parses the text that comes back (embedded-mcp-toolkit's `--- Device: … ---`
 * blocks) and projects it into these shapes; the browser half renders exactly
 * these and nothing else. Types only, plus the one name both halves key on —
 * like `contract.ts`, `import type` is erased before the client bundles.
 *
 * Two invariants the shapes carry on purpose:
 *
 * - **No secret crosses the wire.** A password the server reported becomes the
 *   boolean `hasPassword`; the value itself is dropped on the host side before
 *   the response is built (see `host/features/mcp/devices/parse.ts`).
 * - **A device is identified by its provider and its name together.** Two MCP
 *   instances — the global tier's and a workspace's — may both configure a
 *   `board-a`; those are two records with the same `name`, told apart by the
 *   `DeviceProviderView` they sit in.
 */

/**
 * The toolkit's inventory tool, by the name its servers declare it: the host
 * asks only connections whose `tools/list` snapshot carries it, and the browser
 * half reads the same name off `/servers` to know which servers those are.
 */
export const DEVICE_INFO_TOOL = 'device_info_tool'

/** The SSH channel of one device, as `device_info_tool`'s `[SSH]` block describes it. */
export interface DeviceSshView {
  /** The toolkit marks a channel off with `host: "none"`; absent counts as off too. */
  enabled: boolean
  host?: string
  port?: number
  username?: string
  /** The server has a password to use, but its value never leaves the host. */
  hasPassword: boolean
  /** The toolkit's key-provider settings (mode, file paths, polling) — no secrets in there. */
  keyProvider?: Record<string, unknown>
}

/** The serial channel of one device, as `[Serial]` describes it. */
export interface DeviceSerialView {
  /** Off when `port` is `"none"` or absent. */
  enabled: boolean
  /** A device path (`COM3`, `/dev/ttyUSB0`) or a TCP endpoint (`tcp://host:port`). */
  port?: string
  baudRate?: number
  dataBits?: number
  stopBits?: number
  parity?: string
  /** The line ending the toolkit appends to a command, as the server sent it. */
  lineEnding?: string
  loginUsername?: string
  hasPassword: boolean
  keyProvider?: Record<string, unknown>
  /** The bare-MCU mode's line controls; present only when the device opts into that mode. */
  mcuDtr?: string
  mcuRts?: string
  mcuResetOnOpen?: boolean
}

/** The ADB channel of one device, as `[ADB]` describes it. */
export interface DeviceAdbView {
  /** Bound to one device when `serialNo` is set and not the toolkit's `"sn_none"`. */
  bound: boolean
  /** The serial number with the toolkit's `sn_` marker stripped. */
  serialNo?: string
}

/** One device. */
export interface DeviceView {
  name: string
  /** The name a bare `device_info_tool` call reports — the one every tool call without a `device` targets. */
  isDefault: boolean
  ssh: DeviceSshView
  serial: DeviceSerialView
  adb: DeviceAdbView
  /** This device's text, kept verbatim when one of its blocks could not be parsed. */
  raw?: string
}

/** The per-provider outcome: one connected server that lists `device_info_tool`. */
export interface DeviceProviderView {
  /** The server's globally unique id, the same one `/servers` and `/workspaces` report. */
  id: string
  name: string
  /** `''` for the global tier, else the workspace path — the same string `/workspaces` reports. */
  scope: string
  /** `ok` with devices, `empty` when the server said it configures none, `error` when the call failed. */
  state: 'ok' | 'empty' | 'error'
  /** Why the call failed, verbatim; present for `error`. */
  error?: string
  durationMs: number
  devices: DeviceView[]
  /** The whole answer, when not one `Device:` head could be found in it. */
  raw?: string
}

export interface DevicesResponse {
  providers: DeviceProviderView[]
  /** When the aggregation finished (epoch milliseconds). */
  at: number
}
