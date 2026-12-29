import { idFrom, projectId, type ReadingListQuery, type ReadingStatus } from '@ctws/contracts'

/** The orders each part of the list can be in. */
export const READING_SORTS = [
  { id: 'added', label: 'Added' },
  { id: 'title', label: 'Title' },
] as const
type ReadingSort = (typeof READING_SORTS)[number]['id']

/** The states in the order the page has them. */
export const READING_PARTS = [
  'reading',
  'todo',
  'done',
  'dropped',
] as const satisfies readonly ReadingStatus[]

export const READING_KIND_NAME = { book: 'Book', link: 'Link' } as const
type ReadingKind = keyof typeof READING_KIND_NAME

/** What the reading is narrowed to and ordered by, as the address keeps it. */
export type Listed = {
  status: ReadingStatus | null
  kind: ReadingKind | null
  project: string | null
  sort: ReadingSort
}

export function listedOf(params: URLSearchParams): Listed {
  const kind = params.get('kind')
  return {
    status: READING_PARTS.find((s) => s === params.get('status')) ?? null,
    kind: kind === 'book' || kind === 'link' ? kind : null,
    project: params.get('project'),
    sort: params.get('sort') === 'title' ? 'title' : 'added',
  }
}

export const isFiltered = (l: Listed) => l.status !== null || l.kind !== null || l.project !== null

export const listQuery = (
  l: Listed,
  text: string,
): Omit<ReadingListQuery, 'view' | 'cursor' | 'limit' | 'unfiled'> => ({
  sort: l.sort,
  ...(text ? { q: text } : {}),
  ...(l.status ? { status: l.status } : {}),
  ...(l.kind ? { kind: l.kind } : {}),
  ...(l.project ? { projectId: idFrom(projectId, l.project) } : {}),
})
