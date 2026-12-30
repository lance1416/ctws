import { z } from 'zod'
import { calendarDate, instant } from './common'
import { CHANNELS } from './communication'
import { fileId, objectId } from './id'
import { objectType } from './object'
import { TASK_STATUSES } from './task'

/**
 * How a thing is named when listed among other things: its title, and the facts its kind shows
 * on the second line, which the web puts into words. `shape` is what every kind has besides.
 * Relations with a meaning are fields of the things themselves; what joins any two is
 * in `relation.ts`.
 */
export const thingWith = <S extends z.ZodRawShape>(shape: S) =>
  z.discriminatedUnion('type', [
    z.object({
      ...shape,
      type: z.literal('task'),
      id: objectId,
      title: z.string(),
      status: z.enum(TASK_STATUSES),
      projectId: objectId,
      projectName: z.string(),
      /** The task it sits under, if any: with the project's square, where it is. */
      parentTitle: z.string().nullable(),
      /** Its deadline and its planned day, for a row that says when. */
      dueAt: instant.nullable(),
      scheduledOn: calendarDate.nullable(),
    }),
    z.object({
      ...shape,
      type: z.literal('reading'),
      id: objectId,
      title: z.string(),
      author: z.string().nullable(),
    }),
    z.object({
      ...shape,
      type: z.literal('person'),
      id: objectId,
      title: z.string(),
      /** The avatar's letters, shown while there is no photo. */
      initials: z.string(),
      /** Their photo, read at `/avatars/:id`. */
      avatarId: fileId.nullable(),
      /** Where they work now (`workplaceOf`). */
      org: z.string().nullable(),
    }),
    // The series' own start, in its own zone: a relation is to the series, not to one occurrence.
    z.object({
      ...shape,
      type: z.literal('meeting'),
      id: objectId,
      title: z.string(),
      startsAt: instant,
      timeZone: z.string(),
    }),
    z.object({ ...shape, type: z.literal('project'), id: objectId, title: z.string() }),
    z.object({
      ...shape,
      type: z.literal('organisation'),
      id: objectId,
      title: z.string(),
      organisationType: z.string().nullable(),
    }),
    z.object({
      ...shape,
      type: z.literal('communication'),
      id: objectId,
      title: z.string(),
      direction: z.enum(['sent', 'received']),
      channel: z.enum(CHANNELS),
      occurredAt: instant,
    }),
    z.object({ ...shape, type: z.literal('note'), id: objectId, title: z.string() }),
  ])

/** Something that could go at the other end, while its name is being typed. */
export const linkCandidate = thingWith({})
export type LinkCandidate = z.infer<typeof linkCandidate>

/**
 * A search result: a candidate, and, where what was typed is not in its name, the words around
 * it in what is written on the thing.
 */
export const foundThing = thingWith({ excerpt: z.string().optional() })
export type FoundThing = z.infer<typeof foundThing>

/** Kinds of thing as one query parameter, comma separated: `task,person`. */
const objectTypeList = z
  .string()
  .transform((list) => list.split(','))
  .pipe(z.array(objectType).min(1))

/**
 * Things of every kind by name, among which kinds (`/`): the link picker's question, what
 * could this thing be related to, and search's for the kinds no module searches more closely.
 */
export const candidatesQuery = z
  .object({
    view: z.literal('candidates'),
    /** Empty means the most likely few. */
    q: z.string().trim().max(200).optional(),
    /** The thing being related from, which the answer leaves out; both or neither. */
    type: objectType.optional(),
    id: objectId.optional(),
    /** Only these kinds; every kind when left out. */
    kinds: objectTypeList.optional(),
    /**
     * `without` leaves out what a field or a link connects to the thing already, and the Inbox. One
     * that a text or a third thing connects can still be connected.
     */
    connected: z.literal('without').optional(),
  })
  .strict()
  .refine((q) => (q.type === undefined) === (q.id === undefined), {
    message: 'a thing is named by its type and id together',
    path: ['id'],
  })
  .refine((q) => q.connected === undefined || q.id !== undefined, {
    message: 'connected to what',
    path: ['connected'],
  })

export const candidatesResponse = z.object({ candidates: z.array(linkCandidate) })
export type CandidatesResponse = z.infer<typeof candidatesResponse>
