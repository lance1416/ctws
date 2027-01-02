import { buildApp } from './app'
import { apiModules, hubSource } from './modules'
import { endSplitSeries } from './modules/meetings'
import { closeDb, createDb, REQUEST_LIMITS } from './platform/db/client'
import { holdInUse } from './platform/db/inUse'
import { parseEnv } from './platform/config'
import { s3Store, storageConfig } from './platform/storage'
import { readingConfig } from './modules/reading/config'
import { connectOldMentions } from './shell/relations'
import { outsidePictures } from './shell/outside'
import { outsidePreviewer } from './shell/resources'
import { parseFailAt, runRedesignMigration } from './shell/migration'

const env = parseEnv(process.env)
const release = await holdInUse(env.databaseUrl)
const db = createDb(env.databaseUrl, REQUEST_LIMITS)
// Only read here, never connected to: a store that is down must not keep the api from starting.
const storage = storageConfig(process.env)
// READING_UNFURL is the switch for every request to the outside, not for reading links alone.
const { unfurl: fetches } = readingConfig(process.env)
// Each module reads its own settings, so a bad one stops the server here too.
const app = await buildApp({
  env,
  db,
  modules: apiModules(process.env),
  hub: hubSource,
  storage: storage ? s3Store(storage) : null,
  previews: env.linkCards && fetches ? outsidePreviewer() : null,
  // Not LINK_CARDS: a person presses for each, and the server visits nothing by itself.
  pictures: fetches ? outsidePictures() : null,
})

// The move to the new layout runs once per workspace, after the schema migrations (the image's
// command) and before anyone is served: a workspace still in the old layout is never served, and
// without a backup to go back to it is not moved either, so the server stops here.
const unhurried = createDb(env.databaseUrl)
await runRedesignMigration(unhurried, {
  backupsDir: env.backupsDir,
  failAt: parseFailAt(env.migrationFailAt),
  now: app.clock(),
})
const ended = await endSplitSeries(unhurried)
if (ended > 0) console.log(`repair: ended ${ended} split series at their last meeting`)
const mentions = await connectOldMentions(unhurried)
if (mentions > 0) console.log(`repair: connected ${mentions} mentions in people and organisations`)
await closeDb(unhurried)

console.log(
  env.access
    ? `access: on, only tokens of ${env.access.teamDomain} are let in`
    : 'access: off, requests need no token of Cloudflare Access',
)
await app.listen({ port: env.port, host: '0.0.0.0' })

// Told to stop, finish what is in hand and close. Docker kills after ten seconds, and a request
// that will not end must not hold it that long.
const stop = () => {
  setTimeout(() => process.exit(1), 8_000).unref()
  void app
    .close()
    .then(() => Promise.all([closeDb(db), release()]))
    .then(
      () => process.exit(0),
      () => process.exit(1),
    )
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
