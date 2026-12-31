import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { sweepDeletions } from '../../src/shell/deletions'
import { createMeeting, createPerson } from '../helpers/builders'
import { ok, remove, send } from '../helpers/deletions'
import { type Harness, setupWith } from '../helpers/harness'

/**
 * Of a thread or a series, what goes gives its reminder, web links and connections to what stays.
 * In whatever order all of it goes and comes back, each has its own again.
 *
 * A sample of the orders runs here. All of them take long, so they can be run in parts at the same
 * time, each with its own database. The third of eight:
 * ALL_ORDERS=3/8 npx vitest run tests/shell/own-reminders.test.ts
 */
const ALL = process.env.ALL_ORDERS !== undefined
const [PART, PARTS] = (process.env.ALL_ORDERS ?? '1/1').split('/').map(Number) as [number, number]
const TIME = ALL ? 3_600_000 : 60_000
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const setup = () =>
  setupWith(cleanups, undefined, { clock: () => new Date('2026-12-01T09:00:00Z') })

type Kind = 'communication' | 'meeting'
type Reminder = { onDay: string; why: string | null }

/** Every order of `n` of these. */
function orders<T>(of: readonly T[], n = of.length): T[][] {
  if (n === 0) return [[]]
  return of.flatMap((one, i) => orders(of.toSpliced(i, 1), n - 1).map((rest) => [one, ...rest]))
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i)

/** The same numbers in every run. */
function dice(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}

/** Without `ALL`, about one in `every`. */
function some<T>(all: readonly T[], every: number): readonly T[] {
  if (ALL) return all.filter((_, i) => i % PARTS === PART - 1)
  const roll = dice(7)
  return all.filter(() => roll(every) === 0)
}

async function put(ctx: Harness, type: Kind, id: string, reminder: Reminder | null) {
  await ok(ctx, 'DELETE', `/reminders/${type}/${id}`)
  if (reminder) await ok(ctx, 'PUT', `/reminders/${type}/${id}`, reminder)
}

/** A web link and a connection of its own on each. */
async function linked(ctx: Harness, type: Kind, ids: readonly string[]) {
  for (const [i, id] of ids.entries()) {
    const person = await createPerson(ctx, { name: `Known by ${i}` })
    await ok(ctx, 'POST', '/resources', { owner: { type, id }, url: `https://example.com/${i}` })
    await ok(ctx, 'POST', '/relations', {
      from: { type, id },
      to: { type: 'person', id: person.id },
      note: `of ${i}`,
    })
  }
}

const rowsFrom = async (ctx: Harness, query: string) => (await ctx.db.execute(sql.raw(query))).rows

const shown = async (ctx: Harness) =>
  (await rowsFrom(
    ctx,
    'select object_id as id, on_day::text as "onDay", why from reminders order by object_id',
  )) as { id: string; onDay: string; why: string | null }[]

const allOf = async (ctx: Harness) => ({
  reminders: await rowsFrom(
    ctx,
    'select object_id, on_day::text, why, created_at from reminders order by object_id',
  ),
  links: await rowsFrom(ctx, 'select id, owner_id from resources order by id'),
  connections: await rowsFrom(ctx, 'select id, from_id, to_id, note from relations order by id'),
})

const back = (ctx: Harness, deletion: string) => send(ctx, 'POST', `/deletions/${deletion}/restore`)

/** What went wrong, by where, with the first of each. */
class Wrong {
  readonly #found = new Map<string, { n: number; first: string }>()
  add(what: string, how: string) {
    const had = this.#found.get(what)
    if (had) had.n += 1
    else this.#found.set(what, { n: 1, first: how })
  }
  /** Which of these is not as before. */
  compare(before: object, now: object, how: string) {
    const was = before as Record<string, unknown>
    let isWrong = false
    for (const [what, value] of Object.entries(now)) {
      if (JSON.stringify(value) === JSON.stringify(was[what])) continue
      this.add(what, how)
      isWrong = true
    }
    return isWrong
  }
  get all() {
    return Object.fromEntries(this.#found)
  }
}

const DAYS = {
  rising: ['2027-01-03', '2027-01-05', '2027-01-09', '2027-01-12'],
  mixed: ['2027-01-09', '2027-01-03', '2027-01-12', '2027-01-05'],
  equal: ['2027-01-05', '2027-01-05', '2027-01-05', '2027-01-05'],
}

/** Messages of one thread, the last the latest. */
async function thread(ctx: Harness, n: number): Promise<string[]> {
  const { id: to } = await createPerson(ctx, { name: 'Lena Fischer' })
  const ids: string[] = []
  let threadId: string | undefined
  for (const i of range(n)) {
    const made = await ok<{ id: string; threadId: string }>(ctx, 'POST', '/communication', {
      direction: 'sent',
      channel: 'email',
      occurredAt: `2026-11-0${i + 1}T10:00:00Z`,
      parties: [{ type: 'person', id: to, role: 'to' }],
      ...(threadId ? { threadId } : {}),
    })
    threadId = made.threadId
    ids.push(made.id)
  }
  await linked(ctx, 'communication', ids)
  return ids
}

/** The reminders a set of messages has: bit `i` for message `i`; one of them without words. */
const remindersFor = (n: number, subset: number, days: keyof typeof DAYS) =>
  range(n).map((i) =>
    (subset >> i) & 1 ? { onDay: DAYS[days][i]!, why: i === 1 ? null : `why ${i}` } : null,
  )

describe('of a thread', () => {
  it.each([
    [2, 1],
    [3, 12],
    [4, 400],
  ])(
    '%i messages have their own again',
    async (n, every) => {
      const cases = range(2 ** n).flatMap((subset) =>
        (Object.keys(DAYS) as (keyof typeof DAYS)[]).flatMap((days) =>
          [n - 1, n].flatMap((k) =>
            orders(range(n), k).flatMap((gone) =>
              orders(range(k)).map((restored) => ({ subset, days, gone, restored })),
            ),
          ),
        ),
      )
      const wrong = new Wrong()
      let ctx = await setup()
      let ids = await thread(ctx, n)
      for (const one of some(cases, every)) {
        const reminders = remindersFor(n, one.subset, one.days)
        for (const [i, id] of ids.entries()) await put(ctx, 'communication', id, reminders[i]!)
        const before = await allOf(ctx)
        const deletions: string[] = []
        for (const i of one.gone) deletions.push(await remove(ctx, `/communication/${ids[i]}`))
        for (const i of one.restored) {
          const res = await back(ctx, deletions[i]!)
          if (res.statusCode !== 200)
            wrong.add('status', `${res.statusCode} ${JSON.stringify(one)}`)
        }
        if (!wrong.compare(before, await allOf(ctx), JSON.stringify(one))) continue
        await cleanups.pop()!()
        ctx = await setup()
        ids = await thread(ctx, n)
      }
      expect(wrong.all).toEqual({})
    },
    TIME,
  )

  it(
    'each shows its own and what it holds, at every step of any mix of deletes and restores',
    async () => {
      const wrong = new Wrong()
      const roll = dice(10 + PART)
      let ctx = await setup()
      let ids = await thread(ctx, 4)
      for (const walk of range(ALL ? Math.ceil(1500 / PARTS) : 12)) {
        const reminders = remindersFor(
          4,
          roll(16),
          (['rising', 'mixed', 'equal'] as const)[roll(3)]!,
        )
        for (const [i, id] of ids.entries()) await put(ctx, 'communication', id, reminders[i]!)
        const before = await allOf(ctx)
        /** Whose reminders each message has, its own first. */
        const has = range(4).map((i) => (reminders[i] ? [i] : []))
        const gone = new Map<number, string>()
        const steps: string[] = []
        const restoreOne = async (i: number) => {
          steps.push(`restore ${i}`)
          const res = await back(ctx, gone.get(i)!)
          if (res.statusCode !== 200) wrong.add('status', `${walk}: ${steps.join(', ')}`)
          gone.delete(i)
          for (const j of range(4)) if (j !== i) has[j] = has[j]!.filter((k) => k !== i)
          has[i] = [...(reminders[i] ? [i] : []), ...has[i]!.filter((k) => k !== i)]
        }
        const check = async () => {
          const expected = range(4)
            .filter((i) => !gone.has(i) && has[i]!.length > 0)
            .map((i) => {
              const all = has[i]!.map((k) => reminders[k]!)
              const byDay = all.toSorted((a, b) => (a.onDay < b.onDay ? -1 : 1))
              const why = byDay.find((r) => r.why !== null)?.why ?? null
              return { id: ids[i]!, onDay: byDay[0]!.onDay, why }
            })
            .sort((a, b) => (a.id < b.id ? -1 : 1))
          const now = await shown(ctx)
          if (JSON.stringify(now) !== JSON.stringify(expected)) {
            wrong.add('a step', `${walk}: ${steps.join(', ')}`)
          }
        }
        for (const _ of range(9)) {
          const i = roll(4)
          if (gone.has(i)) await restoreOne(i)
          else {
            steps.push(`delete ${i}`)
            gone.set(i, await remove(ctx, `/communication/${ids[i]}`))
            const to = range(4).findLast((j) => !gone.has(j))
            if (to !== undefined) {
              has[to]!.push(...has[i]!)
              has[i] = []
            }
          }
          await check()
        }
        while (gone.size > 0) {
          await restoreOne([...gone.keys()][roll(gone.size)]!)
          await check()
        }
        if (!wrong.compare(before, await allOf(ctx), `${walk}: ${steps.join(', ')}`)) continue
        await cleanups.pop()!()
        ctx = await setup()
        ids = await thread(ctx, 4)
      }
      expect(wrong.all).toEqual({})
    },
    TIME,
  )
})

/** Three parts of a weekly series: from Dec 8, from Jan 5 and from Feb 2. */
async function parts(ctx: Harness): Promise<string[]> {
  const first = await createMeeting(ctx, {
    title: 'Review',
    startsLocal: '2026-12-08T09:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TU',
  })
  const ids: string[] = [first.meetingId]
  for (const [from, startsLocal] of [
    ['2027-01-05T09:00', '2027-01-05T10:00'],
    ['2027-02-02T10:00', '2027-02-02T11:00'],
  ]) {
    const next = await ok<{ meetingId: string }>(
      ctx,
      'POST',
      `/meetings/${ids.at(-1)}/successors`,
      {
        from,
        startsLocal,
      },
    )
    ids.push(next.meetingId)
  }
  await linked(ctx, 'meeting', ids)
  return ids
}

/** The deletes of a series: a part on its own, all of it, or its end from a date in a part on. */
const CUTS = {
  first: [0, ''],
  second: [1, ''],
  third: [2, ''],
  all: [0, '?parts=all'],
  // On the first date of a part all of the part goes.
  'end at the second': [1, '/occurrences?from=2027-01-05T10:00'],
  'end at the third': [2, '/occurrences?from=2027-02-02T11:00'],
  'end in the first, late': [0, '/occurrences?from=2026-12-29T09:00'],
  'end in the first, early': [0, '/occurrences?from=2026-12-15T09:00'],
  'end in the second': [1, '/occurrences?from=2027-01-19T10:00'],
  'end in the third, late': [2, '/occurrences?from=2027-02-23T11:00'],
  'end in the third, early': [2, '/occurrences?from=2027-02-09T11:00'],
} as const

describe('of a series', () => {
  it(
    'each part has its own again, also when its end was deleted two times',
    async () => {
      const names = Object.keys(CUTS) as (keyof typeof CUTS)[]
      const cases = [2, 3].flatMap((k) =>
        orders(names, k).flatMap((gone) =>
          (['rising', 'mixed'] as const).flatMap((days) =>
            orders(range(k)).map((restored) => ({ gone, days, restored })),
          ),
        ),
      )
      const wrong = new Wrong()
      let ran = 0
      let ctx = await setup()
      let ids = await parts(ctx)
      // The end two times and then all of it, as the pages do it: in each run.
      const ends = cases.filter(
        ({ gone, days }) =>
          days === 'rising' && gone.join() === 'end at the third,end at the second,all',
      )
      expect(ends).toHaveLength(6)
      for (const one of [...ends, ...some(cases, 250)]) {
        const reminders = remindersFor(3, 7, one.days)
        for (const [i, id] of ids.entries()) await put(ctx, 'meeting', id, reminders[i]!)
        const before = await allOf(ctx)
        const deletions: (string | null)[] = []
        for (const name of one.gone) {
          const [part, rest] = CUTS[name]
          const res = await send(ctx, 'DELETE', `/meetings/${ids[part]}${rest}`)
          // What is gone, or ended before that date, cannot be deleted again.
          deletions.push(res.statusCode === 200 ? res.json().undo.deletionId : null)
        }
        // One that is refused comes back after what it is waiting for.
        let left = one.restored.flatMap((i) => deletions[i] ?? [])
        for (let isMoving = true; isMoving && left.length > 0;) {
          const refused: string[] = []
          for (const id of left) {
            const res = await back(ctx, id)
            if (res.statusCode >= 500) wrong.add('status', `${res.body} ${JSON.stringify(one)}`)
            if (res.statusCode !== 200) refused.push(id)
          }
          isMoving = refused.length < left.length
          left = refused
        }
        if (left.length > 0) wrong.add('not back', JSON.stringify(one))
        ran += deletions.every((d) => d !== null) ? 1 : 0
        if (!wrong.compare(before, await allOf(ctx), JSON.stringify(one))) {
          const { rows } = await ctx.db.execute(sql`select rrule from meetings order by id`)
          if (rows.length === 3 && left.length === 0) {
            if (rows.every((r, i) => String(r.rrule).includes('UNTIL') === i < 2)) continue
            wrong.add('the end', JSON.stringify(one))
          }
        }
        await cleanups.pop()!()
        ctx = await setup()
        ids = await parts(ctx)
      }
      expect(ran).toBeGreaterThan(0)
      expect(wrong.all).toEqual({})
    },
    TIME,
  )
})

describe('for ever', () => {
  const REMINDERS = remindersFor(3, 7, 'rising')
  async function three() {
    const ctx = await setup()
    const ids = await thread(ctx, 3)
    for (const [i, id] of ids.entries()) await put(ctx, 'communication', id, REMINDERS[i]!)
    const gone = (i: number) => remove(ctx, `/communication/${ids[i]}`)
    const forEver = (deletion: string) => ok(ctx, 'DELETE', `/deletions/${deletion}`)
    return { ctx, ids, gone, forEver }
  }

  it('the last goes, and what it held for others comes back with them', async () => {
    const { ctx, ids, gone, forEver } = await three()
    const [first, second, third] = [await gone(0), await gone(1), await gone(2)]
    await forEver(third)
    for (const id of [second, first]) expect((await back(ctx, id)).statusCode).toBe(200)
    expect(await shown(ctx)).toEqual([0, 1].map((i) => ({ id: ids[i], ...REMINDERS[i] })))
    const { links, connections } = await allOf(ctx)
    expect(links.map((r) => r.owner_id)).toEqual(ids.slice(0, 2))
    expect(connections.map((r) => r.from_id)).toEqual(ids.slice(0, 2))
  })

  it('one goes, and what stays keeps what it had of it', async () => {
    const { ctx, ids, gone, forEver } = await three()
    const [first, second] = [await gone(0), await gone(1)]
    await forEver(first)
    await back(ctx, second)
    expect(await shown(ctx)).toEqual([
      { id: ids[1], ...REMINDERS[1] },
      // The sooner day was the first one's.
      { id: ids[2], ...REMINDERS[0] },
    ])
    expect((await allOf(ctx)).links.map((r) => r.owner_id)).toEqual([ids[2], ids[1], ids[2]])
  })

  it('leaves no words of it that were not shown', async () => {
    const { ctx, gone, forEver } = await three()
    // The later day gives way: its words are nowhere to be seen.
    await put(ctx, 'communication', (await shown(ctx))[0]!.id, {
      onDay: '2028-01-01',
      why: 'hidden',
    })
    const deletion = await gone(0)
    const kept = async () => JSON.stringify(await rowsFrom(ctx, 'select * from reminders'))
    expect(await kept()).toContain('hidden')
    await forEver(deletion)
    expect(await kept()).not.toContain('hidden')
  })

  it('and after its days are over, too', async () => {
    const { ctx, gone } = await three()
    await put(ctx, 'communication', (await shown(ctx))[0]!.id, {
      onDay: '2028-01-01',
      why: 'hidden',
    })
    await gone(0)
    await sweepDeletions(ctx.db, new Date('2027-01-02T09:00:00Z'))
    expect(JSON.stringify(await rowsFrom(ctx, 'select * from reminders'))).not.toContain('hidden')
  })
})

it('a reminder that was changed since is of the one it is on, also when set there again', async () => {
  const ctx = await setup()
  const ids = await thread(ctx, 2)
  await put(ctx, 'communication', ids[0]!, { onDay: '2027-01-05', why: 'keys' })
  const deletion = await remove(ctx, `/communication/${ids[0]}`)
  // As it is: nothing changed.
  await ok(ctx, 'PUT', `/reminders/communication/${ids[1]}`, { onDay: '2027-01-05', why: 'keys' })
  await back(ctx, deletion)
  expect(await shown(ctx)).toEqual([{ id: ids[0], onDay: '2027-01-05', why: 'keys' }])
  const again = await remove(ctx, `/communication/${ids[0]}`)
  await ok(ctx, 'PUT', `/reminders/communication/${ids[1]}`, { onDay: '2027-01-06', why: 'keys' })
  await back(ctx, again)
  expect(await shown(ctx)).toEqual([{ id: ids[1], onDay: '2027-01-06', why: 'keys' }])
})

it('messages of threads joined together, each with the same link and person, have them again', async () => {
  const ctx = await setup()
  const ids = await thread(ctx, 3)
  await ctx.db.execute(sql`update resources set url = 'https://example.com/plan'`)
  await ctx.db.execute(
    sql`update relations set to_id = (select min(to_id::text)::uuid from relations)`,
  )
  const before = await allOf(ctx)
  expect([before.links.length, before.connections.length]).toEqual([3, 3])
  const ends = ({ links, connections }: typeof before) => ({
    links,
    connections: connections.map(({ note: _, ...ends }) => ends),
  })
  const wrong = new Wrong()
  for (const n of [2, 3]) {
    for (const gone of orders(range(3), n)) {
      for (const restored of orders(range(n))) {
        const deletions: string[] = []
        for (const i of gone) deletions.push(await remove(ctx, `/communication/${ids[i]}`))
        for (const i of restored) await back(ctx, deletions[i]!)
        const how = JSON.stringify({ gone, restored })
        wrong.compare(ends(before), ends(await allOf(ctx)), how)
      }
    }
  }
  expect(wrong.all).toEqual({})
  // The one that stayed says why for both, and each time once.
  for (const { note } of (await allOf(ctx)).connections) {
    const reasons = String(note).split('; ')
    expect(new Set(reasons).size).toBe(reasons.length)
  }
})

/** What a version that does not know of parts does: it leaves them as they are. */
describe('changed by the version before, which leaves the parts', () => {
  const OLD: Record<string, [string, Reminder]> = {
    'another day': ["on_day = '2027-02-01'", { onDay: '2027-02-01', why: 'keys' }],
    'other words': ["why = 'rent'", { onDay: '2027-01-05', why: 'rent' }],
    'no words': ['why = null', { onDay: '2027-01-05', why: null }],
  }
  async function merged() {
    const ctx = await setup()
    const ids = await thread(ctx, 3)
    await put(ctx, 'communication', ids[0]!, { onDay: '2027-01-05', why: 'keys' })
    await put(ctx, 'communication', ids[2]!, { onDay: '2027-01-08', why: 'old words' })
    const deletion = await remove(ctx, `/communication/${ids[0]}`)
    expect(await shown(ctx)).toEqual([{ id: ids[2], onDay: '2027-01-05', why: 'keys' }])
    return { ctx, ids, deletion }
  }

  it.each(Object.entries(OLD))('%s: it stays as it is', async (_, [change, now]) => {
    const { ctx, ids, deletion } = await merged()
    await ctx.db.execute(sql.raw(`update reminders set ${change}`))
    // The one that has it goes and comes back too, and then the one whose it was.
    const last = await remove(ctx, `/communication/${ids[2]}`)
    expect(await shown(ctx)).toEqual([{ id: ids[1], ...now }])
    await back(ctx, deletion)
    await back(ctx, last)
    expect(await shown(ctx)).toEqual([{ id: ids[2], ...now }])
    expect(JSON.stringify(await rowsFrom(ctx, 'select * from reminders'))).not.toContain(
      'old words',
    )
  })

  it.each(Object.entries(OLD))(
    '%s: also when the first is back at once',
    async (_, [change, now]) => {
      const { ctx, ids, deletion } = await merged()
      await ctx.db.execute(sql.raw(`update reminders set ${change}`))
      await back(ctx, deletion)
      expect(await shown(ctx)).toEqual([{ id: ids[2], ...now }])
    },
  )

  it('moved to another message: it stays there', async () => {
    const { ctx, ids, deletion } = await merged()
    await ctx.db.execute(sql`
      with taken as (delete from reminders returning *)
      insert into reminders (workspace_id, object_type, object_id, on_day, why, created_at)
      select workspace_id, object_type, ${ids[1]}::uuid, on_day, why, created_at from taken`)
    await back(ctx, deletion)
    expect(await shown(ctx)).toEqual([{ id: ids[1], onDay: '2027-01-05', why: 'keys' }])
  })

  it('finished: nothing comes back', async () => {
    const { ctx, deletion } = await merged()
    await ctx.db.execute(sql`delete from reminders`)
    await back(ctx, deletion)
    expect(await shown(ctx)).toEqual([])
  })

  it('and so it is when a person changes or finishes it in this version', async () => {
    const { ctx, ids, deletion } = await merged()
    await ok(ctx, 'PUT', `/reminders/communication/${ids[2]}`, { onDay: '2027-02-01', why: 'rent' })
    await back(ctx, deletion)
    expect(await shown(ctx)).toEqual([{ id: ids[2], onDay: '2027-02-01', why: 'rent' }])
    const again = await merged()
    await ok(again.ctx, 'DELETE', `/reminders/communication/${again.ids[2]}`)
    await back(again.ctx, again.deletion)
    expect(await shown(again.ctx)).toEqual([])
  })
})
