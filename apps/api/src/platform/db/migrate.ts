import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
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

/**
 * What the log ends with when the image cannot upgrade: every migration still to run shares one
 * transaction, so a failure leaves the database as the previous version had it.
 */
function stopped(error: unknown): string {
  const cause = (error instanceof Error && error.cause) || error
  const { message, detail } = cause as { message?: string; detail?: string }
  return [
    'The database upgrade stopped. Nothing was changed.',
    `What failed: ${message || String(cause)}`,
    ...(detail ? [`Records: ${detail}`] : []),
    'The version you ran before still works on this database: set IMAGE back to it and deploy again.',
  ].join('\n')
}

export async function runMigrations(connectionString: string): Promise<void> {
  const db = createDb(connectionString)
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
    console.error(stopped(error))
    process.exitCode = 1
  }
}
