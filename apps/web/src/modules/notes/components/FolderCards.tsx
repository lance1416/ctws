import type { NoteFolderResponse } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { NoteFolderIcon } from '../../../platform/ui/icons'
import { OneLine } from '../../../platform/ui/OneLine'
import { NOTES_ID } from '../logic/id'
import { foldersInTree } from '../logic/shelves'

/** On a phone, the folders of an account with no notes: each opens the list of what is in it. */
export function FolderCards({ folders }: { folders: readonly NoteFolderResponse[] }) {
  return (
    <ul>
      {foldersInTree(folders).map(({ folder: f, depth }) => (
        <li key={f.id} className="border-b border-line last:border-b-0">
          <Link
            to={`/${NOTES_ID}?folder=${f.id}`}
            // Each level 16 further in.
            style={{ paddingLeft: `${0.75 + (depth - 1)}rem` }}
            className="flex min-h-12 items-center gap-3 py-2 pr-3"
          >
            <NoteFolderIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
            <OneLine className="min-w-0 text-row-head text-ink">{f.name}</OneLine>
          </Link>
        </li>
      ))}
    </ul>
  )
}
