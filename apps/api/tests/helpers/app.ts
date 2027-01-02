import { buildApp } from '../../src/app'
import { apiModules, hubSource, type ModuleDeps } from '../../src/modules'
import { parseEnv, type Env } from '../../src/platform/config'
import type { KeysOf } from '../../src/platform/http/access'
import type { ObjectStore } from '../../src/platform/storage'
import type { OutsidePictures } from '../../src/shell/outside'
import type { Previewer } from '../../src/shell/resources'
import type { EnvSource } from '../../src/shell/module'
import { withDatabase } from './db'

export async function withApp(
  overrides: Partial<Env> = {},
  deps: ModuleDeps & {
    clock?: () => Date
    moduleEnv?: EnvSource
    storage?: ObjectStore
    previews?: Previewer
    pictures?: OutsidePictures
    accessKeys?: KeysOf
  } = {},
) {
  const { clock, moduleEnv = {}, storage, previews, pictures, accessKeys, ...moduleDeps } = deps
  const database = await withDatabase()
  const env: Env = {
    ...parseEnv({
      DATABASE_URL: database.connectionString,
      AUTH_REGISTRATION: 'open',
    }),
    ...overrides,
  }
  const modules = apiModules(moduleEnv, moduleDeps)
  const app = await buildApp({
    env,
    db: database.db,
    modules,
    hub: hubSource,
    ...(clock ? { clock } : {}),
    ...(storage ? { storage } : {}),
    ...(previews ? { previews } : {}),
    ...(pictures ? { pictures } : {}),
    ...(accessKeys ? { accessKeys } : {}),
  })
  await app.ready()
  return {
    app,
    db: database.db,
    env,
    modules,
    stop: async () => {
      await app.close()
      await database.stop()
    },
  }
}
