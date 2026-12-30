import { z } from 'zod'
import {
  askedDay,
  calendarDate,
  documentText,
  instant,
  nameText,
  patchOf,
  titleText,
  viewQuery,
} from './common'
import {
  communicationId,
  communicationThreadId,
  fileId,
  meetingId,
  objectId,
  organisationId,
  personId,
  projectId,
} from './id'
import { localTime } from './meeting'
import { type Channel, CHANNELS } from './channel'
import { projectStanding } from './organisation'
import { LIST_PAGE, pageInfo, pageQuery, listSearch, listTotals, monthCounts } from './page'

/**
 * A communication: one message logged by hand, sent or received, by some channel, with one or
 * more people, organisations or addresses, about something. Every one belongs to a thread. A
 * thread waits when its last message is a sent one that asked to wait.
 */
export const DIRECTIONS = ['sent', 'received'] as const
export type Direction = (typeof DIRECTIONS)[number]

/** Where a party stood on an email. Other channels, and a related organisation, have none. */
export const PARTY_ROLES = ['from', 'to', 'cc', 'bcc'] as const
export type PartyRole = (typeof PARTY_ROLES)[number]

/** Where I stood on a received email. Left out, it reads as To. */
export const ME_AS = ['to', 'cc', 'bcc'] as const
export type MeAs = (typeof ME_AS)[number]

export const MAX_PARTIES = 20

/**
 * Whose turn the last message of a thread makes it, as said by hand: theirs (I wait for them), mine
 * (I answer or call back), or nobody's. Not said, a message received is mine for a while.
 */
export const TURNS = ['them', 'me', 'nobody'] as const
export type Turn = (typeof TURNS)[number]
const turn = z.enum(TURNS)
/** The turns that have a day. */
const owed = z.enum(['them', 'me'])

/** How many days after sending a follow-up falls when none is given. */
export const FOLLOW_UP_DAYS = 5
/** And how many after a message received its answer is due, or after a call the one back. */
export const ANSWER_DAYS = 2
export const CALL_BACK_DAYS = 7

/** Whether they spoke: a call or a meeting goes both ways, whoever began it. */
export const spoken = (channel: Channel): boolean => channel === 'call' || channel === 'in_person'

/** Whether a message can say this turn: they answer what I sent, I answer what I received. */
export const turnFits = (
  said: Turn | null,
  message: { direction: Direction; channel: Channel },
): boolean =>
  said === null ||
  said === 'nobody' ||
  spoken(message.channel) ||
  (said === 'them') === (message.direction === 'sent')

/** Sent this long ago with no reply and no follow-up set: "No reply, N days". */
export const NO_REPLY_AFTER_DAYS = 7

/** How long a message received stays "Your turn": this many calendar days after its own. */
export const YOUR_TURN_DAYS = 14

export const emailAddress = z
  .string()
  .trim()
  .max(320)
  // As a person's email channel is checked, so an address can become one. No comma: lists use it.
  .regex(/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/, 'expected an email address')

const role = z.enum(PARTY_ROLES).nullable()

/**
 * Who a message was with. A person or an organisation in CTWS by id, or an address that is not.
 * `role` left out is none. A person may carry the address that was used.
 */
const party = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('person'),
      id: objectId,
      role: role.optional(),
      address: emailAddress.nullish(),
    })
    .strict(),
  z.object({ type: z.literal('organisation'), id: objectId, role: role.optional() }).strict(),
  z
    .object({
      type: z.literal('address'),
      address: emailAddress,
      label: nameText.nullish(),
      role: role.optional(),
    })
    .strict(),
])
export type Party = z.infer<typeof party>

const parties = z.array(party).min(1).max(MAX_PARTIES)

/** What two parties are the same one by: a person's or organisation's id, or the address. */
export const partyKey = (p: {
  type: string
  id?: string | undefined
  address?: string | null | undefined
}): string => (p.type === 'address' ? `address:${p.address!.toLowerCase()}` : `${p.type}:${p.id}`)

type Stood = { type: Party['type']; role?: PartyRole | null | undefined }

/**
 * An organisation that came along with a person ("related") is not one the message was to or
 * from: it has no role, and a person is on the same message.
 */
const related = (p: Stood, all: readonly Stood[]): boolean =>
  p.type === 'organisation' && !p.role && all.some((other) => other.type === 'person')

/**
 * What is wrong with these parties for a message of this direction and channel, or null. An email
 * sent has a To; an email received has one From and no Bcc; nothing else has roles.
 */
export function partyProblem(message: {
  direction: Direction
  channel: Channel
  parties: readonly Stood[]
  meAs?: MeAs | null | undefined
}): { path: 'parties' | 'meAs'; message: string } | null {
  const { direction, channel, meAs } = message
  const roles = message.parties.flatMap((p) => (p.role ? [p.role] : []))
  if (meAs && (channel !== 'email' || direction !== 'received'))
    return { path: 'meAs', message: 'only a received email says where you were on it' }
  if (channel !== 'email')
    return roles.length > 0 ? { path: 'parties', message: 'only an email has roles' } : null
  if (direction === 'sent') {
    if (roles.includes('from')) return { path: 'parties', message: 'a sent email is from you' }
    return roles.includes('to')
      ? null
      : { path: 'parties', message: 'a sent email needs someone in To' }
  }
  if (roles.includes('bcc'))
    return { path: 'parties', message: 'a received email shows no Bcc but your own' }
  return roles.filter((r) => r === 'from').length === 1
    ? null
    : { path: 'parties', message: 'a received email needs one From' }
}

/**
 * The parties a reply starts from. The direction of the message answered says who swaps: an
 * answer to what I sent is from its first To; an answer to what I received goes back to its From
 * and To. Cc stays, Bcc is not carried.
 */
export function replyParties<P extends Stood>(
  from: { direction: Direction; parties: readonly P[] },
  to: { direction: Direction; channel: Channel },
): (P & { role: PartyRole | null })[] {
  const kept = from.parties.filter((p) => p.role !== 'bcc')
  const as = (p: P, next: PartyRole | null) => ({ ...p, role: next })
  if (to.channel !== 'email') return kept.map((p) => as(p, null))
  const people = kept.filter((p) => !related(p, kept))
  const first = (list: readonly P[]) => list.find((p) => p.type === 'person') ?? list[0]
  if (to.direction === 'received') {
    const sender =
      (from.direction === 'received'
        ? people.find((p) => p.role === 'from')
        : first(people.filter((p) => p.role === 'to'))) ?? first(people)
    return kept.map((p) => {
      if (p === sender) return as(p, 'from')
      if (related(p, kept)) return as(p, null)
      return as(p, p.role === 'cc' ? 'cc' : 'to')
    })
  }
  const anyTo = people.some((p) => p.role !== 'cc')
  return kept.map((p) => {
    if (related(p, kept)) return as(p, null)
    return as(p, p.role === 'cc' && (anyTo || p !== people[0]) ? 'cc' : 'to')
  })
}

/**
 * Who a row is "with": the first To of what I sent, the From of what I received, else the first
 * party. `more` counts the others a row folds into "+N"; `moreCc` is for "+N cc", when every
 * other one of a sent email is in Cc. Bcc and related organisations are never counted.
 */
export function otherPartyOf<P extends Stood>(
  direction: Direction,
  all: readonly P[],
): { party: P | null; more: number; moreCc: number } {
  const counted = all.filter((p) => p.role !== 'bcc' && !related(p, all))
  if (direction === 'received') {
    const party = counted.find((p) => p.role === 'from') ?? counted[0] ?? null
    return { party, more: Math.max(counted.length - 1, 0), moreCc: 0 }
  }
  const direct = counted.filter((p) => p.role !== 'cc')
  const party = direct[0] ?? counted[0] ?? null
  const more = Math.max(direct.length - 1, 0)
  const moreCc = more === 0 ? counted.filter((p) => p.role === 'cc' && p !== party).length : 0
  return { party, more, moreCc }
}

/**
 * Everyone on the side a row names: who a received message is from, who a sent one went to. Those
 * of a call have no role, and are all named; those in Cc only when there is no one else.
 */
export function partiesNamed<P extends Stood>(direction: Direction, all: readonly P[]): P[] {
  const counted = all.filter((p) => p.role !== 'bcc' && !related(p, all))
  const from = direction === 'received' ? counted.filter((p) => p.role === 'from') : []
  if (from.length > 0) return from
  const direct = counted.filter((p) => p.role !== 'cc')
  return direct.length > 0 ? direct : counted
}

const attachment = z
  .url()
  .max(2000)
  .refine((u) => /^https?:\/\//i.test(u), { message: 'expected an http(s) url' })

export const communicationParams = z.object({ id: communicationId }).strict()
export const threadParams = z.object({ id: communicationThreadId }).strict()

const communicationFields = {
  direction: z.enum(DIRECTIONS),
  channel: z.enum(CHANNELS),
  /** When it happened; the server's now when left out of a create. */
  occurredAt: instant,
  parties,
  meAs: z.enum(ME_AS).nullable(),
  subject: titleText.nullable(),
  body: documentText.nullable(),
  projectId: projectId.nullable(),
  attachments: z.array(attachment).max(20),
  turn: turn.nullable(),
  /** `turn: 'them'`, from a page that knows no other. */
  awaitingReply: z.boolean(),
  /** The day of the turn: to follow up, to answer by or to call back. */
  followUpOn: calendarDate.nullable(),
}

export const createCommunicationBody = z
  .object({
    /** Named by the page: a create sent again with it makes no other. */
    id: communicationId,
    ...communicationFields,
    /** The thread to record into; left out, the message starts its own. */
    threadId: communicationThreadId,
  })
  .partial()
  .required({ direction: true, channel: true, parties: true })
  .strict()
  .refine((b) => b.direction === 'sent' || !b.awaitingReply, {
    message: 'only a sent message waits for a reply',
    path: ['awaitingReply'],
  })
  .refine((b) => turnFits(b.turn ?? null, b), {
    message: 'it cannot be that one’s turn after this message',
    path: ['turn'],
  })
  .superRefine((b, ctx) => {
    const problem = partyProblem(b)
    if (problem) ctx.addIssue({ code: 'custom', message: problem.message, path: [problem.path] })
  })
export type CreateCommunicationBody = z.infer<typeof createCommunicationBody>

/**
 * A change to one message. `threadId` moves it into that thread; null moves it out into a thread
 * of its own. A change of direction, channel or parties must leave the roles right, or 422.
 */
export const updateCommunicationBody = patchOf({
  ...communicationFields,
  threadId: communicationThreadId.nullable(),
})
export type UpdateCommunicationBody = z.infer<typeof updateCommunicationBody>

/**
 * A reply: the next message in the same thread. Everything left out comes from the one answered:
 * the other direction, the same channel, subject and project, and `replyParties`.
 */
export const replyBody = z
  .object({ id: communicationId, ...communicationFields })
  .partial()
  .strict()
export type ReplyBody = z.infer<typeof replyBody>

/** Deleted since: the name is the one it had, and it has no page. */
const deleted = z.literal(true).optional()

/** A party as it is shown: named by its module. */
export const namedParty = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('person'),
    id: objectId,
    name: z.string(),
    role,
    /** The address used, when one was recorded. */
    address: z.string().nullable(),
    initials: z.string(),
    avatarId: fileId.nullable(),
    /** Where they work now. */
    org: z.string().nullable(),
    deleted,
  }),
  z.object({ type: z.literal('organisation'), id: objectId, name: z.string(), role, deleted }),
  z.object({
    type: z.literal('address'),
    address: z.string(),
    label: z.string().nullable(),
    /** The label, or the address. */
    name: z.string(),
    role,
  }),
])
export type NamedParty = z.infer<typeof namedParty>

const otherParty = z.object({
  /** Null when no one is on it any more. */
  party: namedParty.nullable(),
  more: z.number().int().nonnegative(),
  moreCc: z.number().int().nonnegative(),
})

export const communicationResponse = z.object({
  id: communicationId,
  threadId: communicationThreadId,
  direction: z.enum(DIRECTIONS),
  channel: z.enum(CHANNELS),
  occurredAt: instant,
  /** In the order they were recorded. */
  parties: z.array(namedParty),
  meAs: z.enum(ME_AS).nullable(),
  subject: z.string().nullable(),
  body: z.string().nullable(),
  projectId: projectId.nullable(),
  projectName: z.string().nullable(),
  attachments: z.array(z.string()),
  /** What was said, only while this is the last of its thread; `followUpOn` too. */
  turn: turn.nullable(),
  /** `turn` is 'them'. */
  awaitingReply: z.boolean(),
  followUpOn: calendarDate.nullable(),
  /** For a sent one, when something first came back in its thread. */
  answeredAt: instant.nullable(),
  createdAt: instant,
  updatedAt: instant,
})
export type CommunicationResponse = z.infer<typeof communicationResponse>

const waiting = {
  /** Days since it was sent, on the account's calendar. */
  waitingDays: z.number().int().nonnegative(),
  /** Negative when the follow-up day has passed, zero on the day. */
  daysToFollowUp: z.number().int().nullable(),
}

/** The last message of a thread that waits, with how it stands against today. */
const awaitingRow = communicationResponse.extend({
  turn: owed,
  ...waiting,
  threadTitle: z.string().nullable(),
  messageCount: z.number().int().positive(),
  otherParty,
})
export type AwaitingRow = z.infer<typeof awaitingRow>

export const awaitingResponse = z.object({ awaiting: z.array(awaitingRow) })

/** The messages of one day of the account's, for the wrap-up of a day. */
export const dayMessagesQuery = viewQuery('day', { day: askedDay })

/** Each message of the day with its thread, newest first. */
export const dayMessagesResponse = z.object({
  messages: z.array(
    communicationResponse.extend({
      threadTitle: z.string().nullable(),
      otherParty,
    }),
  ),
})
export type DayMessagesResponse = z.infer<typeof dayMessagesResponse>

/** Both turns that have a day, by `to`: today when left out, for Today; later for a calendar. */
export const followUpsQuery = viewQuery('followups', { to: askedDay.optional() })

/** One thread as a row: what its last message says, and how it stands. */
const threadRow = z.object({
  id: communicationThreadId,
  /** The name given, or the first message's subject; null when there is neither. */
  title: z.string().nullable(),
  /** The name given, if one was. */
  customTitle: z.string().nullable(),
  /** The first message's channel, for the words of a thread with no title ("Call with Lena"). */
  titleChannel: z.enum(CHANNELS),
  /** The last message's. */
  lastMessageId: communicationId,
  lastAt: instant,
  direction: z.enum(DIRECTIONS),
  channel: z.enum(CHANNELS),
  projectId: projectId.nullable(),
  projectName: z.string().nullable(),
  otherParty,
  messageCount: z.number().int().positive(),
  /** Set while the last message says whose turn it is, theirs or mine. */
  awaiting: z
    .object({
      turn: owed,
      messageId: communicationId,
      followUpOn: calendarDate.nullable(),
      ...waiting,
    })
    .nullable(),
  /**
   * My turn: said so, or nothing was said and the last message came in at most `YOUR_TURN_DAYS` ago.
   */
  yourTurn: z.boolean(),
  /**
   * With a `with` filter, where that party stood the last time they were on the thread, and
   * whether they were never anything but Bcc. Null without the filter.
   */
  partyRole: z.object({ role, bccOnly: z.boolean() }).nullable(),
})
export type ThreadRow = z.infer<typeof threadRow>

/** A party named in a query: `person:<id>`, `organisation:<id>` or `address:<address>`. */
export type PartyRef =
  { type: 'person' | 'organisation'; id: string } | { type: 'address'; address: string }

const partyRef = z.string().transform((value, ctx): PartyRef => {
  const at = value.indexOf(':')
  const type = value.slice(0, at)
  const rest = value.slice(at + 1)
  if (type === 'person' || type === 'organisation') {
    const id = objectId.safeParse(rest)
    if (id.success) return { type, id: id.data }
  } else if (type === 'address') {
    const address = emailAddress.safeParse(rest)
    if (address.success) return { type, address: address.data }
  }
  ctx.addIssue({
    code: 'custom',
    message: 'expected person:<id>, organisation:<id> or address:<a>',
  })
  return z.NEVER
})

/**
 * The threads, newest last message first. The filters are read together, and a thread shows when
 * any one of its messages meets all of them. `awaiting=true` keeps those that wait, soonest
 * follow-up first, all of them in one page.
 */
export const threadListQuery = z
  .object({
    with: partyRef.optional(),
    /** The role of the `with` party. */
    as: z.enum(PARTY_ROLES).optional(),
    channel: z.enum(CHANNELS).optional(),
    direction: z.enum(DIRECTIONS).optional(),
    projectId: projectId.optional(),
    /** Days on the account's calendar, both ends included. */
    from: calendarDate.optional(),
    to: askedDay.optional(),
    awaiting: z.literal('true').optional(),
    /** In a thread's name, a subject, or the name or address of someone on it. */
    q: listSearch,
    /**
     * `newest` (the default) and `oldest` by the last message; `followup` by the day to follow
     * up, the earliest first, those with none after. `awaiting` with no `sort` is by follow-up
     * day, every one in one page.
     */
    sort: z.enum(['newest', 'oldest', 'followup']).optional(),
    /**
     * Also how many threads each month has, for its head; the Communication page asks. Without
     * it `months` is empty, as it is under `followup`: counting them reads every thread.
     */
    months: z.literal('true').optional(),
    ...pageQuery(LIST_PAGE),
  })
  .strict()
  .refine((q) => q.as === undefined || q.with !== undefined, {
    message: 'a role is one party’s: give `with`',
    path: ['as'],
  })
export type ThreadListQuery = z.input<typeof threadListQuery>

export const threadsResponse = z.object({
  threads: z.array(threadRow),
  ...listTotals,
  /** Each filter's own number, the same whatever is asked. */
  counts: z.object({ awaiting: z.number().int().nonnegative() }),
  months: monthCounts,
  page: pageInfo,
})
export type ThreadsResponse = z.infer<typeof threadsResponse>

/** One thread whole: its messages oldest first, and everyone who has been on it. */
export const threadResponse = z.object({
  thread: threadRow,
  startedAt: instant,
  /** Each once, with the role they had most recently. */
  people: z.array(namedParty),
  messages: z.array(communicationResponse),
})
export type ThreadResponse = z.infer<typeof threadResponse>

/** A new name for a thread; null goes back to the first message's subject. */
export const renameThreadBody = z.object({ title: titleText.nullable() }).strict()

/** Who can be filtered by, for the "With" list, with how many threads each is in. */
export const threadPartiesQuery = z.object({ q: z.string().trim().max(200).optional() }).strict()

export const threadPartiesResponse = z.object({
  parties: z.array(z.object({ party: namedParty, threads: z.number().int().positive() })),
})
export type ThreadPartiesResponse = z.infer<typeof threadPartiesResponse>

/**
 * "Add to «…»?": the latest thread with one of these parties (`person:<id>,address:<a>`) whose
 * subject is this one, `Re:` and `Fwd:` aside.
 */
export const threadSuggestionQuery = z
  .object({
    subject: titleText,
    parties: z
      .string()
      .transform((list) => list.split(','))
      .pipe(z.array(partyRef).min(1).max(MAX_PARTIES)),
  })
  .strict()

export const threadSuggestionResponse = z.object({ thread: threadRow.nullable() })
export type ThreadSuggestionResponse = z.infer<typeof threadSuggestionResponse>

/** "Add to another thread": where one message could go. */
export const threadChoicesQuery = z
  .object({ messageId: communicationId, q: z.string().trim().max(200).optional() })
  .strict()

const threadChoice = z.object({ thread: threadRow, sameSubject: z.boolean() })

export const threadChoicesResponse = z.object({
  /** Threads with someone who is on the message: same subject first, then newest. */
  sameParty: z.array(threadChoice),
  others: z.array(threadChoice),
  /** How many more fit than are listed; null where there are some and nothing was searched. */
  more: z.number().int().nonnegative().nullable(),
})
export type ThreadChoicesResponse = z.infer<typeof threadChoicesResponse>

/** Whose address is this: the one person who has it among their email channels. */
export const addressPersonQuery = z.object({ address: emailAddress }).strict()

export const addressPersonResponse = z.object({
  person: z
    .object({
      id: personId,
      name: z.string(),
      initials: z.string(),
      avatarId: fileId.nullable(),
      org: z.string().nullable(),
    })
    .nullable(),
})
export type AddressPersonResponse = z.infer<typeof addressPersonResponse>

/**
 * Turns every record with this address into this person, and adds it to their email channels
 * when they do not have it. Refused, and nothing changed, when they have no room for one.
 */
export const assignAddressBody = z.object({ address: emailAddress, personId }).strict()

export const assignAddressResponse = z.object({ messages: z.number().int().nonnegative() })

/**
 * What comes next with an organisation, said as the overview's "Next" column: the soonest of a
 * day to follow up, a day to answer or call back by and a meeting; with none, a message that is mine
 * to answer, then a send left unanswered.
 */
const nextStep = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('meeting'),
    meetingId,
    recurrenceId: localTime,
    title: z.string(),
    startsAt: instant,
    /** The day it starts, on your calendar. */
    on: calendarDate,
  }),
  z.object({
    kind: z.literal('your-turn'),
    /** What it came by: a call is called back. */
    channel: z.enum(CHANNELS),
    /** The day to answer or call back by; null where none was said. */
    on: calendarDate.nullable(),
  }),
  z.object({ kind: z.literal('follow-up'), on: calendarDate, late: z.boolean() }),
  z.object({ kind: z.literal('no-reply'), days: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('nothing') }),
])

/** One organisation in touch lately: its last exchange and what is next. */
const organisationInTouch = z.object({
  organisationId,
  organisationName: z.string(),
  /** The project it stands furthest along in, and that node's stage. */
  standing: projectStanding.nullable(),
  /** People of that organisation the exchanges were with. */
  peopleCount: z.number().int().nonnegative(),
  lastContact: z.object({
    communicationId,
    direction: z.enum(DIRECTIONS),
    occurredAt: instant,
    subject: z.string().nullable(),
  }),
  next: nextStep,
})
export type OrganisationInTouch = z.infer<typeof organisationInTouch>

/**
 * The overview's "Organisations in touch": every one with an exchange in the last 30 days. The
 * page's thread blocks read `threadListQuery`.
 */
export const communicationOverviewResponse = z.object({
  inTouch: z.array(organisationInTouch),
  inTouchTotal: z.number().int().nonnegative(),
})
export type CommunicationOverviewResponse = z.infer<typeof communicationOverviewResponse>

/** An organisation's last exchange, however long ago, and what comes next with it. */
const lastContact = z.object({
  organisationId,
  /** A message either way, one in person, or a meeting that took place: as for a person. */
  lastContact: z.discriminatedUnion('kind', [
    z.object({ kind: z.enum([...DIRECTIONS, 'met']), occurredAt: instant, communicationId }),
    z.object({
      kind: z.literal('meeting'),
      occurredAt: instant,
      meetingId,
      recurrenceId: localTime,
    }),
  ]),
  /** Whether it was in the last `IN_TOUCH_DAYS`, on your calendar. */
  recent: z.boolean(),
  /** What comes next with it: the overview's "Next". */
  next: nextStep,
})
export type LastContact = z.infer<typeof lastContact>

/**
 * The last exchange with each organisation there was one with: a message or a meeting naming it,
 * or with someone who had a role there at the time, as its timeline counts them. Someone only in
 * Bcc was not in touch, and what is still to come is its `next`, not its last.
 */
export const lastContactsResponse = z.object({
  contacts: z.array(lastContact),
  /** Those there was no exchange with yet, and a meeting to come. */
  coming: z.array(lastContact.pick({ organisationId: true, next: true })),
})
export type LastContactsResponse = z.infer<typeof lastContactsResponse>

/** "In touch": an exchange within this many days. */
export const IN_TOUCH_DAYS = 30
