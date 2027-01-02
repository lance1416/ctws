import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  type Ask,
  ASKS,
  ENDPOINTS,
  HELD,
  type Ids,
  idsOfNothing,
  type Name,
  PASSWORD,
} from '../../helpers/asks'
import {
  A_NAME,
  alone,
  both,
  nothingWasTouched,
  NOW,
  signedIn,
  wordOf,
  worldsFor,
} from '../../helpers/wall'

worldsFor('f')

describe('the questions', () => {
  it('are taken by the endpoints they are for', () => {
    const fits = (schema: z.ZodType | undefined, sent: unknown) =>
      schema ? schema.safeParse(sent ?? {}).success : sent === undefined || Buffer.isBuffer(sent)
    const [theirs, mine] = [idsOfNothing('theirs'), idsOfNothing('mine')]
    const refused = (Object.keys(ASKS) as Name[]).flatMap((name) => {
      const { params, query, body } = ENDPOINTS[name]
      return ASKS[name](theirs, mine)
        .filter((a) => !(fits(params, a.params) && fits(query, a.query) && fits(body, a.body)))
        .map((a) => `${name} ${JSON.stringify(a)}`)
    })
    expect(refused).toEqual([])
    // One with no question would pass everywhere.
    const silent = (Object.keys(ASKS) as Name[]).filter(
      (name) => ASKS[name](theirs, mine).length === 0,
    )
    expect(silent).toEqual([])
  })
})

/**
 * The only questions that A's things change the answer to, as [endpoint, beside A, alone, what is
 * asked]. An id is one in the whole instance and so is an account's name, and a create that names
 * one of another is refused, or for an item of a person's list given another id. No id can be
 * guessed; that an address or a username has an account is told to anyone who registers.
 */
const TAKEN: [Name, number, number, (of: { theirs: Ids; mine: Ids }) => Ask][] = [
  ['projects.create', 404, 201, ({ theirs }) => ({ body: { id: theirs.project, name: 'New' } })],
  [
    'tasks.create',
    404,
    201,
    ({ theirs, mine }) => ({ body: { id: theirs.task, projectId: mine.project, title: 'New' } }),
  ],
  [
    'meetings.create',
    404,
    201,
    ({ theirs }) => ({
      body: {
        id: theirs.meeting,
        title: 'New',
        startsLocal: HELD,
        timeZone: 'UTC',
        durationMinutes: 30,
      },
    }),
  ],
  ['people.create', 404, 201, ({ theirs }) => ({ body: { id: theirs.person, name: 'New' } })],
  [
    'communication.create',
    404,
    201,
    ({ theirs, mine }) => ({
      body: {
        id: theirs.communication,
        direction: 'sent',
        channel: 'call',
        parties: [{ type: 'person', id: mine.person }],
      },
    }),
  ],
  [
    'communication.reply',
    404,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.communication },
      body: { id: theirs.communication, body: 'New' },
    }),
  ],
  ['notes.create', 409, 201, ({ theirs }) => ({ body: { id: theirs.note, body: 'New' } })],
  [
    'notes.putDay',
    409,
    200,
    ({ theirs }) => ({ params: { day: '2026-12-26' }, body: { id: theirs.note, body: 'New' } }),
  ],
  [
    'organisations.create',
    404,
    201,
    ({ theirs }) => ({ body: { id: theirs.organisation, name: 'New' } }),
  ],
  [
    'reading.create',
    404,
    201,
    ({ theirs }) => ({ body: { id: theirs.reading, kind: 'book', title: 'New' } }),
  ],
  [
    'people.addRole',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.role, organisationId: mine.organisation },
    }),
  ],
  [
    'people.addChannel',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.channel, kind: 'email', value: 'new@example.com' },
    }),
  ],
  [
    'people.addAlias',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.alias, name: 'New' },
    }),
  ],
  [
    'connections.undo',
    409,
    204,
    ({ theirs, mine }) => ({
      body: {
        steps: [
          {
            do: 'link',
            relationId: theirs.relation,
            from: { type: 'task', id: mine.task },
            to: { type: 'person', id: mine.person },
            note: null,
            createdAt: NOW.toISOString(),
          },
        ],
      },
    }),
  ],
  [
    'auth.register',
    409,
    201,
    () => ({
      body: { email: 'a@example.com', password: PASSWORD, timezone: 'UTC' },
    }),
  ],
  ['auth.updateMe', 409, 200, () => ({ body: { username: A_NAME } })],
]

describe('F', () => {
  it('only a name that is taken is answered in another way', async () => {
    await signedIn('f')
    const found = []
    for (const [name, , , pick] of TAKEN) {
      // The one before made a thing of the id that never was.
      alone.a.private.ids = idsOfNothing(wordOf('a', 'private'))
      const answers = await both(
        name,
        'f',
        (_world, { ctx }) => ctx,
        ({ a }, f) => pick({ theirs: a.private.ids, mine: f.private.ids }),
      )
      expect(answers.beside, answers.question).not.toEqual(answers.alone)
      found.push([name, answers.beside.status, answers.alone.status])
    }
    expect(found).toEqual(TAKEN.map(([name, near, far]) => [name, near, far]))
  })
})

nothingWasTouched()
