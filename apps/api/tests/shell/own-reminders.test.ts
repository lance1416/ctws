import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { partsOf } from '../../src/modules/meetings/parts'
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

/** The sample in `of` parts, a test for each: together they run every case of it. */
const inParts = (of: number) => range(of).map((i) => [i + 1, of] as const)
const partOf = <T>(sample: readonly T[], part: number, of: number) =>
  sample.filter((_, i) => i % of === part - 1)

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

/** What a person can do between the deletes and the restores, to what one that stays shows. */
const ACTS = ['nothing', 'link', 'connection', 'reminder'] as const

/**
 * Does it to the first there is. Answers with what must be there in the end, and with what puts it
 * back for the next: a web link by its own restore, which is a part of what is tried.
 */
async function act(
  ctx: Harness,
  what: (typeof ACTS)[number],
  before: Awaited<ReturnType<typeof allOf>>,
) {
  const nothing = { expected: before, restoreLink: null, again: async () => {} }
  if (what === 'link') {
    const [row] = await rowsFrom(ctx, 'select id, owner_id from resources order by id limit 1')
    if (!row) return nothing
    // Where it was deleted: its own thing takes it back only while it is there.
    const links = before.links.map((l) => (l.id === row.id ? { ...l, owner_id: row.owner_id } : l))
    return {
      expected: { ...before, links },
      restoreLink: await remove(ctx, `/resources/${row.id}`),
      again: async () => {
        const own = before.links.find((l) => l.id === row.id)!.owner_id
        await ctx.db.execute(sql`update resources set owner_id = ${own} where id = ${row.id}`)
      },
    }
  }
  if (what === 'connection') {
    const [row] = await rowsFrom(ctx, 'select id from relations order by id limit 1')
    if (!row) return nothing
    const [saved] = await rowsFrom(ctx, `select * from relations where id = '${row.id}'`)
    await ok(ctx, 'DELETE', `/relations/${row.id}`)
    return {
      ...nothing,
      expected: { ...before, connections: before.connections.filter((c) => c.id !== row.id) },
      again: async () => {
        // On its own thing again, which it may not have been when it was removed.
        const was = before.connections.find((c) => c.id === row.id)!
        const row_ = JSON.stringify({ ...saved, from_id: was.from_id, to_id: was.to_id })
        await ctx.db.execute(
          sql`insert into relations select * from jsonb_populate_record(null::relations, ${row_}::jsonb)`,
        )
      },
    }
  }
  if (what === 'reminder') {
    const [row] = await rowsFrom(
      ctx,
      `select object_type as type, object_id as id, on_day::text as "onDay", why,
         coalesce(parts, '[]') as parts
       from reminders order by object_id limit 1`,
    )
    if (!row) return nothing
    await ok(ctx, 'DELETE', `/reminders/${row.type}/${row.id}`)
    // Finished, it is so for all that could be seen of it.
    const parts = row.parts as { object_id: string; on_day: string; why: string | null }[]
    const seen = parts.filter((p) => !isHidden({ onDay: p.on_day, why: p.why }, row as Reminder))
    const of = [row.id, ...seen.map((p) => p.object_id)]
    const reminders = before.reminders.filter((one) => !of.includes(one.object_id))
    return { ...nothing, expected: { ...before, reminders } }
  }
  return nothing
}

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
  it.each(
    (
      [
        [2, 4, 6],
        [3, 48, 4],
        [4, 400, 5],
      ] as const
    ).flatMap(([n, every, parts]) => inParts(parts).map((part) => [n, ...part, every] as const)),
  )(
    '%i messages have their own again, part %i of %i',
    async (n, part, of, every) => {
      const cases = range(2 ** n).flatMap((subset) =>
        (Object.keys(DAYS) as (keyof typeof DAYS)[]).flatMap((days) =>
          [n - 1, n].flatMap((k) =>
            orders(range(n), k).flatMap((gone) =>
              orders(range(k)).flatMap((restored) =>
                // Of four the mixes below have them.
                ACTS.slice(0, n === 4 ? 1 : undefined).map((between) => ({
                  subset,
                  days,
                  gone,
                  restored,
                  between,
                })),
              ),
            ),
          ),
        ),
      )
      const wrong = new Wrong()
      let ctx = await setup()
      let ids = await thread(ctx, n)
      for (const one of partOf(some(cases, every), part, of)) {
        const reminders = remindersFor(n, one.subset, one.days)
        for (const [i, id] of ids.entries()) await put(ctx, 'communication', id, reminders[i]!)
        const before = await allOf(ctx)
        const deletions: string[] = []
        for (const i of one.gone) deletions.push(await remove(ctx, `/communication/${ids[i]}`))
        const { expected, restoreLink, again } = await act(ctx, one.between, before)
        for (const deletion of [...one.restored.map((i) => deletions[i]!), restoreLink]) {
          if (!deletion) continue
          const res = await back(ctx, deletion)
          if (res.statusCode !== 200)
            wrong.add('status', `${res.statusCode} ${JSON.stringify(one)}`)
        }
        const isWrong = wrong.compare(expected, await allOf(ctx), JSON.stringify(one))
        await again()
        if (!isWrong) continue
        await cleanups.pop()!()
        ctx = await setup()
        ids = await thread(ctx, n)
      }
      expect(wrong.all).toEqual({})
    },
    TIME,
  )
})

type Value = Reminder & { of: number }

/** Its words are not what shows, or its day where it has no words. */
const isHidden = (one: Reminder, shows: Reminder) =>
  one.why === null ? one.onDay !== shows.onDay : one.why !== shows.why

const KINDS = {
  communication: { at: '/communication', make: thread },
  meeting: { at: '/meetings', make: parts },
} as const
const STARTS = ['', '2027-01-05T10:00', '2027-02-02T11:00']

/**
 * A thread of some messages or a series of three parts, beside a model of who has what: the reminder, web link
 * and connection of each are on it, or on the one they were given to.
 */
async function modelled(
  ctx: Harness,
  type: Kind,
  n: number,
  reminders: (Reminder | null)[],
  onWrong: (at: string, steps: string) => void,
) {
  const kind = KINDS[type]
  const ids = await kind.make(ctx, n)
  const all = range(ids.length)
  for (const [i, id] of ids.entries()) await put(ctx, type, id, reminders[i]!)
  const mine = `in (${ids.map((id) => `'${id}'`).join()})`
  const idsBy = async (table: string, column: string) => {
    const rows = await rowsFrom(
      ctx,
      `select id, ${column} as on from ${table} where ${column} ${mine}`,
    )
    return ids.map((id) => String(rows.find((r) => r.on === id)!.id))
  }
  const links = await idsBy('resources', 'owner_id')
  const connections = await idsBy('relations', 'from_id')

  /** Whose each is, and on which it is. Null: it is no more. */
  const things = () => all.map((i): { of: number; on: number } | null => ({ of: i, on: i }))
  const link = things()
  const connection = things()
  /** The reminders that each has, its own first and the others as they were given. */
  const has = all.map((i): Value[] => (reminders[i] ? [{ ...reminders[i], of: i }] : []))
  const gone = new Map<number, string>()
  const forEver = new Set<number>()
  const linkGone = new Map<number, string>()
  const steps: string[] = []
  const wrong = (at: string) => onWrong(at, steps.join(', '))

  const together = (values: readonly Value[], of: number): Value => {
    const byDay = values.toSorted((a, b) => (a.onDay === b.onDay ? 0 : a.onDay < b.onDay ? -1 : 1))
    return { of, onDay: byDay[0]!.onDay, why: byDay.find((v) => v.why !== null)?.why ?? null }
  }

  const check = async () => {
    const say = (rows: string[]) => rows.sort().join(' ')
    const placed = (which: typeof link, rowIds: string[], isGone = (_: number) => false) =>
      say(
        which.flatMap((w, i) =>
          w && !gone.has(w.on) && !isGone(i) ? [`${rowIds[i]}@${ids[w.on]}`] : [],
        ),
      )
    const expected = {
      link: placed(link, links, (i) => linkGone.has(i)),
      connection: placed(connection, connections),
      reminder: say(
        all.flatMap((m) => {
          if (gone.has(m) || has[m]!.length === 0) return []
          const { onDay, why } = together(has[m]!, m)
          return [`${ids[m]}:${onDay}:${why}`]
        }),
      ),
    }
    const rows = async (query: string) => say((await rowsFrom(ctx, query)).map((r) => String(r.v)))
    const now = {
      link: await rows(`select id || '@' || owner_id as v from resources where owner_id ${mine}`),
      connection: await rows(
        `select id || '@' || from_id as v from relations where from_id ${mine}`,
      ),
      reminder: await rows(
        `select object_id || ':' || on_day || ':' || coalesce(why, 'null') as v
         from reminders where object_id ${mine}`,
      ),
    }
    for (const what of ['link', 'connection', 'reminder'] as const) {
      if (now[what] !== expected[what]) wrong(what)
    }
  }

  const step = async (say: string, does: () => Promise<void>) => {
    steps.push(say)
    await does()
    await check()
  }
  /** What moves with its thing: all but a link that a person deleted, which stays where it was. */
  const moving = () => [
    ...connection.flatMap((w) => w ?? []),
    ...link.flatMap((w, i) => (w && !linkGone.has(i) ? w : [])),
  ]
  const deletedLinks = () => link.flatMap((w, i) => (w && linkGone.has(i) ? w : []))

  return {
    all,
    gone,
    forEver,
    linkGone,

    delete: (i: number) =>
      step(`delete ${i}`, async () => {
        // A part whose neighbour is gone can be a series of its own for as long.
        const { workspaceId } = await ok(ctx, 'GET', '/auth/me')
        const together = type === 'meeting' ? await partsOf(ctx.db, workspaceId, ids[i]!) : ids
        // The last part there is goes by the end of the series, as the page does it.
        const isEnd = type === 'meeting' && i > 0 && all.every((j) => j <= i || gone.has(j))
        const end = isEnd ? `/occurrences?from=${STARTS[i]}` : ''
        gone.set(i, await remove(ctx, `${kind.at}/${ids[i]}${end}`))
        const to = all.findLast((j) => !gone.has(j) && (together as string[]).includes(ids[j]!))
        if (to === undefined) return
        has[to]!.push(...has[i]!)
        has[i] = []
        for (const w of moving()) if (w.on === i) w.on = to
      }),

    restore: (i: number) =>
      step(`restore ${i}`, async () => {
        const res = await back(ctx, gone.get(i)!)
        if (res.statusCode !== 200) wrong(`status ${res.statusCode}`)
        gone.delete(i)
        for (const m of all) {
          if (m === i) continue
          has[i]!.unshift(...has[m]!.filter((v) => v.of === i))
          has[m] = has[m]!.filter((v) => v.of !== i)
        }
        for (const w of moving()) if (w.of === i) w.on = i
        // One deleted since comes back where it was deleted, and is of that then.
        for (const w of deletedLinks()) if (w.of === i) w.of = w.on
      }),

    /** By a click, or 30 days later. */
    forget: (i: number, how: 'click' | 'purge') =>
      step(`${how} ${i} for ever`, async () => {
        const deletion = gone.get(i)!
        if (how === 'click') await ok(ctx, 'DELETE', `/deletions/${deletion}`)
        else {
          await ctx.db.execute(
            sql`update deletions set until = '2026-11-30T00:00:00Z' where id = ${deletion}`,
          )
          await sweepDeletions(ctx.db, new Date('2026-12-01T09:00:00Z'))
        }
        forEver.add(i)
        // What it had of others goes back to those, and its own is no more.
        for (const v of has[i]!) if (v.of !== i) has[v.of]!.push(v)
        has[i] = []
        for (const which of [link, connection]) {
          for (const [k, w] of which.entries()) {
            if (w?.on === i) {
              if (w.of !== i && !(which === link && linkGone.has(k))) w.on = w.of
              else which[k] = null
            } else if (w?.of === i) w.of = w.on
          }
        }
        // What others have of it is theirs: one that shows it goes on as it is, and one that is
        // deleted keeps it where it has none of its own.
        for (const m of all) {
          const its = has[m]!.filter((v) => v.of === i)
          if (its.length === 0) continue
          const own = has[m]!.filter((v) => v.of === m)
          const rest = has[m]!.filter((v) => v.of !== i && v.of !== m)
          const kept = gone.has(m) && own.length > 0 ? own[0]! : together([...own, ...its], m)
          has[m] = [kept, ...rest]
        }
      }),

    restoreLink: (i: number) =>
      step(`restore link ${i}`, async () => {
        const res = await back(ctx, linkGone.get(i)!)
        const its = link[i]
        const isThere = !!its && !gone.has(its.on)
        if (res.statusCode !== (isThere ? 200 : 409)) wrong(`link status ${res.statusCode}`)
        if (isThere) linkGone.delete(i)
      }),
    deleteLink: async (i: number) => {
      const its = link[i]
      if (!its || gone.has(its.on)) return
      await step(`delete link ${i}`, async () => {
        linkGone.set(i, await remove(ctx, `/resources/${links[i]}`))
      })
    },
    removeConnection: async (i: number) => {
      const its = connection[i]
      if (!its || gone.has(its.on)) return
      await step(`remove connection ${i}`, async () => {
        await ok(ctx, 'DELETE', `/relations/${connections[i]}`)
        connection[i] = null
      })
    },
    /** Done, or set to another day. */
    change: async (m: number, to: Reminder | null) => {
      if (gone.has(m) || has[m]!.length === 0) return
      await step(`${to ? 'change' : 'finish'} on ${m}`, async () => {
        const url = `/reminders/${type}/${ids[m]}`
        await (to ? ok(ctx, 'PUT', url, to) : ok(ctx, 'DELETE', url))
        const shows = together(has[m]!, m)
        if (to && to.onDay === shows.onDay && to.why === shows.why) return
        // Of those of others, one that nobody could see is not what was changed.
        for (const v of has[m]!) if (v.of !== m && isHidden(v, shows)) has[v.of]!.push(v)
        has[m] = to ? [{ ...to, of: m }] : []
      })
    },
  }
}

/** One harness for many, each with things of its own. */
function harnesses() {
  let ctx: Harness | undefined
  let used = 0
  return async () => {
    if (used++ % 50 === 0) {
      await cleanups.pop()?.()
      ctx = await setup()
    }
    return ctx!
  }
}

type Step = readonly ['delete' | 'restore' | 'click' | 'purge', number]

/** One of the deleted goes for ever, at each place in each order. */
const FOR_EVER = [2, 3].flatMap((k) =>
  orders(range(3), k).flatMap((gone) =>
    gone.flatMap((victim) =>
      orders(gone.filter((i) => i !== victim)).flatMap((restored) => {
        const steps: Step[] = [
          ...gone.map((i): Step => ['delete', i]),
          ...restored.map((i): Step => ['restore', i]),
        ]
        const from = gone.indexOf(victim) + 1
        return range(steps.length - from + 1).flatMap((later) =>
          (['click', 'purge'] as const).flatMap((how) =>
            range(8).flatMap((subset) =>
              (['rising', 'mixed'] as const).map((days) => ({
                subset,
                days,
                steps: steps.toSpliced(from + later, 0, [how, victim]),
              })),
            ),
          ),
        )
      }),
    ),
  ),
)

describe.each(['communication', 'meeting'] as const)('of each %s', (type) => {
  it.each(inParts(4))(
    'nothing of the others is lost or changed when one goes for ever, part %i of %i',
    async (part, of) => {
      const wrong = new Wrong()
      const next = harnesses()
      for (const one of partOf(some(FOR_EVER, 80), part, of)) {
        const reminders = remindersFor(4, one.subset, one.days)
        const m = await modelled(await next(), type, 3, reminders, (at, steps) =>
          wrong.add(at, `${one.subset} ${one.days}: ${steps}`),
        )
        for (const [does, i] of one.steps) {
          await (does === 'delete' || does === 'restore' ? m[does](i) : m.forget(i, does))
        }
      }
      expect(wrong.all).toEqual({})
    },
    TIME,
  )

  it(
    'all is where it must be, at every step of any mix of what a person can do',
    async () => {
      const wrong = new Wrong()
      const roll = dice(10 + PART)
      const next = harnesses()
      for (const walk of range(ALL ? Math.ceil(2000 / PARTS) : 16)) {
        const days = (['rising', 'mixed', 'equal'] as const)[roll(3)]!
        const m = await modelled(
          await next(),
          type,
          4,
          remindersFor(4, roll(16), days),
          (at, steps) => wrong.add(at, `${walk}: ${steps}`),
        )
        const does = [
          async (i: number) => {
            if (m.forEver.has(i)) return
            await (m.gone.has(i) ? m.restore(i) : m.delete(i))
          },
          (i: number) => (m.linkGone.has(i) ? m.restoreLink(i) : m.deleteLink(i)),
          m.removeConnection,
          (i: number) =>
            m.change(i, roll(2) ? null : { onDay: `2027-03-0${1 + roll(9)}`, why: 'changed' }),
          async (i: number) => {
            if (m.gone.has(i) && !m.forEver.has(i)) await m.forget(i, roll(2) ? 'click' : 'purge')
          },
        ]
        for (const _ of range(12)) {
          // Mostly deletes and restores, or there is soon nothing left to give.
          await does[[0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 3, 3, 4][roll(14)]!]!(roll(m.all.length))
        }
        const left = () => [...m.gone.keys()].filter((i) => !m.forEver.has(i))
        while (left().length > 0) await m.restore(left()[roll(left().length)]!)
        for (const i of [...m.linkGone.keys()]) await m.restoreLink(i)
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
            orders(range(k)).flatMap((restored) =>
              ACTS.map((between) => ({ gone, days, restored, between })),
            ),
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
      expect(ends).toHaveLength(24)
      for (const one of [...ends, ...some(cases, 1000)]) {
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
        const { expected, restoreLink, again } = await act(ctx, one.between, before)
        // One that is refused comes back after what it is waiting for.
        let left = [...one.restored.map((i) => deletions[i]), restoreLink].flatMap((d) => d ?? [])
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
        const isWrong = wrong.compare(expected, await allOf(ctx), JSON.stringify(one))
        await again()
        if (!isWrong) {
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

describe.each([
  ['message', 'communication', (ctx: Harness) => thread(ctx, 3)],
  ['part of a series', 'meeting', parts],
] as const)('the web link of a deleted %s, deleted by itself since', (_, type, make) => {
  /** The first is deleted and then its web link, which the third has. */
  async function deleted() {
    const ctx = await setup()
    const ids = await make(ctx)
    const at = type === 'communication' ? '/communication' : '/meetings'
    const gone = (i: number) => remove(ctx, `${at}/${ids[i]}`)
    const [link] = await rowsFrom(ctx, `select id from resources where owner_id = '${ids[0]}'`)
    const first = await gone(0)
    const itself = await remove(ctx, `/resources/${link!.id}`)
    const owner = async () =>
      (await rowsFrom(ctx, `select owner_id from resources where id = '${link!.id}'`))[0]?.owner_id
    return { ctx, ids, first, itself, gone, owner }
  }

  it('stays deleted when its own is back, and then comes back where it was deleted', async () => {
    const { ctx, ids, first, itself, owner } = await deleted()
    expect((await back(ctx, first)).statusCode).toBe(200)
    expect(await owner()).toBeUndefined()
    expect((await back(ctx, itself)).statusCode).toBe(200)
    expect(await owner()).toBe(ids[2])
  })

  it('goes back to its own when that is back after it', async () => {
    const { ctx, ids, first, itself, owner } = await deleted()
    expect((await back(ctx, itself)).statusCode).toBe(200)
    expect(await owner()).toBe(ids[2])
    expect((await back(ctx, first)).statusCode).toBe(200)
    expect(await owner()).toBe(ids[0])
  })

  it('says so when the one it was deleted on is gone for ever', async () => {
    const { ctx, itself, gone } = await deleted()
    await ok(ctx, 'DELETE', `/deletions/${await gone(2)}`)
    const res = await back(ctx, itself)
    expect([res.statusCode, res.json().type]).toEqual([409, 'urn:ctws:problem:restore-owner-gone'])
  })
})

describe.each([
  ['message', 'communication', (ctx: Harness) => thread(ctx, 2)],
  ['part of a series', 'meeting', parts],
] as const)('a reminder of a deleted %s, behind a sooner one', (_, type, make) => {
  const SOONER = { onDay: '2027-01-03', why: 'keys' }
  const LATER = { onDay: '2027-01-30', why: 'rent' }
  async function hidden(own: Reminder, lent: Reminder) {
    const ctx = await setup()
    const ids = await make(ctx)
    const [stays, goes] = type === 'meeting' ? [ids[1]!, ids[2]!] : [ids[1]!, ids[0]!]
    await put(ctx, type, stays, own)
    await put(ctx, type, goes, lent)
    const at =
      type === 'meeting'
        ? `/meetings/${goes}${CUTS['end at the third'][1]}`
        : `/communication/${goes}`
    const deletion = await remove(ctx, at)
    return { ctx, stays, goes, deletion, url: `/reminders/${type}/${stays}` }
  }

  it('is back with it when the sooner one is done, and shows nowhere before', async () => {
    const { ctx, goes, deletion, url } = await hidden(SOONER, LATER)
    await ok(ctx, 'DELETE', url)
    expect(await shown(ctx)).toEqual([])
    await ok(ctx, 'POST', `/deletions/${deletion}/restore`)
    expect(await shown(ctx)).toEqual([{ id: goes, ...LATER }])
  })

  it('is back with it when the sooner one was given another day', async () => {
    const { ctx, stays, goes, deletion, url } = await hidden(SOONER, LATER)
    const changed = { onDay: '2027-02-14', why: 'keys' }
    await ok(ctx, 'PUT', url, changed)
    expect(await shown(ctx)).toEqual([{ id: stays, ...changed }])
    await ok(ctx, 'POST', `/deletions/${deletion}/restore`)
    expect(await shown(ctx)).toEqual(
      expect.arrayContaining([
        { id: stays, ...changed },
        { id: goes, ...LATER },
      ]),
    )
  })

  const DAY = SOONER.onDay
  const CHANGES: Record<string, [Reminder | null, boolean]> = {
    'another day': [{ onDay: '2027-02-14', why: 'send the contract' }, false],
    'other words': [{ onDay: DAY, why: 'signed' }, false],
    done: [null, false],
    'done, and that undone': [null, true],
  }
  it.each(
    Object.entries(CHANGES).flatMap(([name, [to, isUndone]]) =>
      [
        ['send the contract', 'ask for the invoice'],
        ['ask for the invoice', 'send the contract'],
      ].map(([own, lent]) => ({ name, to, isUndone, own: own!, lent: lent! })),
    ),
  )('is back with it when both are of one day: $name, "$own"', async (one) => {
    const [own, lent] = [
      { onDay: DAY, why: one.own },
      { onDay: DAY, why: one.lent },
    ]
    const { ctx, stays, goes, deletion, url } = await hidden(own, lent)
    const before = (await ok(ctx, 'GET', url)).reminder
    expect(before).toMatchObject(own)
    await (one.to ? ok(ctx, 'PUT', url, one.to) : ok(ctx, 'DELETE', url))
    if (one.isUndone) {
      const { onDay, why, createdAt } = before
      await ok(ctx, 'POST', `${url}/restore`, { onDay, why, createdAt })
    }
    await ok(ctx, 'POST', `/deletions/${deletion}/restore`)
    const now = one.isUndone ? own : one.to
    const left = [{ id: goes, ...lent }, ...(now ? [{ id: stays, ...now }] : [])]
    expect(await shown(ctx)).toHaveLength(left.length)
    expect(await shown(ctx)).toEqual(expect.arrayContaining(left))
  })

  it.each([
    ['its day', { onDay: SOONER.onDay, why: null }, { onDay: LATER.onDay, why: 'rent' }],
    ['its words', { onDay: LATER.onDay, why: 'rent' }, { onDay: SOONER.onDay, why: null }],
    ['its day, which is all it has,', { onDay: SOONER.onDay, why: null }, SOONER],
    ['the same', SOONER, SOONER],
  ])('is done too where %s showed', async (_, lent, own) => {
    const { ctx, deletion, url } = await hidden(own, lent)
    await ok(ctx, 'DELETE', url)
    await ok(ctx, 'POST', `/deletions/${deletion}/restore`)
    expect(await shown(ctx)).toEqual([])
  })
})
