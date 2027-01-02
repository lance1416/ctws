import type { DeletionCounts, ProjectResponse } from '@ctws/contracts'
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Registry } from '../registry'
import { deleteQuestion } from './ProjectMore'

const taken = vi.hoisted(() => ({ goes: {} as DeletionCounts }))
vi.mock('../links', () => ({
  goesWith: () => Promise.resolve(taken.goes),
  goesWords: (goes: DeletionCounts, { on }: { on?: string }) =>
    goes.savedLinks === 0 ? '' : ` [${goes.savedLinks}${on ? ` on ${on}` : ''}]`,
}))

const project = { id: 'p', name: 'Move' } as ProjectResponse
const KINDS = ['/projects', '/people', '/meetings', '/reading', '/notes']
const asked = (tasks: string | null, savedLinks: number, kinds = KINDS) => {
  taken.goes = { savedLinks } as DeletionCounts
  const registry = {
    projectContents: [() => Promise.resolve(tasks)],
    kinds: kinds.map((to) => ({ to })),
  } as unknown as Registry
  return deleteQuestion(new QueryClient(), registry, project)
}

describe('the question before a project is deleted', () => {
  it('names its tasks, then what is on it and on them, and that it can come back', async () => {
    expect(await asked('2 tasks', 3)).toBe(
      'Delete Move? Its 2 tasks go. [3 on it and its tasks] Its meetings, notes, people and reading stay, outside any project. You can get it back for 30 days.',
    )
  })

  it('names only what a team has', async () => {
    expect(await asked(null, 0, ['/projects', '/meetings', '/notes'])).toBe(
      'Delete Move? Its meetings and notes stay, outside any project. You can get it back for 30 days.',
    )
  })

  it('names nothing that there is none of', async () => {
    expect(await asked(null, 0)).toBe(
      'Delete Move? Its meetings, notes, people and reading stay, outside any project. You can get it back for 30 days.',
    )
    expect(await asked(null, 1)).toBe(
      'Delete Move? [1] Its meetings, notes, people and reading stay, outside any project. You can get it back for 30 days.',
    )
  })
})
