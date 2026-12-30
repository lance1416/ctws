import { describe, expect, it } from 'vitest'
import { NewIcon } from '../../platform/ui/icons'
import { arranged, named, type Action } from './actions'

const action = (id: string, label = id): Action => ({ id, label, icon: NewIcon, run: () => {} })

describe('arranged', () => {
  it('has the selected thing first, then the page, then anywhere', () => {
    const groups = arranged([
      { at: 'anywhere', title: 'Anywhere', actions: [action('new.task')] },
      { at: 'page', title: 'On this project', actions: [action('project.view')] },
      { at: 'selected', title: 'Book the room', actions: [action('task.done')] },
    ])
    expect(groups.map((g) => g.title)).toEqual(['Book the room', 'On this project', 'Anywhere'])
  })

  it('says an action once, for what its key would act on', () => {
    const groups = arranged([
      { at: 'page', title: 'On this project', actions: [action('remind'), action('link')] },
      { at: 'selected', title: 'Book the room', actions: [action('remind')] },
    ])
    expect(groups.map((g) => g.actions.map((a) => a.id))).toEqual([['remind'], ['link']])
  })

  it('takes one selected thing, and joins what two parts of a page offer', () => {
    const groups = arranged([
      { at: 'selected', title: 'The row', actions: [action('a')] },
      { at: 'selected', title: 'The pane', actions: [action('b')] },
      { at: 'page', title: 'On this project', actions: [action('c')] },
      { at: 'page', title: 'On this project', actions: [action('d')] },
    ])
    expect(groups.map((g) => [g.title, g.actions.map((a) => a.id)])).toEqual([
      ['The row', ['a']],
      ['On this project', ['c', 'd']],
    ])
  })
})

describe('named', () => {
  it('needs every word typed, in any order and case', () => {
    const source = action('note.source', 'Show source')
    expect(named(source, 'source')).toBe(true)
    expect(named(source, 'SOURCE sh')).toBe(true)
    expect(named(source, 'open source')).toBe(false)
  })

  it('finds one by its other words too', () => {
    const late: Action = { ...action('late', 'Late tasks'), also: 'overdue' }
    expect(named(late, 'overdue')).toBe(true)
    expect(named(late, 'late')).toBe(true)
  })
})
