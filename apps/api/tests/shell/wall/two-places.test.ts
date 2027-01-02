import { expect, it, onTestFinished } from 'vitest'
import { ASKS, ENDPOINTS, type Name } from '../../helpers/asks'
import { inTeam } from '../../helpers/teams'
import {
  instance,
  isForAccount,
  otherThan,
  personOf,
  send,
  sharedOf,
  thingsIn,
  WHERE,
} from '../../helpers/wall'
import { fill, memoryStore } from '../../helpers/worlds'

/** One person, on the page of each of his two places, names only what is in the other. */
it.each(WHERE)('no write in the %s changes what it names of the other place', async (page) => {
  const at = await instance(memoryStore())
  onTestFinished(at.ctx.stop)
  const shared = { private: sharedOf('b'), 'own team': sharedOf('c') }
  const { ctx, ...places } = await personOf(
    at,
    'b',
    page,
    (where) => (own, mark) => fill(own, mark, shared[where]),
  )
  const other = places[otherThan(page)]
  const before = await thingsIn(at.ctx, other)
  const who = page === 'private' ? ctx : inTeam(ctx, places[page].id)
  const writes = (Object.keys(ASKS) as Name[]).filter(
    (name) =>
      ENDPOINTS[name].method !== 'GET' &&
      !isForAccount(name) &&
      // It is meant to write in the other place: the entry that brings the team back.
      name !== 'teams.remove',
  )
  for (const name of writes) {
    for (const ask of ASKS[name](other.ids, other.ids)) {
      const { res, sent } = await send(who, name, ask)
      expect(res.statusCode, `${name} ${sent}\n${res.body}`).toBeLessThan(500)
    }
  }
  expect(await thingsIn(at.ctx, other)).toEqual(before)
})
