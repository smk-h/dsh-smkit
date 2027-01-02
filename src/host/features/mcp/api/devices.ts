/**
 * The device view's host half: one aggregated read of every connected server
 * that lists `device_info_tool`.
 *
 * `GET /smkit/api/devices` finds the providers itself — a live connection whose
 * `tools/list` snapshot names the tool, in either tier — calls each one on the
 * connection the model's own `tools/call` would use, and answers with the
 * parsed, redacted inventory (`devices/parse.ts`). One request from the page
 * instead of one per server, and the text never leaves the Node process.
 *
 * Two calls per provider, in parallel: `{ device: "all" }` for the inventory
 * and `{}` for the default device's name (the listing does not mark it). The
 * second is a nicety — if it fails, no device wears the default badge and the
 * inventory is still whole. A provider that fails answers `state: 'error'`
 * inside the same 200; the other providers are not held hostage by it.
 */

import { DEVICE_INFO_TOOL, defaultDeviceOf, parseDeviceInventory } from '../devices/parse.js'
import { LOG_PREFIX } from '../constants.js'
import { effectiveToolCallTimeoutMs } from '../state.js'
import { sendJson } from '../../../platform/util/http.js'
import { isRecord, toErrorMessage } from '../../../platform/util/text.js'
import type { DeviceProviderView, DeviceView, DevicesResponse } from '../../../../shared/mcp/devices.js'
import type { McpApiDeps, McpHandler } from './context.js'
import type { McpCallResult, McpHandle } from '../types.js'

/** One connected server whose snapshot lists the inventory tool. */
export interface DeviceProvider {
  id: string
  name: string
  /** `''` for the global tier, else the workspace path as `/workspaces` reports it. */
  scope: string
  handle: McpHandle
}

/** Whether a live connection lists the inventory tool. */
function providesDevices(handle: McpHandle): boolean {
  return !handle.closed && handle.tools.some((tool) => tool.name === DEVICE_INFO_TOOL)
}

/**
 * Every connected provider: the global tier first, then each live workspace.
 * The config list is the source of truth for the global tier and the live map
 * only says whether a connection is up, so a stale live record for a server
 * that was removed is never asked.
 */
export function collectProviders(api: McpApiDeps): DeviceProvider[] {
  const providers: DeviceProvider[] = []
  for (const server of api.runtime.state.servers) {
    const live = api.runtime.live.get(server.id)
    if (live === undefined || live.handle === null || !providesDevices(live.handle)) continue
    providers.push({ id: server.id, name: server.name, scope: '', handle: live.handle })
  }
  for (const workspace of api.runtime.workspaces.values()) {
    for (const conn of workspace.servers.values()) {
      if (conn.handle === null || !providesDevices(conn.handle)) continue
      providers.push({
        id: conn.server.id,
        name: conn.server.name,
        scope: workspace.rawPath ?? workspace.path,
        handle: conn.handle,
      })
    }
  }
  return providers
}

/** The text of one `tools/call` answer: its text blocks joined, else the bare `text`. */
export function textOfResult(result: McpCallResult): string {
  const parts: string[] = []
  for (const block of result.content ?? []) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  if (parts.length > 0) return parts.join('\n')
  return typeof result.text === 'string' ? result.text : ''
}

/** The name a bare call reports; undefined whenever the answer does not carry one. */
async function defaultDeviceName(handle: McpHandle, timeoutMs: number): Promise<string | undefined> {
  try {
    const result = await handle.call(DEVICE_INFO_TOOL, {}, timeoutMs)
    return result.isError === true ? undefined : defaultDeviceOf(textOfResult(result))
  } catch {
    return undefined
  }
}

/** Call one provider and shape its outcome, never throwing. */
async function readProvider(provider: DeviceProvider, timeoutMs: number): Promise<DeviceProviderView> {
  const startedAt = Date.now()
  const identity = { id: provider.id, name: provider.name, scope: provider.scope }
  try {
    const [listed, defaultName] = await Promise.all([
      provider.handle.call(DEVICE_INFO_TOOL, { device: 'all' }, timeoutMs),
      defaultDeviceName(provider.handle, timeoutMs),
    ])
    const durationMs = Date.now() - startedAt
    if (listed.isError === true) {
      return {
        ...identity,
        state: 'error',
        error: textOfResult(listed) || `${DEVICE_INFO_TOOL} reported an error`,
        durationMs,
        devices: [],
      }
    }
    const parsed = parseDeviceInventory(textOfResult(listed))
    if (parsed.empty) return { ...identity, state: 'empty', durationMs, devices: [] }
    if (parsed.devices.length === 0) {
      // Not one device came out of the answer. Empty means the server said
      // nothing; anything else is kept verbatim so the page can show it.
      const raw = parsed.raw ?? ''
      if (raw.trim() === '') {
        return { ...identity, state: 'error', error: `${DEVICE_INFO_TOOL} returned an empty answer`, durationMs, devices: [] }
      }
      return { ...identity, state: 'ok', durationMs, devices: [], raw }
    }
    const devices: DeviceView[] = parsed.devices.map((device) => ({
      ...device,
      isDefault: defaultName !== undefined && device.name === defaultName,
    }))
    return { ...identity, state: 'ok', durationMs, devices }
  } catch (error) {
    return { ...identity, state: 'error', error: toErrorMessage(error), durationMs: Date.now() - startedAt, devices: [] }
  }
}

export const handleDevices: McpHandler = async (req, res, facts, api) => {
  const { rest } = facts
  if (req.method === 'GET' && rest === '/devices') {
    const timeoutMs = effectiveToolCallTimeoutMs(api.runtime.state)
    const providers = await Promise.all(collectProviders(api).map((provider) => readProvider(provider, timeoutMs)))
    for (const provider of providers) {
      if (provider.state === 'error') api.logger.warn(`${LOG_PREFIX}: devices ${provider.name}: ${provider.error}`)
    }
    const response: DevicesResponse = { providers, at: Date.now() }
    sendJson(res, 200, response)
    return true
  }
  return false
}
