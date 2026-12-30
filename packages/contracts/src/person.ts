import { z } from 'zod'
import { circleId, fileId, objectId, organisationId, personId, projectId, roleId } from './id'
import { birthdayInput, birthdayResponse } from './birthday'
import {
  calendarDate,
  eventTimeZone,
  instant,
  nameText,
  noteText,
  patchOf,
  viewQuery,
  writtenFrom,
} from './common'
import { LIST_PAGE, pageInfo, pageQuery, listSearch, listTotals } from './page'

/**
 * A person, after vCard 4.0 (RFC 6350): a formatted name, an organisation, notes, and a
 * repeatable set of ways to reach them. A hometown and a city are place names, not addresses.
 */

/** vCard's `EMAIL`, `TEL` and `URL`. */
export const CHANNEL_KINDS = ['email', 'phone', 'url'] as const
export type ChannelKind = (typeof CHANNEL_KINDS)[number]

/**
 * What each kind of address must look like: loose enough for real numbers and addresses, strict
 * enough to refuse a placeholder. Each refusal names the rule that is missing.
 */
const CHANNEL_SHAPES: Record<ChannelKind, (v: string) => string | null> = {
  email: (v) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : 'an email address looks like name@example.com',
  // Stored as E.164, which has at most 15 digits including the country code (ITU-T E.164 6.2.1).
  phone: (v) => {
    if (!/^\+?[\d\s()-]+$/.test(v)) return 'a phone number is digits, spaces, dashes and brackets'
    if (!v.startsWith('+')) return 'start with the country code, like +86'
    const digits = (v.match(/\d/g) ?? []).length
    if (digits < 5) return 'that is too short for a phone number'
    if (digits > 15) return 'a phone number has at most 15 digits'
    return null
  },
  // The host needs a dot; the scheme may be left out. No `URL`: this package runs without DOM types.
  url: (v) => {
    const host = (v.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] ?? '').toLowerCase()
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)
      ? null
      : 'a link needs a host, like github.com/you'
  },
}

/** Why `value` is not an address of this kind, or null when it is one. */
export function channelProblem(kind: ChannelKind, value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === '') return 'an address cannot be empty'
  return CHANNEL_SHAPES[kind](trimmed)
}

/** One way to reach someone; `label` is vCard's `TYPE`, as free text. */
const channelFields = {
  kind: z.enum(CHANNEL_KINDS),
  value: z.string().trim().min(1).max(500),
  label: z.string().trim().min(1).max(60).nullish(),
}

/** An item of a person's lists keeps its id when it is written with it. */
export const personChannel = z
  .object({ id: objectId.optional(), ...channelFields })
  .strict()
  .superRefine((c, ctx) => {
    const problem = channelProblem(c.kind, c.value)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path: ['value'] })
  })

/** A channel read back: what was stored, which passed the checks above on the way in. */
const channelResponse = z.object({
  id: objectId,
  kind: z.enum(CHANNEL_KINDS),
  value: z.string(),
  label: z.string().nullish(),
})
export type PersonChannel = z.infer<typeof personChannel>

export const GENDERS = ['male', 'female', 'other'] as const
export type Gender = (typeof GENDERS)[number]
/** Where a person sits in your life. */
export const CIRCLES = ['family', 'friend', 'work'] as const
export type Circle = (typeof CIRCLES)[number]

const personName = nameText
const org = nameText
/** A job title: what someone is called at their organisation. */
const jobTitle = nameText
const note = noteText
const place = z.string().trim().min(1).max(120)
export const MAX_CHANNELS = 20
export const MAX_ALIASES = 10
export const MAX_ROLES = 50

/** Written as a whole list; the server replaces the set. */
const channels = z.array(personChannel).max(MAX_CHANNELS)

export const personParams = z.object({ id: personId }).strict()

/** A month, `YYYY-MM`: roles are known to the month. */
const month = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, 'expected a month like 2026-03')

/** One role on the way in. No `to` means the role is current. */
const roleFields = {
  organisationId,
  title: jobTitle.nullish(),
  from: month.nullish(),
  to: month.nullish(),
}

export const personRoleInput = z
  .object({ id: roleId.optional(), ...roleFields })
  .strict()
  .refine((r) => !r.from || !r.to || r.from <= r.to, {
    message: 'The end is before the start.',
    path: ['to'],
  })
export type PersonRoleInput = z.infer<typeof personRoleInput>

/** A person's roles, written as a whole list; the server replaces the set. */
export const putRolesBody = z.object({ roles: z.array(personRoleInput).max(MAX_ROLES) }).strict()

/** A role read back, with the organisation named. */
const personRoleResponse = z.object({
  id: roleId,
  organisationId,
  organisationName: z.string(),
  title: z.string().nullable(),
  from: month.nullable(),
  to: month.nullable(),
})

/** One other name, with an optional label of your own. */
const aliasFields = { name: nameText, label: z.string().trim().min(1).max(60).nullish() }
export const personAlias = z.object({ id: objectId.optional(), ...aliasFields }).strict()
const aliasResponse = z.object({ id: objectId, name: z.string(), label: z.string().nullable() })
export type PersonAlias = z.infer<typeof personAlias>

/**
 * How often to be in touch with someone: none, or every week up to every year. A person's own
 * overrides their circles'; their own `off` silences every circle's.
 */
export const TOUCH_EVERY = ['off', '1w', '2w', '1m', '3m', '6m', '1y'] as const
const touchEvery = z.enum(TOUCH_EVERY)
export type TouchEvery = z.infer<typeof touchEvery>

/**
 * What can be said about a person; null clears a field. The name comes as its three parts,
 * or as one string that the server splits the way the migration does; one or the other
 * is needed to add someone. `timeZone` null means "from the city they live in".
 */
const personFields = {
  name: personName,
  givenName: nameText,
  middleName: nameText.nullable(),
  familyName: nameText.nullable(),
  aliases: z.array(personAlias).max(MAX_ALIASES),
  circleIds: z.array(circleId).max(20),
  timeZone: eventTimeZone.nullable(),
  cityKey: z.string().max(240).nullable(),
  hometownKey: z.string().max(240).nullable(),
  org: org.nullable(),
  note: note.nullable(),
  projectIds: z.array(projectId).max(20),
  channels,
  birthday: birthdayInput.nullable(),
  gender: z.enum(GENDERS).nullable(),
  hometown: place.nullable(),
  city: place.nullable(),
  title: jobTitle.nullable(),
  circle: z.enum(CIRCLES).nullable(),
  /** Their own rhythm; null follows their circles. */
  touchEvery: touchEvery.nullable(),
}

export const createPersonBody = z
  .object({
    /** Named by the page: a create sent again with it makes no other. */
    id: personId,
    ...personFields,
  })
  .partial()
  .strict()
  .refine((b) => b.name !== undefined || b.givenName !== undefined, {
    message: 'a person needs a name',
    path: ['givenName'],
  })
export type CreatePersonBody = z.infer<typeof createPersonBody>

export const updatePersonBody = patchOf({
  ...personFields,
  /** As a task's: with it, only what `note` changed is changed, and what others wrote since stays. */
  from: writtenFrom,
})
export type UpdatePersonBody = z.infer<typeof updatePersonBody>

export const personResponse = z.object({
  id: personId,
  /** As shown: the three parts in the order their script expects. */
  name: z.string(),
  givenName: z.string(),
  middleName: z.string().nullable(),
  familyName: z.string().nullable(),
  /** The letter the person is filed under. */
  sortKey: z.string(),
  /** Their photo, read at `/avatars/:id`; null shows their initials. */
  avatarId: fileId.nullable(),
  /** Their own rhythm, as set; what holds for them is at `/people/:id/touch`. */
  touchEvery: touchEvery.nullable(),
  aliases: z.array(aliasResponse),
  circleIds: z.array(circleId),
  timeZone: z.string().nullable(),
  timeZoneSource: z.enum(['city', 'manual']).nullable(),
  cityKey: z.string().nullable(),
  hometownKey: z.string().nullable(),
  org: z.string().nullable(),
  note: z.string().nullable(),
  /** The live projects they are in, the one that moved last first. */
  projects: z.array(
    z.object({
      id: projectId,
      name: z.string(),
      /** Their tasks in it still open: linked to them, neither done nor cancelled. */
      openTasks: z.number().int().nonnegative(),
      /** The last change to anything in it; null for one nothing has happened in. */
      lastActivityAt: instant.nullable(),
    }),
  ),
  channels: z.array(channelResponse),
  birthday: birthdayResponse.nullable(),
  gender: z.enum(GENDERS).nullable(),
  hometown: z.string().nullable(),
  city: z.string().nullable(),
  title: z.string().nullable(),
  circle: z.enum(CIRCLES).nullable(),
  /** In the person's own order; a role with no `to` is current. */
  roles: z.array(personRoleResponse),
  createdAt: instant,
  updatedAt: instant,
})
export type PersonResponse = z.infer<typeof personResponse>

/**
 * One item of a person's roles, channels or other names, written alone, so nothing done to the
 * others meanwhile is lost. `at` is its place among them, the end when left out. An item with the
 * id of one they have is not added again.
 */
const itsPlace = { at: z.number().int().nonnegative().optional() }
export const addRoleBody = personRoleInput.safeExtend(itsPlace)
export const addChannelBody = personChannel.safeExtend(itsPlace)
export const addAliasBody = personAlias.safeExtend(itsPlace)

export const updateRoleBody = patchOf(roleFields)
export const updateChannelBody = patchOf(channelFields)
export const updateAliasBody = patchOf(aliasFields)

export const personItemParams = z.object({ id: personId, itemId: objectId }).strict()

/** What was removed, as the add takes it to put it back. */
export const roleRemovedResponse = z.object({ person: personResponse, removed: addRoleBody })
export const channelRemovedResponse = z.object({ person: personResponse, removed: addChannelBody })
export const aliasRemovedResponse = z.object({ person: personResponse, removed: addAliasBody })

export const peopleListQuery = z.object(pageQuery(LIST_PAGE)).strict()

/** The circles, in your order, with how many people are in each. */
export const circlesResponse = z.object({
  circles: z.array(
    z.object({
      id: circleId,
      name: z.string(),
      count: z.number().int(),
      /** How often to be in touch with the people in it; null is never. */
      touchEvery: touchEvery.nullable(),
    }),
  ),
})

export const circleParams = z.object({ id: circleId }).strict()

/** A circle's rhythm; null or `off` is never. */
export const setCircleTouchBody = z.object({ touchEvery: touchEvery.nullable() }).strict()

/**
 * Whether someone is due a word: the rhythm that holds for them and where it comes from, the last
 * time you were in touch (a message either way, or a meeting held together), and the day it falls
 * due. Days are the account's.
 */
const rhythm = touchEvery.exclude(['off'])

export const personTouchResponse = z.object({
  every: rhythm.nullable(),
  from: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('person') }),
      z.object({ kind: z.literal('circle'), circleId, name: z.string() }),
    ])
    .nullable(),
  /**
   * What their circles give, whether or not it holds: their own rhythm, `off` included, overrides
   * it. Null when no circle of theirs has one.
   */
  fromCircles: z.object({ every: rhythm, circleId, name: z.string() }).nullable(),
  lastInTouch: calendarDate.nullable(),
  dueOn: calendarDate.nullable(),
})

/** Today's "Get in touch": everyone due by today, the longest overdue first. */
export const getInTouchResponse = z.object({
  people: z.array(
    z.object({
      personId,
      name: z.string(),
      initials: z.string(),
      avatarId: fileId.nullable(),
      /** The rhythm that holds for them. */
      every: rhythm,
      lastInTouch: calendarDate.nullable(),
      dueOn: calendarDate,
    }),
  ),
})

/** "Later": not until this day, unless you are in touch before it. Null takes it back. */
export const touchLaterBody = z.object({ until: calendarDate.nullable() }).strict()

/**
 * The circles as a whole list, in order: one with an `id` is renamed, one without is new, one
 * left out is deleted (its people stay, and just leave it).
 */
export const putCirclesBody = z
  .object({
    circles: z
      .array(z.object({ id: circleId.optional(), name: z.string().trim().min(1).max(60) }).strict())
      .max(50),
  })
  .strict()
  .refine((b) => new Set(b.circles.map((c) => c.name)).size === b.circles.length, {
    message: 'two circles cannot have the same name',
    path: ['circles'],
  })
export type PutCirclesBody = z.infer<typeof putCirclesBody>

export const peopleResponse = z.object({ people: z.array(personResponse), page: pageInfo })

/** People as a search finds them: who, and how to tell them apart, without their notes. */
export const personSearchResponse = z.object({
  people: z.array(personResponse.omit({ note: true })),
  page: pageInfo,
})

/** One row on the birthdays page. */
const birthdayListRow = z.object({
  personId,
  name: z.string(),
  /** What their avatar shows. */
  initials: z.string(),
  /** Their photo, read at `/avatars/:id`; null shows the initials. */
  avatarId: fileId.nullable(),
  circle: z.enum(CIRCLES).nullable(),
  day: calendarDate,
  inDays: z.number(),
  turns: z.number().nullable(),
  /** Only for a lunar birthday. */
  lunarDate: z.string().nullable(),
  /** Which fallbacks moved the day this year. */
  kept: z.array(z.string()),
  /** Whose day it is counted in: the person's own zone, or the account's when they have none. */
  timeZone: z.string(),
})

/**
 * The latest exchange with someone: a message sent or received, a contact in person ("met"), or a
 * meeting together.
 */
const lastExchange = z.object({
  kind: z.enum(['sent', 'received', 'met', 'meeting']),
  at: instant,
})
export type LastExchange = z.infer<typeof lastExchange>

/** Last in touch this long ago or more, someone is "not in touch for a while". */
export const QUIET_AFTER_DAYS = 90

/** Who you were in touch with lately, and with whom it has been a while. */
export const peopleTouchResponse = z.object({
  /** In the last 30 days on your calendar, the latest first. */
  recent: z.array(lastExchange.extend({ personId })),
  /** QUIET_AFTER_DAYS or more ago, the shortest while first. */
  quiet: z.array(lastExchange.extend({ personId })),
})

/** Within this many days a birthday is a coming one, for the People list's filter. */
export const BIRTHDAY_SOON_DAYS = 30

/**
 * Everyone as the People list shows them (`view=list`). The filters are all of them at once.
 * With no `sort`: by last in touch under a `touch` filter, by the nearest birthday under
 * `birthday`, else by name.
 */
export const peopleRowsQuery = viewQuery('list', {
  /** In a name, another name, an organisation or an address, as Search finds people. */
  q: listSearch,
  /** `recent`: in touch in the last IN_TOUCH_DAYS. `quiet`: not for QUIET_AFTER_DAYS or more. */
  touch: z.enum(['recent', 'quiet']).optional(),
  birthday: z.literal('soon').optional(),
  circle: circleId.optional(),
  /** `touch` and `added` are the latest first; `birthday` is the nearest first. */
  sort: z.enum(['name', 'touch', 'birthday', 'added']).optional(),
  ...pageQuery(LIST_PAGE),
})
export type PeopleRowsQuery = z.input<typeof peopleRowsQuery>

const count = z.number().int().nonnegative()

const personRow = z.object({
  id: personId,
  name: z.string(),
  initials: z.string(),
  avatarId: fileId.nullable(),
  sortKey: z.string(),
  /** Where they are now, and what they are called there. */
  organisationId: organisationId.nullable(),
  organisationName: z.string().nullable(),
  title: z.string().nullable(),
  circleIds: z.array(circleId),
  /** The last exchange, however long ago; null is never. */
  lastTouch: lastExchange.nullable(),
  /** The next one. */
  birthday: z.object({ day: calendarDate, inDays: count }).nullable(),
})
export type PersonListRow = z.infer<typeof personRow>

export const peopleRowsResponse = z.object({
  people: z.array(personRow),
  ...listTotals,
  /** Each filter's own number, the same whatever is asked. */
  counts: z.object({
    recent: count,
    quiet: count,
    birthday: count,
    circles: z.array(z.object({ id: circleId, count })),
  }),
  page: pageInfo,
})
export type PeopleRowsResponse = z.infer<typeof peopleRowsResponse>

export const birthdaysResponse = z.object({
  today: calendarDate,
  coming: z.array(birthdayListRow),
  later: z.array(birthdayListRow),
  /** Who Today's Birthdays block shows: each person once their own lead has come. */
  card: z.array(birthdayListRow),
  /** Only the months that have somebody. */
  byMonth: z.record(z.string(), z.number()),
  circles: z.record(z.string(), z.number()),
})
