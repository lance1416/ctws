import {
  MAX_ALIASES,
  MAX_CHANNELS,
  MAX_ROLES,
  type PersonAlias,
  personAlias,
  type PersonChannel,
  personChannel,
  type PersonId,
  type PersonRoleInput,
  personRoleInput,
} from '@ctws/contracts'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db, Tx } from '../../platform/db/client'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { DomainError, NotFound } from '../../platform/errors'
import { putRoles } from '../organisations'
import { getPerson, lockPerson, type PersonRow } from './queries'
import { putAliases, putChannels } from './service'
import { people } from './tables'

type Item = { id?: string | undefined }

/** One of a person's lists, as the writes of one item in it need it. */
type ItemList<T extends Item> = {
  name: string
  most: number
  schema: z.ZodType<T>
  of: (p: PersonRow) => (T & { id: string })[]
  put: (tx: Tx, ctx: Actor, p: PersonRow, next: readonly T[]) => Promise<void>
}

/** A role as it is written, without the organisation's name. */
export const roleInput = ({ id, organisationId, title, from, to }: PersonRow['roles'][number]) => ({
  id,
  organisationId,
  title,
  from,
  to,
})

export const roleList: ItemList<PersonRoleInput> = {
  name: 'Role',
  most: MAX_ROLES,
  schema: personRoleInput,
  of: (p) => p.roles.map(roleInput),
  put: (tx, ctx, p, next) => putRoles(tx, ctx, p.id, next),
}

export const channelList: ItemList<PersonChannel> = {
  name: 'Channel',
  most: MAX_CHANNELS,
  schema: personChannel,
  of: (p) => p.channels,
  put: (tx, _, p, next) => putChannels(tx, p.id, p.channels, next),
}

export const aliasList: ItemList<PersonAlias> = {
  name: 'Other name',
  most: MAX_ALIASES,
  schema: personAlias,
  of: (p) => p.aliases,
  put: (tx, _, p, next) => putAliases(tx, p.id, p.aliases, next),
}

/** Writes a list from what it is under the lock, so two writes of two items both hold. */
async function write<T extends Item, R>(
  db: Db,
  ctx: Actor,
  id: PersonId,
  list: ItemList<T>,
  change: (items: (T & { id: string })[]) => { next: readonly T[]; answer: R } | null,
): Promise<{ person: PersonRow; answer: R | null }> {
  return db.transaction(async (tx) => {
    const person = await lockPerson(tx, ctx.workspaceId, id)
    const changed = change(list.of(person))
    if (changed === null) return { person, answer: null }
    await list.put(tx, ctx, person, changed.next)
    await tx
      .update(people)
      .set({ updatedAt: ctx.now })
      .where(within(scoped(people, ctx.workspaceId), eq(people.id, id)))
    return { person: await getPerson(tx, ctx.workspaceId, id), answer: changed.answer }
  })
}

const placeOf = (name: string, items: readonly { id: string }[], itemId: string) => {
  const at = items.findIndex((i) => i.id === itemId)
  if (at < 0) throw new NotFound(name)
  return at
}

export async function addItem<T extends Item>(
  db: Db,
  ctx: Actor,
  id: PersonId,
  list: ItemList<T>,
  item: T,
  at?: number,
): Promise<PersonRow> {
  const { person } = await write(db, ctx, id, list, (items) => {
    if (item.id !== undefined && items.some((i) => i.id === item.id)) return null
    if (items.length >= list.most) {
      throw new DomainError('unprocessable', {
        detail: `a person has at most ${list.most} of these`,
      })
    }
    const next: T[] = [...items]
    next.splice(at ?? next.length, 0, item)
    return { next, answer: null }
  })
  return person
}

export async function changeItem<T extends Item>(
  db: Db,
  ctx: Actor,
  id: PersonId,
  list: ItemList<T>,
  itemId: string,
  patch: { [K in keyof T]?: T[K] | undefined },
): Promise<PersonRow> {
  const { person } = await write(db, ctx, id, list, (items) => {
    const at = placeOf(list.name, items, itemId)
    // Judged whole: a value has to fit the kind it is of, and an end its start.
    const read = list.schema.safeParse({ ...items[at], ...patch })
    if (!read.success) {
      throw new DomainError('unprocessable', { detail: read.error.issues[0]!.message })
    }
    return { next: items.with(at, { ...read.data, id: itemId }), answer: null }
  })
  return person
}

export async function removeItem<T extends Item>(
  db: Db,
  ctx: Actor,
  id: PersonId,
  list: ItemList<T>,
  itemId: string,
): Promise<{ person: PersonRow; removed: T & { at: number } }> {
  const { person, answer } = await write(db, ctx, id, list, (items) => {
    const at = placeOf(list.name, items, itemId)
    return { next: items.toSpliced(at, 1), answer: { ...items[at]!, at } }
  })
  return { person, removed: answer! }
}
