import { OBJECT_TYPES, type ResourceResponse } from '@ctws/contracts'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isUnread } from '../../platform/http/gone'
import { ApiError } from '../../platform/http/api'
import { isOffline, OFFLINE_WHY } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { Block, BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { isFocusFree } from '../../platform/ui/focusFree'
import { useUndo } from '../../platform/ui/undo'
import { DRAG_INSTRUCTIONS, dragAnnouncements, movedWords } from '../../platform/ui/dragWords'
import { LinkIcon, NewIcon } from '../../platform/ui/icons'
import { isFirstRead, useHoldsBelow } from '../../platform/ui/InOrder'
import { connect, JOINED } from '../connections/api'
import { useTakeBack } from '../connections/useDisconnect'
import { wordOf } from '../connections/words'
import {
  addResource,
  followable,
  freeDigit,
  hostPath,
  moveResource,
  refreshPreview,
  removeResource,
  resourceKeys,
  resourcesQuery,
  rowName,
  updateResource,
  type ResourceOwner,
} from './api'
import { useGoOut } from './away'
import { useLinkCards, useWaitingCards } from './card'
import { thingHere } from './here'
import { moveRow } from './order'
import { ResourceForm } from './ResourceForm'
import { LiftedResource, ResourceRow } from './ResourceRow'

type Resource = ResourceResponse
type Pasted = { url: string; name: string | null }
type Thing = NonNullable<ReturnType<typeof thingHere>>
type MoveTo = Parameters<typeof moveResource>[1]
const NONE: Resource[] = []
const BADGE = { icon: LinkIcon, tint: 'bg-project-bg text-project-t' }

/**
 * A thing's Resources: the outside pages it carries, each opened in a new tab. Added at the top,
 * changed in its row, put in order by drag or by Alt and an arrow; a project's can be pinned to
 * its head. `note` is said under the block.
 */
export function ResourcesBlock({
  owner,
  title,
  projectId,
  flat = false,
  note,
  startAdding = false,
  onEmpty,
}: {
  owner: ResourceOwner
  /** What the owner is called, for "Back from" on a task's or a project's. */
  title: string
  projectId: string | null
  /** In the inspector: a part of the page like the others, not a card. */
  flat?: boolean
  note?: ReactNode
  /** Asked for where there are none yet: its form is open as it comes. */
  startAdding?: boolean
  /** Its form was closed with nothing in the block. */
  onEmpty?: () => void
}) {
  const qc = useQueryClient()
  const key = resourceKeys.of(owner)
  const all = useQuery(resourcesQuery(owner))
  useHoldsBelow(isFirstRead(all))
  const goOut = useGoOut()
  // A task's links stay plain rows, and so does every link where the server fetches no cards.
  const cards = useLinkCards() && owner.type !== 'task'
  const held = all.data ?? NONE
  const rows = cards ? held : held.map((r) => ({ ...r, preview: null }))
  useWaitingCards(owner, cards ? rows : NONE)
  const pins = owner.type === 'project'
  const say = useUndo()
  const takeBack = useTakeBack()
  const [adding, setAdding] = useState(startAdding)
  // The row an address already sits in, tinted until the next thing typed.
  const [hit, setHit] = useState<Resource | null>(null)
  const [editing, setEditing] = useState<Resource['id'] | null>(null)
  const [deleting, setDeleting] = useState<Resource | null>(null)
  const [dragged, setDragged] = useState<Resource['id'] | null>(null)
  // A row's form gone, the focus goes back to the "…" it was opened from.
  const edited = useRef<Resource['id'] | null>(null)
  useEffect(() => {
    const was = edited.current
    edited.current = editing
    if (was && !editing && isFocusFree(null))
      document.querySelector<HTMLElement>(`[data-resource="${was}"] [aria-haspopup]`)?.focus()
  }, [editing])
  // Said to a reader after a move by key: a drag says its own.
  const [said, setSaid] = useState('')

  const add = useMutation({
    mutationFn: (r: Pasted) => addResource(owner, r),
    // A resource is its owner's: what reads the owner (its timeline) reads it too.
    meta: { changes: [owner.type], awaits: [key], ownsError: true },
    onSuccess: ({ data, existing }) => {
      if (existing) return setHit(data)
      setAdding(false)
    },
  })
  // The page of a thing in this app is that thing, connected; one that is not here is an address.
  const connects = useMutation({
    mutationFn: ({ thing, name }: Pasted & { thing: Thing }) =>
      connect({ from: owner, to: thing, as: 'link', ...(name ? { why: name } : {}) }),
    meta: { changes: OBJECT_TYPES, awaits: JOINED, ownsError: true },
    onSuccess: ({ already, undo }, { thing }) => {
      setAdding(false)
      const kind = wordOf(thing.type)
      if (already && undo.length === 0) return say.note(`That ${kind} is connected already`)
      say.offer({ said: `Connected to that ${kind}`, undo: () => takeBack(undo) })
    },
    onError: (error, { thing: _, ...r }) => {
      if (error instanceof ApiError && error.status === 404) add.mutate(r)
    },
  })
  const isUnknown = connects.error instanceof ApiError && connects.error.status === 404
  const addError = add.error ?? (isUnknown ? null : connects.error)
  const edit = useMutation({
    mutationFn: ({ id, ...body }: { id: Resource['id']; url: string; name: string | null }) =>
      updateResource(id, body),
    // A resource is its owner's: what reads the owner (its timeline) reads it too.
    meta: { changes: [owner.type], awaits: [key], ownsError: true },
    onSuccess: () => setEditing(null),
  })
  // Each is placed among the owner's others, so the owner's go one at a time.
  const order = { id: `resources:${owner.type}:${owner.id}` }
  const pin = useMutation({
    mutationFn: async ({ id, on }: { id: Resource['id']; on: boolean }) => {
      // The digit is the free one as it is sent: a pin just before took the one the page showed.
      const digit = on ? freeDigit(qc.getQueryData<Resource[]>(key) ?? []) : null
      const saved = await updateResource(id, { pinnedRank: digit })
      await qc.cancelQueries({ queryKey: key })
      qc.setQueryData<Resource[]>(key, (was) => was?.map((r) => (r.id === id ? saved : r)))
    },
    scope: order,
    meta: { changes: [owner.type], awaits: [key, resourceKeys.pinned], ownsError: true },
  })
  const remove = useMutation({
    mutationFn: (id: Resource['id']) => removeResource(id),
    meta: { changes: [owner.type], awaits: [key, resourceKeys.pinned], ownsError: true },
    onSuccess: () => setDeleting(null),
  })
  // Only the card is read again: nothing of the owner's changed.
  const refresh = useMutation({
    mutationFn: (id: Resource['id']) => refreshPreview(id),
    meta: { changes: [], awaits: [key], ownsError: true },
  })
  const last = useRef<{ turn: number; id?: Resource['id'] }>({ turn: 0 })
  const move = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: Resource['id']
      body: MoveTo
      next: Resource[]
      turn: number
    }) => moveResource(id, body),
    scope: order,
    onMutate: async ({ next }) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<Resource[]>(key)
      qc.setQueryData(key, next)
      return { previous }
    },
    // Back as the server has it, and the foot offers it again; a move is not undone, only made.
    onError: (e, vars, context) => {
      // With one moved since, the list is read again once that is in; the same link moved again
      // has nothing to say of the place it was to have before.
      const newer = vars.turn !== last.current.turn
      if (!newer && context?.previous) qc.setQueryData(key, context.previous)
      if (!newer || vars.id !== last.current.id) say.failed(() => move.mutate(vars), refusalText(e))
    },
    meta: { changes: [owner.type], awaits: [key, resourceKeys.pinned], ownsError: true },
  })

  /** Moves the row at `from` to `to`, the list first; true when it moved. */
  const reorder = (from: number, to: number) => {
    const moved = moveRow(rows, from, to)
    if (!moved) return false
    // Offline, the row is not moved first and put back: the foot says why.
    if (isOffline()) {
      say.failed(() => {}, OFFLINE_WHY)
      return false
    }
    const { id } = rows[from]!
    last.current = { turn: last.current.turn + 1, id }
    move.mutate({ id, body: moved.body, next: moved.rows, turn: last.current.turn })
    return true
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const indexOf = (id: string) => rows.findIndex((r) => r.id === id)
  const placeAt = (i: number) => (i < 0 ? null : { in: null, at: i + 1, of: rows.length })
  const announcements = dragAnnouncements({
    name: (id) => {
      const r = rows.find((x) => x.id === id)
      return r ? rowName(r) : ''
    },
    from: (id) => placeAt(indexOf(id)),
    placeOf: (_, over) => placeAt(indexOf(over)),
  })

  const open = (r: Resource) => {
    const url = followable(r.url)
    if (!url) return
    away(r)
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  // A task's resource is asked about when the tab is come back to; so is a project's, as its head
  // pins are. Other things' are only opened.
  const away = (r: Resource) => {
    if (owner.type !== 'task' && owner.type !== 'project') return
    goOut({ url: r.url, name: rowName(r), from: { ...owner, title, projectId } })
  }
  const togglePin = (r: Resource) => {
    if (!pins) return
    if (r.pinnedRank !== null) pin.mutate({ id: r.id, on: false })
    else if (freeDigit(rows) !== null) pin.mutate({ id: r.id, on: true })
  }
  const full = freeDigit(rows) === null
  const failure = (e: unknown, what: string) =>
    refusalText(e) ?? `Couldn’t ${what} it. What you typed is still here.`

  const shown = (
    <>
      {adding && (
        <div className="border-b border-line">
          <ResourceForm
            label="Add a resource"
            verb="Add"
            busy={add.isPending || connects.isPending}
            failed={addError ? failure(addError, 'add') : null}
            notice={hit ? `Already in Resources as "${hit.name ?? hostPath(hit.url)}".` : undefined}
            onTyped={() => setHit(null)}
            onSave={(r) => {
              const thing = thingHere(r.url, window.location.origin)
              if (thing) connects.mutate({ ...r, thing })
              else add.mutate(r)
            }}
            onCancel={() => {
              setAdding(false)
              setHit(null)
              add.reset()
              connects.reset()
              if (all.data && rows.length === 0) onEmpty?.()
            }}
          />
        </div>
      )}
      {all.isPending ? (
        <SkeletonRows rows={2} />
      ) : isUnread(all) ? (
        <BlockFailed what="resources" onRetry={() => void all.refetch()} />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{ announcements, screenReaderInstructions: DRAG_INSTRUCTIONS }}
          onDragStart={({ active }) => setDragged(String(active.id) as Resource['id'])}
          onDragCancel={() => setDragged(null)}
          onDragEnd={({ active, over }) => {
            setDragged(null)
            if (over) reorder(indexOf(String(active.id)), indexOf(String(over.id)))
          }}
        >
          <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
            <ul aria-label="Resources" className="@container flex flex-col">
              {rows.map((r, i) =>
                editing === r.id ? (
                  <li key={r.id} className="border-b border-line last:border-b-0">
                    <ResourceForm
                      label={`Edit ${rowName(r)}`}
                      verb="Save"
                      url={r.url}
                      name={r.name ?? ''}
                      busy={edit.isPending}
                      failed={edit.isError ? failure(edit.error, 'save') : null}
                      onSave={(body) => edit.mutate({ id: r.id, ...body })}
                      onCancel={() => {
                        setEditing(null)
                        edit.reset()
                      }}
                    />
                  </li>
                ) : (
                  <ResourceRow
                    key={r.id}
                    resource={r}
                    hit={hit?.id === r.id}
                    lifted={dragged === r.id}
                    first={i === 0}
                    last={i === rows.length - 1}
                    pins={pins}
                    pinFull={full}
                    onFollow={() => away(r)}
                    onOpen={() => open(r)}
                    onPin={() => togglePin(r)}
                    onEdit={() => setEditing(r.id)}
                    onRefresh={cards ? () => refresh.mutate(r.id) : null}
                    onDelete={() => setDeleting(r)}
                    onStep={(step) => {
                      if (reorder(i, i + step))
                        setSaid(
                          movedWords(rowName(r), { in: null, at: i + step + 1, of: rows.length }),
                        )
                    }}
                  />
                ),
              )}
            </ul>
          </SortableContext>
          <DragOverlay>
            {dragged && rows.some((r) => r.id === dragged) ? (
              <LiftedResource resource={rows.find((r) => r.id === dragged)!} />
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
      {(pin.isError || remove.isError || refresh.isError) && (
        <p role="alert" className="border-t border-line px-3 py-2 text-meta text-stop-t">
          {refusalText(pin.error ?? remove.error ?? refresh.error) ??
            'Couldn’t save that. Try again.'}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  )

  const newButton = (
    <button
      type="button"
      onClick={() => {
        setAdding(true)
        setHit(null)
      }}
      aria-label="Add a resource"
      title="Add a resource"
      className={ICON_BUTTON}
    >
      <NewIcon size={16} aria-hidden="true" />
    </button>
  )

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {flat ? (
        <section aria-label="Resources" className="flex min-w-0 flex-col">
          <div className="flex min-h-11 items-center gap-2 pr-1.5 pl-4">
            <h2 tabIndex={-1} className="text-head text-ink focus:outline-none">
              Resources
            </h2>
            {all.data && (
              <span data-count className="text-meta text-muted tabular-nums">
                {rows.length}
              </span>
            )}
            <span aria-hidden="true" className="flex-1" />
            {newButton}
          </div>
          {!(all.data && rows.length === 0 && !adding) && (
            <div className="border-t border-line">{shown}</div>
          )}
        </section>
      ) : (
        <Block
          badge={BADGE}
          title="Resources"
          count={all.data?.length}
          empty={all.data && rows.length === 0 && !adding ? 'None yet' : null}
          actions={newButton}
        >
          {shown}
        </Block>
      )}
      {note}
      {deleting && (
        <DeleteConfirm
          label="Confirm deleting this resource"
          message={`Delete ${rowName(deleting)}? Only the link goes; the document itself stays.`}
          confirm={`Delete ${rowName(deleting)}`}
          busy={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
