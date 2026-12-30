import type { WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import { communications } from './tables'

/** Every message of a thread: one thing, so what is connected to one shows on the thread's page. */
export async function threadMates(q: Queryable, workspaceId: WorkspaceId, id: string) {
  const found = await q.execute(sql`
    select c.id::text as id from communications c
    where ${scoped(communications, workspaceId, 'c')} and c.thread_id = (
      select c.thread_id from communications c
      where ${scoped(communications, workspaceId, 'c')} and c.id = ${id}::uuid)`)
  return rowsOf(found, z.object({ id: z.string() })).map((r) => r.id)
}
