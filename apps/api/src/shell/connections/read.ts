import {
  type Connection,
  type ConnectionField,
  type ConnectionPairResponse,
  type ConnectionReason,
  CONNECTIONS_SHOWN,
  type ConnectionsQuery,
  type ConnectionsResponse,
  type ObjectType,
  type WorkspaceId,
} from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import { pageOf, spanOf } from '../../platform/db/page'
import { type Endpoint, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import { relationsAmong } from '../relations/read'
import {
  type ConnectionFieldSource,
  type ConnectionSource,
  type Edge,
  named,
  type ReadAt,
  type Whole,
} from './source'

export type ConnectionSources = ReadonlyMap<ObjectType, ConnectionSource>

/** What every read of connections needs. */
export type Reader = {
  registry: LinkRegistry
  sources: ConnectionSources
  workspaceId: WorkspaceId
  at: ReadAt
}

const PAGE_ORDER: readonly ObjectType[] = [
  'project',
  'person',
  'organisation',
  'task',
  'meeting',
  'communication',
  'reading',
  'note',
]
/** On a project, what changes most is first. */
const PROJECT_ORDER = [
  ...PAGE_ORDER.filter((t) => t === 'meeting' || t === 'communication'),
  ...PAGE_ORDER.filter((t) => t !== 'meeting' && t !== 'communication'),
]

/** What a thing's own page shows as a value or a list of its own, so not among its connections. */
const OWN_FIELDS: Record<ObjectType, readonly ConnectionField[]> = {
  task: ['project', 'parent', 'subtask', 'waiting-on', 'waited-on-by'],
  project: [],
  meeting: ['project', 'attending', 'note-on'],
  communication: ['project', 'party'],
  reading: ['project', 'recommended'],
  person: ['works-at'],
  organisation: [],
  note: [],
}

const isOwn = (of: ObjectType, far: ObjectType, field: ConnectionField) =>
  OWN_FIELDS[of].includes(field) || (of === 'project' && far === 'task' && field === 'project')

const STRENGTH: Record<ConnectionReason['how'], number> = {
  field: 0,
  linked: 1,
  mentioned: 2,
  through: 3,
}

type Joined = Endpoint & { reasons: ConnectionReason[]; stage: string | null }

const keyOf = (e: Endpoint) => `${e.type}:${e.id}`

/** The field between two kinds, whichever of them holds it. */
export function fieldBetween(
  sources: ConnectionSources,
  a: ObjectType,
  b: ObjectType,
  wanted: (f: ConnectionFieldSource) => boolean,
): ConnectionFieldSource | undefined {
  const all = [...(sources.get(a)?.fields ?? []), ...(sources.get(b)?.fields ?? [])]
  return all.find(
    (f) =>
      ((f.holder === a && f.values.includes(b)) || (f.holder === b && f.values.includes(a))) &&
      wanted(f),
  )
}

/** A field is one fact with a name from each end where the two differ. */
const asHeld = (field: ConnectionField) => (field === 'waited-on-by' ? 'waiting-on' : field)

/** Whether Disconnect takes a reason away. */
export const isTaken = (sources: ConnectionSources, a: ObjectType, b: ObjectType) => {
  return (r: ConnectionReason): boolean =>
    r.how === 'linked' ||
    (r.how === 'field' &&
      fieldBetween(sources, a, b, (f) => f.field === asHeld(r.field)) !== undefined)
}

/** Each reason once, strongest first. Of two links by hand, one that says nothing adds nothing. */
function said(reasons: readonly ConnectionReason[]): ConnectionReason[] {
  const seen = new Set<string>()
  const noted = reasons.some((r) => r.how === 'linked' && r.note !== null)
  return reasons
    .filter((r) => {
      if (r.how === 'linked' && r.note === null && noted) return false
      const key = JSON.stringify({ ...r, relationId: null })
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => STRENGTH[a.how] - STRENGTH[b.how])
}

/** Everything that joins `own` to another thing, that thing once with all its reasons. */
async function joinedTo(r: Reader, q: Queryable, own: Whole): Promise<Joined[]> {
  const found = await Promise.all([
    ...[...r.sources.values()].map((s) => s.edges(q, r.workspaceId, own, r.at)),
    relationsAmong(q, r.workspaceId, own),
  ])
  const edges: Edge[] = found.flat()
  const shown = new Map<string, string>()
  for (const [type, source] of r.sources) {
    if (!source.shownAs) continue
    const ids = [...new Set(edges.flatMap((e) => (e.type === type ? [e.id] : [])))]
    if (ids.length === 0) continue
    for (const [id, as] of await source.shownAs(q, r.workspaceId, ids, r.at)) {
      shown.set(keyOf({ type, id }), as)
    }
  }
  const joined = new Map<string, Joined>()
  for (const { type, id, reason, stage } of edges) {
    if (type === own.type && own.ids.includes(id)) continue
    const at = { type, id: shown.get(keyOf({ type, id })) ?? id }
    const one = joined.get(keyOf(at)) ?? { ...at, reasons: [], stage: null }
    one.reasons.push(
      reason.how === 'field'
        ? { ...reason, ownField: isOwn(own.type, type, reason.field) }
        : reason,
    )
    one.stage ??= stage ?? null
    joined.set(keyOf(at), one)
  }
  return [...joined.values()].map((j) => ({ ...j, reasons: said(j.reasons) }))
}

/** What a field or a link connects to a thing: connecting those again would say nothing new. */
export async function connectedTo(r: Reader, q: Queryable, of: Endpoint): Promise<Endpoint[]> {
  const own: Whole = { type: of.type, ids: await idsOf(r.registry, q, r.workspaceId, of) }
  return (await joinedTo(r, q, own)).filter(({ reasons }) =>
    reasons.some((x) => x.how === 'field' || x.how === 'linked'),
  )
}

/** Whether a page that shows its own fields has to list this one too. */
const besidesFields = ({ reasons }: Joined) =>
  !reasons.some((r) => r.how === 'field' && r.ownField) ||
  reasons.some(
    (r) => r.how === 'linked' || r.how === 'mentioned' || (r.how === 'field' && !r.ownField),
  )

/** Whether all that joins them by a field is over. */
function isPast(reasons: readonly ConnectionReason[]): boolean {
  const fields = reasons.filter((r) => r.how === 'field')
  return fields.length > 0 && fields.every((r) => r.past)
}

/** Whether what a row says of why it is there has the text: a line, a sentence, a job, a role. */
function whyHas(reasons: readonly ConnectionReason[], text: string): boolean {
  const wanted = text.toLowerCase()
  return reasons
    .flatMap((r) => {
      if (r.how === 'linked') return [r.note]
      if (r.how === 'mentioned') return [r.excerpt]
      return r.how === 'field' ? [r.jobTitle, r.partyRole] : [r.via.title]
    })
    .some((s) => s?.toLowerCase().includes(wanted))
}

/** More than any workspace has: a search here narrows a list that is already read whole. */
const EVERY = 2 ** 31 - 1

export async function connectionsOf(
  r: Reader,
  q: Queryable,
  asked: ConnectionsQuery,
): Promise<ConnectionsResponse> {
  const { registry, sources, workspaceId, at } = r
  const { type, id, kind, q: text } = asked
  const own: Whole = { type, ids: await idsOf(registry, q, workspaceId, { type, id }) }
  const all = await joinedTo(r, q, own)
  const joined = asked.own === 'without' ? all.filter(besidesFields) : all
  const order = type === 'project' ? PROJECT_ORDER : PAGE_ORDER

  const kinds = await Promise.all(
    order.map(async (far) => {
      const mine = new Map(joined.filter((j) => j.type === far).map((j) => [j.id, j]))
      const inOrder =
        mine.size === 0 ? [] : await sources.get(far)!.order(q, workspaceId, [...mine.keys()], at)
      // Who worked there before comes after who does now.
      const isOver = (x: string) => isPast(mine.get(x)!.reasons)
      const ids = [...inOrder.filter((x) => !isOver(x)), ...inOrder.filter(isOver)]
      return { type: far, mine, ids, isOver }
    }),
  )
  const span = spanOf(asked)
  const groups = await Promise.all(
    kinds
      .filter((k) => k.ids.length > 0 && (kind === undefined || k.type === kind))
      .map(async ({ type: far, mine, ids, isOver }) => {
        let found = ids
        if (text) {
          const byName = await registry
            .of(far)
            .rows(q, { workspaceId, zone: at.timezone }, { text, limit: EVERY })
            .then((rows) => new Set(rows.map((x) => x.id)))
          found = ids.filter((x) => byName.has(x) || whyHas(mine.get(x)!.reasons, text))
        }
        const page = kind
          ? found.slice(span.offset, span.offset + asked.limit)
          : found.slice(0, found.length > CONNECTIONS_SHOWN + 1 ? CONNECTIONS_SHOWN : undefined)
        const rows = new Map(
          (page.length === 0
            ? []
            : await sources
                .get(far)!
                .rows(registry, q, { workspaceId, zone: at.timezone }, page, at)
          ).map((x) => [x.id, x]),
        )
        const taken = isTaken(sources, type, far)
        const items = page.flatMap((x): Connection[] => {
          const row = rows.get(x)
          const why = mine.get(x)!
          if (!row) return []
          const { reasons, stage } = why
          const both = { reasons, canDisconnect: reasons.some(taken) }
          return row.type === 'project' || row.type === 'organisation'
            ? [{ ...row, ...both, stage }]
            : [{ ...row, ...both }]
        })
        const past = found.filter(isOver).length
        return { type: far, total: found.length, all: ids.length, past, items, found }
      }),
  )
  const shown = groups.map(({ found: _, ...g }) => g)
  return {
    total: kinds.reduce((n, k) => n + k.ids.length, 0),
    groups: shown,
    page: kind
      ? pageOf((groups[0]?.found ?? []).slice(span.offset, span.offset + span.limit), asked).page
      : null,
  }
}

/** How two things are connected, and the field that can connect them. */
export async function pairOf(
  r: Reader,
  q: Queryable,
  a: Endpoint,
  b: Endpoint,
): Promise<ConnectionPairResponse> {
  const { registry, sources, workspaceId, at } = r
  const [own, far] = await wholesOf(r, q, a, b)
  const joined = await joinedTo(r, q, own)
  const reasons = joined.find((j) => j.type === far.type && far.ids.includes(j.id))?.reasons ?? []
  const pair = { reasons, canDisconnect: reasons.some(isTaken(sources, a.type, b.type)) }

  const field = fieldBetween(sources, a.type, b.type, (f) => f.connects)
  if (!field) return { ...pair, field: null }
  const [holder, value] = field.holder === a.type ? [own, far] : [far, own]
  const held = await field.held(q, workspaceId, holder.ids)
  if (held.some((h) => value.ids.includes(h.value))) {
    return { ...pair, field: { field: field.field, state: 'here', holds: null } }
  }
  // A thing deleted since leaves the field as good as empty.
  const [holds] =
    field.one && held.length > 0
      ? await named(registry, q, { workspaceId, zone: at.timezone }, value.type, [held[0]!.value])
      : []
  return {
    ...pair,
    field: {
      field: field.field,
      state: holds ? 'taken' : 'free',
      holds: holds ? { type: holds.type, id: holds.id, title: holds.title } : null,
    },
  }
}

/**
 * The thing asked about, whole, and the one at the far end as lists have it: all its rows where they
 * are shown as one, else the one row that was pressed. A thread's page has its connections as one;
 * a project lists its messages, and is connected to each.
 */
export const wholesOf = async (r: Reader, q: Queryable, a: Endpoint, b: Endpoint) => {
  const isOneRow = r.sources.get(b.type)?.shownAs !== undefined
  return [
    { type: a.type, ids: await idsOf(r.registry, q, r.workspaceId, a) },
    { type: b.type, ids: isOneRow ? await idsOf(r.registry, q, r.workspaceId, b) : [b.id] },
  ] as const
}
