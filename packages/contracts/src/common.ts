import { z } from 'zod'

export const DAY_MS = 86_400_000

/**
 * A filtered view of a collection, asked for with `?view=<name>` on the collection's own path. It
 * takes nothing else unless `extra` says so.
 */
export const viewQuery = <const V extends string, S extends z.ZodRawShape = Record<never, never>>(
  view: V,
  extra: S = {} as S,
) => z.object({ view: z.literal(view), ...extra }).strict()

/**
 * Signs that nobody sees, which turn round the direction of all the writing after them: put in a
 * name, they turn round CTWS's own words beside it too, and hide how a file's name ends.
 */
export const TURNING = /[\u202a-\u202e\u2066-\u2069]/g

/** One line that stands among the app's own words, such as a name: of 1 to `most` letters. */
export const oneLine = (most: number) =>
  z
    .string()
    .overwrite((text) => text.replace(TURNING, ''))
    .trim()
    .min(1)
    .max(most)

/** What a thing is called where it is listed: a task, a meeting, a book. */
export const titleText = oneLine(500)

/** Who or what something is: a project, a person, an organisation, an author. */
export const nameText = oneLine(200)

/**
 * What a link carries. Any text is taken, so that a link cut short in a message is answered as one
 * that does not work.
 */
export const linkToken = z.string().min(1).max(200)
export const linkBody = z.object({ token: linkToken }).strict()

/**
 * A task's notes are its working document (checklists, tables, diagrams), so they get room for
 * one. A note on a person or a meeting is a few paragraphs beside the facts, and gets a tenth.
 */
export const documentText = z.string().max(100_000)
export const MAX_NOTE = 10_000
export const noteText = z.string().max(MAX_NOTE)

/** The years a plan, a deadline or a meeting may fall in. */
export const EVENT_YEARS = { min: 1970, max: 2200 } as const

/**
 * A calendar day, `YYYY-MM-DD`, that exists. Not an instant: `z.coerce.date()` would accept a
 * timestamp and silently turn the day into one.
 */
export const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date in YYYY-MM-DD form')
  .refine(
    (value) => {
      const [y, m, d] = value.split('-').map(Number) as [number, number, number]
      const date = new Date(Date.UTC(y, m - 1, d))
      return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    },
    { message: 'not a real calendar date' },
  )

/**
 * A day asked about. The answer is bounded by the day after it, and the last day of year 9999
 * has none that can be written.
 */
export const askedDay = calendarDate.refine((v) => v < '9999-01-01', 'that day is too far off')

/**
 * An instant with an offset, in a year the database stores and a `Date` reads back as written:
 * it has no year 0, and two digits of a year are read as 19xx or 20xx.
 */
export const instant = z.iso.datetime({ offset: true }).refine((v) => {
  const year = new Date(v).getUTCFullYear()
  return year >= 1000 && year <= 9999
}, 'that year is out of range')

/**
 * The zone an account is stored in: any IANA name the platform knows, stored as the one spelling
 * it resolves to. Browsers send their own spelling, which can be an alias the server's ICU renames
 * (Asia/Kolkata comes back as Asia/Calcutta), so the name is not required to match it.
 */
export const canonicalTimeZone = z.string().transform((value, ctx) => {
  if (value !== value.trim() || value.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'timezone must not be empty or padded' })
    return z.NEVER
  }
  let resolved: string
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
  } catch {
    ctx.addIssue({ code: 'custom', message: `unknown IANA timezone: ${value}` })
    return z.NEVER
  }
  // Intl takes a bare offset too, but Postgres reads `+05:30` with POSIX's sign, the other way
  // round, so the database and this code would draw the day in different places.
  if (/^[+-]/.test(resolved)) {
    ctx.addIssue({
      code: 'custom',
      message: `timezone must be an IANA name, not an offset: ${value}`,
    })
    return z.NEVER
  }
  return resolved
})

/** The zone an event was agreed in: any IANA name the platform knows, aliases included. */
export const eventTimeZone = z
  .string()
  .min(1)
  .max(100)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz })
      return true
    } catch {
      return false
    }
  }, 'not a time zone this system knows')

/**
 * The body of an update: any of `shape`'s fields, at least one of them, and nothing else. A field
 * that may be cleared says so in the shape (`.nullable()`); left out, it is left as it is.
 */
export const patchOf = <Shape extends z.ZodRawShape>(shape: Shape) =>
  z
    .object(shape)
    .partial()
    .strict()
    .refine((b) => Object.keys(b).some((k) => k !== 'ifStill'), {
      message: 'expected at least one field',
    })

/**
 * `ifStill` of an update, which an Undo in a team sends: what its own action left. Where somebody has
 * changed one of these since, nothing is written, and the refusal says who it was.
 */
export const ifStillOf = <Shape extends z.ZodRawShape>(shape: Shape) =>
  z.object(shape).partial().strict()

/** The `type` of that refusal; its `by` is the name of who it was, null when nobody is known. */
export const CHANGED_SINCE = 'urn:ctws:problem:changed-since'

/** The `type` of the refusal when Cloudflare Access is in front and the request has no proof of it. */
export const ACCESS_REQUIRED = 'urn:ctws:problem:access-required'

/**
 * What a body was written from: each text it may have had by then, told by the one change
 * from it to the body, and by the number of the save that wrote it, null for the text last read.
 */
export const writtenFrom = z
  .array(
    z
      .object({
        save: z.number().int().positive().nullable(),
        at: z.number().int().nonnegative(),
        // From words that two writers have made longer than one save may be.
        taken: z.string().max(400_000),
        put: z.number().int().nonnegative(),
      })
      .strict(),
  )
  .max(20)
export type WrittenFrom = z.infer<typeof writtenFrom>

/** RFC 9457 problem details: the shape of every refusal. */
export const problem = z
  .object({
    type: z.string().meta({ example: 'about:blank' }),
    title: z.string().meta({ example: 'Not Found' }),
    status: z.number().int().meta({ example: 404 }),
    detail: z.string().optional(),
  })
  .meta({
    description:
      'RFC 9457 problem details. Every refusal this API makes has this shape and is sent as application/problem+json.',
  })

export type Problem = z.infer<typeof problem>
