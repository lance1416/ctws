import { z } from 'zod'
import { calendarDate, instant } from './common'
import { traceId, userId, workspaceId } from './id'
import { listSearch, listTotals, pageInfo, pageQuery } from './page'
import { projectColor } from './project'

/**
 * What an account did with its way in and with a team, for the admin of the server. Nothing that
 * somebody typed is in it: no password, no address that has no account, no token.
 */
export const TRACED = [
  'signed_in',
  'sign_in_refused',
  'signed_out',
  'password_changed',
  'reset_link_made',
  'password_reset',
  'team_made',
  'team_deleted',
  'team_restored',
  'invited',
  'invitation_withdrawn',
  'joined',
  'left',
  'removed',
] as const
const traced = z.enum(TRACED)
export type Traced = z.infer<typeof traced>

/** For how many days a line is kept. */
export const TRACE_DAYS = 90

/**
 * What can be done as often as somebody likes: without an end it would fill the disk. Of each, the
 * oldest lines of one account go first, and no line of another account goes for them.
 */
export const BOUNDED = ['signed_in', 'sign_in_refused', 'signed_out'] as const satisfies Traced[]
/** How many of each of those are kept of one account. */
export const KEPT_OF_ACCOUNT = 1_000
/** How many refused sign-ins are kept to accounts that there are not, which anybody can make up. */
export const KEPT_OF_NOBODY = 10_000

/** An account by what it is called now; both null once it is gone for ever. */
const tracedAccount = z.object({
  id: userId,
  name: z.string().nullable(),
  email: z.string().nullable(),
})
export type TracedAccount = z.infer<typeof tracedAccount>

const traceLine = z.object({
  id: traceId,
  at: instant,
  what: traced,
  /** Who did it; null for a sign-in to an account that there is not. */
  account: tracedAccount.nullable(),
  /** To whom: who was removed, or whose password the link is for. */
  about: tracedAccount.nullable(),
  /** Its name and colour are null once it is gone for ever. */
  team: z
    .object({ id: workspaceId, name: z.string().nullable(), color: projectColor.nullable() })
    .nullable(),
  /** The network address the request came from, as the server sees it. */
  address: z.string().nullable(),
  /** Which browser on what, "Firefox on Windows"; null when it did not say. */
  browser: z.string().nullable(),
})
export type TraceLine = z.infer<typeof traceLine>

/** For a filter: the sign-ins to accounts that there are not. */
export const NO_ACCOUNT = 'unknown'

/** Newest first. */
export const traceQuery = z
  .object({
    /** In the name or the e-mail of an account, or in a network address. */
    q: listSearch,
    what: traced.optional(),
    /** Who did it. */
    account: z.union([userId, z.literal(NO_ACCOUNT)]).optional(),
    ...pageQuery(200, 50),
  })
  .strict()
export type TraceQuery = z.input<typeof traceQuery>

const count = z.number().int().nonnegative()

export const traceResponse = z.object({
  lines: z.array(traceLine),
  ...listTotals,
  /** How many of each there are, the same whatever is asked; one with none is left out. */
  whats: z.array(z.object({ what: traced, count })),
  /** Who did how many, the same whatever is asked; null for the accounts that there are not. */
  accounts: z.array(z.object({ account: tracedAccount.nullable(), count })),
  /** How many each day has of those that meet the search and the filters; days are the reader's. */
  days: z.array(z.object({ day: calendarDate, count })),
  /** Whether older lines may have gone before their days were over, as there were too many. */
  isFull: z.boolean(),
  page: pageInfo,
})
export type TraceResponse = z.infer<typeof traceResponse>
