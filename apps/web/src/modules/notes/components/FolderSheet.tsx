import type { NoteFolderId, NoteId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { foldersQuery } from '../api'
import { useFolderActions } from '../hooks/useFolderActions'
import { foldersInTree } from '../logic/shelves'
import { RowNameField } from './RowNameField'

const ROW =
  'flex min-h-12 w-full items-center gap-3 px-4 text-left text-prose text-ink active:bg-hover disabled:opacity-50'

/** Move to a folder…, on a phone: each folder, the one it is in ticked; none; for a note, a new one. */
export function FolderSheet({
  at,
  refuses = () => false,
  onPick,
  forNote,
  onClose,
}: {
  at: NoteFolderId | null
  /** Greyed: a folder does not go into itself, or below the third level. */
  refuses?: (into: NoteFolderId) => boolean
  onPick: (into: NoteFolderId | null) => void
  /** The note a new folder is made for. */
  forNote?: NoteId
  onClose: () => void
}) {
  const folders = useQuery(foldersQuery()).data ?? []
  const actions = useFolderActions()
  const [making, setMaking] = useState(false)
  const put = (into: NoteFolderId | null) => {
    onPick(into)
    onClose()
  }
  return (
    <BottomSheet title="Move to a folder" onClose={onClose}>
      <ul className="py-1 pb-2">
        {foldersInTree(folders).map(({ folder: f, depth }) => (
          <li key={f.id}>
            <button
              type="button"
              aria-pressed={at === f.id}
              disabled={refuses(f.id)}
              onClick={() => put(f.id)}
              // Each level 16 further in.
              style={{ paddingLeft: `${1 + (depth - 1)}rem` }}
              className={ROW}
            >
              <span className="flex-1 truncate">{f.name}</span>
              {at === f.id && <span className="text-muted">✓</span>}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            aria-pressed={at === null}
            onClick={() => put(null)}
            className={ROW}
          >
            <span className="flex-1">No folder</span>
            {at === null && <span className="text-muted">✓</span>}
          </button>
        </li>
        {forNote && (
          <li className="px-2.5 pt-1">
            {making ? (
              <RowNameField
                label="New folder"
                error={actions.create.isError ? problemText(actions.create.error) : null}
                onCommit={(name) =>
                  actions.create.mutate({ name, forNote }, { onSuccess: onClose })
                }
                onCancel={() => {
                  actions.create.reset()
                  setMaking(false)
                }}
              />
            ) : (
              <button type="button" onClick={() => setMaking(true)} className={`${ROW} -mx-2.5`}>
                New folder…
              </button>
            )}
          </li>
        )}
      </ul>
    </BottomSheet>
  )
}
