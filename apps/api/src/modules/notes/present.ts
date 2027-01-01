import { noteId, type ObjectType, projectId } from '@ctws/contracts'
import { eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { type Reader, scoped, within } from '../../platform/db/scope'
import type { Present } from '../../shell/deletions'
import type { LinkRegistry } from '../../shell/links'
import { inProject } from '../../shell/projects'
import { noteFolders, notes } from './tables'

/** What a thing is called now, or undefined when it is not there. */
export const nameOf = async (
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  type: ObjectType,
  id: string,
): Promise<string | undefined> =>
  (await registry.of(type).rows(q, reader, { ids: [id], limit: 1 }))[0]?.title

/** A note as every list calls it, and what holds it. */
export async function notePresent(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  id: string,
): Promise<Present | null> {
  const [row] = await q
    .select({ note: notes, folder: noteFolders.name })
    .from(notes)
    .leftJoin(noteFolders, eq(noteFolders.id, notes.folderId))
    .where(within(scoped(notes, reader.workspaceId), eq(notes.id, noteId.parse(id))))
  if (!row) return null
  const { note, folder } = row
  const title = (await nameOf(registry, q, reader, 'note', id)) ?? ''
  if (note.folderId && folder !== null) {
    return { title, in: { type: 'folder', id: note.folderId, title: folder }, archived: false }
  }
  if (!note.anchorType || !note.anchorId) return { title, in: null, archived: false }
  if (note.anchorType === 'project') {
    return { title, ...(await inProject(q, reader.workspaceId, projectId.parse(note.anchorId))) }
  }
  const on = await nameOf(registry, q, reader, note.anchorType, note.anchorId)
  const holder = on === undefined ? null : { type: note.anchorType, id: note.anchorId, title: on }
  return { title, in: holder, archived: false }
}
