import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../http/api'
import { forgetDrafts } from '../ui/drafts'
import type { FormSpec } from './kept'
import {
  dismissFailedForms,
  failedForms,
  forgetForm,
  type FormSave,
  formSeen,
  formShown,
  formState,
  saveForm,
} from './saves'

type V = { name: string; note: string }
const spec: FormSpec<V> = {
  fields: [
    { label: 'Name', keys: ['name'], says: (v) => v.name, at: 'name' },
    { label: 'Notes', keys: ['note'], says: (v) => v.note, at: 'note' },
  ],
}
const opened: V = { name: 'Ying', note: '' }
const save = <S>(over: Partial<FormSave<V, S>> & Pick<FormSave<V, S>, 'write'>, key = 'f') =>
  saveForm(new QueryClient(), {
    key,
    name: 'the new person',
    back: { to: '/people/new' },
    spec,
    values: { name: 'Yan', note: '' },
    opened,
    meta: {},
    ...over,
  })
const refused = (status: number) => new ApiError(status, 'no')

describe('saving a form', () => {
  beforeEach(() => forgetDrafts())

  it('makes one thing however often it is sent, and changes it to what is said now', async () => {
    formShown('f', () => {})
    const ids: string[] = []
    const change = vi.fn(async (made: string) => made)
    const create = async (id: string) => {
      ids.push(id)
      if (ids.length === 1) throw refused(500)
      return id
    }
    const write: FormSave<V, string>['write'] = ({ make }) => make('person', create, change)
    await save({ write })
    expect(formState('f').error).toMatchObject({ status: 500 })
    expect(change).not.toHaveBeenCalled()
    await save({ write })
    expect(ids[1]).toBe(ids[0])
    expect(change).toHaveBeenCalledOnce()
    // Saved: the next one is another thing.
    await save({ write })
    expect(ids[2]).not.toBe(ids[0])
  })

  it('asks under another id once the one asked for is not to be had', async () => {
    formShown('f', () => {})
    const ids: string[] = []
    const write: FormSave<V, string>['write'] = ({ make }) =>
      make('person', async (id) => {
        ids.push(id)
        if (ids.length === 1) throw refused(404)
        return id
      })
    await save({ write })
    await save({ write })
    expect(ids[1]).not.toBe(ids[0])
  })

  it('tells the form on screen how it went, and the foot when there is none', async () => {
    const saved = vi.fn()
    const hide = formShown('f', saved)
    await save({ write: async () => 'made' })
    expect(saved).toHaveBeenCalledWith('made')
    hide()
    await save({ write: async () => 'made' })
    expect(saved).toHaveBeenCalledOnce()
    expect(failedForms()).toEqual([])

    const fail = async () => Promise.reject(refused(500))
    await save({ write: fail }, 'one')
    await save({ write: fail, name: 'Mira' }, 'two')
    expect(failedForms().map((f) => f.name)).toEqual(['Mira', 'the new person'])
    // Open again, the form says it itself.
    formShown('two', () => {})
    formSeen('two', true)
    expect(failedForms().map((f) => f.key)).toEqual(['one'])
    dismissFailedForms()
    expect(failedForms()).toEqual([])
  })

  it('says it again after signing in when the session ended under the form', async () => {
    const hide = formShown('f', () => {})
    await save({ write: async () => Promise.reject(refused(401)) })
    expect(failedForms()).toEqual([])
    hide()
    expect(failedForms()).toHaveLength(1)
  })

  it('writes nothing until what was also changed elsewhere has been shown', async () => {
    formShown('f', () => {})
    const write = vi.fn(async () => 'saved')
    const read = async () => ({ name: 'Yun', note: 'new' })
    await save({ read, write })
    expect(write).not.toHaveBeenCalled()
    expect(formState('f').elsewhere).toEqual({
      labels: ['Name'],
      now: { name: 'Yun', note: 'new' },
    })
    await save({ read, write })
    expect(write).toHaveBeenCalledOnce()
  })

  it('says nothing of a form let go, or of another account', async () => {
    let fail = (_: Error) => {}
    const write = () => new Promise<string>((_, reject) => (fail = reject))
    for (const letGo of [() => forgetForm('f'), forgetDrafts]) {
      const done = save({ write })
      await vi.waitFor(() => expect(formState('f').busy).toBe(true))
      await new Promise((r) => setTimeout(r))
      letGo()
      fail(refused(500))
      await done
      expect(failedForms()).toEqual([])
      expect(formState('f').error).toBeNull()
    }
  })
})
