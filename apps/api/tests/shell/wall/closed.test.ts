import { describe, expect, it } from 'vitest'
import { type Ask, ASKS, ENDPOINTS, type Ids, idsOfNothing, type Name } from '../../helpers/asks'
import { listed, restore } from '../../helpers/deletions'
import { inTeam } from '../../helpers/teams'
import {
  isForAccount,
  member,
  NEVER,
  NOT_A_MEMBER,
  owner,
  scrub,
  seesTeamOfA,
  send,
  signedIn,
  theWall,
  thingsOfA,
  whileOpen,
} from '../../helpers/wall'

const ALL = Object.keys(ASKS) as Name[]

describe('the owner of a team that is deleted', () => {
  it.each(ALL.filter((name) => !isForAccount(name)))(
    '%s is closed to him on its page, as on that of a team that never was',
    async (name) => {
      const team = owner['own team']
      for (const ask of ASKS[name](team.ids, team.ids)) {
        const answerOn = async (page: typeof NEVER) =>
          scrub((await send(inTeam(owner.ctx, page), name, ask)).res, {})
        const answer = await answerOn(team.id)
        expect(answer).toMatchObject({ status: 403, body: { type: NOT_A_MEMBER } })
        expect(answer).toEqual(await answerOn(NEVER))
      }
    },
  )

  // The account's own page says the time; that it does not name the team was seen at the delete.
  it.each(ALL.filter((name) => ENDPOINTS[name].method === 'GET' && name !== 'auth.me'))(
    '%s tells him nothing of its things on his own page',
    async (name) => {
      const mine = owner.private.ids
      const { user, myPhoto, mark, shared, ...theirs } = owner['own team'].ids
      // What is of the account is the same in both places.
      const same = { user, myPhoto, mark, shared }
      const answerAbout = async (ids: Ids, ask: Ask) =>
        scrub((await send(owner.ctx, name, ask)).res, {
          asked: { private: { id: NEVER, ids, by: NEVER }, 'own team': owner.private },
        })
      const near = { ...theirs, ...same }
      const never = { ...idsOfNothing(mark), ...same }
      for (const [n, ask] of ASKS[name](near, mine).entries()) {
        const answer = await answerAbout(near, ask)
        expect(answer).toEqual(await answerAbout(never, ASKS[name](never, mine)[n]!))
        expect(answer.status).toBeLessThan(500)
      }
    },
  )
})

theWall('g')

it('once it is restored, both are back and all is as it was', async () => {
  const { deletions } = await listed(owner.ctx, '?type=team')
  expect(deletions).toHaveLength(1)
  await restore(owner.ctx, deletions[0]!.id)
  // The last of his questions signed him out.
  await signedIn('g')
  for (const who of [owner, member()]) expect(await seesTeamOfA(who)).toEqual([true, 200, 200])
  const but = (things: string[]) => things.filter((one) => !/^(deletions|sessions) /.test(one))
  expect(but(await thingsOfA())).toEqual(but(whileOpen))
})
