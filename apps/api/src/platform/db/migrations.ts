import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readMigrationFiles } from 'drizzle-orm/migrator'

// Source layout: src/platform/db/migrations.ts -> ../../../drizzle. The image sets MIGRATIONS_DIR.
export function migrationsFolder(): string {
  const override = process.env.MIGRATIONS_DIR
  if (override) return override
  const dir = fileURLToPath(new URL('../../../drizzle', import.meta.url))
  if (!existsSync(dir)) {
    throw new Error(`Migrations folder not found at ${dir}. Set MIGRATIONS_DIR.`)
  }
  return dir
}

/** The migrations this build has, each by the time drizzle files it under in the database. */
export function knownMigrations(): Set<number> {
  const files = readMigrationFiles({ migrationsFolder: migrationsFolder() })
  return new Set(files.map((m) => m.folderMillis))
}
