import { api, idFrom, type NoteResponse, objectType } from '@ctws/contracts'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Reader } from '../../platform/db/scope'
import type { Queryable } from '../../platform/db/client'
import { SAVE_HEADER, saveOf } from '../../platform/http/saveOrder'
import { LONG_SAVE, on, serve } from '../../platform/http/serve'
import { actorOf, currentUser, readerOf } from '../../shell/auth'
import type { LinkRegistry } from '../../shell/links'
import { signed, signersOf, whoAre } from '../../shell/members'
import { getNote, listNotes, wordCount } from './queries'
import { createFolder, deleteFolder, listFolders, updateFolder } from './folders'
import {
  createNote,
  dayNote,
  dayNotesBetween,
  deleteNote,
  earlierItems,
  putDayNote,
  mentionItemTask,
  tickNoteItem,
  updateNote,
} from './service'
import type { Note, NoteFolder } from './tables'

/** Names each note's anchor through the registry, one lookup per kind. */
async function respond(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  rows: readonly Note[],
): Promise<NoteResponse[]> {
  const names = new Map<string, string>()
  for (const type of objectType.options) {
    const ids = [
      ...new Set(rows.flatMap((n) => (n.anchorType === type && n.anchorId ? [n.anchorId] : []))),
    ]
    if (ids.length === 0) continue
    for (const thing of await registry.of(type).rows(q, reader, { ids, limit: ids.length })) {
      names.set(`${type}:${thing.id}`, thing.title)
    }
  }
  const who = await whoAre(q, signersOf(reader, rows))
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
    ...signed(n, who),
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
    (await respond(registry, app.db, readerOf(req), [row]))[0]!

  serve(app, [
    on(api.notes.list, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      const { anchor, limit, cursor, pinned, onThing, ...filter } = req.query
      const parsed = anchor
        ? {
            type: objectType.parse(anchor.split(':')[0]),
            id: idFrom(objectType, anchor.split(':')[1]!),
          }
        : undefined
      const { rows, ...said } = await listNotes(
        app.db,
        workspaceId,
        {
          ...filter,
          anchor: parsed,
          pinned: pinned !== undefined,
          onThing: onThing !== undefined,
        },
        { limit, cursor },
        timezone,
      )
      return { notes: await respond(registry, app.db, readerOf(req), rows), ...said }
    }),

    on(api.notes.get, async (req) =>
      say(req, await getNote(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(
      api.notes.create,
      async (req, reply) => {
        const save = saveOf(req.headers[SAVE_HEADER])
        const made = await createNote(registry, app.db, actorOf(req), req.body, save)
        if (made.existing) reply.code(200)
        return say(req, made.note)
      },
      LONG_SAVE,
    ),

    on(
      api.notes.update,
      async (req) => {
        const save = saveOf(req.headers[SAVE_HEADER])
        const note = await updateNote(registry, app.db, actorOf(req), req.params.id, req.body, save)
        return say(req, note)
      },
      LONG_SAVE,
    ),

    on(api.notes.remove, async (req) => {
      return { undo: await deleteNote(registry, app.db, actorOf(req), req.params.id) }
    }),

    on(api.notes.earlier, async (req) => {
      const groups = await earlierItems(
        registry,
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
      return (await respond(registry, app.db, ctx, [row]))[0]!
    }),

    on(api.notes.itemTask, async (req) => {
      const ctx = actorOf(req)
      const row = await mentionItemTask(registry, app.db, ctx, req.params.id, req.body)
      return (await respond(registry, app.db, ctx, [row]))[0]!
    }),

    on(api.notes.day, async (req) => {
      const { workspaceId } = currentUser(req)
      const row = await dayNote(app.db, workspaceId, req.params.day)
      return { note: row ? (await respond(registry, app.db, readerOf(req), [row]))[0]! : null }
    }),

    on(
      api.notes.putDay,
      async (req) => {
        const ctx = actorOf(req)
        const save = saveOf(req.headers[SAVE_HEADER])
        const row = await putDayNote(registry, app.db, ctx, req.params.day, req.body, save)
        return { note: row ? (await respond(registry, app.db, ctx, [row]))[0]! : null }
      },
      LONG_SAVE,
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
          assignee: null,
          members: null,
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
      return { undo: await deleteFolder(app.db, actorOf(req), req.params.id) }
    }),
  ])
}
