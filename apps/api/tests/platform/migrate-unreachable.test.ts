import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A database that cannot be reached is not the image's fault: no advice to go back a version. */

describe('the upgrade script with no database to talk to', () => {
  it('says so, and does not tell the reader to set IMAGE back', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/platform/db/migrate.ts'], {
      cwd: join(import.meta.dirname, '../..'),
      // Nothing listens on port 1.
      env: { ...process.env, DATABASE_URL: 'postgres://ctws:ctws@127.0.0.1:1/ctws' },
      encoding: 'utf8',
    })
    expect(run.status).toBe(1)
    expect(run.stderr.trimEnd().split('\n').slice(-3)).toEqual([
      'The database could not be reached. Nothing was changed.',
      expect.stringMatching(/^What failed: .*ECONNREFUSED/),
      'Check that the database is running and that DATABASE_URL is right, then deploy again.',
    ])
    expect(run.stderr).not.toContain('IMAGE')
  })
})
