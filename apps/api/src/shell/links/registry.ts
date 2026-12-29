import {
  OBJECT_TYPES,
  type LinkCandidate,
  type ObjectType,
  type WorkspaceId,
} from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import { excerptFor } from './excerpt'
import type { Linkable } from './linkable'

/** The things of a kind that carry a saved link the text finds: each with the link's words. */
export type SavedMatches = (
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  text: string,
) => Promise<Map<string, string>>

export type LinkRegistry = {
  /** In page order: an object page lists its groups in this order. */
  all: readonly Linkable[]
  order: readonly ObjectType[]
  of(type: ObjectType): Linkable
  /** The app clock's now, for a name that depends on the day. */
  now(): Date
}

export function linkRegistry(
  linkables: readonly Linkable[],
  now: () => Date,
  saved?: SavedMatches,
): LinkRegistry {
  const byType = new Map(linkables.map((l) => [l.type, l]))
  const missing = OBJECT_TYPES.filter((t) => !byType.has(t))
  const duplicated = [...byType.keys()].filter(
    (t) => linkables.filter((l) => l.type === t).length > 1,
  )
  if (missing.length > 0 || duplicated.length > 0) {
    const problems = [
      ...(missing.length > 0 ? [`missing: ${missing.join(', ')}`] : []),
      ...(duplicated.length > 0 ? [`duplicated: ${duplicated.join(', ')}`] : []),
    ]
    throw new Error(`every object type needs exactly one linkable; ${problems.join('; ')}`)
  }
  // A linkable that names its rows by another's knowledge has them named on every way out, and
  // found by those names too. A search of what is written finds a thing by what is saved on it.
  const named = (l: Linkable): Linkable => {
    const also = async (q: Queryable, workspaceId: WorkspaceId, text: string) =>
      l.alsoFound && text !== '' ? l.alsoFound(q, workspaceId, text, registry) : []
    const savedOn = async (
      q: Queryable,
      workspaceId: WorkspaceId,
      text: string,
      notes: boolean | undefined,
    ) =>
      saved && notes && text !== ''
        ? saved(q, workspaceId, l.type, text)
        : new Map<string, string>()
    const rows: Linkable['rows'] = async (q, workspaceId, want) => {
      const on =
        'text' in want
          ? await savedOn(q, workspaceId, want.text, want.notes)
          : new Map<string, string>()
      const asked =
        'text' in want
          ? { ...want, also: [...(await also(q, workspaceId, want.text)), ...on.keys()] }
          : want
      const found = await l.rows(q, workspaceId, asked)
      const retitled = l.retitle ? await l.retitle(q, workspaceId, found, registry) : found
      return 'text' in want && on.size > 0 ? withSavedLines(retitled, on, want.text) : retitled
    }
    return {
      ...l,
      rows,
      count: async (q, workspaceId, text, _also, notes) => {
        const on = await savedOn(q, workspaceId, text, notes)
        const ids = [...(await also(q, workspaceId, text)), ...on.keys()]
        return l.count(q, workspaceId, text, ids, notes)
      },
    }
  }
  const wrapped = new Map([...byType].map(([t, l]) => [t, named(l)]))
  const registry: LinkRegistry = {
    all: linkables.map(named),
    order: linkables.map((l) => l.type),
    of: (type) => wrapped.get(type)!,
    now,
  }
  return registry
}

/** A row whose name does not answer says which saved link did, where it says nothing yet. */
function withSavedLines<T extends LinkCandidate & { excerpt?: string | undefined }>(
  rows: T[],
  on: ReadonlyMap<string, string>,
  text: string,
): T[] {
  const sought = text.toLocaleLowerCase()
  return rows.map((row) => {
    const line = on.get(row.id)
    if (!line || row.excerpt || row.title.toLocaleLowerCase().includes(sought)) return row
    return { ...row, excerpt: excerptFor([line], text) }
  })
}
