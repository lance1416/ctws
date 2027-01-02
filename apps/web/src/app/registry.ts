import { space } from '../platform/http/space'
import type { WorkspaceModule } from '../shell/contract'
import { buildRegistry, type Registry } from '../shell/registry'
import { SHELL_CONFIG } from './config'
import { MODULES } from './modules'

/** The registry as this workspace has it: what a team does not have is not in it. */
export const registryFor = (modules: readonly WorkspaceModule[], isTeam: boolean): Registry =>
  buildRegistry(modules, SHELL_CONFIG, isTeam)

export const registry = registryFor(MODULES, space.team !== null)
