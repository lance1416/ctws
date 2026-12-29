import type { NoteFolderResponse } from '@ctws/contracts'
import { mayGoInto } from '@ctws/core'
import { useState } from 'react'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { MoreIcon } from '../../../platform/ui/icons'
import { useFolderActions } from '../hooks/useFolderActions'
import { FolderSheet } from './FolderSheet'

/** On a phone, the "…" of the folder the list is narrowed to: Move to a folder…. */
export function FolderMore({
  folder,
  folders,
}: {
  folder: NoteFolderResponse
  folders: readonly NoteFolderResponse[]
}) {
  const [sheet, setSheet] = useState<'actions' | 'folders' | null>(null)
  const { move } = useFolderActions()
  return (
    <>
      <button
        type="button"
        aria-label={`More for ${folder.name}`}
        onClick={() => setSheet('actions')}
        className={`${ICON_BUTTON} size-11`}
      >
        <MoreIcon size={20} aria-hidden="true" />
      </button>
      {sheet === 'actions' && (
        <BottomSheet title={folder.name} onClose={() => setSheet(null)}>
          <button
            type="button"
            onClick={() => setSheet('folders')}
            className="mb-2 flex min-h-12 w-full items-center px-4 text-left text-prose text-ink active:bg-hover"
          >
            Move to a folder…
          </button>
        </BottomSheet>
      )}
      {sheet === 'folders' && (
        <FolderSheet
          at={folder.parentId}
          refuses={(into) => !mayGoInto(folders, folder.id, into)}
          onPick={(parentId) => {
            if (parentId !== folder.parentId) move.mutate({ id: folder.id, parentId })
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  )
}
