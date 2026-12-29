import { idFrom, taskId, type TaskStatus } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { finishPlan, topmost } from './bulk'

const id = (n: string) => idFrom(taskId, `00000000-0000-0000-0000-${n.padStart(12, '0')}`)
const node = (n: string, parent: string | null, status: TaskStatus = 'todo') => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  status,
})

/** 1 holds 2 and 3; 3 holds 4; 5 stands alone. */
const tree = (two: TaskStatus = 'todo', four: TaskStatus = 'todo') => [
  node('1', null),
  node('2', '1', two),
  node('3', '1'),
  node('4', '3', four),
  node('5', null),
]
const plan = (tasks: ReturnType<typeof tree>, ...picked: string[]) =>
  finishPlan(tasks, picked.map(id))
const of = (mark: string[], follow: string[] = [], held: string[] = []) => ({
  mark: mark.map(id),
  follow: follow.map(id),
  held: held.map(id),
})

describe('Done on the picked rows', () => {
  it('marks the leaves, and no task with subtasks, whatever was picked first', () => {
    expect(plan(tree(), '1', '5')).toEqual(of(['5'], [], ['1']))
    expect(plan(tree(), '5', '1')).toEqual(of(['5'], [], ['1']))
  })

  it('counts a task with subtasks as finished where nothing under it is left open', () => {
    expect(plan(tree(), '1', '3', '2', '4')).toEqual(of(['2', '4'], ['1', '3']))
    expect(plan(tree('done'), '1', '4')).toEqual(of(['4'], ['1']))
    expect(plan(tree('cancelled'), '1', '4')).toEqual(of(['4'], ['1']))
  })

  it('holds one that has a subtask left open, and one that is cancelled all through', () => {
    expect(plan(tree(), '3', '1', '4')).toEqual(of(['4'], ['3'], ['1']))
    expect(plan(tree('cancelled', 'cancelled'), '1')).toEqual(of([], [], ['1']))
  })
})

describe('the picked rows that move', () => {
  it('leaves out what is under another picked one, however deep', () => {
    expect(topmost(tree(), ['4', '1', '5'].map(id))).toEqual(['1', '5'].map(id))
    expect(topmost(tree(), ['4', '2'].map(id))).toEqual(['4', '2'].map(id))
  })
})
