import { idFrom, personId, projectId, type MeetingListQuery } from '@ctws/contracts'

/** What the list of meetings is narrowed to, as the address keeps it. */
export type Listed = { noNotes: boolean; project: string | null; with: string | null }

export const listedOf = (params: URLSearchParams): Listed => ({
  noNotes: params.get('notes') === 'none',
  project: params.get('project'),
  with: params.get('with'),
})

export const isFiltered = (l: Listed) => l.noNotes || l.project !== null || l.with !== null

export const listQuery = (
  l: Listed,
  text: string,
): Omit<MeetingListQuery, 'view' | 'cursor' | 'limit'> => ({
  ...(text ? { q: text } : {}),
  ...(l.noNotes ? { notes: 'none' as const } : {}),
  ...(l.project ? { projectId: idFrom(projectId, l.project) } : {}),
  ...(l.with ? { with: idFrom(personId, l.with) } : {}),
})
