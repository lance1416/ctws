import type {
  Connection,
  ConnectionField,
  ConnectionReason,
  LinkCandidate,
  ObjectType,
  UndoStep,
  WorkspaceId,
} from '@ctws/contracts'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import type { Endpoint } from '../links/read'
import type { LinkRegistry } from '../links/registry'

/** When a connection is read, and in whose zone. */
export type ReadAt = { now: Date; timezone: string }

/** A thing by every row it is: a meeting changed from a date on is several. */
export type Whole = { type: ObjectType; ids: readonly string[] }

type Field = Extract<ConnectionReason, { how: 'field' }>
type Through = Extract<ConnectionReason, { how: 'through' }>

/** One reason a thing is connected to the one asked about. */
export type Edge = Endpoint & {
  reason: Omit<Field, 'ownField'> | Exclude<ConnectionReason, Field>
  /** The stage of the task between a project and an organisation. */
  stage?: string | null
}

export const byField = (
  field: ConnectionField,
  more: Partial<Omit<Field, 'how' | 'field' | 'ownField'>> = {},
): Edge['reason'] => ({
  how: 'field',
  field,
  jobTitle: null,
  from: null,
  to: null,
  past: false,
  partyRole: null,
  ...more,
})

export const byWayOf = (
  via: Through['via'],
  more: Partial<Pick<Through, 'partyRole' | 'past'>> = {},
): Edge['reason'] => ({ how: 'through', via, partyRole: null, past: false, ...more })

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A row before the shell says why it is there. */
type ConnectionRow = Without<Connection, 'reasons' | 'canDisconnect'>

type Put = Extract<UndoStep, { do: 'put' }>
/** What a field said besides which thing: kept when it is emptied, and put back with it. */
type Kept = Pick<Put, 'jobs' | 'occurrenceId'>

/** Who writes, in whose zone, with every module's things to look up. */
export type Writer = { registry: LinkRegistry; ctx: Actor; timezone: string }

/** A field of one kind that holds things of another, which Connect or Disconnect writes. */
export type ConnectionFieldSource = {
  field: ConnectionField
  holder: ObjectType
  /** The kinds it holds. */
  values: readonly ObjectType[]
  /** It holds one thing at a time. */
  one: boolean
  /** Connect uses it. Without, it is only emptied, and filled again by Undo. */
  connects: boolean
  held(
    q: Queryable,
    workspaceId: WorkspaceId,
    holders: readonly string[],
  ): Promise<{ holder: string; value: string }[]>
  put(tx: Tx, by: Writer, holder: string, value: Endpoint, kept: Kept): Promise<void>
  take(tx: Tx, by: Writer, holder: string, value: Endpoint): Promise<Kept>
}

/** What a module says of its own kind for the connections of any thing. */
export type ConnectionSource = {
  /** What its tables connect to `of`, at either end, seen or not: the rows' own reads decide. */
  edges(q: Queryable, workspaceId: WorkspaceId, of: Whole, at: ReadAt): Promise<Edge[]>
  /** For a kind where one thing can be several rows: the id each is shown by. */
  shownAs?(
    q: Queryable,
    workspaceId: WorkspaceId,
    ids: readonly string[],
    at: ReadAt,
  ): Promise<ReadonlyMap<string, string>>
  /** Those of its things among `ids` that this workspace sees, in the order they are listed. */
  order(
    q: Queryable,
    workspaceId: WorkspaceId,
    ids: readonly string[],
    at: ReadAt,
  ): Promise<string[]>
  /** The facts of a page of them, in any order. */
  rows(
    registry: LinkRegistry,
    q: Queryable,
    workspaceId: WorkspaceId,
    ids: readonly string[],
    at: ReadAt,
  ): Promise<ConnectionRow[]>
  fields?: readonly ConnectionFieldSource[]
}

/** Things of one kind by id, as every list names them. */
export async function named<T extends ObjectType>(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  type: T,
  ids: readonly string[],
): Promise<Extract<LinkCandidate, { type: T }>[]> {
  const found = await registry.of(type).rows(q, workspaceId, { ids, limit: ids.length })
  return found.filter((r): r is Extract<LinkCandidate, { type: T }> => r.type === type)
}
