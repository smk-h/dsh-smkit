/**
 * Transport facade: one `openServer()` for both scoping tiers.
 *
 * The stdio half spawns the child and speaks newline-delimited JSON-RPC; the
 * HTTP half is in `http-transport.ts`. `bindToolsChanged` is re-exported so
 * callers (the registry and the workspace manager) do not need to know which
 * transport a handle came from.
 *
 * The facade is also where a handle learns to report its own death: an HTTP
 * session has no process to watch, so only stdio wires `onExit` — an HTTP drop
 * is found by the supervisor's health probe instead.
 */

import { basename } from 'node:path'

import { MCP_CLIENT_INFO, MCP_PROTOCOL_VERSION } from '../constants.js'
import { bindToolsChanged, createHttpTransport } from './http-transport.js'
import { recordNotification, serverInfoOf } from './notifications.js'
import { listAllTools } from './tools.js'
import { spawnStdio } from './stdio-transport.js'
import { registerProcess, unregisterProcess } from '../../../platform/process-registry.js'
import type { Runtime } from '../runtime.js'
import type { LoggerLike, McpCallResult, McpHandle, McpListToolsResult, ServerConfig } from '../types.js'

export { bindToolsChanged } from './http-transport.js'

export interface TransportsDeps {
  runtime: Runtime
  logger: LoggerLike
  refreshTokens(server: ServerConfig): Promise<boolean>
}

export interface Transports {
  openServer(server: ServerConfig): Promise<McpHandle>
  bindToolsChanged(server: ServerConfig, handle: McpHandle, refresh: () => Promise<void>): void
}

export function createTransports(deps: TransportsDeps): Transports {
  const { runtime, logger } = deps
  const http = createHttpTransport({ runtime, logger, refreshTokens: deps.refreshTokens })

  /** Establish a stdio transport (spawns the child) and fetch `tools/list`. */
  async function openStdio(server: ServerConfig): Promise<McpHandle> {
    const handle: McpHandle = {
      kind: 'stdio',
      sessionId: null,
      transport: null,
      tools: [],
      closed: false,
      onNotification: null,
      call: () => Promise.reject(new Error('not connected')),
      listTools: () => Promise.reject(new Error('not connected')),
      startNotifications: () => {},
      close() {
        if (handle.closed) return
        handle.closed = true
        const pid = handle.transport?.pid
        handle.transport?.close()
        // The process monitor's tag goes with the process it named; a
        // reconnect will deposit the new child's pid below.
        if (pid != null) unregisterProcess(pid)
      },
    }
    const transport = spawnStdio(
      server,
      (message) => {
        // Recorded first, forwarded second: the handle's listener is a single
        // slot the registry replaces (see `bindToolsChanged`), so anything that
        // read it after the forward would miss the frames it overwrote.
        recordNotification(runtime, server.id, message)
        handle.onNotification?.(message)
      },
      (reason) => {
        // The child exited on its own: mark the handle dead so no later call is
        // answered from a corpse, then hand the drop to whoever watches this
        // connection (the supervisor decides whether to rebuild it).
        handle.closed = true
        const pid = handle.transport?.pid
        if (pid != null) unregisterProcess(pid)
        handle.onExit?.(reason)
      },
    )
    handle.transport = transport
    // The process monitor's tag: one pid names the whole subtree the server
    // runs under (Windows puts the real child below the shell wrapper), and
    // the monitor inherits it down the tree instead of guessing from command
    // lines. The label is the configured server *name*, not the id — an id is
    // a hash by construction (`ws-<sha256>` for workspace tier, opaque base64
    // for global tier), and a row the reader cannot pronounce is a row they
    // cannot match against the settings page's server names. A workspace-tier server carries
    // the workspace's directory name too: the same server name in two
    // workspaces is two servers, and this is the one place to say so.
    if (transport.pid !== null) {
      const label =
        server.wsPath !== undefined && server.wsPath !== ''
          ? `${server.name}@${basename(server.wsPath)}`
          : server.name
      registerProcess({ pid: transport.pid, kind: 'mcp-server', label })
    }
    try {
      const initialized = await transport.request('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
      })
      handle.serverInfo = serverInfoOf(initialized)
      transport.notify('notifications/initialized')
      handle.listTools = (cursor?: string) =>
        transport.request(
          'tools/list',
          cursor === undefined ? {} : { cursor },
        ) as Promise<McpListToolsResult>
      handle.tools = await listAllTools(handle)
      handle.call = (name: string, args: unknown, timeoutMs?: number) =>
        transport.request('tools/call', { name, arguments: args }, timeoutMs) as Promise<McpCallResult>
      return handle
    } catch (error) {
      handle.close()
      throw error
    }
  }

  async function openServer(server: ServerConfig): Promise<McpHandle> {
    if ((server.type ?? 'http') === 'stdio') return openStdio(server)
    return http.openHttp(server)
  }

  return {
    openServer,
    bindToolsChanged: (server, handle, refresh) =>
      bindToolsChanged(runtime, logger, server, handle, refresh),
  }
}
