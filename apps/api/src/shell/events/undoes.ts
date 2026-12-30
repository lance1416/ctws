import { isDeepStrictEqual } from 'node:util'

/** A line of the log, as far as telling what takes it back needs. */
type Line = { type: string; payload: unknown }

/** What came and went, by what the two lines are called. */
const OPPOSITE: Record<string, string> = {
  role_added: 'role_removed',
  relation_added: 'relation_removed',
  resource_added: 'resource_removed',
  dependency_added: 'dependency_removed',
  became_parent: 'became_leaf',
}
for (const [came, went] of Object.entries(OPPOSITE)) OPPOSITE[went] = came

const fieldsOf = (payload: unknown): Record<string, unknown> =>
  typeof payload === 'object' && payload !== null ? { ...payload } : {}

/** What a value is a change of, besides `from` and `to`: a field, or the job at one place. */
const SUBJECTS = ['field', 'organisationId'] as const

const isChange = ({ type, payload }: Line) =>
  (type.endsWith('_changed') || type === 'moved') &&
  'from' in fieldsOf(payload) &&
  'to' in fieldsOf(payload)

/** The types that a line of this type can be the taking back of. */
export const undoneTypes = (line: Line): string[] => {
  const opposite = OPPOSITE[line.type]
  if (opposite !== undefined) return [opposite, line.type]
  return isChange(line) ? [line.type] : []
}

/** Whether two lines are about one and the same: the same field, the same thing added or removed. */
export function sameMatter(a: Line, b: Line): boolean {
  const [x, y] = [fieldsOf(a.payload), fieldsOf(b.payload)]
  if (OPPOSITE[a.type] === undefined) {
    return a.type === b.type && SUBJECTS.every((key) => x[key] === y[key])
  }
  if (a.type !== b.type && OPPOSITE[a.type] !== b.type) return false
  // One that went says less than one that came.
  return ['organisationId', 'to', 'origin', 'url', 'blockerId']
    .filter((key) => key !== 'to' || a.type.startsWith('relation_'))
    .every((key) => isDeepStrictEqual(x[key], y[key]))
}

/** Whether `next` puts back what `last` changed, so that after both nothing has happened. */
export function undoes(next: Line, last: Line): boolean {
  if (!sameMatter(next, last)) return false
  const [x, y] = [fieldsOf(next.payload), fieldsOf(last.payload)]
  // One of them took more with it than the two say, which its own Undo brings back.
  if (x['stands'] === true || y['stands'] === true) return false
  if (OPPOSITE[next.type] === last.type) {
    return ['title', 'name']
      .filter((key) => key in x && key in y)
      .every((key) => isDeepStrictEqual(x[key], y[key]))
  }
  return (
    isChange(next) &&
    isDeepStrictEqual(x.from ?? null, y.to ?? null) &&
    isDeepStrictEqual(x.to ?? null, y.from ?? null)
  )
}
