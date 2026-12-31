import type { Client } from 'pg'
import { z } from 'zod'
import { withoutControls } from './errors'

/** Text from a dump, which its maker chose and a terminal shows. */
export const shown = z.string().transform((text) => withoutControls(text).replace(/\n/g, ''))

/** What a person knows an instance by, to tell it from another with the same database name. */
export const factsSchema = z.object({
  /** The e-mail of the first admin; null while nobody has an account. */
  admin: shown.nullable(),
  accounts: z.number().int().nonnegative(),
  projects: z.number().int().nonnegative(),
  tasks: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  lastUsed: z.iso.datetime().nullable(),
})
export type Facts = z.infer<typeof factsSchema>

const COUNTED = ['projects', 'tasks', 'notes'] as const

/**
 * Columns that say when something was done. A session's is the only trace of a change that no
 * table dates, such as an account's settings; it moves once an hour at most.
 */
const TIMES = [
  'created_at',
  'updated_at',
  'deleted_at',
  'restored_at',
  'password_changed_at',
  'last_seen_at',
]

/** Reads the facts of a CTWS of any version: a table or column it has not yet counts for nothing. */
export async function factsOf(client: Client): Promise<Facts> {
  const { rows: columns } = await client.query<{ table: string; column: string; dated: boolean }>(`
    select c.relname as table, a.attname as column,
      a.atttypid = 'timestamptz'::regtype as dated
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and a.attnum > 0 and not a.attisdropped`)
  const has = (table: string, column: string) =>
    columns.some((c) => c.table === table && c.column === column)

  const count = (table: string) => {
    if (!has(table, 'id')) return '0'
    // Those a person sees: the inbox is a project that every account has and no list calls one.
    const seen = ['true']
    if (has(table, 'deleted_at')) seen.push('deleted_at is null')
    if (has(table, 'is_inbox')) seen.push('not is_inbox')
    return `(select count(*)::int from public.${table} where ${seen.join(' and ')})`
  }
  // An event's own time; elsewhere `occurred_at` is what a person typed.
  const times = columns
    .filter(
      ({ table, column, dated }) =>
        dated && (table === 'events' ? column === 'occurred_at' : TIMES.includes(column)),
    )
    .map(({ table, column }) => `(select max("${column}") from public."${table}")`)
  const first = has('users', 'role') ? "(role = 'admin') desc," : ''

  const { rows } = await client.query<Omit<Facts, 'lastUsed'> & { lastUsed: Date | null }>(`
    select (select email from public.users order by ${first} created_at, id limit 1) as admin,
      ${count('users')} as accounts,
      ${COUNTED.map((table) => `${count(table)} as ${table}`).join(', ')},
      greatest(${times.join(', ')}) as "lastUsed"`)
  const { lastUsed, ...rest } = rows[0]!
  return { ...rest, lastUsed: lastUsed?.toISOString() ?? null }
}

const some = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export const described = (f: Facts): string =>
  [
    f.admin ?? 'nobody',
    some(f.accounts, 'account'),
    some(f.projects, 'project'),
    some(f.tasks, 'task'),
    some(f.notes, 'note'),
    `last used ${f.lastUsed ?? 'never'}`,
  ].join(', ')
