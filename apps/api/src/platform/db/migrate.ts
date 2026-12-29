import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { closeDb, createDb } from './client'

// Source layout: src/platform/db/migrate.ts -> ../../../drizzle. The image sets MIGRATIONS_DIR.
function resolveMigrationsFolder(): string {
  const override = process.env.MIGRATIONS_DIR
  if (override) return override
  const dir = fileURLToPath(new URL('../../../drizzle', import.meta.url))
  if (!existsSync(dir)) {
    throw new Error(`Migrations folder not found at ${dir}. Set MIGRATIONS_DIR.`)
  }
  return dir
}

/** The database's own words for a failure; a refused connection has them in its parts. */
function reason(error: unknown): { message: string; detail?: string | undefined } {
  const cause = (error instanceof Error && error.cause) || error
  const first = cause instanceof AggregateError ? cause.errors[0] : cause
  const { message, detail } = first as { message?: string; detail?: string }
  return { message: message || String(first), detail }
}

/** What the log ends with when there is no database to upgrade: the image is not at fault. */
function unreachable(error: unknown): string {
  return [
    'The database could not be reached. Nothing was changed.',
    `What failed: ${reason(error).message}`,
    'Check that the database is running and that DATABASE_URL is right, then deploy again.',
  ].join('\n')
}

/** Whether the database answers at all, asked on a fresh connection. */
async function answers(connectionString: string): Promise<boolean> {
  const db = createDb(connectionString)
  try {
    await db.execute(sql`select 1`)
    return true
  } catch {
    return false
  } finally {
    await closeDb(db)
  }
}

/**
 * What the log ends with when the image cannot upgrade: every migration still to run shares one
 * transaction, so a failure leaves the database as the previous version had it.
 */
function stopped(error: unknown): string {
  const { message, detail } = reason(error)
  return [
    'The database upgrade stopped. Nothing was changed.',
    `What failed: ${message}`,
    ...(detail ? [`Records: ${detail}`] : []),
    'The version you ran before still works on this database: set IMAGE back to it and deploy again.',
  ].join('\n')
}

export async function runMigrations(connectionString: string): Promise<void> {
  const db = createDb(connectionString)
  // What a migration that repairs data says of it: a count, and nothing a person typed.
  db.$client.on('connect', (client) => {
    client.on('notice', ({ message }) => {
      if (message?.startsWith('repair:')) console.log(message)
    })
  })
  try {
    await migrate(db, { migrationsFolder: resolveMigrationsFolder() })
  } finally {
    await closeDb(db)
  }
}

// Allow running directly as a script: pnpm --filter @ctws/api db:migrate
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required')
  try {
    await runMigrations(url)
  } catch (error) {
    console.error(error)
    console.error((await answers(url)) ? stopped(error) : unreachable(error))
    process.exitCode = 1
  }
}
