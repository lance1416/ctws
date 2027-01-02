import { CHANGED_SINCE, idFrom, workspaceId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { ApiError } from './api'
import { changedSince, ifStill, unlessOthers } from './ifStill'
import { space } from './space'

const refused = (status: number) => new ApiError(status, 'Refused')
const inTeam = () => {
  space.team = idFrom(workspaceId, '0190a7c2-6f00-7000-8000-00000000000a')
}
afterEach(() => {
  space.team = null
})

describe('an Undo', () => {
  it('says what its action left in a team only', () => {
    expect(ifStill({ status: 'done' })).toEqual({})
    inTeam()
    expect(ifStill({ status: 'done' })).toEqual({ ifStill: { status: 'done' } })
  })

  it('hears who changed it since', () => {
    const since = (by: string | null) => new ApiError(409, '', undefined, CHANGED_SINCE, by)
    expect(changedSince(since('Bo'))).toEqual({ by: 'Bo' })
    expect(changedSince(since(null))).toEqual({ by: null })
    expect(changedSince(refused(409))).toBeNull()
  })

  it('leaves in its later writes what the others made of it, in a team only', async () => {
    await expect(unlessOthers(Promise.reject(refused(409)))).rejects.toThrow('Refused')
    inTeam()
    await expect(unlessOthers(Promise.reject(refused(409)))).resolves.toBeUndefined()
    await expect(unlessOthers(Promise.reject(refused(500)))).rejects.toThrow('Refused')
  })
})
