import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useRef, useState, type DragEvent } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { monthTitle, ymd } from '../../../platform/time/dates'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { LinkIcon, NoteFolderIcon, PinIcon } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useTimeZone } from '../../../shell/auth'
import { MORE_PATH, ModuleEmpty } from '../../../shell/layout'
import {
  AreaPage,
  FilterChip,
  FilterChoices,
  FilterPop,
  inGroups,
  ListGroup,
  ListTable,
  MoreRows,
  moreOf,
  noneWords,
  NoneFound,
  SortMenu,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { foldersQuery, notePagesQuery } from '../api'
import { FolderCards } from '../components/FolderCards'
import { FolderMore } from '../components/FolderMore'
import { NOTE_COLS, NOTE_HEADS, NoteRows } from '../components/NoteRows'
import { carriesFiles, MARKDOWN_ACCEPT, useImportNotes } from '../hooks/useImportNotes'
import { NOTES_ID } from '../logic/id'
import { isFiltered, listedOf, listQuery, NOTE_SORTS } from '../logic/listed'
import { foldersInTree } from '../logic/shelves'

/** How much further in a folder is for each folder it is in. */
const DEEPER_PX = 14

/** The notes overview: every note, the last edited first, month by month. */
export function NotesOverview() {
  const [params, change] = useAddress()
  const text = useListText()
  const listed = listedOf(params)
  const zone = useTimeZone()
  const phone = usePhone()
  const folders = useQuery(foldersQuery())
  const folder = folders.data?.find((f) => f.id === listed.folder)
  const notes = useInfiniteQuery(notePagesQuery(listQuery(listed, text.text)))
  const [filesOver, setFilesOver] = useState(false)
  const imports = useImportNotes()
  const picker = useRef<HTMLInputElement>(null)
  // Picked here or dropped on the page, .md files come in on their own, in no folder.
  const importButton = (
    <button type="button" onClick={() => picker.current?.click()} className={BUTTON.secondary}>
      Import
    </button>
  )
  const chosen = !phone && (
    <input
      ref={picker}
      type="file"
      accept={MARKDOWN_ACCEPT}
      multiple
      hidden
      aria-label="Import .md files"
      onChange={(e) => {
        void imports.importFiles([...(e.target.files ?? [])], null)
        e.target.value = ''
      }}
    />
  )
  const dropHere = {
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      setFilesOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFilesOver(false)
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      setFilesOver(false)
      void imports.importFiles([...e.dataTransfer.files], null)
    },
  }
  const lit = filesOver ? 'rounded-container outline-1 outline-offset-4 outline-task' : ''

  const first = notes.data?.pages[0]
  // A phone has no sidebar: folders with nothing in them yet are found here, or nowhere.
  const onlyFolders = first?.all === 0 && phone && folders.data?.length !== 0
  if (first?.all === 0 && !onlyFolders)
    return (
      <div {...dropHere} className={lit}>
        <ModuleEmpty kind="note" also={!phone && importButton} />
        {chosen}
        {imports.said}
      </div>
    )

  const clear = () => change({ q: null, folder: null, pinned: null, onThing: null })
  const filtered = isFiltered(listed)
  const showsFolders = onlyFolders && !filtered && text.text === ''
  const rows = notes.data?.pages.flatMap((p) => p.notes) ?? []
  const months = new Map(first?.months.map((m) => [m.month, m.count]))
  const groups =
    listed.sort === 'title'
      ? [{ head: undefined, rows }]
      : inGroups(rows, (n) => ymd(new Date(n.updatedAt), zone).slice(0, 7))
  return (
    <div {...dropHere} className={lit}>
      <AreaPage
        title="Notes"
        total={first?.all}
        words={['note', 'notes']}
        back={{ to: MORE_PATH, label: 'More' }}
        action={{ label: 'New note', to: `/${NOTES_ID}/new` }}
        more={
          phone
            ? folder && <FolderMore folder={folder} folders={folders.data ?? []} />
            : importButton
        }
        search={{ label: 'Find a note', ...text }}
        filters={
          <>
            <FolderFilter
              folder={listed.folder}
              counts={first?.counts.folders}
              onPick={(folder) => change({ folder })}
            />
            <FilterChip
              icon={PinIcon}
              count={first?.counts.pinned}
              on={listed.pinned}
              onToggle={() => change({ pinned: listed.pinned ? null : '1' })}
            >
              Pinned
            </FilterChip>
            <FilterChip
              icon={LinkIcon}
              count={first?.counts.onThing}
              on={listed.onThing}
              onToggle={() => change({ onThing: listed.onThing ? null : '1' })}
            >
              On another thing
            </FilterChip>
          </>
        }
        sort={
          <SortMenu
            current={listed.sort}
            choices={NOTE_SORTS}
            onPick={(id) => change({ sort: id === 'edited' ? null : id })}
          />
        }
        narrowed={
          filtered || text.text !== ''
            ? { shown: notes.isPlaceholderData ? undefined : first?.total, onClear: clear }
            : null
        }
      >
        <ListTable
          label={showsFolders ? 'Folders' : 'Notes'}
          cols={NOTE_COLS}
          heads={NOTE_HEADS}
          rows={
            !isUnread(notes) &&
            rows.length > 0 &&
            groups.map(({ head, rows: of }) => (
              <ListGroup
                key={head ?? ''}
                head={head && monthTitle(head)}
                count={head === undefined ? undefined : months.get(head)}
              >
                <NoteRows rows={of} />
              </ListGroup>
            ))
          }
        >
          {isUnread(notes) ? (
            <BlockFailed what="notes" onRetry={() => void notes.refetch()} />
          ) : notes.isPending ? (
            <SkeletonRows />
          ) : showsFolders ? (
            isUnread(folders) ? (
              <BlockFailed what="folders" onRetry={() => void folders.refetch()} />
            ) : folders.data ? (
              <FolderCards folders={folders.data} />
            ) : (
              <SkeletonRows />
            )
          ) : rows.length === 0 ? (
            <NoneFound onClear={clear}>{noneWords('note', text.text, filtered)}</NoneFound>
          ) : (
            <MoreRows {...moreOf(notes, rows.length)} />
          )}
        </ListTable>
      </AreaPage>
      {chosen}
      {imports.said}
    </div>
  )
}

/** The folder to narrow to, each under the one it is in and with every note in it. */
function FolderFilter({
  folder,
  counts,
  onPick,
}: {
  folder: string | null
  counts: readonly { id: string; count: number }[] | undefined
  onPick: (id: string | null) => void
}) {
  const folders = useQuery(foldersQuery())
  const all = folders.data ?? []
  return (
    <FilterPop
      icon={NoteFolderIcon}
      name="Folder"
      value={folder === null ? null : (all.find((f) => f.id === folder)?.name ?? 'A folder')}
      onRemove={() => onPick(null)}
    >
      {(close) =>
        isUnread(folders) ? (
          <BlockFailed what="folders" onRetry={() => void folders.refetch()} />
        ) : folders.data && all.length === 0 ? (
          <p className="px-3 py-2.5 text-ui text-muted">No folders yet</p>
        ) : (
          <FilterChoices
            current={folder}
            choices={foldersInTree(all).map(({ folder: f, depth }) => ({
              value: f.id as string,
              label: f.name,
              mark: (
                <span style={{ marginLeft: (depth - 1) * DEEPER_PX }} className="text-muted">
                  <NoteFolderIcon size={14} aria-hidden="true" />
                </span>
              ),
              count: counts?.find((c) => c.id === f.id)?.count ?? 0,
            }))}
            onPick={(id) => {
              onPick(id)
              close()
            }}
          />
        )
      }
    </FilterPop>
  )
}
