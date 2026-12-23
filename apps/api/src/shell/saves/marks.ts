import type { WorkspaceId } from '@ctws/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../platform/db/client'
import type { Save } from '../../platform/http/saveOrder'
import { saveMarks } from './tables'

/** What is known of an editor's saves, as one more is written. */
export type Mark = {
  /** This save, or a later one, is written already: its page called it back, or sent it twice. */
  isLate: boolean
  /** What its saves left of a note or a task; nothing where its last one wrote another. */
  of: (id: string) => { last: number | undefined; placed: boolean; title: string | null }
  /** Says that this save is written, and to what, in the transaction that wrote it. */
  written: (id: string | null, first?: { title: string | null; placed: boolean }) => Promise<void>
}

const NOTHING = { last: undefined, placed: false, title: null }
const NONE: Mark = { isLate: false, of: () => NOTHING, written: async () => {} }

/**
 * An editor's mark, held until the transaction ends, so that its saves are written one at a time
 * and a number counts once its write has committed. Take it before any other lock. A save with no
 * header has none.
 */
export async function markOf(tx: Tx, workspaceId: WorkspaceId, save: Save | null): Promise<Mark> {
  if (!save) return NONE
  const row = { workspaceId, editor: save.editor }
  // Put in where it is not there, at 0: two first saves wait on one row as later ones do.
  const [found] = await tx
    .insert(saveMarks)
    .values({ ...row, save: 0 })
    .onConflictDoUpdate({
      target: [saveMarks.workspaceId, saveMarks.editor],
      set: { save: sql`${saveMarks.save}` },
    })
    .returning()
  const of = (id: string) =>
    found!.wrote === id
      ? { last: found!.save, placed: found!.placed, title: found!.title }
      : NOTHING
  return {
    isLate: save.n <= found!.save,
    of,
    written: async (id, first) => {
      const { placed, title } = first ?? (id === null ? NOTHING : of(id))
      await tx
        .update(saveMarks)
        .set({ save: save.n, wrote: id, placed, title })
        .where(and(eq(saveMarks.workspaceId, workspaceId), eq(saveMarks.editor, save.editor)))
    },
  }
}

/**
 * Clears the marks of notes or tasks that are deleted, and the names they hold. `keepNumbers`, for
 * the note of a day or an occurrence, which has another after: a late save of the one that went is
 * not to make that. A mark that a save holds is let be, since waiting for it could deadlock.
 */
export async function forgetMarks(
  tx: Tx,
  workspaceId: WorkspaceId,
  ids: readonly string[],
  { keepNumbers = false } = {},
): Promise<void> {
  if (ids.length === 0) return
  const ofThem = and(eq(saveMarks.workspaceId, workspaceId), inArray(saveMarks.wrote, [...ids]))
  const free = and(
    eq(saveMarks.workspaceId, workspaceId),
    inArray(
      saveMarks.editor,
      tx
        .select({ editor: saveMarks.editor })
        .from(saveMarks)
        .where(ofThem)
        .for('update', { skipLocked: true }),
    ),
  )
  if (keepNumbers) await tx.update(saveMarks).set({ title: null }).where(free)
  else await tx.delete(saveMarks).where(free)
}
