import { sql, type SQL } from 'drizzle-orm'
import type { Actor, Moment, Reader } from '../../platform/db/scope'

/** Whose reminders a write can reach: in a team, those of all its members. */
export type Everybody = Moment & Pick<Reader, 'isTeam'>

/** Where the reminders of this workspace are. */
export const reminderTable = ({ isTeam }: Pick<Reader, 'isTeam'>) =>
  isTeam ? 'member_reminders' : 'reminders'

/**
 * Where this person's reminders of this workspace are, the condition that one, `t`, is theirs, and
 * the columns that say so, for a new one.
 */
export function remindersOf(ctx: Pick<Actor, 'workspaceId' | 'isTeam' | 'by'>): {
  table: ReturnType<typeof reminderTable>
  his: SQL
  owner: Readonly<Record<string, string | null>>
} {
  const owner = { workspace_id: ctx.workspaceId, ...(ctx.isTeam && { user_id: ctx.by }) }
  const table = reminderTable(ctx)
  const his = Object.entries(owner).map(([c, value]) => sql`t.${sql.identifier(c)} = ${value}`)
  return { table, his: sql`(${sql.join(his, sql` and `)})`, owner }
}
