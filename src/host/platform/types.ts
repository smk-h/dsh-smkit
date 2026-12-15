/**
 * Structural slices of the DSH host services this plugin touches.
 *
 * Everything here is host vocabulary, never a business type: MCP's own domain
 * (`ServerConfig`, `McpHandle`, the workspace view models) lives with the
 * feature that owns it, and that module re-exports this one so a feature module
 * keeps a single `types.js` import site.
 *
 * Everything DSH-facing is declared *structurally* (never by importing
 * `@deepseek-ai/*`), so the plugin keeps a single peer dependency and stays
 * testable against the stub contexts in `test/`.
 */

/** Structural slice of `ctx.logger`. Never `console.log` on the host half. */
export interface LoggerLike {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

/* ------------------------------------------------------------------ content */

/** A text block as DSH stores it. */
export interface TextBlock {
  type: 'text'
  text: string
  [key: string]: unknown
}

/** An image block already admitted to durable storage. */
export interface DshImageBlock {
  type: 'image'
  attachment: DshImageAttachment
  [key: string]: unknown
}

/** The durable-attachment handle DSH history reads from. */
export interface DshImageAttachment {
  attachmentId: string
  mediaType: string
  bytes: number
  width?: number
  height?: number
}

/** Any content block: projectors narrow it, so the tail is open. */
export type ContentBlock = TextBlock | DshImageBlock | { type: string; [key: string]: unknown }

/**
 * `image` callback signature used by `projectMcpContent`. The block arrives as
 * an untrusted record (the server controls its shape), so projectors only read
 * `mimeType` off it.
 */
export type ImageProjector = (block: Record<string, unknown>, index: number) => ContentBlock

/* ----------------------------------------------------------- DSH tool API */

export interface ToolExecContext {
  callId: string
  rootCallId?: string
  name?: string
  token?: unknown
  parent?: unknown
  agent: AgentLike
  signal?: AbortSignal
  arguments?: unknown
  /**
   * The same call in the shape DSH 0.2.x's `ctx.tools.execute` reads. That
   * release replaced the single-call input (`callId`/`name`/`arguments`) with a
   * batch of raw model calls, so a caller that fills in both shapes works on
   * either service without retrying — which matters here, because a retried
   * device command would run the operation twice.
   */
  calls?: readonly ToolCallBlockLike[]
}

/** One raw model tool call, as DSH 0.2.x batches them. */
export interface ToolCallBlockLike {
  type: 'tool-call'
  id: string
  name: string
  /** Raw JSON string, exactly as the model produced it. */
  arguments: string
}

/** One settled tool outcome, whichever service shape produced it. */
export interface ToolExecOutcome {
  isError?: boolean
  error?: { message?: string }
  content?: ContentBlock[]
  /**
   * DSH 0.2.x answers a batch: one settled outcome per call, in call order.
   * Absent on the single-call service, which answers the outcome itself.
   */
  results?: readonly {
    callId?: string
    result: { isError?: boolean; error?: { message?: string }; content?: ContentBlock[] }
  }[]
}

export interface ToolOutput {
  schema?: unknown
  render?: (args: unknown, value: never) => ContentBlock[]
}

export interface ToolDefinition {
  name: string
  description?: string
  parameters?: unknown
  output?: ToolOutput
  isConcurrencySafe?: () => boolean
  /** `args` is `unknown` because a model can send anything; implementations
   * narrow it themselves. */
  execute?: (args: unknown, exec: ToolExecContext) => Promise<unknown>
  finalizeContent?: (exec: unknown, result: ToolFinalizeResult) => ContentBlock[] | undefined
  /** Set on MCP-backed tools so the broker can recover `<server>`/`<tool>`. */
  mcpServerName?: string
  mcpRawName?: string
  /**
   * Ask the host to defer loading this definition in the model request
   * (DSH 0.2's `defer_loading` hint). The broker marks every MCP registration
   * this way while on-demand injection is on, so the same catalogue no longer
   * arrives as a wall of tool definitions; the tools stay registered and
   * executable through `mcp_execute_tool`.
   */
  deferLoading?: boolean
}

export interface ToolFinalizeResult {
  isError?: boolean
  value?: unknown
  content?: ContentBlock[]
}

export interface ToolSchemaView {
  name: string
  description?: string
  parameters?: unknown
}

/** Structural slice of `ctx.tools`. */
export interface ToolsRegistry {
  register(definition: ToolDefinition): () => void
  restrict(options: { deny: string[] }): () => void
  guard(check: (exec: ToolExecContext & { name: string }) => string | undefined): () => void
  /**
   * Pre-0.3 host tool listing. DSH 0.3 replaced it with the root registry's
   * `getAll(scope)`, so a host on that line no longer exposes this method;
   * callers read tool schemas through `listToolSchemas` instead of calling
   * either face directly.
   */
  schemas?(agent?: AgentLike): ToolSchemaView[]
  /** DSH 0.3+ root entries visible to a scope (definitions, not just schemas). */
  getAll?(agent?: AgentLike): readonly ToolDefinition[]
  get(name: string, agent?: AgentLike): ToolDefinition | undefined
  execute(call: ToolExecContext): Promise<ToolExecOutcome>
}

/* ------------------------------------------------------------- agent slice */

export interface AgentSessionHeader {
  cwd?: string
}

export interface AgentSession {
  header?: AgentSessionHeader
  requestHeader?: () => { config?: { provider?: string; model?: string } } | undefined
}

/** Minimal structural view of a DSH Agent. Every field is optional: the
 * workspace tier is best-effort and must tolerate a bare `{}`. */
export interface AgentLike {
  ctx?: { tools: ToolsRegistry }
  session?: AgentSession
  options?: { provider?: string; model?: string }
}

/* ---------------------------------------------------------- service access */

/**
 * Structural view of optional DSH services.
 *
 * Resolution prefers `ctx.get(name)` and falls back to a property lookup, which
 * is what the reference implementation's `ctxGet` does — some harness builds
 * expose a service directly on the context. The composition root casts the real
 * Cordis context into this shape once.
 */
export interface ServiceAccessor {
  get?(name: string): unknown
  [key: string]: unknown
}

/* ---------------------------------------------------------------- HTTP API */

export interface RequestLike {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>
}

export interface ResponseLike {
  writeHead(code: number, headers?: Record<string, string>): void
  /**
   * Write one chunk of a not-yet-finished body.
   *
   * Present because the real object DSH hands a route is a Node
   * `http.ServerResponse`, and one route — the OpenSpec tool upgrade — keeps the
   * connection open to stream its output as `text/event-stream`. Every other
   * response here is a single `end`; this is the seam that lets one of them not
   * be.
   */
  write(chunk: string): boolean
  end(chunk?: string | Uint8Array): void
  /**
   * Subscribe to connection lifecycle, optional because only the streaming
   * routes need it: the notify event stream watches `close` to drop the
   * client it is pushing to. A real `http.ServerResponse` satisfies this.
   */
  on?(event: string, listener: () => void): unknown
}

/** One admission policy a newer DSH webserver resolves per route. */
export type WebAuthPolicy = 'anonymous' | 'required' | 'deny'

/** The request facts a route's `auth` selector reads (DSH `WebAuthRequest`). */
export interface WebAuthRequestLike {
  method?: string | undefined
  url?: URL | string | undefined
}

/** Fixed policy or synchronous selector, as `webServer.register({ auth })` takes. */
export type WebAuthRule = WebAuthPolicy | ((request: WebAuthRequestLike) => WebAuthPolicy)

export interface RouteDefinition {
  kind: 'prefix'
  path: string
  handler(req: RequestLike, res: ResponseLike): Promise<void> | void
  /**
   * Route-level admission policy for newer DSH webservers (0.2.2-rc.2+), which
   * authenticate routes themselves before invoking the handler. Older hosts
   * ignore this field and rely on the plugin's own `admit` instead.
   */
  auth?: WebAuthRule
}

/** Structural slice of `ctx.webServer`. */
export interface WebServerLike {
  register(route: RouteDefinition): () => void
}

/** One outbound response, read as text (the MCP and OAuth callers parse it). */
export interface HttpTextResponse {
  status: number
  headers: Headers
  text: string
}
