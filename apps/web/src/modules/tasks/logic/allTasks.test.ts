import { idFrom, projectId, taskId, type TaskResponse } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { filterCounts, isTrees, listedOf, narrowed, openTasksIn, sortOf } from './allTasks'

const TODAY = '2026-10-22'
const HOME = idFrom(projectId, '01980000-0000-7000-8000-000000000001')
const INBOX = idFrom(projectId, '01980000-0000-7000-8000-000000000002')
const id = (s: string) => idFrom(taskId, s)

const t = (
  own: Omit<Partial<TaskResponse>, 'id' | 'parentId'> & { id: string; parentId?: string },
) =>
  ({
    title: own.id,
    projectId: HOME,
    parentId: null,
    status: 'todo',
    dueAt: null,
    scheduledOn: null,
    rank: own.id,
    ...own,
  }) as unknown as TaskResponse
const due = (day: string) => `${day}T12:00:00.000Z`

const tasks = [
  t({ id: 'a-lease', dueAt: due('2026-10-20') }),
  t({ id: 'b-sign', parentId: 'a-lease', dueAt: due('2026-11-05') }),
  t({ id: 'c-old', parentId: 'a-lease', status: 'done' }),
  t({ id: 'd-books', status: 'in_progress', scheduledOn: TODAY }),
  t({ id: 'e-van', dueAt: due('2026-11-06') }),
  t({ id: 'f-passport', projectId: INBOX, status: 'backlog' }),
]
const facts = {
  blockers: { [id('e-van')]: [{ id: id('b-sign'), title: 'b-sign' }] },
  reminders: { [id('f-passport')]: '2026-11-01' },
} as unknown as Parameters<typeof filterCounts>[1]

const open = openTasksIn({ tasks }, [INBOX, HOME], 'UTC')
const left = (address: string, text = '') =>
  narrowed(open, facts, listedOf(new URLSearchParams(address)), text, TODAY).map((o) => o.task.id)

describe('all tasks', () => {
  it('are the open ones, by project, each with what it is part of', () => {
    expect(open.map((o) => [o.task.id, o.under, o.isParent])).toEqual([
      ['f-passport', null, false],
      ['a-lease', null, true],
      ['b-sign', 'a-lease', false],
      ['d-books', null, false],
      ['e-van', null, false],
    ])
  })

  it('each filter leaves as many as it says', () => {
    const counts = filterCounts(open, facts, TODAY)
    expect(counts).toMatchObject({ late: 1, soon: 1, none: 1, waiting: 1, reminder: 1 })
    expect(left('due=late')).toEqual(['a-lease'])
    // The fourteenth day after today is in, the fifteenth is not.
    expect(left('due=soon')).toEqual(['b-sign'])
    // One planned has a date, and a task with subtasks is not one of them.
    expect(left('due=none')).toEqual(['f-passport'])
    expect(left('waiting=1')).toEqual(['e-van'])
    expect(left('reminder=1')).toEqual(['f-passport'])
    expect(counts.status('todo')).toBe(2)
    expect(left('status=todo')).toEqual(['b-sign', 'e-van'])
  })

  it('with a reminder go by its day, unless another order is picked', () => {
    const reminded = {
      ...facts,
      reminders: { [id('d-books')]: '2026-11-09', [id('b-sign')]: '2026-11-03' },
    } as typeof facts
    const order = (address: string) =>
      narrowed(open, reminded, listedOf(new URLSearchParams(address)), '', TODAY).map(
        (o) => o.task.id,
      )
    expect(order('reminder=1')).toEqual(['b-sign', 'd-books'])
    expect(sortOf(listedOf(new URLSearchParams('reminder=1')), '')).toBe('reminder')
    // Picked while the filter was on, it is no order without it.
    expect(sortOf(listedOf(new URLSearchParams('sort=reminder')), '')).toBe('project')
  })

  it('found by words, whatever their case, a task with subtasks too', () => {
    expect(left('', 'LEASE')).toEqual(['a-lease'])
    expect(left('due=late', 'van')).toEqual([])
  })

  it('stay in their trees until a filter picks them out, then go by due day', () => {
    const order = (address: string, text = '') => {
      const listed = listedOf(new URLSearchParams(address))
      return [sortOf(listed, text), isTrees(listed, text)]
    }
    expect(order('')).toEqual(['project', true])
    expect(order(`project=${HOME}`)).toEqual(['project', true])
    expect(order('due=late')).toEqual(['due', false])
    expect(order('', 'van')).toEqual(['due', false])
    expect(order('due=late&sort=project')).toEqual(['project', false])
    // Those with no deadline last, in their projects' order.
    expect(left('sort=due')).toEqual(['a-lease', 'b-sign', 'e-van', 'f-passport', 'd-books'])
  })
})
