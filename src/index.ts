/**
 * Public surface of the host half, and the composition root.
 *
 * The Cordis loader imports `lib/index.js` and mounts `apply`. Everything else
 * exported here exists so behaviour can be asserted without a live harness —
 * the unit and contract suites in `test/` import these named helpers directly.
 *
 * `apply` is the composition root and nothing more: it builds the platform
 * layer, walks the feature list, and mounts the one prefix route from the
 * handlers those features contributed while mounting. Adding a feature is a
 * directory plus one entry in `FEATURES`.
 */

import { API_PREFIX, CALLBACK_PATH, ROUTE_PATH } from './host/platform/constants.js'
import { createPrefixRoute } from './host/platform/routes.js'
import { serviceOf } from './host/platform/util/services.js'
import { upstreamMcpManagerInstalled } from './host/platform/upstream.js'
import { customSettingsFeature } from './host/features/custom-settings/host.js'
import { explorerOpsFeature } from './host/features/explorer-ops/host.js'
import { mcpFeature } from './host/features/mcp/host.js'
import { notifyFeature } from './host/features/notify/host.js'
import { openSpecFeature } from './host/features/openspec/host.js'
import { outlineFeature } from './host/features/outline/host.js'
import { processMonitorFeature } from './host/features/process-monitor/host.js'
import { sessionDeleteFeature } from './host/features/session-delete/host.js'
import { skillsFeature } from './host/features/skills/host.js'
import { themeCenterFeature } from './host/features/theme-center/host.js'
import { updateFeature } from './host/features/update/host.js'
import type { HostFeature, HostPlatform, PluginContext } from './host/platform/context.js'
import type { ApiHandler } from './host/platform/routes.js'
import type { ServiceAccessor } from './host/platform/types.js'

export type { PluginContext }

/** Display metadata for loader diagnostics. */
export const name = 'dsh-smkit'

/** Host-side hard dependency: every tier registers tools through `ctx.tools`. */
export const inject = ['tools']

/** The features this plugin ships; the order here is the order they mount. */
const FEATURES: HostFeature[] = [
  mcpFeature,
  sessionDeleteFeature,
  customSettingsFeature,
  skillsFeature,
  openSpecFeature,
  notifyFeature,
  themeCenterFeature,
  explorerOpsFeature,
  outlineFeature,
  updateFeature,
  // The process monitor rides last: its route is self-contained (one GET the
  // page polls), and it must never be the feature that decides whether the
  // plugin mounts.
  processMonitorFeature,
]

/**
 * Whether a request is the OAuth redirect the IdP opens without a DSH session.
 *
 * The path segments below the prefix are the server id; everything under
 * `CALLBACK_PATH` is the callback's own (the callback verifies the flow
 * `state`). Both the plugin's legacy fence and the newer webserver's route
 * `auth` selector exempt exactly this GET path.
 */
function isOAuthCallback(method: string | undefined, rawUrl: URL | string | undefined): boolean {
  if (method !== 'GET' || rawUrl === undefined) return false
  let pathname: string
  if (rawUrl instanceof URL) {
    pathname = rawUrl.pathname
  } else {
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname
    } catch {
      return false
    }
  }
  return pathname.startsWith(`${CALLBACK_PATH}/`)
}

export function apply(ctx: PluginContext): void {
  // Collected here, filled by the features, consumed by the one route below.
  const handlers: ApiHandler[] = []
  const outsideApi: ApiHandler[] = []
  const platform: HostPlatform = {
    logger: ctx.logger,
    tools: ctx.tools,
    services: ctx as unknown as ServiceAccessor,
    ctx,
    outsideApi,
    handlers,
  }
  // When the same profile also loads the upstream MCP manager, MCP is its
  // business: standing our half down keeps the two from registering the same
  // `mcp__*` tools and connecting the same servers twice, and the client half
  // then leaves the `mcp` locale namespace alone as well. Everything else in
  // this plugin mounts as usual.
  const features = upstreamMcpManagerInstalled()
    ? FEATURES.filter((feature) => feature !== mcpFeature)
    : FEATURES
  for (const feature of features) feature.mount(platform)

  // The GUI surface (Settings → MCP, the session delete dialog) needs the
  // webserver, but the agent-side tiers do not. Mount the route when (and if) a
  // webserver appears instead of declaring a hard dependency.
  ctx.effect(() =>
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() =>
        webCtx.webServer?.register(
          createPrefixRoute({
            path: ROUTE_PATH,
            apiPrefix: API_PREFIX,
            outsideApi,
            handlers,
            logger: ctx.logger,
            // DSH's own admission fence, the same one its native routes use:
            // no session cookie → 401, Host/Origin mismatch → 403, and no
            // `connection` service at all → 503 rather than anonymous access.
            // The OAuth redirect is exempt from the session requirement — the
            // IdP navigates the browser there without a DSH cookie — and the
            // callback handler verifies the flow `state` itself.
            //
            // DSH 0.2.2-rc.2 moved admission into the WebServer itself: routes
            // declare an `auth` policy (below) and Connection answers
            // `webserver/authorize`; `requestRejection` is gone. The plugin's
            // own fence is therefore only for older hosts: when the connection
            // service keeps `requestRejection` it runs as before, when it
            // instead exposes `admit` the webserver has already admitted the
            // request before this handler runs and the fence stands down.
            admit: (req) => {
              // No socket means the request never crossed a network boundary —
              // an in-process caller such as the unit harness. There is nothing
              // to authenticate there: that caller already runs inside the host.
              if ((req as { socket?: unknown }).socket === undefined) return undefined
              if (isOAuthCallback(req.method, req.url)) return undefined
              const connection = serviceOf(platform.services, 'connection') as
                | {
                    requestRejection?: (request: {
                      headers: Record<string, string | string[] | undefined>
                    }) => 401 | 403 | undefined
                    /** Newer hosts' admission entry point; signals that the
                     * webserver owns route authentication. */
                    admit?: (request: unknown) => unknown
                  }
                | undefined
              if (connection === undefined) return 503
              if (typeof connection.requestRejection === 'function') {
                return connection.requestRejection({ headers: req.headers })
              }
              if (typeof connection.admit === 'function') return undefined
              return 503
            },
            // Newer hosts authenticate the route before the handler runs:
            // protected API paths keep the shell's `required` policy, and only
            // the GET OAuth redirect is anonymous (source-checked by the
            // shell's own authorize listener).
            auth: (request) => (isOAuthCallback(request.method, request.url) ? 'anonymous' : 'required'),
          }),
        ),
      )
    }).dispose,
  )
}

/**
 * Re-exported helpers. They exist so the test suites can exercise host
 * behaviour without a live harness; none of them is needed to mount the plugin.
 */
export { upstreamMcpManagerInstalled } from './host/platform/upstream.js'
export {
  effectiveToolCallTimeoutMs,
  loadState,
  migrateLoadedState,
  normalizeToolCallTimeoutMs,
  persistServer,
  saveState,
} from './host/features/mcp/state.js'
export { createSessionDeleter, createSessionPreviewer } from './host/features/session-delete/delete.js'
export { createSessionLister } from './host/features/session-delete/list.js'
export type { SessionLister, SessionListerDeps } from './host/features/session-delete/list.js'
export type {
  ManagedSessionView,
  ManagedWorkspaceView,
  SessionManagerList,
  SessionBatchDeleteOutcome,
  SessionBatchDeleteReceipt,
} from './shared/session-delete/contract.js'
export { createNotifyOrchestrator } from './host/features/notify/orchestrator.js'
export { classifyDeclaration, scanSource } from './host/features/outline/scan.js'
export type { ScanOptions, SourceProfile } from './host/features/outline/scan.js'
export { profileFor } from './host/features/outline/profiles/index.js'
export type { NotifyOrchestrator } from './host/features/notify/orchestrator.js'
export { createSessionTitleLookup } from './host/features/notify/title.js'
export { createNotifyBroadcaster } from './host/features/notify/broadcaster.js'
export type { NotifyBroadcaster, NotifyEventFrame, StreamClientLike } from './host/features/notify/broadcaster.js'
export {
  DEFAULT_NOTIFY_SETTINGS,
  loadNotifySettings,
  normalizeDuration,
  normalizeToggle,
  saveNotifySettings,
} from './host/features/notify/settings.js'
export { nextSettings, notifySettingsView } from './host/features/notify/api.js'
export { notifySettingsUrl } from './shared/notify/browser.js'
export { buildToastScript } from './host/features/notify/toast.js'
export type { NotifyDecision, NotifyDuration, NotifyKind, NotifySettings } from './host/features/notify/types.js'
export type {
  SessionDeleteOutcome,
  SessionDeleter,
  SessionDeleterDeps,
  SessionPreviewer,
  SessionPreviewOutcome,
} from './host/features/session-delete/delete.js'
export { createRetryAdmin } from './host/features/custom-settings/service.js'
export { createRetryHandlers, RETRY_POLICY_PATH, RETRY_ROUTES_PATH } from './host/features/custom-settings/api.js'
export { normalizePolicy, parsePolicyFields, readAtPath, storedRetryableCodes } from './host/features/custom-settings/policy.js'
export type { RetryAdmin, RetrySaveInput, RetrySaveOutcome, RetrySaveFailure } from './host/features/custom-settings/service.js'
export { createModelInputAdmin } from './host/features/custom-settings/model-input.js'
export {
  createModelInputHandlers,
  MODEL_INPUT_PROVIDERS_PATH,
  MODEL_INPUT_SAVE_PATH,
} from './host/features/custom-settings/model-input-api.js'
export type {
  ModelInputAdmin,
  ModelInputSaveFailure,
  ModelInputSaveInput,
  ModelInputSaveOutcome,
} from './host/features/custom-settings/model-input.js'
export type {
  AdminDeps,
  ConfigurableProviderLike,
  LlmModelInfoLike,
  LlmProviderInfoLike,
  LlmServiceLike,
  ResolvedRetryPolicyLike,
  SettingsDescriptorLike,
  SettingsPathOp,
  SettingsServiceLike,
} from './host/features/custom-settings/types.js'
export type {
  RetryMode,
  RetryPolicyFields,
  RetryRefusal,
  RetryRouteView,
  RetryRoutesResponse,
  RetrySaveRequest,
  RetrySaveResponse,
} from './shared/custom-settings/retry.js'
export type {
  InputModality,
  ModelInputRefusal,
  ModelInputSaveRequest,
  ModelInputSaveResponse,
  ModelInputView,
  ModelInputsResponse,
  ModalityChoice,
  ProviderInputRefusal,
  ProviderInputView,
} from './shared/custom-settings/model-input.js'
export { encodeSegment, projectKey, sessionDir } from './host/features/session-delete/path.js'
export {
  deleteEntry,
  listProject,
  listRoot,
  planRemoval,
  removeSkill,
  setSkillEnabled,
  togglePaths,
} from './host/features/skills/catalog.js'
export { readSkillFrontmatter } from './host/features/skills/frontmatter.js'
export { entryIsLink, scanRoot } from './host/features/skills/scan.js'
export { isInsideRoot, rootOf, skillRoots } from './host/features/skills/roots.js'
export { listSkillScopes } from './host/features/skills/workspaces.js'
export { handleOpenSpec } from './host/features/openspec/api.js'
export { ignoreOpenSpec, runGit } from './host/features/openspec/gitignore.js'
export { OPENSPEC_INIT_COMMAND_LINE, OPENSPEC_UPDATE_COMMAND_LINE } from './host/features/openspec/constants.js'
export { initEnv, initOpenSpec, runOpenSpec } from './host/features/openspec/init.js'
export { inspectOpenSpec, projectRootOf as openSpecRootOf } from './host/features/openspec/inspect.js'
export { removalRefusal, removeOpenSpec } from './host/features/openspec/remove.js'
export { streamOpenSpecUpdate, updateEnv, updateOpenSpec } from './host/features/openspec/update.js'
export type { OpenSpecRemovalTarget } from './host/features/openspec/remove.js'
export type { OpenSpecInitOutcome } from './host/features/openspec/init.js'
export type { OpenSpecRunner, OpenSpecUpdateEmitter, OpenSpecUpdateRunner } from './host/features/openspec/types.js'
export type {
  OpenSpecArtifactEntry,
  OpenSpecArtifacts,
  OpenSpecPart,
  OpenSpecRemoveResponse,
  OpenSpecStore,
  OpenSpecTreeNode,
  OpenSpecView,
} from './shared/openspec/contract.js'
export type { Outcome, RemovalPlan } from './host/features/skills/catalog.js'
export type { ScannedSkill, SkillScan } from './host/features/skills/scan.js'
export { accessToken, authHeaders, hasToken, resolveHeaders } from './host/features/mcp/auth/credentials.js'
export { createOAuth } from './host/features/mcp/auth/oauth.js'
export type { OAuthMetadata, OAuthService } from './host/features/mcp/auth/oauth.js'

export { errorText, normalizeEnvPairs, parseArgs, parseEnv, quoteWindowsToken } from './host/platform/util/text.js'
export { serviceOf } from './host/platform/util/services.js'

export {
  imageDiagnostic,
  isDshImageAttachment,
  projectMcpContent,
  renderBrokerExecuteResult,
  renderMcpResult,
} from './host/features/mcp/mcp/content.js'
export { mcpImageProjectionHandlers } from './host/features/mcp/mcp/image.js'
export type { ImageProjectionHandlers } from './host/features/mcp/mcp/image.js'
export { convParams, sanitizeValue } from './host/features/mcp/mcp/schema.js'
export { publicName, workspaceServerId, workspaceTokenKey } from './host/features/mcp/mcp/naming.js'
export { parseRpc, parseSseMessages } from './host/features/mcp/mcp/rpc.js'
export { bindToolsChanged, createHttpTransport } from './host/features/mcp/mcp/http-transport.js'
export { spawnStdio } from './host/features/mcp/mcp/stdio-transport.js'
export { createTransports } from './host/features/mcp/mcp/transports.js'
export {
  disposeRegistrations,
  listAllTools,
  makeToolDefinition,
  registrationSignature,
  syncToolRegistrations,
} from './host/features/mcp/mcp/tools.js'

export {
  ALIAS_TERM_WEIGHT,
  MCP_SEARCH_ALIASES,
  buildAliasIndex,
  expandSearchTerms,
} from './host/features/mcp/broker/aliases.js'
export { normalizeSearchText, stemSearchToken, tokenizeSearchText } from './host/features/mcp/broker/tokenize.js'
export { searchToolEntries } from './host/features/mcp/broker/search.js'
export { brokerCatalog, isMcpToolName, makeBrokerDefinitions } from './host/features/mcp/broker/definitions.js'

export {
  MAX_DEBUG_NOTIFICATIONS,
  clearNotifications,
  notificationsOf,
  recordNotification,
  serverInfoOf,
} from './host/features/mcp/mcp/notifications.js'
export { createRegistry, setServerAuthStatus } from './host/features/mcp/registry.js'
export { resolveSetupAgent } from './host/features/mcp/workspace/agents.js'
export { createWorkspaceScope } from './host/features/mcp/workspace/scope.js'
export { createWorkspaceManager } from './host/features/mcp/workspace/manager.js'
export {
  buildWorkspaceEntry,
  canonicalize,
  normalizeWorkspaceServer,
  readWorkspaceConfig,
  sameServerConfig,
  wsConfigPath,
} from './host/features/mcp/workspace/config.js'

export type {
  AgentLike,
  ContentBlock,
  LoggerLike,
  McpHandle,
  McpToolInfo,
  PluginState,
  RegisteredTool,
  ServerConfig,
  ServerStatus,
  ServerView,
  ToolCatalogEntry,
  ToolView,
  ToolDefinition,
  ToolSearchResult,
  WorkspaceView,
} from './host/features/mcp/types.js'

export {
  DEFAULT_REGISTRY,
  checkForUpdate,
  compareVersions,
  fetchLatestVersion,
  registryLatestUrl,
} from './host/features/update/check.js'
export type { CheckOptions } from './host/features/update/check.js'
export { installCommand } from './host/features/update/command.js'
export type { UpdateCheckView } from './shared/update/contract.js'

export { bootPaintRows, bootPaintScript } from './host/features/theme-center/boot-paint.js'
export type { BootInjectionRow } from './host/features/theme-center/boot-paint.js'
export { CANVAS_TOKEN, THEME_CANVAS } from './shared/theme-center/boot.js'

export { clearRegisteredProcesses, registerProcess, registeredProcesses, unregisterProcess } from './host/platform/process-registry.js'
export type { RegisteredProcess, RegisteredProcessKind } from './host/platform/process-registry.js'
export { createProcessMonitorHandlers } from './host/features/process-monitor/api.js'
export type { ProcessMonitorApiDeps } from './host/features/process-monitor/api.js'
export { buildProcessReport } from './host/features/process-monitor/report.js'
export type { BuildReportOptions } from './host/features/process-monitor/report.js'
export type {
  ProcessSampler,
  RawProcess,
  SampleBaseline,
  SamplerDeps,
  SamplerReading,
} from './host/features/process-monitor/sampler.js'
export { createProcessSampler } from './host/features/process-monitor/sampler.js'
export { parseCpuTimeToMs, parsePosixOutput } from './host/features/process-monitor/sampler-posix.js'
export { parseWindowsFrame } from './host/features/process-monitor/sampler-win.js'
