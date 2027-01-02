import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessEndedError } from '../http/access'
import { ApiError } from '../http/api'
import { isClosed } from '../http/outOfTeam'
import { forgetDrafts } from '../ui/drafts'
import { isTextUnsaved, unsavedText } from '../ui/unsavedText'
import type { FormSpec } from './kept'
import {
  dismissFailedForms,
  failedForms,
  finishValues,
  finishWrites,
  forgetForm,
  forgetForms,
  type FormSave,
  formSeen,
  formShown,
  formState,
  leaveForms,
  saveForm,
  unsavedValues,
} from './saves'

vi.mock(import('../http/outOfTeam'), async (real) => ({
  ...(await real()),
  isClosed: vi.fn(() => false),
}))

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

  it.each([
    ['', new ApiError(401, 'no', undefined, 'urn:ctws:problem:session-required')],
    [' in front of the server', new AccessEndedError()],
  ])('says it again after signing in when the session%s ended under the form', async (_, why) => {
    const hide = formShown('f', () => {})
    await save({ write: async () => Promise.reject(why) })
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

describe('a value written in place', () => {
  beforeEach(() => forgetDrafts())
  const written = (name: string) => ({ values: { name, note: '' }, stays: true })

  it('not saved, is said once its page is left, until it is let go', async () => {
    const leave = formShown('f', () => {})
    await save({ write: () => Promise.reject(refused(500)), ...written('Yan') })
    expect(unsavedValues('f')).toEqual({ name: 'Yan', note: '' })
    expect(failedForms()).toEqual([])
    leave()
    expect(failedForms()).toMatchObject([{ name: 'the new person' }])
    formShown('f', () => {})
    formSeen('f', true)
    expect(failedForms()).toEqual([])
    expect(unsavedValues('f')).toEqual({ name: 'Yan', note: '' })
    forgetForm('f')
    expect(unsavedValues('f')).toBeNull()
  })

  it('once saved, leaves nothing to say', async () => {
    const leave = formShown('f', () => {})
    await save({ write: async () => 'saved', ...written('Yan') })
    expect(unsavedValues('f')).toBeNull()
    leave()
    expect(failedForms()).toEqual([])
  })

  it('is waited for before the page is left, but not for ever', async () => {
    vi.useFakeTimers()
    expect(await finishValues(3000)).toBe(true)
    let answer = (_: string) => {}
    const write = () => new Promise<string>((done) => (answer = done))
    const first = save({ write, ...written('Yan') })
    const finished = finishValues(3000)
    await vi.advanceTimersByTimeAsync(0)
    answer('saved')
    expect(await finished).toBe(true)
    await first
    const second = save({ write, ...written('Yann') })
    const waited = finishValues(3000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await waited).toBe(false)
    vi.useRealTimers()
    answer('saved')
    await second
    await save({ write: () => Promise.reject(refused(500)), ...written('Y') })
    expect(await finishValues(3000)).toBe(false)
  })

  it('is a text not saved for as long as it is not, its page open or closed', async () => {
    let refuse = (_: Error) => {}
    const write = () => new Promise<string>((_, reject) => (refuse = reject))
    const leave = formShown('f', () => {}, { isPicked: false })
    const done = save({ write, ...written('Yan') })
    expect(unsavedText()).toBe('Yan')
    leave()
    await vi.waitFor(() => expect(formState('f').busy).toBe(true))
    await new Promise((r) => setTimeout(r))
    refuse(refused(403))
    await done
    expect(unsavedText()).toBe('Yan')
    // Said at the foot and closed there: nothing on the page shows it until it is opened again.
    dismissFailedForms()
    expect([isTextUnsaved(), await finishValues(3000)]).toEqual([false, true])
    // That page is closed to the person since: the words can be had nowhere else.
    vi.mocked(isClosed).mockReturnValueOnce(true)
    expect(unsavedText()).toBe('Yan')
    formShown('f', () => {}, { isPicked: false })
    formSeen('f', true)
    expect([unsavedText(), await finishValues(3000)]).toEqual(['Yan', false])
  })

  it('picked from a list is no text, and is not saved all the same', async () => {
    const write = () => Promise.reject(refused(500))
    await save({ write, ...written('Yan'), isPicked: true })
    expect([isTextUnsaved(), await finishValues(3000)]).toEqual([false, false])
  })

  it('is sent at once as the page goes, on its way or waiting, and not when it is saved', async () => {
    let answer = (_: string) => {}
    const write = () => new Promise<string>((done) => (answer = done))
    const left: string[] = []
    const asked = (name: string) => ({
      write,
      ...written(name),
      leave: async () => left.push(name),
    })
    const one = save(asked('Yan'))
    leaveForms()
    expect(left).toEqual(['Yan'])
    void save(asked('Yan Chen'))
    leaveForms()
    expect(left).toEqual(['Yan', 'Yan Chen'])
    await vi.waitFor(() => expect(formState('f').busy).toBe(true))
    answer('saved')
    await one
    answer('saved')
    await vi.waitFor(() => expect(formState('f').busy).toBe(false))
    leaveForms()
    expect(left).toHaveLength(2)
  })

  for (const [how, first] of [
    ['saved', () => Promise.resolve('saved')],
    ['refused', () => Promise.reject(refused(500))],
  ] as const)
    it(`is sent after the one before it, ${how}, and only the last of them`, async () => {
      formShown('f', () => {})
      let go = () => {}
      const held = new Promise<void>((done) => (go = done))
      const sent: string[] = []
      const write: FormSave<V, string>['write'] = async ({ values }) => {
        sent.push(values.name)
        if (sent.length > 1) return 'saved'
        await held
        return first()
      }
      const one = save({ write, ...written('Yan') })
      void save({ write, ...written('Yan C') })
      void save({ write, ...written('Yan Chen') })
      expect(unsavedValues('f')).toEqual({ name: 'Yan Chen', note: '' })
      go()
      await one
      await vi.waitFor(() => expect(formState('f')).toMatchObject({ busy: false, error: null }))
      expect(sent).toEqual(['Yan', 'Yan Chen'])
      expect(unsavedValues('f')).toBeNull()
    })

  it('is a change of what the one before it left', async () => {
    formShown('f', () => {})
    const sent: [string, string][] = []
    const land: (() => void)[] = []
    const write: FormSave<V, string>['write'] = async ({ values, opened }) => {
      sent.push([opened.name, values.name])
      await new Promise<void>((done) => land.push(done))
      return 'saved'
    }
    const one = save({ write, ...written('Yan') })
    void save({ write, ...written('Yan Chen') })
    await vi.waitFor(() => expect(land).toHaveLength(1))
    land[0]!()
    await one
    await vi.waitFor(() => expect(land).toHaveLength(2))
    expect(sent).toEqual([
      ['Ying', 'Yan'],
      ['Yan', 'Yan Chen'],
    ])
    land[1]!()
    await vi.waitFor(() => expect(formState('f').busy).toBe(false))
  })
})

describe('a thing that is deleted', () => {
  it('leaves nothing of its own said to be unsaved, and another’s stays', async () => {
    forgetDrafts()
    const write = async () => Promise.reject(refused(500))
    await save({ write }, 'organisation:1:website')
    await save({ write }, 'organisation:12:website')
    expect(failedForms()).toHaveLength(2)
    forgetForms('organisation:1')
    expect(failedForms().map((f) => f.key)).toEqual(['organisation:12:website'])
    expect(unsavedValues('organisation:1:website')).toBeNull()
    forgetDrafts()
  })
})

describe('a form as the page is left', () => {
  beforeEach(() => forgetDrafts())

  it('is not saved while it is on its way, nor when it failed where nobody sees it', async () => {
    vi.useFakeTimers()
    let refuse = (_: Error) => {}
    const write = () => new Promise<string>((_, reject) => (refuse = reject))
    const leave = formShown('f', () => {})
    const done = save({ write })
    const waited = finishValues(3000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await waited).toBe(false)
    leave()
    expect(unsavedText()).toBe('Yan')
    refuse(refused(500))
    vi.useRealTimers()
    await done
    expect([unsavedText(), await finishValues(3000)]).toEqual(['Yan', false])
    dismissFailedForms()
    expect([isTextUnsaved(), await finishValues(3000)]).toEqual([false, true])
  })

  it('is waited for until the page has closed it', async () => {
    const leave = formShown('f', () => {})
    await save({ write: async () => 'made' })
    let isDone = false
    const finished = finishValues(3000).then((all) => {
      isDone = true
      return all
    })
    await new Promise((r) => setTimeout(r))
    expect(isDone).toBe(false)
    leave()
    expect(await finished).toBe(true)
  })

  it('waits for the writes of others, but not for ever', async () => {
    vi.useFakeTimers()
    const qc = new QueryClient()
    expect(await finishWrites(qc, 3000)).toBe(true)
    let answer = (_: string) => {}
    const mutation = qc.getMutationCache().build(qc, {
      mutationFn: () => new Promise<string>((done) => (answer = done)),
    })
    const done = mutation.execute(undefined)
    const late = finishWrites(qc, 3000)
    await vi.advanceTimersByTimeAsync(3050)
    expect(await late).toBe(false)
    const inTime = finishWrites(qc, 3000)
    answer('saved')
    await done
    await vi.advanceTimersByTimeAsync(100)
    expect(await inTime).toBe(true)
    vi.useRealTimers()
  })
})
