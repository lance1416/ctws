import { api, idFrom, type NoteResponse, objectType, type WorkspaceId } from '@ctws/contracts'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Queryable } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { SAVE_HEADER, saveOrder } from '../../platform/http/saveOrder'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../../shell/auth'
import type { LinkRegistry } from '../../shell/links'
import { getNote, listNotes, wordCount } from './queries'
import { firstWrites } from './firstWrites'
import { createFolder, deleteFolder, listFolders, updateFolder } from './folders'
import {
  createNote,
  dayNote,
  dayNotesBetween,
  deleteNote,
  earlierItems,
  madeNote,
  occurrenceNote,
  putDayNote,
  tickNoteItem,
  updateNote,
} from './service'
import type { Note, NoteFolder } from './tables'

/** Names each note's anchor through the registry, one lookup per kind. */
async function respond(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  rows: readonly Note[],
): Promise<NoteResponse[]> {
  const names = new Map<string, string>()
  for (const type of objectType.options) {
    const ids = [
      ...new Set(rows.flatMap((n) => (n.anchorType === type && n.anchorId ? [n.anchorId] : []))),
    ]
    if (ids.length === 0) continue
    for (const thing of await registry.of(type).rows(q, workspaceId, { ids, limit: ids.length })) {
      names.set(`${type}:${thing.id}`, thing.title)
    }
  }
  return rows.map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    anchor:
      n.anchorType && n.anchorId
        ? {
            type: n.anchorType,
            id: n.anchorId,
            occurrenceId: n.occurrenceId,
            title: names.get(`${n.anchorType}:${n.anchorId}`) ?? null,
          }
        : null,
    folderId: n.folderId,
    pinnedAt: n.pinnedAt?.toISOString() ?? null,
    words: wordCount(n.body),
    heldAt: n.heldAt?.toISOString() ?? null,
    day: n.day,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  }))
}

const folderShown = (f: NoteFolder) => ({
  id: f.id,
  parentId: f.parentId,
  name: f.name,
  open: f.open,
  createdAt: f.createdAt.toISOString(),
  updatedAt: f.updatedAt.toISOString(),
})

export const noteRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  const say = async (req: FastifyRequest, row: Note) =>
    (await respond(registry, app.db, currentUser(req).workspaceId, [row]))[0]!
  const inOrder = saveOrder(app.clock)
  const firsts = firstWrites(app.clock)
  // A save tells what it was written from: several texts beside its own, each of any length.
  const long = { bodyLimit: 8 * 1024 * 1024 }
  // What a save writes, for the order of an editor's saves: a day's note is also written by its
  // day, and a meeting's by its occurrence, before the editor knows the note.
  const placeOf = (n: Note) => n.day ?? (n.occurrenceId ? `${n.anchorId}@${n.occurrenceId}` : n.id)

  serve(app, [
    on(api.notes.list, async (req) => {
      const { workspaceId } = currentUser(req)
      const { anchor, ...asked } = req.query
      const parsed = anchor
        ? {
            type: objectType.parse(anchor.split(':')[0]),
            id: idFrom(objectType, anchor.split(':')[1]!),
          }
        : undefined
      const { rows, page } = await listNotes(app.db, workspaceId, parsed, asked)
      return { notes: await respond(registry, app.db, workspaceId, rows), page }
    }),

    on(api.notes.get, async (req) =>
      say(req, await getNote(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(api.notes.create, async (req, reply) => {
      const actor = actorOf(req)
      const { id, anchor } = req.body
      const write = () => createNote(registry, app.db, actor, firsts, req.body)
      const at = anchor?.occurrenceId
        ? { meeting: anchor.id, occurrence: anchor.occurrenceId }
        : null
      const place = at ? `${at.meeting}@${at.occurrence}` : id
      const stored = async () => {
        const note =
          (id ? await madeNote(app.db, actor.workspaceId, id) : null) ??
          (at ? await occurrenceNote(app.db, actor.workspaceId, at.meeting, at.occurrence) : null)
        // Deleted since the later save: an earlier one does not make it again.
        if (!note) throw new NotFound('Note')
        return { note, existing: true }
      }
      const made = place
        ? await inOrder(
            req.headers[SAVE_HEADER],
            actor.workspaceId,
            `${actor.workspaceId}/${place}`,
            write,
            stored,
          )
        : await write()
      if (made.existing) reply.code(200)
      return say(req, made.note)
    }),

    on(
      api.notes.update,
      async (req) => {
        const actor = actorOf(req)
        const { id } = req.params
        const place = req.headers[SAVE_HEADER]
          ? placeOf(await getNote(app.db, actor.workspaceId, id))
          : id
        const note = await inOrder(
          req.headers[SAVE_HEADER],
          actor.workspaceId,
          `${actor.workspaceId}/${place}`,
          (last) => updateNote(registry, app.db, actor, id, req.body, last),
          () => getNote(app.db, actor.workspaceId, id),
        )
        return say(req, note)
      },
      long,
    ),

    on(api.notes.remove, async (req) => {
      await deleteNote(app.db, actorOf(req), firsts, req.params.id)
    }),

    on(api.notes.earlier, async (req) => {
      const groups = await earlierItems(
        app.db,
        currentUser(req).workspaceId,
        req.query.meetingId,
        req.query.recurrenceId,
      )
      return {
        groups: groups.map((g) => ({ ...g, heldAt: g.heldAt?.toISOString() ?? null })),
      }
    }),

    on(api.notes.tickItem, async (req) => {
      const ctx = actorOf(req)
      const row = await tickNoteItem(registry, app.db, ctx, req.params.id, req.body)
      return (await respond(registry, app.db, ctx.workspaceId, [row]))[0]!
    }),

    on(api.notes.day, async (req) => {
      const { workspaceId } = currentUser(req)
      const row = await dayNote(app.db, workspaceId, req.params.day)
      return { note: row ? (await respond(registry, app.db, workspaceId, [row]))[0]! : null }
    }),

    on(
      api.notes.putDay,
      async (req) => {
        const ctx = actorOf(req)
        const { day } = req.params
        // By the day, not the note: it can be taken away and made again between two saves.
        const row = await inOrder(
          req.headers[SAVE_HEADER],
          ctx.workspaceId,
          `${ctx.workspaceId}/${day}`,
          (last) => putDayNote(registry, app.db, ctx, firsts, day, req.body, last),
          () => dayNote(app.db, ctx.workspaceId, day),
        )
        return { note: row ? (await respond(registry, app.db, ctx.workspaceId, [row]))[0]! : null }
      },
      long,
    ),

    on(api.notes.calendar, async (req) => {
      const { workspaceId } = currentUser(req)
      const rows = await dayNotesBetween(app.db, workspaceId, req.query.from, req.query.to)
      return {
        entries: rows.map((n) => ({
          type: 'note' as const,
          id: n.id,
          kind: 'day-note' as const,
          recurrenceId: null,
          day: n.day!,
          title: n.day!,
          startsAt: null,
          endsAt: null,
          timeZone: null,
          turns: null,
          joinUrl: null,
          done: false,
          repeats: false,
          projectId: null,
          projectName: null,
        })),
      }
    }),

    on(api.noteFolders.list, async (req) => ({
      folders: (await listFolders(app.db, currentUser(req).workspaceId)).map(folderShown),
    })),

    on(api.noteFolders.create, async (req) =>
      folderShown(await createFolder(app.db, actorOf(req), req.body)),
    ),

    on(api.noteFolders.update, async (req) =>
      folderShown(await updateFolder(app.db, actorOf(req), req.params.id, req.body)),
    ),

    on(api.noteFolders.remove, async (req) => {
      await deleteFolder(app.db, actorOf(req), req.params.id)
    }),
  ])
}
