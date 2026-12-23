import type { WorkspaceId } from '@ctws/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../platform/db/client'
import type { Save } from '../../platform/http/saveOrder'
import { saveMarks } from './tables'

/** What is known of an editor's saves of one place, as one more is written. */
export type Mark = {
  /** The number of this editor's last save written there, where one was. */
  last: number | undefined
  /** This save, or a later one, is written already: its page called it back, or sent it twice. */
  isLate: boolean
  title: string | null
  /** Says that this save is written, in the transaction that wrote it. */
  written: (title?: string | null) => Promise<void>
}

const NONE: Mark = { last: undefined, isLate: false, title: null, written: async () => {} }

/**
 * An editor's mark for a place, held until the transaction ends, so that its saves of the place are
 * written one at a time and a number counts once its write has committed. Take it before any other
 * lock. Without a place or a save's header there is none.
 */
export async function markOf(
  tx: Tx,
  workspaceId: WorkspaceId,
  place: string | null | undefined,
  save: Save | null,
): Promise<Mark> {
  if (!place || !save) return NONE
  const row = { workspaceId, place, editor: save.editor }
  // Put in where it is not there, at 0: two first saves wait on one row as later ones do.
  const [found] = await tx
    .insert(saveMarks)
    .values({ ...row, save: 0 })
    .onConflictDoUpdate({
      target: [saveMarks.workspaceId, saveMarks.place, saveMarks.editor],
      set: { save: sql`${saveMarks.save}` },
    })
    .returning()
  return {
    last: found!.save || undefined,
    isLate: save.n <= found!.save,
    title: found!.title,
    written: async (title) => {
      await tx
        .update(saveMarks)
        .set({ save: save.n, ...(title === undefined ? {} : { title }) })
        .where(
          and(
            eq(saveMarks.workspaceId, workspaceId),
            eq(saveMarks.place, place),
            eq(saveMarks.editor, save.editor),
          ),
        )
    },
  }
}

/** The marks of a note that is gone, and the names they hold. */
export async function forgetMarks(tx: Tx, workspaceId: WorkspaceId, place: string): Promise<void> {
  await tx
    .delete(saveMarks)
    .where(and(eq(saveMarks.workspaceId, workspaceId), eq(saveMarks.place, place)))
}
