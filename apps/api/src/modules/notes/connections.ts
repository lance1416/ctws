import { NOTE_ANCHOR_TYPES, type NoteId } from '@ctws/contracts'
import { desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { DomainError } from '../../platform/errors'
import { scoped, within } from '../../platform/db/scope'
import {
  byField,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { getNote } from './queries'
import { updateNote } from './service'
import { notes } from './tables'

const anchorType = (type: string) => NOTE_ANCHOR_TYPES.find((t) => t === type)

/** What a note is on. Only its own page puts it there: Connect makes a link. */
const on: ConnectionFieldSource = {
  field: 'note-on',
  holder: 'note',
  values: NOTE_ANCHOR_TYPES,
  one: true,
  connects: false,
  held: async (q, workspaceId, ids) =>
    (
      await q
        .select({ holder: notes.id, value: notes.anchorId })
        .from(notes)
        .where(within(scoped(notes, workspaceId), inArray(notes.id, [...ids] as NoteId[])))
    ).flatMap(({ holder, value }) => (value ? [{ holder, value }] : [])),
  async put(tx, { registry, ctx }, holder, value, { occurrenceId }) {
    const type = anchorType(value.type)
    if (!type || (occurrenceId && type !== 'meeting')) {
      throw new DomainError('unprocessable', { detail: 'only a meeting has occurrences' })
    }
    const anchor = { type, id: value.id, occurrenceId }
    await updateNote(registry, tx, ctx, holder as NoteId, { anchor })
  },
  async take(tx, { registry, ctx }, holder) {
    const { occurrenceId } = await getNote(tx, ctx.workspaceId, holder as NoteId)
    await updateNote(registry, tx, ctx, holder as NoteId, { anchor: null })
    return occurrenceId === null ? {} : { occurrenceId }
  },
}

export const noteConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }) {
    const anchor = anchorType(type)
    if (type !== 'note' && !anchor) return []
    const rows = await q
      .select({ id: notes.id, type: notes.anchorType, on: notes.anchorId })
      .from(notes)
      .where(
        within(
          scoped(notes, workspaceId),
          isNotNull(notes.anchorId),
          anchor ? eq(notes.anchorType, anchor) : undefined,
          anchor ? inArray(notes.anchorId, [...ids]) : inArray(notes.id, [...ids] as NoteId[]),
        ),
      )
    const reason = byField('note-on')
    return rows.map((r) =>
      anchor ? { type: 'note', id: r.id, reason } : { type: r.type!, id: r.on!, reason },
    )
  },
  order: async (q, workspaceId, ids) =>
    (
      await q
        .select({ id: notes.id })
        .from(notes)
        .where(within(scoped(notes, workspaceId), inArray(notes.id, [...ids] as NoteId[])))
        .orderBy(desc(notes.updatedAt), desc(notes.id))
    ).map((r) => r.id),
  async rows(registry, q, reader, ids) {
    const { workspaceId } = reader
    const [things, found] = await Promise.all([
      named(registry, q, reader, 'note', ids),
      q
        .select({ id: notes.id, updatedAt: notes.updatedAt })
        .from(notes)
        .where(within(scoped(notes, workspaceId), inArray(notes.id, [...ids] as NoteId[]))),
    ])
    const edited = new Map(found.map((n) => [String(n.id), n.updatedAt]))
    return things.flatMap((t) => {
      const updatedAt = edited.get(t.id)
      return updatedAt ? [{ ...t, updatedAt: updatedAt.toISOString() }] : []
    })
  },
  fields: [on],
}
