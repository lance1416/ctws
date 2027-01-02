import { z } from 'zod'
import { calendarDate, instant } from './common'
import { PARTY_ROLES } from './communication'
import { communicationThreadId, objectId, projectId, relationId } from './id'
import { linkCandidate } from './link'
import { localTime } from './meeting'
import { objectType } from './object'
import { LIST_PAGE, listSearch, listTotals, pageInfo, pageQuery } from './page'
import { personRoleInput } from './person'
import { projectResponse } from './project'
import { relationNote } from './relation'

/**
 * A connection is one other thing and every reason it is there: a field or a membership, a link
 * made by hand, a mention in a text, or a third thing between the two. It reads the same from both
 * ends, and a thing is listed once however many reasons it has.
 */

/** The fields that connect two things, named by what the row's thing is to the one asked about. */
const CONNECTION_FIELDS = [
  /** A project and a task, a meeting, a reading or a message in it. */
  'project',
  /** The task above, a task below. */
  'parent',
  'subtask',
  /** A task to be done first; a task that waits for this one. */
  'waiting-on',
  'waited-on-by',
  'attending',
  /** A person and a project they are in. */
  'member',
  'works-at',
  'recommended',
  /** On a message: From, To, Cc, Bcc, or no role. */
  'party',
  'note-on',
] as const
const connectionField = z.enum(CONNECTION_FIELDS)
export type ConnectionField = z.infer<typeof connectionField>

const named = z.object({ type: objectType, id: objectId, title: z.string() })
const partyRole = z.enum(PARTY_ROLES).nullable()

const reason = z.discriminatedUnion('how', [
  z.object({
    how: z.literal('field'),
    field: connectionField,
    /** The page of the thing asked about shows this as a value or a list of its own. */
    ownField: z.boolean(),
    /** For `works-at`, the job; several jobs at one organisation are several reasons. */
    jobTitle: z.string().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
    /** The job has ended: they worked there before. */
    past: z.boolean(),
    /** For `party`. */
    partyRole,
  }),
  z.object({ how: z.literal('linked'), relationId, note: z.string().nullable() }),
  z.object({
    how: z.literal('mentioned'),
    relationId,
    /** The text is the asked-about thing's own; otherwise it is the row's. */
    outgoing: z.boolean(),
    excerpt: z.string(),
  }),
  z.object({
    how: z.literal('through'),
    /** The task between a project and an organisation, or the person who works there. */
    via: named,
    /** Where that person stood on the message. */
    partyRole,
    /** They worked there at the time of the meeting or the message, and do not any more. */
    past: z.boolean(),
  }),
])
export type ConnectionReason = z.infer<typeof reason>

const every = {
  /** Strongest first: field, linked, mentioned, through. */
  reasons: z.array(reason).min(1),
  /** Disconnect takes something away. False where all there is comes from a text or a third thing, or from a field that is changed on its own page (a task's project, a message's From). */
  canDisconnect: z.boolean(),
}

const inProject = { projectId: projectId.nullable(), projectName: z.string().nullable() }

const [task, reading, person, meeting, project, organisation, communication, note] =
  linkCandidate.options

/** How many of the open tasks under one come with it. */
export const OPEN_BELOW_SHOWN = 3

const connection = z.discriminatedUnion('type', [
  task.extend({
    ...every,
    stage: z.string().nullable(),
    /** The tasks at the ends of its tree that are done, of those that count; null for a leaf. */
    progress: z
      .object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
      .nullable(),
    /** The open tasks at the ends of its tree: how many, and the first of them, soonest due first. */
    openBelow: z.object({
      total: z.number().int().nonnegative(),
      items: z.array(task.pick({ id: true, title: true, status: true, dueAt: true })),
    }),
  }),
  reading.extend(every),
  person.extend({
    ...every,
    /** What they are where they work now (`org`). */
    jobTitle: z.string().nullable(),
  }),
  /** A series is one row: at its next date not yet over, else its last. */
  meeting.extend({
    ...every,
    ...inProject,
    at: instant,
    recurrenceId: localTime,
    upcoming: z.boolean(),
    /** How many of its dates were held before that one, in every part of it. */
    earlier: z.number().int().nonnegative(),
    durationMinutes: z.number().int().positive(),
    location: z.string().nullable(),
    rrule: z.string().nullable(),
    attendees: z.array(z.object({ id: objectId, name: z.string() })),
  }),
  project.extend({
    ...every,
    color: projectResponse.shape.color,
    initials: z.string(),
    archived: z.boolean(),
    isInbox: z.boolean(),
    /** Asked from an organisation, the stage of the task between them. */
    stage: z.string().nullable(),
  }),
  organisation.extend({
    ...every,
    /** Asked from a project, the stage of the task between them. */
    stage: z.string().nullable(),
  }),
  communication.extend({
    ...every,
    ...inProject,
    threadId: communicationThreadId,
    /** From, or the first To; `more` are the others on it. Null when none is left. */
    party: z.object({ name: z.string(), more: z.number().int().nonnegative() }).nullable(),
    /** Everyone it is from when received, or went to when sent; one with only an address has no id. */
    parties: z.array(
      z.object({
        id: objectId.nullable(),
        name: z.string(),
        /** Said of who it is from: a received email may name nobody as that. */
        from: z.literal(true).optional(),
      }),
    ),
    /** The thread ends with this message, and it is my turn: said so, or it came in lately. */
    yourTurn: z.boolean(),
    /** The thread ends with this message, which says whose turn it is. */
    awaiting: z
      .object({
        turn: z.enum(['them', 'me']),
        followUpOn: calendarDate.nullable(),
        /** Negative when the day has passed. */
        daysToFollowUp: z.number().int().nullable(),
      })
      .nullable(),
  }),
  note.extend({ ...every, updatedAt: instant }),
])
export type Connection = z.infer<typeof connection>

/** How many of each kind the first read gives, where there are more than one over. */
export const CONNECTIONS_SHOWN = 5

const asked = {
  type: objectType,
  id: objectId,
  /**
   * `without` leaves out what the thing's own page already shows as a value (a meeting's project,
   * where a person works), unless it is also linked or mentioned. Totals follow.
   */
  own: z.literal('without').optional(),
}

/**
 * Everything connected to one thing: each kind's total and first few. With `kind`, that kind
 * alone, a page at a time, and `q` searches it by name, by why and by role; `limit` counts only
 * then.
 */
export const connectionsQuery = z
  .object({
    ...asked,
    kind: objectType.optional(),
    q: listSearch,
    ...pageQuery(LIST_PAGE),
  })
  .strict()
  .refine((q) => q.kind !== undefined || (q.q === undefined && q.cursor === undefined), {
    message: 'a search or a next page is of one kind',
    path: ['kind'],
  })

export type ConnectionsQuery = z.infer<typeof connectionsQuery>

export const connectionsResponse = z.object({
  /** Every thing connected, whatever the kind asked for or the search. */
  total: z.number().int().nonnegative(),
  /** In page order. A kind with none is left out; one a search does not find has `total` 0. */
  groups: z.array(
    z.object({
      type: objectType,
      ...listTotals,
      /** How many of `total` come last because all that joins them by a field is over. */
      past: z.number().int().nonnegative(),
      items: z.array(connection),
    }),
  ),
  /** With `kind`. */
  page: pageInfo.nullable(),
})
export type ConnectionsResponse = z.infer<typeof connectionsResponse>

const end = z.object({ type: objectType, id: objectId }).strict()
const pairOf = { from: end, to: end }
const twoThings = {
  message: 'a thing cannot be connected to itself',
  path: ['to'],
}
const differ = (r: { from: z.infer<typeof end>; to: z.infer<typeof end> }) =>
  !(r.from.type === r.to.type && r.from.id === r.to.id)

/** How two things stand, for the Connect window: asked before anything is written. */
export const connectionPairQuery = z
  .object({ type: objectType, id: objectId, withType: objectType, withId: objectId })
  .strict()

const pair = z.object({
  /** Empty when they are not connected. */
  reasons: z.array(reason),
  canDisconnect: z.boolean(),
  /**
   * The field Connect can use for these two kinds; null when there is only a link. `here`: it
   * already says so. `taken`: it holds `holds`, and takes another only with `move`.
   */
  field: z
    .object({
      field: connectionField,
      state: z.enum(['free', 'here', 'taken']),
      holds: named.nullable(),
    })
    .nullable(),
})
export const connectionPairResponse = pair
export type ConnectionPairResponse = z.infer<typeof connectionPairResponse>

/**
 * Connects two things. Left to itself (`as` left out) it uses the field where these kinds have one
 * and it is free, and a link otherwise; two things connected already are left as they are. `why`
 * is a line on a link, which is made for it beside a field, and replaces the line there was.
 */
export const connectBody = z
  .object({
    ...pairOf,
    as: z.enum(['field', 'link']).optional(),
    /** With `as: 'field'`, takes the place of what the field holds. */
    move: z.boolean().optional(),
    why: relationNote.nullish(),
    /** What a person is at the organisation they start to work at by this. */
    jobTitle: personRoleInput.shape.title,
  })
  .strict()
  .refine(differ, twoThings)
  .refine((b) => !b.move || b.as === 'field', {
    message: 'only a field moves',
    path: ['move'],
  })
export type ConnectBody = z.infer<typeof connectBody>

export const disconnectBody = z.object(pairOf).strict().refine(differ, twoThings)

const jobs = z.array(
  z.object({ at: z.number().int().nonnegative(), role: personRoleInput }).strict(),
)

/** In a team, the line of why as the change left it: written over by somebody since, it stays. */
const lineLeft = z.object({ note: relationNote.nullable() }).strict().optional()

/**
 * One write that takes another back. The client keeps them and sends them as they came; each is
 * checked as any write is, and one already done changes nothing.
 */
const undoStep = z.discriminatedUnion('do', [
  z
    .object({
      do: z.literal('link'),
      relationId,
      ...pairOf,
      note: relationNote.nullable(),
      createdAt: instant,
    })
    .strict(),
  z.object({ do: z.literal('unlink'), relationId, ifStill: lineLeft }).strict(),
  z
    .object({
      do: z.literal('why'),
      relationId,
      note: relationNote.nullable(),
      ifStill: lineLeft,
    })
    .strict(),
  z
    .object({
      do: z.literal('put'),
      field: connectionField,
      /** Whose field it is, and what goes in it. */
      holder: end,
      value: end,
      /** What a field of one value holds now: changed since, the undo is refused. */
      over: objectId.nullable(),
      /** The jobs a person had there, each at its place among theirs. */
      jobs: jobs.optional(),
      /** The occurrence a note on a meeting was about. */
      occurrenceId: localTime.nullish(),
    })
    .strict(),
  z.object({ do: z.literal('take'), field: connectionField, holder: end, value: end }).strict(),
])
export type UndoStep = z.infer<typeof undoStep>

/** In the order to do them; none when nothing was written. */
const undo = z.array(undoStep).max(200)

export const connectResponse = pair.extend({
  /** The name of the one connected to. */
  title: z.string(),
  /** They were connected, by a field or a link, before this. */
  already: z.boolean(),
  undo,
})
export type ConnectResponse = z.infer<typeof connectResponse>

/** `reasons` are what still connects them: a mention, or a third thing. */
export const disconnectResponse = pair.extend({ undo })
export type DisconnectResponse = z.infer<typeof disconnectResponse>

export const undoConnectionBody = z.object({ steps: undo.min(1) }).strict()
