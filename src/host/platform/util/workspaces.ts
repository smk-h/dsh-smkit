/**
 * Where a DSH workspace record says its directories are.
 *
 * The registry's entry shape changed in dsh 0.4.0 (workspace record v2 → v3).
 * Before it, a `list()` entry carried its one directory as `path`. Since then
 * a record names no directory at all: it owns a default environment, and the
 * environment holds an ordered list of directory resources whose first entry
 * is the main directory — the one a new Session starts in. Every feature that
 * keys a file by "the workspace path" (`.dsh/dshmm/mcp.json`, a project skills
 * root) reads it through here, so one build spans both harness generations and
 * the next shape change fails as "no directory" instead of a wrong guess.
 *
 * The plugin stays structural: it imports nothing from `@deepseek-ai/dsh`, so
 * both shapes are read as unknown values and validated field by field.
 */

import { isRecord } from './text.js'

/** Structural slice of `ctx.workspaceRegistry.environments` (dsh 0.4.0+). */
interface EnvironmentStoreLike {
  get?(id: string): unknown
  require?(id: string): unknown
  mainDirectory?(id: string): unknown
}

function isDirectoryText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * The directories of one stored environment, main directory first, or `[]`
 * for a shape that is not an environment snapshot.
 */
function environmentDirectories(environment: unknown): string[] {
  if (!isRecord(environment) || !Array.isArray(environment.resources)) return []
  const paths: string[] = []
  for (const resource of environment.resources) {
    if (isRecord(resource) && resource.kind === 'dir' && isDirectoryText(resource.path)) {
      paths.push(resource.path)
    }
  }
  return paths
}

/**
 * Every directory one `workspaceRegistry.list()` entry names, main directory
 * first: `path` itself on a record that still carries one (dsh < 0.4.0), else
 * the default environment's directories. `[]` when the entry names none.
 */
export function workspaceDirectoriesOf(registry: unknown, entry: unknown): string[] {
  if (!isRecord(entry)) return []
  if (isDirectoryText(entry.path)) return [entry.path]
  const store = isRecord(registry) ? registry.environments : undefined
  const id = entry.defaultEnvironmentId
  if (!isRecord(store) || !isDirectoryText(id)) return []
  const environments = store as EnvironmentStoreLike
  try {
    // The stored snapshot lists every directory, main first.
    const environment = environments.require?.(id) ?? environments.get?.(id)
    const directories = environmentDirectories(environment)
    if (directories.length > 0) return directories
    // No snapshot to read: the registry's own answer for the main directory.
    const main = environments.mainDirectory?.(id)
    return isDirectoryText(main) ? [main] : []
  } catch {
    // An environment the registry does not hold: the entry names no directory.
    return []
  }
}

/**
 * The one directory a workspace is keyed by — what `path` used to be: the
 * record's own, or its default environment's main directory. `undefined` when
 * the entry names none.
 */
export function workspaceDirectoryOf(registry: unknown, entry: unknown): string | undefined {
  return workspaceDirectoriesOf(registry, entry)[0]
}
