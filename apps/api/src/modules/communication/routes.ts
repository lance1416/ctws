import {
  api,
  type AwaitingRow,
  type Channel,
  type CommunicationResponse,
  type CommunicationThreadId,
  type LastContact,
  NO_REPLY_AFTER_DAYS,
  type OrganisationInTouch,
  otherPartyOf,
  type ThreadResponse,
  type WorkspaceId,
} from '@ctws/contracts'
import { dayIn } from '@ctws/core'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Queryable } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { daysUpTo } from '../../platform/zone'
import { actorOf, currentUser } from '../../shell/auth'
import {
  type Exchange,
  lastAbout,
  standingOf,
  touchSides,
  type LinkRegistry,
} from '../../shell/links'
import { partyNamer, type Namer } from './names'
import {
  type CommunicationRow,
  getCommunication,
  pendingWith,
  listAwaiting,
  listBetween,
  messagesOf,
  organisationsInTouch,
  threadFacts,
  threadSummaries,
} from './queries'
import {
  createCommunication,
  deleteCommunication,
  renameThread,
  replyTo,
  updateCommunication,
} from './service'
import { addressPerson, assignAddress, suggestThread, threadChoices } from './suggestions'
import { listThreadIds, peopleOf, summaryOf, threadRow, threadTitles, waitingOn } from './threads'
import { threadParties } from './parties'

function response(r: CommunicationRow, name: Namer): CommunicationResponse {
  return {
    id: r.id,
    threadId: r.threadId,
    direction: r.direction,
    channel: r.channel,
    occurredAt: r.occurredAt.toISOString(),
    parties: name(r.parties),
    meAs: r.meAs,
    subject: r.subject,
    body: r.body,
    projectId: r.projectId,
    projectName: r.projectName,
    attachments: r.attachments,
    turn: r.said.turn,
    awaitingReply: r.said.turn === 'them',
    followUpOn: r.said.on,
    answeredAt: r.answeredAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

type Pending = {
  followUpOn: string | null
  unansweredDays: number | null
  myTurn: { channel: Channel; on: string | null } | null
  meeting?: Extract<LastContact['next'], { kind: 'meeting' }> | undefined
}

/** What comes next with an organisation (`nextStep`). */
function nextWith(t: Pending, today: string): LastContact['next'] {
  const mine = t.myTurn
  const [soonest] = [t.followUpOn, mine?.on ?? null].filter((d) => d !== null).sort()
  if (t.meeting && (soonest === undefined || t.meeting.on < soonest)) return t.meeting
  if (mine && mine.on !== null && mine.on === soonest) return { kind: 'your-turn', ...mine }
  if (t.followUpOn !== null) {
    return { kind: 'follow-up', on: t.followUpOn, late: t.followUpOn < today }
  }
  if (mine) return { kind: 'your-turn', ...mine }
  if (t.unansweredDays !== null && t.unansweredDays >= NO_REPLY_AFTER_DAYS) {
    return { kind: 'no-reply', days: t.unansweredDays }
  }
  return { kind: 'nothing' }
}

/** The last exchange as the answer has it. */
function contactOf({ kind, at, of }: Exchange): LastContact['lastContact'] {
  return of.type === 'communication'
    ? ({ kind, occurredAt: at, communicationId: of.id } as LastContact['lastContact'])
    : { kind: 'meeting', occurredAt: at, meetingId: of.id, recurrenceId: of.recurrenceId }
}

/** More names than one search of a person's account can find. */
const MOST_NAMED = 10_000

export const communicationRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  const namer = (q: Queryable, workspaceId: WorkspaceId, rows: readonly CommunicationRow[]) =>
    partyNamer(registry, q, workspaceId, rows)
  const one = async (req: FastifyRequest, row: CommunicationRow) =>
    response(row, await namer(app.db, currentUser(req).workspaceId, [row]))
  /** What "now" means to the account asking. */
  const at = (req: FastifyRequest) => ({ now: app.clock(), timezone: currentUser(req).timezone })

  /** Messages, each with what a row says of its thread. */
  async function withThreads(workspaceId: WorkspaceId, rows: readonly CommunicationRow[]) {
    const ids = rows.map((r) => r.threadId)
    const threads = await threadFacts(app.db, workspaceId, ids)
    const titles = await threadTitles(app.db, workspaceId, ids)
    const name = await namer(app.db, workspaceId, rows)
    return rows.map((r) => {
      const facts = threads.get(r.threadId)!
      const message = response(r, name)
      return {
        row: r,
        message: {
          ...message,
          threadTitle: titles.get(r.threadId) ?? facts.firstSubject,
          messageCount: facts.count,
          otherParty: otherPartyOf(r.direction, message.parties),
        },
      }
    })
  }

  /** The messages that say whose turn it is, with how each stands against today. */
  async function awaitingRows(req: FastifyRequest, by?: string): Promise<AwaitingRow[]> {
    const { workspaceId } = currentUser(req)
    const rows = await listAwaiting(app.db, workspaceId, by)
    const { now, timezone } = at(req)
    return (await withThreads(workspaceId, rows)).map(({ row, message }) => ({
      ...message,
      turn: row.said.turn === 'me' ? ('me' as const) : ('them' as const),
      ...waitingOn(row, now, timezone),
    }))
  }

  async function thread(req: FastifyRequest, id: CommunicationThreadId): Promise<ThreadResponse> {
    const { workspaceId } = currentUser(req)
    const messages = (await messagesOf(app.db, workspaceId, [id])).get(id)
    if (!messages) throw new NotFound('Thread')
    const titles = await threadTitles(app.db, workspaceId, [id])
    const name = await namer(app.db, workspaceId, messages)
    return {
      thread: threadRow(summaryOf(messages), titles.get(id) ?? null, { ...at(req), name }),
      startedAt: messages[0]!.occurredAt.toISOString(),
      people: peopleOf(messages, name),
      messages: messages.map((m) => response(m, name)),
    }
  }

  /** The people and organisations a search finds, each by its own kind's search. */
  async function namedBy(q: Queryable, workspaceId: WorkspaceId, text: string | undefined) {
    const found = async (type: 'person' | 'organisation') =>
      text
        ? (await registry.of(type).rows(q, workspaceId, { text, limit: MOST_NAMED })).map(
            (t) => t.id,
          )
        : []
    return { person: await found('person'), organisation: await found('organisation') }
  }

  serve(app, [
    on(api.communication.threads, async (req) => {
      const { workspaceId } = currentUser(req)
      const { with: party, awaiting, months, limit, cursor, ...filter } = req.query
      const listed = await listThreadIds(
        app.db,
        workspaceId,
        {
          ...filter,
          with: party,
          awaiting: awaiting !== undefined,
          months: months !== undefined,
        },
        await namedBy(app.db, workspaceId, filter.q),
        currentUser(req).timezone,
        { limit, cursor },
      )
      const summaries = await threadSummaries(app.db, workspaceId, listed.rows, party)
      const titles = await threadTitles(app.db, workspaceId, listed.rows)
      const lasts = summaries.map((t) => t.last)
      const say = { ...at(req), name: await namer(app.db, workspaceId, lasts) }
      return {
        threads: summaries.map((t) => threadRow(t, titles.get(t.last.threadId) ?? null, say)),
        total: listed.total,
        all: listed.all,
        counts: listed.counts,
        months: listed.months,
        page: listed.page,
      }
    }),

    on(api.communication.thread, (req) => thread(req, req.params.id)),

    on(api.communication.renameThread, async (req) => {
      await renameThread(app.db, actorOf(req), req.params.id, req.body.title)
      return thread(req, req.params.id)
    }),

    on(api.communication.parties, async (req) => ({
      parties: await threadParties(registry, app.db, currentUser(req).workspaceId, req.query.q),
    })),

    on(api.communication.suggestThread, async (req) => ({
      thread: await suggestThread(
        registry,
        app.db,
        currentUser(req).workspaceId,
        req.query,
        at(req),
      ),
    })),

    on(api.communication.threadChoices, (req) =>
      threadChoices(registry, app.db, currentUser(req).workspaceId, req.query, at(req)),
    ),

    on(api.communication.addressPerson, async (req) => ({
      person: await addressPerson(
        registry,
        app.db,
        currentUser(req).workspaceId,
        req.query.address,
      ),
    })),

    on(api.communication.assignAddress, async (req) => ({
      messages: await assignAddress(
        registry,
        app.db,
        actorOf(req),
        req.body.address,
        req.body.personId,
      ),
    })),

    on(api.communication.awaiting, async (req) => ({ awaiting: await awaitingRows(req) })),

    on(api.communication.day, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      const { day } = req.query
      const window = daysUpTo(day, day, timezone, app.clock())
      const rows = await listBetween(app.db, workspaceId, window)
      return { messages: (await withThreads(workspaceId, rows)).map((m) => m.message) }
    }),

    on(api.communication.followUps, async (req) => ({
      awaiting: await awaitingRows(
        req,
        req.query.to ?? dayIn(app.clock(), currentUser(req).timezone),
      ),
    })),

    on(api.communication.overview, async (req) => {
      const user = currentUser(req)
      const today = dayIn(app.clock(), user.timezone)
      const touched = await organisationsInTouch(
        app.db,
        user.workspaceId,
        user.timezone,
        app.clock(),
      )
      // Every one touched is named: one gone would otherwise take a row from those that are not.
      const ids = touched.map((t) => t.organisationId)
      const orgs = new Map(
        ids.length === 0
          ? []
          : (
              await registry
                .of('organisation')
                .rows(app.db, user.workspaceId, { ids, limit: ids.length })
            ).map((o) => [o.id, o.title]),
      )
      // Only organisations that can still be seen count.
      const seen = touched.filter((t) => orgs.has(t.organisationId))
      const stands = await standingOf(
        registry,
        app.db,
        user.workspaceId,
        seen.map((t) => t.organisationId),
      )
      const inTouch: OrganisationInTouch[] = seen.map((t) => ({
        organisationId: t.organisationId as OrganisationInTouch['organisationId'],
        organisationName: orgs.get(t.organisationId)!,
        standing: stands.get(t.organisationId)?.[0] ?? null,
        peopleCount: t.peopleCount,
        lastContact: {
          communicationId: t.lastId as OrganisationInTouch['lastContact']['communicationId'],
          direction: t.lastDirection,
          occurredAt: t.lastAt,
          subject: t.lastSubject,
        },
        next: nextWith(t, today),
      }))
      return { inTouch, inTouchTotal: seen.length }
    }),

    on(api.communication.lastContacts, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      const now = app.clock()
      const every = await registry
        .of('organisation')
        .rows(app.db, workspaceId, { text: '', limit: MOST_NAMED })
      const ids = every.map((o) => o.id)
      const whom = { type: 'organisation', timezone } as const
      const [last, pending, coming] = await Promise.all([
        lastAbout(registry, app.db, workspaceId, ids, now, whom),
        pendingWith(app.db, workspaceId, timezone, now),
        registry.of('meeting').comingWith?.(app.db, workspaceId, ids, now, whom),
      ])
      const waiting = new Map(pending.map((p) => [p.organisationId, p]))
      const today = dayIn(now, timezone)
      const { recent } = touchSides(now, timezone)
      const meetingWith = (id: string): Pending['meeting'] => {
        const m = coming?.get(id)
        return (
          m && {
            kind: 'meeting',
            ...m,
            startsAt: m.startsAt.toISOString(),
            on: dayIn(m.startsAt, timezone),
          }
        )
      }
      const nextOf = (id: string) => ({
        organisationId: id as LastContact['organisationId'],
        next: nextWith(
          {
            ...(waiting.get(id) ?? { followUpOn: null, unansweredDays: null, myTurn: null }),
            meeting: meetingWith(id),
          },
          today,
        ),
      })
      return {
        contacts: [...last].map(([id, exchange]) => ({
          ...nextOf(id),
          lastContact: contactOf(exchange),
          recent: recent(exchange.at),
        })),
        coming: [...(coming?.keys() ?? [])].filter((id) => !last.has(id)).map(nextOf),
      }
    }),

    on(api.communication.get, async (req) =>
      one(req, await getCommunication(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(api.communication.create, async (req) => {
      const { timezone } = currentUser(req)
      return one(req, await createCommunication(registry, app.db, actorOf(req), timezone, req.body))
    }),

    on(api.communication.update, async (req) => {
      const { timezone } = currentUser(req)
      return one(
        req,
        await updateCommunication(
          registry,
          app.db,
          actorOf(req),
          timezone,
          req.params.id,
          req.body,
        ),
      )
    }),

    on(api.communication.reply, async (req) => {
      const { timezone } = currentUser(req)
      return one(
        req,
        await replyTo(registry, app.db, actorOf(req), timezone, req.params.id, req.body),
      )
    }),

    on(api.communication.remove, async (req) => {
      await deleteCommunication(registry, app.db, actorOf(req), req.params.id)
    }),
  ])
}
